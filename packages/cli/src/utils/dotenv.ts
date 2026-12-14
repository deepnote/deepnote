import fs from 'node:fs/promises'
import path from 'node:path'
import dotenv from 'dotenv'
import { warn } from '../output'
import { isErrnoENOENT } from './file-resolver'

/**
 * Single-line encodings of `value` for a .env file, in order of preference.
 * None contains a raw CR, LF, U+2028, or U+2029. The list may be empty.
 */
function encodingCandidates(value: string): string[] {
  if (/[\u2028\u2029]/.test(value)) {
    return []
  }

  const singleLine = !/[\r\n]/.test(value)
  const doubleQuoted = `"${value.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`
  const candidates: Array<[applies: boolean, candidate: string]> = [
    [/^[\x21-\x7e]*$/.test(value) && !/[#"'`$\\]/.test(value), value],
    [singleLine && !value.includes("'"), `'${value}'`],
    [!value.includes('"'), doubleQuoted],
    [singleLine && !value.includes('`'), `\`${value}\``],
    [singleLine, value],
    [singleLine, `'${value}'`],
    [true, doubleQuoted],
    [singleLine, `\`${value}\``],
  ]

  return candidates
    .filter(([applies, candidate]) => applies && closesOpeningQuote(candidate))
    .map(([, candidate]) => candidate)
}

// dotenv reads a backslash and the quote after it as part of a quoted value, so a value whose
// only later quote follows a backslash can run on into the lines below it.
function closesOpeningQuote(candidate: string): boolean {
  const quote = candidate[0]
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return true
  }
  for (let i = 1; i < candidate.length; i++) {
    if (candidate[i] === quote && candidate[i - 1] !== '\\') {
      return true
    }
  }
  return false
}

function setEntry(content: string, key: string, value: string): string | undefined {
  const lines = content.split('\n')
  const index = lines.findIndex(line => Object.keys(dotenv.parse(line))[0] === key)
  const before = dotenv.parse(content)
  const replacedKeys = new Set(index === -1 ? [] : Object.keys(dotenv.parse(lines[index])))
  const earlier = index === -1 ? {} : dotenv.parse(lines.slice(0, index).join('\n'))
  // Another key that appears or changes means the new line exposed or swallowed part of another entry. A key of the
  // replaced line may only fall back to its definition above that line, which undoes what a poisoned line injected.
  const keepsOtherEntries = (parsed: dotenv.DotenvParseOutput): boolean =>
    Object.keys(parsed).every(
      other =>
        other === key ||
        (Object.hasOwn(before, other) &&
          (parsed[other] === before[other] ||
            (replacedKeys.has(other) && Object.hasOwn(earlier, other) && parsed[other] === earlier[other])))
    )

  for (const candidate of encodingCandidates(value)) {
    const entry = `${key}=${candidate}`
    let next: string
    if (index === -1) {
      next = content === '' || content.endsWith('\n') ? `${content}${entry}` : `${content}\n${entry}`
    } else {
      const replaced = [...lines]
      replaced[index] = lines[index].endsWith('\r') ? `${entry}\r` : entry
      next = replaced.join('\n')
    }

    const parsed = dotenv.parse(next)
    if (Object.hasOwn(parsed, key) && parsed[key] === value && keepsOtherEntries(parsed)) {
      return next
    }
  }
  return undefined
}

/**
 * Read and parse a .env file.
 *
 * @param filePath - Path to the .env file
 * @returns Parsed environment variables
 */
export async function readDotEnv(filePath: string): Promise<dotenv.DotenvParseOutput> {
  try {
    const content = await fs.readFile(filePath, 'utf-8')
    return dotenv.parse(content)
  } catch (error) {
    if (isErrnoENOENT(error)) {
      return {}
    }
    throw error
  }
}

/**
 * Update a .env file with new values.
 * - Replaces the whole line of an existing entry, or appends a new entry at the end
 * - Leaves every other line unchanged
 * - Skips a value, with a warning, when the file would not read it back unchanged
 *
 * @param filePath - Path to the .env file
 * @param updates - Object mapping variable names to their new values
 * @returns Names of the skipped variables, in the order of `updates`
 */
export async function updateDotEnv(filePath: string, updates: Record<string, string>): Promise<string[]> {
  let content = ''

  try {
    content = await fs.readFile(filePath, 'utf-8')
  } catch (error) {
    if (!isErrnoENOENT(error)) {
      throw error
    }
    // File doesn't exist, we'll create it
  }

  const skipped: string[] = []

  for (const [key, value] of Object.entries(updates)) {
    const updated = setEntry(content, key, value)
    if (updated === undefined) {
      skipped.push(key)
      warn(
        `Did not write ${key} to ${filePath} because that file would not read the value back unchanged. Change the secret or the conflicting lines in that file.`
      )
      continue
    }
    content = updated
  }

  // Ensure trailing newline
  if (content !== '' && !content.endsWith('\n')) {
    content += '\n'
  }

  // Ensure parent directory exists
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })

  await fs.writeFile(filePath, content, 'utf-8')

  return skipped
}
