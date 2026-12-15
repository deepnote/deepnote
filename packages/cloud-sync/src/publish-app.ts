import fs from 'node:fs/promises'
import { basename, dirname, join, posix, relative, sep } from 'node:path'
import {
  createDataAppProject,
  deleteProjectFile,
  getProjectDetail,
  MAX_BUFFERED_PROJECT_FILE_BYTES,
  PROJECT_STATIC_ROOT,
  setDataAppPublished,
  uploadProjectFile,
} from '@deepnote/cloud'
import { DEFAULT_ENV_FILE } from '@deepnote/database-integrations'
import { isErrnoENOENT, isErrnoENOTDIR } from './fs-errors'
import {
  findDivergedPublishPaths,
  PUBLISH_ERROR_HINTS,
  type PublishErrorCode,
  type PublishErrorHint,
  type PublishMirror,
  PublishMirrorError,
  recordPrunedFile,
  recordPublishedFile,
  resolvePublishMirror,
  type SyncRootOption,
  savePublishMirror,
} from './publish-mirror'
import { assertNoSymbolicLinkAncestors, SYNC_MANIFEST_FILENAME } from './sync-manifest'
import { isSafeRelativeFilePath } from './sync-paths'

export interface PublishAppOptions {
  /**
   * Local build directory; every file below it is uploaded. `.env` and `.env.*` files, and files over the
   * 100 MiB upload limit, are refused. A `dir` at, below or containing the tracked project's
   * `.files/_deepnote_static` is refused unless `syncRoot` is `false`.
   */
  dir: string
  /** The data app project to publish to. Pass exactly one of `projectId` and `create`. */
  projectId?: string
  /**
   * Create a new data app project, at the workspace root or in `folderId`, and publish to it. The project
   * is created only after the local files pass validation. A new project is not in any sync workspace, so
   * the sync mirror is not updated; an explicit `syncRoot` is refused.
   */
  create?: { name: string; folderId?: string }
  baseUrl: string
  token: string
  /** Project folder to publish into: `_deepnote_static` (the default) or a directory below it. */
  targetPath?: string
  /**
   * Remove files below `targetPath` that are no longer in `dir`. Files that block an upload are removed
   * first; the rest only when every earlier removal and upload succeeded.
   */
  prune?: boolean
  /** Overwrite files that changed in Deepnote since the sync mirror last recorded them. */
  force?: boolean
  /** Sync folder to update. `undefined` discovers it from `dir`; `false` never updates the mirror. */
  syncRoot?: SyncRootOption
  /** Receives progress. It must not throw. */
  onEvent?: (event: PublishAppEvent) => void
}

/** Progress reported through {@link PublishAppOptions.onEvent}. */
export type PublishAppEvent =
  /** `create` made a new data app project. Emitted before `publishing`. */
  | { kind: 'project-created'; projectId: string; name: string }
  /** The project loaded; nothing has been deleted or uploaded yet. */
  | { kind: 'publishing'; fileCount: number; targetPath: string; projectId: string }
  /** A project file was deleted by `prune`. `path` is the project path. */
  | { kind: 'file-removed'; path: string }
  /** A file was uploaded. `path` is relative to `dir`. */
  | { kind: 'file-uploaded'; path: string }
  /** A removal, an upload or publishing the app failed. `path` is as in {@link PublishAppResult.errors}. */
  | { kind: 'operation-failed'; operation: 'remove' | 'upload' | 'publish'; path: string; message: string }
  /** A discovered sync folder tracks the project, but its project directory does not exist. */
  | { kind: 'mirror-skipped'; projectDir: string }
  /** Files were uploaded, but the mirror could not be fully updated. Emitted before the app is published. */
  | { kind: 'mirror-incomplete'; syncRoot: string; failures: string[] }

export interface PublishAppResult {
  projectId: string
  /** Whether `create` made the project in this call. */
  created: boolean
  /** The normalized target folder. */
  targetPath: string
  /** Files found in `dir`. */
  totalFiles: number
  uploaded: number
  /** Project files removed by `prune`. */
  pruned: number
  /**
   * Failed operations. `path` is the project path for removals, the path relative to `dir` for uploads,
   * or `project settings` for publishing the app.
   */
  errors: { path: string; message: string }[]
  /** The sync root the publish was mirrored into, when one applied. */
  syncRoot?: string
  /**
   * A sync mirror applied, updating it raised no failure, and at least one file was uploaded or removed.
   * Independent of `errors`.
   */
  mirrorUpdated: boolean
  /** The published app's URL. Set only when every operation succeeded. */
  appUrl?: string
  /** The data app's notebook, which the page names when it starts runs. Set when the project has exactly one. */
  notebookId?: string
}

/**
 * `invalid-input`: a bad `targetPath`, a missing, empty or non-directory `dir`, a `.env` file, a file over
 * the upload limit, colliding paths, a `dir` that overlaps the project's app mirror, or an unusable sync
 * folder. `unreadable-directory`: `dir` or a file in it could not be read.
 * `project-unavailable`: the project could not be created or loaded.
 * `not-a-data-app`: the project is not a data app project, so it cannot be published. Nothing was uploaded.
 */
export type PublishErrorReason = 'invalid-input' | 'unreadable-directory' | 'project-unavailable' | 'not-a-data-app'

/**
 * `code` is set only with reason `invalid-input`, for a sync folder `publishApp` cannot update; see
 * {@link PublishErrorCode}. `hint` is set exactly when `code` is: the option change that resolves it.
 */
export class PublishError extends Error {
  readonly hint?: PublishErrorHint

  constructor(
    readonly reason: PublishErrorReason,
    message: string,
    readonly code?: PublishErrorCode
  ) {
    super(message)
    this.name = 'PublishError'
    if (code) {
      this.hint = PUBLISH_ERROR_HINTS[code]
    }
  }
}

/** The cloud copy of some publish targets changed since the sync mirror recorded them. `paths` is sorted. */
export class PublishDivergedError extends Error {
  constructor(
    readonly syncRoot: string,
    readonly paths: string[]
  ) {
    super(
      `${paths.length} file${paths.length === 1 ? '' : 's'} changed in Deepnote since ${syncRoot} last synced: ${paths.join(', ')}`
    )
    this.name = 'PublishDivergedError'
  }
}

interface PublishFile {
  localPath: string
  relativePath: string
  destination: string
}

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true })
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath ?? entry.path, entry.name))
}

/** `.env` and `.env.*` files: they usually hold secrets, and everything published is world-readable. */
function isEnvFile(localPath: string): boolean {
  const name = basename(localPath)
  return name === DEFAULT_ENV_FILE || name.startsWith(`${DEFAULT_ENV_FILE}.`)
}

function normalizeTargetPrefix(path: string): string | null {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const segments = normalized.split('/')
  if (
    (normalized !== PROJECT_STATIC_ROOT && !normalized.startsWith(`${PROJECT_STATIC_ROOT}/`)) ||
    segments.some(segment => segment === '' || segment === '.' || segment === '..' || segment.includes('\0'))
  ) {
    return null
  }
  return normalized
}

function preparePublishFiles(targetPrefix: string, localDir: string, files: string[]): PublishFile[] {
  const prepared = files.map(localPath => {
    const relativePath = relative(localDir, localPath).split(sep).join('/')
    const destination = `${targetPrefix}/${relativePath}`
    const canonicalDestination = posix.normalize(destination.trim()).replace(/^\/+/, '')
    return { localPath, relativePath, destination, canonicalDestination }
  })

  const destinations = new Map<string, string>()
  for (const file of prepared) {
    const existing = destinations.get(file.canonicalDestination)
    if (existing !== undefined) {
      throw new Error(
        `File path collision: "${existing}" and "${file.relativePath}" both map to "${file.canonicalDestination}"`
      )
    }
    destinations.set(file.canonicalDestination, file.relativePath)
  }

  for (const file of prepared) {
    if (file.relativePath.includes('\\') || file.canonicalDestination !== file.destination) {
      throw new Error(`Unsupported file path: "${file.relativePath}"`)
    }
  }

  return prepared
}

/** Run `worker` over `items` with at most `limit` in flight, preserving order in the result. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = next++
      if (index >= items.length) {
        return
      }
      results[index] = await worker(items[index])
    }
  })
  await Promise.all(runners)
  return results
}

const UPLOAD_LIMIT = `${MAX_BUFFERED_PROJECT_FILE_BYTES / (1024 * 1024)} MiB`

const STAT_CONCURRENCY = 4 // Aligned with the default value of UV_THREADPOOL_SIZE
const MAX_LISTED_FILES = 5

/** Replacing deletes the live copy first, and an upload over the limit is only rejected after that. */
async function assertWithinUploadLimit(dir: string, publishFiles: PublishFile[]): Promise<void> {
  const fileSizes = await mapWithConcurrency(publishFiles, STAT_CONCURRENCY, async ({ localPath, relativePath }) => {
    try {
      const { size } = await fs.stat(localPath)
      return { relativePath, size }
    } catch (error) {
      throw new PublishError('unreadable-directory', `Could not read ${dir}: ${errorMessage(error)}`)
    }
  })
  const oversized = fileSizes
    .filter(file => file.size > MAX_BUFFERED_PROJECT_FILE_BYTES)
    .map(file => file.relativePath)
    .sort()
  if (oversized.length > 0) {
    // The ", and N more" tail takes the last slot, so a truncated list names one file fewer.
    const listed = oversized.length > MAX_LISTED_FILES ? oversized.slice(0, MAX_LISTED_FILES - 1) : oversized
    const names = listed.map(file => `"${file}"`).join(', ')
    const remaining = oversized.length - listed.length
    const more = remaining > 0 ? `, and ${remaining} more` : ''
    throw new PublishError(
      'invalid-input',
      `Refusing to publish files over the ${UPLOAD_LIMIT} upload limit: ${names}${more}. Remove them from ${dir}.`
    )
  }
}

function appUrlWithPath(canonicalUrl: string, targetPrefix: string): string {
  const base = new URL(canonicalUrl)
  const origin = base.origin
  if (!base.pathname.endsWith('/')) {
    base.pathname += '/'
  }
  if (targetPrefix === PROJECT_STATIC_ROOT) {
    return base.toString()
  }
  const suffix = targetPrefix
    .slice(PROJECT_STATIC_ROOT.length + 1)
    .split('/')
    .map(encodeURIComponent)
    .join('/')
  base.pathname += `${suffix}/`
  if (base.origin !== origin) {
    throw new Error('App URL changed origin')
  }
  return base.toString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Validates the local side of a publish, before any remote work starts. */
async function prepareLocalFiles(
  dir: string,
  targetPath: string
): Promise<{ targetPrefix: string; publishFiles: PublishFile[] }> {
  const targetPrefix = normalizeTargetPrefix(targetPath)
  if (!targetPrefix) {
    throw new PublishError('invalid-input', `Target path must be ${PROJECT_STATIC_ROOT} or a directory below it`)
  }

  let stat: Awaited<ReturnType<typeof fs.stat>>
  try {
    stat = await fs.stat(dir)
  } catch {
    throw new PublishError('invalid-input', `Directory not found: ${dir}`)
  }
  if (!stat.isDirectory()) {
    throw new PublishError('invalid-input', `Not a directory: ${dir}`)
  }

  let files: string[]
  try {
    files = await collectFiles(dir)
  } catch (error) {
    throw new PublishError('unreadable-directory', `Could not read ${dir}: ${errorMessage(error)}`)
  }
  if (files.length === 0) {
    throw new PublishError('invalid-input', `No files found in ${dir}`)
  }

  // Everything under the published directory becomes readable at the site URL, so a `.env` file
  // would expose its secrets (possibly the very token used to publish). Refuse before any remote work.
  const envFiles = files.filter(isEnvFile).map(localPath => relative(dir, localPath).split(sep).join('/'))
  if (envFiles.length > 0) {
    throw new PublishError(
      'invalid-input',
      `Refusing to publish ${envFiles.map(file => `"${file}"`).join(', ')}: environment files may contain secrets ` +
        `and every published file is readable by anyone who can view the site. ` +
        `Remove them from ${dir} or publish a clean build output directory.`
    )
  }

  let publishFiles: PublishFile[]
  try {
    publishFiles = preparePublishFiles(targetPrefix, dir, files)
  } catch (error) {
    throw new PublishError('invalid-input', errorMessage(error))
  }
  await assertWithinUploadLimit(dir, publishFiles)
  return { targetPrefix, publishFiles }
}

/**
 * Uploads every file below `options.dir` into a data app project's app folder, then publishes the app
 * so people with access to the project can open it, and records the result in the sync mirror when one
 * applies.
 *
 * Progress is reported through `options.onEvent`. Failures of individual files do not throw; they are
 * returned in `result.errors`, and the app is only published when there are none.
 *
 * @throws {PublishError} invalid input, an unreadable directory, a project that cannot be loaded, or a
 * project that is not a data app.
 * @throws {PublishDivergedError} unless `options.force`, before any file is deleted or uploaded.
 */
export async function publishApp(options: PublishAppOptions): Promise<PublishAppResult> {
  const { dir, baseUrl, token, onEvent, create } = options
  if ((options.projectId === undefined) === (create === undefined)) {
    throw new PublishError('invalid-input', 'Pass either a project ID or a name for a new data app project, not both.')
  }
  if (create !== undefined && !create.name.trim()) {
    throw new PublishError('invalid-input', 'A new data app project needs a name.')
  }
  if (create !== undefined && typeof options.syncRoot === 'string') {
    throw new PublishError(
      'invalid-input',
      'A new data app project is not in any sync workspace, so it cannot be published with a sync root.'
    )
  }
  const { targetPrefix, publishFiles } = await prepareLocalFiles(dir, options.targetPath ?? PROJECT_STATIC_ROOT)

  // Invalid local configuration must fail before remote work starts.
  let mirror: PublishMirror | undefined
  if (options.projectId !== undefined) {
    try {
      mirror = await resolvePublishMirror({
        syncRoot: options.syncRoot,
        publishDir: dir,
        projectId: options.projectId,
        onMirrorSkipped: projectDir => onEvent?.({ kind: 'mirror-skipped', projectDir }),
      })
    } catch (error) {
      if (error instanceof PublishMirrorError) {
        throw new PublishError('invalid-input', error.message, error.code)
      }
      throw error
    }
  }

  let projectId: string
  if (create !== undefined) {
    try {
      const created = await createDataAppProject(baseUrl, token, create)
      projectId = created.id
      onEvent?.({ kind: 'project-created', projectId, name: created.name })
    } catch (error) {
      throw new PublishError(
        'project-unavailable',
        `Could not create data app project "${create.name}": ${errorMessage(error)}`
      )
    }
  } else {
    projectId = options.projectId as string
  }

  const mirrorFailures: string[] = []
  // Mirror failures remain warnings because the remote publish already succeeded.
  const updateMirror = async (label: string, action: (mirror: PublishMirror) => Promise<void>) => {
    if (!mirror) {
      return
    }
    try {
      await action(mirror)
    } catch (error) {
      mirrorFailures.push(`${label} — ${errorMessage(error)}`)
    }
  }

  let project: Awaited<ReturnType<typeof getProjectDetail>>
  try {
    project = await getProjectDetail(baseUrl, token, projectId)
  } catch (error) {
    throw new PublishError('project-unavailable', `Could not load project ${projectId}: ${errorMessage(error)}`)
  }
  const { files: projectFiles, dataApp } = project
  if (dataApp === undefined) {
    // A server problem, not a wrong project: retrying with another project won't help.
    throw new PublishError(
      'project-unavailable',
      `Deepnote did not report data app settings for project ${projectId}. The server may not support publishing data apps yet.`
    )
  }
  if (dataApp === null) {
    throw new PublishError(
      'not-a-data-app',
      `Project ${projectId} is not a data app project, so it cannot be published. Create a data app in Deepnote ` +
        '(Create new → New data app) and publish to that project instead.'
    )
  }
  // The notebook the page runs. Pages name it when they start runs, and it only exists once the project does.
  const notebookId = project.notebooks?.length === 1 ? project.notebooks[0]?.id : undefined

  onEvent?.({ kind: 'publishing', fileCount: publishFiles.length, targetPath: targetPrefix, projectId })

  let uploaded = 0
  let pruned = 0
  const errors: PublishAppResult['errors'] = []
  const publishedPaths = new Set(publishFiles.map(file => file.destination))
  const stalePaths = options.prune
    ? projectFiles
        .map(file => file.path)
        .filter(path => (path === targetPrefix || path.startsWith(`${targetPrefix}/`)) && !publishedPaths.has(path))
    : []
  const blockingPaths = stalePaths.filter(path => publishFiles.some(file => file.destination.startsWith(`${path}/`)))

  // Avoid overwriting cloud content absent from the mirror.
  if (mirror && !options.force) {
    const diverged = findDivergedPublishPaths(mirror, projectFiles, [...publishedPaths, ...stalePaths])
    if (diverged.length > 0) {
      throw new PublishDivergedError(mirror.rootDir, diverged)
    }
  }

  const removeFile = async (path: string) => {
    try {
      await deleteProjectFile(baseUrl, token, projectId, path)
    } catch (error) {
      const message = errorMessage(error)
      errors.push({ path, message })
      onEvent?.({ kind: 'operation-failed', operation: 'remove', path, message })
      return
    }
    pruned++
    await updateMirror(path, mirror => recordPrunedFile(mirror, path))
    onEvent?.({ kind: 'file-removed', path })
  }

  for (const path of blockingPaths) {
    await removeFile(path)
  }

  for (const { localPath, relativePath, destination } of publishFiles) {
    try {
      // The size is checked again because the file may have grown since the preflight. The upload
      // overwrites in place, so a failed replacement leaves the live file as it was.
      const content = await fs.readFile(localPath)
      if (content.byteLength > MAX_BUFFERED_PROJECT_FILE_BYTES) {
        throw new Error(`File "${relativePath}" exceeds the ${UPLOAD_LIMIT} upload limit.`)
      }
      const stored = await uploadProjectFile(baseUrl, token, projectId, destination, content, { overwrite: true })
      if (stored.path !== destination) {
        await deleteProjectFile(baseUrl, token, projectId, stored.path).catch(() => undefined)
        throw new Error(`Deepnote stored the file at "${stored.path}" instead of "${destination}"`)
      }
      uploaded++
      await updateMirror(relativePath, mirror => recordPublishedFile(mirror, destination, content, stored))
    } catch (error) {
      const message = errorMessage(error)
      errors.push({ path: relativePath, message })
      onEvent?.({ kind: 'operation-failed', operation: 'upload', path: relativePath, message })
      continue
    }
    // Outside the try so a throwing listener is not recorded as a failed upload.
    onEvent?.({ kind: 'file-uploaded', path: relativePath })
  }

  if (errors.length === 0 && options.prune) {
    for (const path of stalePaths.filter(path => !blockingPaths.includes(path))) {
      await removeFile(path)
    }
  }

  // The manifest must reflect partial publishes.
  if (mirror && (uploaded > 0 || pruned > 0)) {
    await updateMirror(SYNC_MANIFEST_FILENAME, savePublishMirror)
  }
  if (mirror && mirrorFailures.length > 0) {
    onEvent?.({ kind: 'mirror-incomplete', syncRoot: mirror.rootDir, failures: mirrorFailures })
  }

  let appUrl: string | undefined
  if (errors.length === 0) {
    try {
      const settings = await setDataAppPublished(baseUrl, token, projectId, true)
      appUrl = appUrlWithPath(settings.url, targetPrefix)
    } catch (error) {
      const message = errorMessage(error)
      errors.push({ path: 'project settings', message })
      onEvent?.({ kind: 'operation-failed', operation: 'publish', path: 'project settings', message })
    }
  }

  return {
    projectId,
    created: create !== undefined,
    targetPath: targetPrefix,
    totalFiles: publishFiles.length,
    uploaded,
    pruned,
    errors,
    syncRoot: mirror?.rootDir,
    mirrorUpdated: mirror !== undefined && mirrorFailures.length === 0 && (uploaded > 0 || pruned > 0),
    appUrl,
    notebookId,
  }
}

export interface UploadWorkingFileOptions {
  /** Local file to upload. */
  file: string
  /** Canonical project path to store it at, e.g. from `normalizeStreamlitEntrypoint`. */
  path: string
  projectId: string
  baseUrl: string
  token: string
  /** Overwrite the file even if it changed in Deepnote since the sync mirror last recorded it. */
  force?: boolean
}

export interface UploadWorkingFileResult {
  /** Set when the upload succeeded but the sync mirror could not be updated. */
  mirrorError?: string
}

/**
 * Replaces one project file in place with a local file, which keeps anything registered against the path,
 * such as a Streamlit app. When a sync folder at or above `file` tracks the project, the upload is recorded
 * in it and the bytes are written to the project's `.files` copy there.
 *
 * @throws {PublishError} `invalid-input`: an unsafe `path`, a `file` that is missing, below a non-directory or
 * not a regular file, a file over the upload limit, an unusable sync folder, a sync folder that tracks the project
 * in a missing directory, or a `file` inside the sync folder reached through a symbolic link.
 * @throws {PublishDivergedError} unless `options.force`, before the upload.
 * @throws {ApiError} the project could not be loaded or the upload failed.
 * @throws {Error} `file` could not be inspected or read (permission denied, I/O failure), or Deepnote stored the
 * file at another path; that copy is removed.
 */
export async function uploadWorkingFile(options: UploadWorkingFileOptions): Promise<UploadWorkingFileResult> {
  const { file, path, projectId, baseUrl, token } = options
  if (!isSafeRelativeFilePath(path) || path !== path.trim()) {
    throw new PublishError('invalid-input', `Not a valid project file path: "${path}"`)
  }
  const stat = await fs.stat(file).catch(error => {
    if (isErrnoENOENT(error)) {
      throw new PublishError('invalid-input', `File not found: ${file}`)
    }
    if (isErrnoENOTDIR(error)) {
      throw new PublishError('invalid-input', `Could not read ${file}: ${errorMessage(error)}`)
    }
    throw error
  })
  if (!stat.isFile()) {
    throw new PublishError('invalid-input', `Not a file: ${file}`)
  }
  if (stat.size > MAX_BUFFERED_PROJECT_FILE_BYTES) {
    throw new PublishError('invalid-input', `File "${path}" exceeds the ${UPLOAD_LIMIT} upload limit.`)
  }
  const bytes = await fs.readFile(file)

  let mirror: PublishMirror | undefined
  try {
    mirror = await resolvePublishMirror({
      syncRoot: undefined,
      publishDir: dirname(file),
      projectId,
      allowMirrorOverlap: true,
      onMirrorSkipped: (projectDir, rootDir) => {
        throw new PublishMirrorError(
          `The sync folder ${rootDir} tracks project ${projectId} in ${projectDir}, but that directory does not ` +
            'exist. Sync that folder to restore it.'
        )
      },
    })
  } catch (error) {
    if (error instanceof PublishMirrorError) {
      throw new PublishError('invalid-input', error.message)
    }
    throw error
  }
  if (mirror) {
    const { rootDir } = mirror
    await assertNoSymbolicLinkAncestors(rootDir, relative(rootDir, file).split(sep).join('/')).catch(error => {
      throw new PublishError(
        'invalid-input',
        `${file} goes through a symbolic link inside the sync folder ${rootDir} (${errorMessage(error)}). ` +
          'Use the path the link points to.'
      )
    })
  }

  if (mirror && !options.force) {
    const { files } = await getProjectDetail(baseUrl, token, projectId)
    const diverged = findDivergedPublishPaths(mirror, files, [path])
    if (diverged.length > 0) {
      throw new PublishDivergedError(mirror.rootDir, diverged)
    }
  }

  const stored = await uploadProjectFile(baseUrl, token, projectId, path, bytes, { overwrite: true })
  if (stored.path !== path) {
    await deleteProjectFile(baseUrl, token, projectId, stored.path).catch(() => undefined)
    throw new Error(`Deepnote stored the file at "${stored.path}" instead of "${path}"`)
  }

  // The upload already succeeded, so a mirror failure is reported, not thrown.
  if (mirror) {
    try {
      await recordPublishedFile(mirror, path, bytes, stored, file)
      await savePublishMirror(mirror)
    } catch (error) {
      return { mirrorError: errorMessage(error) }
    }
  }
  return {}
}
