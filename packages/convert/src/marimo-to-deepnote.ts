import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname, extname } from 'node:path'
import type { DeepnoteBlock, DeepnoteFile } from '@deepnote/blocks'
import { generateSortingKey, serializeDeepnoteFile } from '@deepnote/blocks'
import { FileReadError } from './errors'
import { getMarimoOutputsFromCache } from './snapshot'
import type { JupyterOutput } from './types/jupyter'
import type { MarimoApp, MarimoCell } from './types/marimo'

/**
 * Computes a code hash for a cell's content.
 * This matches how Marimo computes code_hash for the session cache.
 *
 * @param content - The cell's code content
 * @returns An MD5 hash string (32 hex chars)
 */
function computeCodeHash(content: string): string {
  // Marimo uses MD5 for code_hash in session cache
  return createHash('md5').update(content, 'utf-8').digest('hex')
}

/**
 * Splits a string on commas that are at the top level (not inside parentheses, brackets, braces, or string literals).
 * This handles cases like "func(a, b), other" and 'return "a,b", x' correctly.
 * Supports single quotes, double quotes, and backticks, with proper escape handling.
 */
function splitOnTopLevelCommas(str: string): string[] {
  const results: string[] = []
  let current = ''
  let depth = 0
  let inString: '"' | "'" | '`' | null = null
  let escaped = false

  for (const char of str) {
    // Handle escape sequences
    if (escaped) {
      current += char
      escaped = false
      continue
    }

    if (char === '\\') {
      current += char
      escaped = true
      continue
    }

    // Handle string literals
    if (char === '"' || char === "'" || char === '`') {
      if (inString === null) {
        // Entering a string
        inString = char
      } else if (inString === char) {
        // Exiting a string (matching quote)
        inString = null
      }
      current += char
      continue
    }

    // If we're inside a string, just add the character
    if (inString !== null) {
      current += char
      continue
    }

    // Handle brackets/parens/braces (only when not in a string)
    if (char === '(' || char === '[' || char === '{') {
      depth++
      current += char
    } else if (char === ')' || char === ']' || char === '}') {
      depth--
      current += char
    } else if (char === ',' && depth === 0) {
      // Split on comma only at top level and not in a string
      results.push(current)
      current = ''
    } else {
      current += char
    }
  }

  // Don't forget the last segment
  if (current) {
    results.push(current)
  }

  return results
}

export interface ConvertMarimoFileToDeepnoteFileOptions {
  outputPath: string
  projectName: string
  projectId?: string
}

export interface ReadAndConvertMarimoFileOptions {
  projectName: string
  projectId?: string
}

export interface ConvertMarimoAppOptions {
  /** Custom ID generator function. Defaults to crypto.randomUUID(). */
  idGenerator?: () => string
  /** Outputs from Marimo session cache, keyed by code_hash */
  outputs?: Map<string, JupyterOutput[]>
}

export interface MarimoAppInput {
  filename: string
  app: MarimoApp
}

/** `escapeTripleQuote` output; Ruff spaces out the `+` and can drop the `f`, and older exports concatenated `'"'`. */
const escapedTripleQuote = String.raw`"""\s*\+\s*'(?:"""'\s*\+\s*[rf]?|"'\s*\+\s*r)"""`

const tripleQuotedBody = String.raw`"""((?:\\[\s\S]|${escapedTripleQuote}|(?!${escapedTripleQuote})[^\\])*?)"""`

function unescapeTripleQuote(str: string): string {
  return str.replace(new RegExp(String.raw`(\\[\s\S])|${escapedTripleQuote}`, 'g'), (_, pair?: string) => pair ?? '"""')
}

/** Removes the indentation that all lines after the first share, as Marimo does when it renders markdown. */
function stripIndent(str: string): string {
  const indents = str.match(/(?<=\n)[ \t]*(?=\S)/g)
  const indent = indents?.reduce((shortest, current) => (current.length < shortest.length ? current : shortest))
  return indent ? str.replaceAll(`\n${indent}`, '\n') : str
}

/**
 * Parses a Marimo Python file into a MarimoApp structure.
 *
 * @param content - The raw content of the .py file
 * @returns A MarimoApp object
 *
 * @example
 * ```typescript
 * const content = `import marimo
 *
 * app = marimo.App()
 *
 * @app.cell
 * def __():
 *     print("hello")
 *     return
 * `
 * const app = parseMarimoFormat(content)
 * ```
 */
export function parseMarimoFormat(content: string): MarimoApp {
  const cells: MarimoCell[] = []

  // Extract version
  const versionMatch = /__generated_with\s*=\s*["']([^"']+)["']/.exec(content)
  const generatedWith = versionMatch?.[1]

  // Extract app width - handle both 'marimo.App' and 'mo.App'
  const widthMatch = /(?:marimo|mo)\.App\([^)]*width\s*=\s*["']([^"']+)["']/.exec(content)
  const width = widthMatch?.[1]

  // Extract title - handle both 'marimo.App' and 'mo.App'
  const titleMatch = /(?:marimo|mo)\.App\([^)]*title\s*=\s*["']([^"']+)["']/.exec(content)
  const title = titleMatch?.[1]

  // Split the file into segments at top level marimo constructs. A construct only counts
  // at the start of a line, so indented code (such as an `if __name__` inside a cell) or
  // an indented string mentioning `@app.cell` does not end a cell. The final
  // `if __name__` block becomes its own segment, which matches nothing below and is skipped.
  // Comments and strings are matched too, and dropped, so a construct inside one is not a boundary.
  const boundaryRegex =
    /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[^\\])*\1|"(?:\\(?:\r\n|[\s\S])|[^"\\\n])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\n])*'|(^(?:@app\.(?:cell|function|class_definition)\b|with[ \t]+app\.setup\b|if[ \t]+__name__\b))/gm
  const segmentStarts = Array.from(content.matchAll(boundaryRegex))
    .filter(m => m[2] !== undefined)
    .map(m => m.index)

  // Matches a segment that is an @app.cell or @app.function (with optional parameters) followed by def
  // Capture group 1: decorator type ('cell' or 'function')
  // Capture group 2: decorator arguments (if any)
  // Capture group 3: 'async' prefix (if any)
  // Capture group 4: function name
  // Capture group 5: function parameters
  // Capture group 6: return type annotation (if any)
  // Capture group 7: function body
  const cellRegex =
    /^@app\.(cell|function)(?:\(([^)]*)\))?\s*\n\s*(async\s+)?def\s+(\w+)\s*\(([^)]*)\)\s*(->.*?)?\s*:\s*\n([\s\S]*)$/
  // @app.class_definition: group 1 decorator arguments, group 2 the class (kept as written)
  const classRegex = /^@app\.class_definition(?:\(([^)]*)\))?\s*\n([\s\S]*)$/
  // with app.setup: group 1 arguments, group 2 the indented block
  const setupRegex = /^with\s+app\.setup(?:\(([^)]*)\))?\s*:\s*\n([\s\S]*)$/

  for (let segmentIndex = 0; segmentIndex < segmentStarts.length; segmentIndex++) {
    const segment = content.slice(segmentStarts[segmentIndex], segmentStarts[segmentIndex + 1] ?? content.length)

    const classMatch = classRegex.exec(segment)
    if (classMatch) {
      const classArgs = classMatch[1] || ''
      const classBody = classMatch[2].trim()
      if (classBody) {
        const className = /^class\s+(\w+)/.exec(classBody)?.[1]
        cells.push({
          cellType: 'code',
          content: classBody,
          ...(className ? { functionName: className } : {}),
          ...(/hide_code\s*=\s*True/.test(classArgs) ? { hidden: true } : {}),
          ...(/disabled\s*=\s*True/.test(classArgs) ? { disabled: true } : {}),
        })
      }
      continue
    }

    const setupMatch = setupRegex.exec(segment)
    if (setupMatch) {
      const setupArgs = setupMatch[1] || ''
      const setupLines = setupMatch[2].split('\n')
      // A comment can have any indentation, so take it from the first statement
      const firstSetupLine = setupLines.find(l => /^\s*[^\s#]/.test(l)) ?? setupLines.find(l => l.trim().length > 0)
      const setupIndent = firstSetupLine ? (/^(\s*)/.exec(firstSetupLine)?.[1] ?? '') : ''
      const setupBody = setupLines
        .map(l => (l.startsWith(setupIndent) ? l.slice(setupIndent.length) : l))
        .join('\n')
        .trim()
      if (setupBody) {
        cells.push({
          cellType: 'code',
          content: setupBody,
          ...(/hide_code\s*=\s*True/.test(setupArgs) ? { hidden: true } : {}),
        })
      }
      continue
    }

    const match = cellRegex.exec(segment)
    if (!match) {
      continue
    }

    const decoratorType = match[1] // 'cell' or 'function'
    const decoratorArgs = match[2] || ''
    const isAsync = Boolean(match[3])
    const asyncPrefix = isAsync ? 'async ' : ''
    const functionName = match[4]
    const params = match[5].trim()
    const returnType = match[6] || ''
    let body = match[7]

    // @app.function creates a reusable function, convert to code cell
    const isAppFunction = decoratorType === 'function'

    // For @app.function, reconstruct the full function definition
    if (isAppFunction) {
      // Reconstruct the function definition
      const funcDef = `${asyncPrefix}def ${functionName}(${params})${returnType}:\n${body}`

      cells.push({
        cellType: 'code',
        content: funcDef.trim(),
        functionName,
        hidden: /hide_code\s*=\s*True/.test(decoratorArgs),
        disabled: /disabled\s*=\s*True/.test(decoratorArgs),
      })

      continue
    }

    // Parse dependencies from parameters (for @app.cell)
    const dependencies = params
      ? params
          .split(',')
          .map(p => p.trim())
          .filter(p => p.length > 0)
      : undefined

    // Parse decorator arguments directly from the captured decorator line
    const hidden = /hide_code\s*=\s*True/.test(decoratorArgs)
    const disabled = /disabled\s*=\s*True/.test(decoratorArgs)

    // Find the base indentation level (the indent of the first statement, as a comment can have any)
    // This is the cell's top-level code indent - we only strip returns at this level
    const lines = body.split('\n')
    const firstStatementLine = lines.find(l => /^\s*[^\s#]/.test(l)) ?? lines.find(l => l.trim().length > 0)
    const baseIndentMatch = firstStatementLine ? /^(\s*)/.exec(firstStatementLine) : null
    const baseIndent = baseIndentMatch?.[1] || ''

    // Parse exports from the cell-level return statement (only at base indentation)
    // We look for the LAST return at the base indent level, as that's the cell's export declaration
    let exports: string[] | undefined
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      // Check if this line is a return at the base indentation level
      if (line.startsWith(baseIndent) && !line.startsWith(`${baseIndent} `) && !line.startsWith(`${baseIndent}\t`)) {
        const lineContent = line.slice(baseIndent.length)
        const returnMatch = /^return\s*([^\n]*?)(?:,\s*)?$/.exec(lineContent)
        if (returnMatch) {
          const returnVal = returnMatch[1].trim()
          if (returnVal && returnVal !== 'None' && returnVal !== '') {
            // Handle tuple returns like "df, pd," or "(df, pd)"
            const cleanReturn = returnVal.replace(/^\(|\)$/g, '').replace(/,\s*$/, '')
            // Split on top-level commas only (not inside parentheses)
            exports = splitOnTopLevelCommas(cleanReturn)
              .map(e => e.trim())
              .filter(e => e.length > 0 && e !== 'None')
            if (exports.length === 0) {
              exports = undefined
            }
          }
          break // Found the cell-level return, stop searching
        }
      }
    }

    // Remove ONLY the cell-level return statements (at base indentation), preserve nested ones
    const filteredLines = lines.filter(line => {
      // Normalize whitespace to handle tabs vs spaces consistently
      const normalizedLine = line.replace(/\t/g, '    ')
      const normalizedBaseIndent = baseIndent.replace(/\t/g, '    ')

      // Check if this line is at the base indentation level (not more indented)
      if (
        normalizedLine.startsWith(normalizedBaseIndent) &&
        !normalizedLine.startsWith(`${normalizedBaseIndent} `) &&
        !normalizedLine.startsWith(`${normalizedBaseIndent}\t`)
      ) {
        const lineContent = normalizedLine.slice(normalizedBaseIndent.length)
        // Remove return statements at the base level
        if (/^return\s*(?:[^\n]*)?(?:,\s*)?$/.test(lineContent)) {
          return false
        }
      }
      return true
    })

    // Remove common indentation
    let processedBody: string
    if (baseIndent.length > 0) {
      processedBody = filteredLines.map(l => (l.startsWith(baseIndent) ? l.slice(baseIndent.length) : l)).join('\n')
    } else {
      processedBody = filteredLines.join('\n')
    }

    // Trim leading/trailing empty lines (but preserve internal whitespace structure)
    body = processedBody.trim()

    // Check if it's a markdown cell (uses mo.md())
    const isMarkdown = /^\s*mo\.md\s*\(/.test(body) || /^\s*marimo\.md\s*\(/.test(body)

    // Check if it's a SQL cell (uses mo.sql())
    const isSql = /^\s*(?:\w+\s*=\s*)?(?:mo|marimo)\.sql\s*\(/.test(body)

    if (isMarkdown) {
      // Extract markdown content from mo.md() call
      // Support all valid Python string prefixes: r, f, rf, fr, or none
      const mdMatch = new RegExp(
        String.raw`(?:mo|marimo)\.md\s*\(\s*(?:(?:r|f|rf|fr)?(?:${tripleQuotedBody}|'''([\s\S]*?)'''|"([^"]*)"|'([^']*)'))\s*\)`
      ).exec(body)
      if (mdMatch) {
        const mdContent = unescapeTripleQuote(mdMatch[1] ?? '') || mdMatch[2] || mdMatch[3] || mdMatch[4] || ''
        cells.push({
          cellType: 'markdown',
          content: stripIndent(mdContent).trim(),
          functionName,
          ...(dependencies && dependencies.length > 0 ? { dependencies } : {}),
          ...(hidden ? { hidden } : {}),
          ...(disabled ? { disabled } : {}),
          ...(isAsync ? { isAsync } : {}),
        })
      }
    } else if (isSql) {
      // Extract SQL query from mo.sql() call
      // Pattern: variable = mo.sql(f"""query""", engine=engine) or mo.sql("""query""", engine=engine)
      const sqlMatch = new RegExp(
        String.raw`(?:mo|marimo)\.sql\s*\(\s*(?:f)?(?:${tripleQuotedBody}|'''([\s\S]*?)'''|"([^"]*)"|'([^']*)')\s*(?:,[\s\S]*)?\)`
      ).exec(body)
      if (sqlMatch) {
        const sqlQuery = unescapeTripleQuote(sqlMatch[1] ?? '') || sqlMatch[2] || sqlMatch[3] || sqlMatch[4] || ''
        cells.push({
          cellType: 'sql',
          // SQL that opens on the quote line has no wrapper indentation; its spaces can belong to a string literal.
          content: (/^\s*\n/.test(sqlQuery) ? stripIndent(sqlQuery) : sqlQuery).trim(),
          functionName,
          ...(dependencies && dependencies.length > 0 ? { dependencies } : {}),
          ...(exports && exports.length > 0 ? { exports } : {}),
          ...(hidden ? { hidden } : {}),
          ...(disabled ? { disabled } : {}),
          ...(isAsync ? { isAsync } : {}),
        })
      }
    } else {
      cells.push({
        cellType: 'code',
        content: body,
        functionName,
        ...(dependencies && dependencies.length > 0 ? { dependencies } : {}),
        ...(exports && exports.length > 0 ? { exports } : {}),
        ...(hidden ? { hidden } : {}),
        ...(disabled ? { disabled } : {}),
        ...(isAsync ? { isAsync } : {}),
      })
    }
  }

  return {
    ...(generatedWith ? { generatedWith } : {}),
    ...(width ? { width } : {}),
    ...(title ? { title } : {}),
    cells,
  }
}

/**
 * Converts a single Marimo app into an array of Deepnote blocks.
 * This is the lowest-level conversion function.
 *
 * @param app - The Marimo app object to convert
 * @param options - Optional conversion options including custom ID generator and outputs
 * @returns Array of DeepnoteBlock objects
 */
export function convertMarimoAppToBlocks(app: MarimoApp, options?: ConvertMarimoAppOptions): DeepnoteBlock[] {
  const idGenerator = options?.idGenerator ?? randomUUID
  const outputs = options?.outputs
  return app.cells.map((cell, index) => {
    // Compute code hash of cell content to match against session cache
    const codeHash = computeCodeHash(cell.content)
    const cellOutputs = outputs?.get(codeHash)
    return convertCellToBlock(cell, index, idGenerator, cellOutputs)
  })
}

export interface ConvertMarimoAppToDeepnoteOptions {
  /** Project name for the Deepnote file */
  projectName: string
  /** Optional shared project id. When absent, a fresh id is generated. */
  projectId?: string
  /** Custom ID generator function. Defaults to crypto.randomUUID(). */
  idGenerator?: () => string
}

export interface MarimoAppWithOutputs extends MarimoAppInput {
  outputs?: Map<string, JupyterOutput[]>
}

/**
 * Creates a base DeepnoteFile structure with empty notebooks.
 * This is a helper to reduce duplication in conversion functions.
 */
function createDeepnoteFileSkeleton(projectName: string, idGenerator: () => string, projectId?: string): DeepnoteFile {
  return {
    metadata: {
      createdAt: new Date().toISOString(),
    },
    project: {
      id: projectId ?? idGenerator(),
      integrations: [],
      name: projectName,
      notebooks: [],
      settings: {},
    },
    version: '1.0.0',
  }
}

/**
 * Converts a single Marimo app object into a single-notebook Deepnote project file.
 * This is a pure conversion function that doesn't perform any file I/O.
 *
 * @param input - A Marimo app with filename
 * @param options - Conversion options including project name, optional project id, and optional ID generator
 * @returns A DeepnoteFile object
 */
export function convertMarimoAppToDeepnote(
  input: MarimoAppInput,
  options: ConvertMarimoAppToDeepnoteOptions
): DeepnoteFile {
  // Convert to MarimoAppWithOutputs with undefined outputs for compatibility
  return convertMarimoAppToDeepnoteFile({ ...input, outputs: undefined }, options)
}

/**
 * Converts a single Marimo app object with outputs into a single-notebook Deepnote project file.
 * This variant includes outputs from the Marimo session cache.
 *
 * @param input - A Marimo app with filename and optional outputs
 * @param options - Conversion options including project name, optional project id, and optional ID generator
 * @returns A DeepnoteFile object
 */
export function convertMarimoAppToDeepnoteFile(
  input: MarimoAppWithOutputs,
  options: ConvertMarimoAppToDeepnoteOptions
): DeepnoteFile {
  const idGenerator = options.idGenerator ?? randomUUID

  const deepnoteFile = createDeepnoteFileSkeleton(options.projectName, idGenerator, options.projectId)

  const { filename, app, outputs } = input
  const extension = extname(filename)
  const filenameWithoutExt = basename(filename, extension) || 'Untitled notebook'

  // Use app title if available, otherwise use filename
  const notebookName = app.title || filenameWithoutExt

  const blocks = convertMarimoAppToBlocks(app, { idGenerator, outputs })

  deepnoteFile.project.notebooks.push({
    blocks,
    executionMode: 'block',
    id: idGenerator(),
    isModule: false,
    name: notebookName,
  })

  return deepnoteFile
}

/**
 * Reads and converts a single Marimo (.py) file into a DeepnoteFile.
 * This function reads the file and returns the converted DeepnoteFile without writing to disk.
 *
 * @param inputFilePath - Path to a Marimo .py file
 * @param options - Conversion options including project name and optional project id
 * @returns A DeepnoteFile object
 */
export async function readAndConvertMarimoFile(
  inputFilePath: string,
  options: ReadAndConvertMarimoFileOptions
): Promise<DeepnoteFile> {
  let app: MarimoAppWithOutputs

  try {
    const content = await fs.readFile(inputFilePath, 'utf-8')
    const parsedApp = parseMarimoFormat(content)

    // Try to load outputs from Marimo session cache
    const outputs = await getMarimoOutputsFromCache(inputFilePath)

    app = {
      filename: basename(inputFilePath),
      app: parsedApp,
      outputs: outputs ?? undefined,
    }
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err)
    const errorStack = err instanceof Error ? err.stack : undefined
    throw new FileReadError(`Failed to read or parse file ${basename(inputFilePath)}: ${errorMessage}`, {
      cause: errorStack ? { originalError: err, stack: errorStack } : err,
      filePath: inputFilePath,
    })
  }

  return convertMarimoAppToDeepnoteFile(app, {
    projectName: options.projectName,
    projectId: options.projectId,
  })
}

/**
 * Converts a single Marimo (.py) file into a single Deepnote project file.
 */
export async function convertMarimoFileToDeepnoteFile(
  inputFilePath: string,
  options: ConvertMarimoFileToDeepnoteFileOptions
): Promise<void> {
  const deepnoteFile = await readAndConvertMarimoFile(inputFilePath, {
    projectName: options.projectName,
    projectId: options.projectId,
  })

  const yamlContent = serializeDeepnoteFile(deepnoteFile)

  const parentDir = dirname(options.outputPath)
  await fs.mkdir(parentDir, { recursive: true })
  await fs.writeFile(options.outputPath, yamlContent, 'utf-8')
}

function convertCellToBlock(
  cell: MarimoCell,
  index: number,
  idGenerator: () => string,
  outputs?: JupyterOutput[]
): DeepnoteBlock {
  let blockType: 'code' | 'markdown' | 'sql'
  if (cell.cellType === 'markdown') {
    blockType = 'markdown'
  } else if (cell.cellType === 'sql') {
    blockType = 'sql'
  } else {
    blockType = 'code'
  }

  const metadata: Record<string, unknown> = {}

  // Preserve Marimo-specific info in metadata
  if (cell.dependencies && cell.dependencies.length > 0) {
    metadata.marimo_dependencies = cell.dependencies
  }
  if (cell.exports && cell.exports.length > 0) {
    metadata.marimo_exports = cell.exports
  }
  if (cell.hidden) {
    metadata.is_code_hidden = true
  }
  if (cell.disabled) {
    metadata.marimo_disabled = true
  }
  if (cell.isAsync) {
    metadata.marimo_is_async = true
  }
  if (cell.functionName && cell.functionName !== '__') {
    metadata.marimo_function_name = cell.functionName
  }

  // For SQL blocks, set the variable name from exports if available
  if (cell.cellType === 'sql' && cell.exports && cell.exports.length > 0) {
    metadata.deepnote_variable_name = cell.exports[0]
  }

  const block = {
    blockGroup: idGenerator(),
    content: cell.content,
    id: idGenerator(),
    metadata: Object.keys(metadata).length > 0 ? metadata : {},
    sortingKey: generateSortingKey(index),
    type: blockType,
    // Add outputs if available (for code and SQL blocks)
    ...(outputs && outputs.length > 0 && (blockType === 'code' || blockType === 'sql') ? { outputs } : {}),
  } as DeepnoteBlock

  return block
}
