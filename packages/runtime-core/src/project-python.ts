import { execFile } from 'node:child_process'
import { lstat, open, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { detectDefaultPython, isBareSystemPython, resolvePythonExecutable } from './python-env'

const execFileAsync = promisify(execFile)

/** Environment variable a host (editor, agent harness) can set to publish the interpreter it wants tools to use. */
const DEEPNOTE_PYTHON_ENV_VAR = 'DEEPNOTE_PYTHON'

/** Name of the sidecar file the Deepnote editor extension writes next to its settings. */
const IDE_SIDECAR_FILENAME = 'deepnote.json'

/**
 * Settings folders searched for a `deepnote.json` sidecar. The extension writes `.vscode`, `.cursor`,
 * or `.antigravity` depending on the host editor; `.agent` is also read because earlier skill docs
 * named it for Antigravity.
 */
const IDE_SIDECAR_DIRS = ['.vscode', '.cursor', '.antigravity', '.agent'] as const

/** Virtual environment directory names looked for next to (and above) the notebook. */
export const LOCAL_VENV_DIRS = ['.venv', 'venv'] as const

const ROOT_OWNER_ID = 0

/** Linux user namespaces report this ID for every user they cannot map, so it identifies no owner. */
const UNMAPPED_OWNER_ID = 65534

/** Where a resolved Python came from, in precedence order. */
export type ProjectPythonSource = 'explicit' | 'env' | 'ide' | 'venv' | 'default'

export interface IdePythonEnvironment {
  /** Python spec to run with: the recorded interpreter when it exists, otherwise the recorded venv root. */
  pythonPath: string
  /** Sidecar file the mapping was read from. */
  sidecarPath: string
  /**
   * Deepnote extension environment id. Only present in sidecars written by extension versions that
   * managed a virtual environment per project; newer versions record just the selected interpreter.
   */
  environmentId?: string
  /** Root of the extension-managed venv; present only in the same older sidecars as `environmentId`. */
  venvPath?: string
}

export interface ResolvedProjectPython {
  /** Python spec accepted by `resolvePythonExecutable` and `RuntimeConfig.pythonEnv`. */
  pythonPath: string
  source: ProjectPythonSource
  /** Set when `source` is `'ide'`. */
  ide?: IdePythonEnvironment
  /** Set when `source` is `'venv'`: the virtual environment directory that was picked. */
  venvPath?: string
  /** Non-fatal problems found on the way (e.g. a stale sidecar entry). */
  warnings: string[]
  /** Guidance to show when execution fails and the interpreter was only a system default. */
  hint?: string
}

export interface ResolveProjectPythonOptions {
  /** Explicit interpreter from `--python` / `pythonPath`. Always wins. */
  explicit?: string
  /** `project.id` of the `.deepnote` file, used to look up the IDE sidecar mapping. */
  projectId?: string
  /**
   * Directories to search for an IDE sidecar and a local venv, each walked up to the filesystem root
   * (on Windows, a drive root is searched only when it is listed here itself).
   * Usually the `.deepnote` file's directory, plus the working directory or `DEEPNOTE_WORKSPACE`.
   */
  searchDirs?: string[]
  /** Environment to read `DEEPNOTE_PYTHON` from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>
  /**
   * Whether to consider a `.venv` / `venv` found from `searchDirs` upward that has deepnote-toolkit
   * installed. Defaults to true.
   */
  localVenv?: boolean
  /** Probe used to check a candidate venv for deepnote-toolkit. Defaults to importing it. */
  hasToolkit?: (pythonPath: string) => Promise<boolean>
  /**
   * Called when nothing else matched. Defaults to `detectDefaultPython`.
   * Return `undefined` to signal "no opinion" (callers that have their own default).
   */
  fallback?: () => string | undefined
}

interface SidecarEntry {
  environmentId?: unknown
  venvPath?: unknown
  pythonInterpreter?: unknown
}

interface SidecarFile {
  ownerId: number
  mappings?: Record<string, SidecarEntry>
}

/** Every sidecar location the resolver reads, for user-facing messages. */
const IDE_SIDECAR_LOCATIONS = IDE_SIDECAR_DIRS.map(dir => `${dir}/deepnote.json`).join(', ')

export const BARE_PYTHON_HINT =
  'No interpreter selected in the Deepnote extension, no DEEPNOTE_PYTHON, and no project .venv or venv with ' +
  'deepnote-toolkit was found, so the system Python was used. If deepnote-toolkit is not installed there, either ' +
  'select an interpreter for the notebook in the Deepnote extension ' +
  `(it records it in one of ${IDE_SIDECAR_LOCATIONS}), set ${DEEPNOTE_PYTHON_ENV_VAR}, ` +
  'create a .venv (or venv) with deepnote-toolkit next to the notebook, or pass a venv explicitly (--python / pythonPath).'

/**
 * Resolves which Python a project should run with. Precedence:
 *
 * 1. `explicit` (`--python` / `pythonPath`)
 * 2. `DEEPNOTE_PYTHON` env var
 * 3. The interpreter the Deepnote editor extension selected for the notebook, from its sidecar
 *    (`.vscode/deepnote.json` etc.) matched by `projectId`
 * 4. A `.venv` / `venv` found from `searchDirs` upward that has deepnote-toolkit installed
 * 5. `fallback()` (system Python by default)
 *
 * Steps 3 and 4 use only sidecars and venvs that belong to the current user, root, or the owner of
 * one of `searchDirs`; any other match is skipped with a warning.
 *
 * The returned `pythonPath` is a spec, not yet passed through `resolvePythonExecutable`, so
 * callers keep their existing error handling for bad paths.
 */
export async function resolveProjectPython(options: ResolveProjectPythonOptions = {}): Promise<ResolvedProjectPython> {
  const {
    explicit,
    projectId,
    searchDirs = [],
    env = process.env,
    fallback = detectDefaultPython,
    localVenv = true,
    hasToolkit = hasDeepnoteToolkit,
  } = options
  const warnings: string[] = []

  if (explicit && explicit.trim().length > 0) {
    return { pythonPath: explicit, source: 'explicit', warnings }
  }

  const fromEnv = env[DEEPNOTE_PYTHON_ENV_VAR]
  if (fromEnv && fromEnv.trim().length > 0) {
    return { pythonPath: fromEnv, source: 'env', warnings }
  }

  if (projectId && searchDirs.length > 0) {
    const ide = await findIdePythonEnvironment(projectId, searchDirs, warnings)
    if (ide) {
      return { pythonPath: ide.pythonPath, source: 'ide', ide, warnings }
    }
  }

  if (localVenv && searchDirs.length > 0) {
    const venv = await findLocalVenvPython(searchDirs, warnings, hasToolkit)
    if (venv) {
      return { pythonPath: venv.pythonPath, source: 'venv', venvPath: venv.venvPath, warnings }
    }
  }

  const pythonPath = fallback() ?? ''
  const hint = pythonPath === '' || isBareSystemPython(pythonPath) ? BARE_PYTHON_HINT : undefined
  return { pythonPath, source: 'default', warnings, hint }
}

/**
 * Finds the interpreter the Deepnote extension recorded for `projectId` by searching for sidecar
 * files from each of `searchDirs` upward. Returns null when no usable mapping exists; mappings that
 * are stale (interpreter gone) or whose file or its folder fails the ownership rule of
 * `resolveProjectPython` are reported through `warnings` and skipped.
 *
 * Two sidecar shapes are supported (see `test-fixtures/ide-sidecar/`): the current one records
 * `pythonInterpreter` only; older extension versions also recorded `environmentId` and `venvPath`
 * for the venv they managed, and `venvPath` still serves as a fallback when no interpreter is recorded.
 */
export async function findIdePythonEnvironment(
  projectId: string,
  searchDirs: string[],
  warnings: string[] = []
): Promise<IdePythonEnvironment | null> {
  const allowedOwnerIds = await getAllowedOwnerIds(searchDirs)

  for (const sidecarPath of candidateSidecarPaths(searchDirs)) {
    const sidecar = await readSidecar(sidecarPath)
    if (!sidecar) continue

    const entry = sidecar.mappings?.[projectId]
    if (!entry || typeof entry !== 'object') continue

    // The file's owner is the target's when the file is a link, so the folder's owner has to be allowed too.
    const folderStat = await lstat(dirname(sidecarPath)).catch(() => null)
    if (!folderStat || !allowedOwnerIds.has(folderStat.uid) || !allowedOwnerIds.has(sidecar.ownerId)) {
      warnings.push(
        `Ignoring the interpreter recorded in ${sidecarPath} for project ${projectId}: ` +
          'the file or its folder belongs to another user. ' +
          `To use it anyway, pass the interpreter with --python / pythonPath or set ${DEEPNOTE_PYTHON_ENV_VAR}.`
      )
      continue
    }

    const environmentId = nonEmptyString(entry.environmentId)
    const venvPath = nonEmptyString(entry.venvPath)
    const interpreter = nonEmptyString(entry.pythonInterpreter)
    const found = (pythonPath: string): IdePythonEnvironment => ({
      pythonPath,
      sidecarPath,
      ...(environmentId ? { environmentId } : {}),
      ...(venvPath ? { venvPath } : {}),
    })

    if (interpreter && (await isFile(interpreter))) {
      return found(interpreter)
    }

    if (venvPath) {
      try {
        return found(await resolvePythonExecutable(venvPath))
      } catch {
        // fall through to the warning below
      }
    }

    warnings.push(
      `Ignoring the interpreter recorded in ${sidecarPath} for project ${projectId}: ` +
        `no Python found at ${interpreter || venvPath || '(no path recorded)'}. ` +
        'Re-select an interpreter for the notebook in the Deepnote extension to refresh it.'
    )
  }

  return null
}

/**
 * Finds a virtual environment (`.venv` or `venv`) from each of `searchDirs` upward whose interpreter
 * can import deepnote-toolkit. A venv without the toolkit is skipped with a warning, so an unrelated
 * project venv never shadows a system Python that does have it. A venv that fails the ownership rule
 * of `resolveProjectPython` is skipped with a warning too, without running its interpreter.
 */
export async function findLocalVenvPython(
  searchDirs: string[],
  warnings: string[] = [],
  hasToolkit: (pythonPath: string) => Promise<boolean> = hasDeepnoteToolkit
): Promise<{ pythonPath: string; venvPath: string } | null> {
  const allowedOwnerIds = await getAllowedOwnerIds(searchDirs)

  for (const dir of directoriesUpward(searchDirs)) {
    for (const venvDir of LOCAL_VENV_DIRS) {
      const venvPath = join(dir, venvDir)
      if (!(await isFile(join(venvPath, 'pyvenv.cfg')))) {
        continue
      }

      const venvStat = await lstat(venvPath).catch(() => null)
      if (!venvStat) {
        continue
      }
      if (!allowedOwnerIds.has(venvStat.uid)) {
        warnings.push(
          `Ignoring the virtual environment at ${venvPath}: it belongs to another user. ` +
            `To use it anyway, pass the interpreter with --python / pythonPath or set ${DEEPNOTE_PYTHON_ENV_VAR}.`
        )
        continue
      }

      let pythonPath: string
      try {
        pythonPath = await resolvePythonExecutable(venvPath)
      } catch {
        continue
      }

      if (await hasToolkit(pythonPath)) {
        return { pythonPath, venvPath }
      }
      warnings.push(
        `Ignoring the virtual environment at ${venvPath}: deepnote-toolkit is not installed there. ` +
          'Install it with pip install "deepnote-toolkit[server]" to run notebooks in that environment.'
      )
    }
  }

  return null
}

/** True when `pythonPath` can import deepnote_toolkit. */
export async function hasDeepnoteToolkit(pythonPath: string): Promise<boolean> {
  try {
    await execFileAsync(pythonPath, ['-c', 'import deepnote_toolkit'], { timeout: 20_000 })
    return true
  } catch {
    return false
  }
}

async function getAllowedOwnerIds(startDirs: string[]): Promise<Set<number>> {
  const ownerIds = new Set([ROOT_OWNER_ID])

  const currentUserId = process.getuid?.()
  if (currentUserId !== undefined) {
    ownerIds.add(currentUserId)
  }

  // A project mounted into a container often belongs to a different user than the one running.
  for (const dir of startDirs) {
    const dirStat = await stat(resolve(dir)).catch(() => null)
    if (dirStat && dirStat.uid !== UNMAPPED_OWNER_ID) {
      ownerIds.add(dirStat.uid)
    }
  }

  return ownerIds
}

function candidateSidecarPaths(searchDirs: string[]): string[] {
  const candidates: string[] = []
  for (const dir of directoriesUpward(searchDirs)) {
    for (const settingsDir of IDE_SIDECAR_DIRS) {
      candidates.push(join(dir, settingsDir, IDE_SIDECAR_FILENAME))
    }
  }
  return candidates
}

function directoriesUpward(searchDirs: string[]): string[] {
  const dirs = new Set<string>()

  for (const start of searchDirs) {
    let dir = resolve(start)
    while (true) {
      dirs.add(dir)
      const parent = dirname(dir)
      if (parent === dir) break
      // Node reports no real owner on Windows, where any user can create folders in a drive root.
      if (process.platform === 'win32' && dirname(parent) === parent) {
        break
      }
      dir = parent
    }
  }

  return [...dirs]
}

async function readSidecar(sidecarPath: string): Promise<SidecarFile | null> {
  try {
    const { raw, ownerId } = await readFileWithOwner(sidecarPath)
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const mappings = Reflect.get(parsed, 'mappings')
    if (typeof mappings !== 'object' || mappings === null) return null
    return { ownerId, mappings: mappings as Record<string, SidecarEntry> }
  } catch {
    return null
  }
}

/** Uses one handle so that the contents and the owner come from the same file. */
async function readFileWithOwner(filePath: string): Promise<{ raw: string; ownerId: number }> {
  const handle = await open(filePath)
  try {
    const { uid } = await handle.stat()
    return { raw: await handle.readFile('utf-8'), ownerId: uid }
  } finally {
    await handle.close()
  }
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

async function isFile(filePath: string): Promise<boolean> {
  const fileStat = await stat(filePath).catch(() => null)
  return fileStat?.isFile() ?? false
}
