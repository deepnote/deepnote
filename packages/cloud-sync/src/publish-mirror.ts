import fs from 'node:fs/promises'
import path from 'node:path'
import { PROJECT_STATIC_ROOT, type ProjectFileEntry, type UploadedFile } from '@deepnote/cloud'
import { isErrnoENOENT } from './fs-errors'
import type { OptionHint } from './option-hint'
import {
  assertNoSymbolicLinkAncestors,
  baselineDiverged,
  findSyncManifestRoot,
  hasSyncManifest,
  loadSyncManifest,
  type ManifestProjectRecord,
  SYNC_MANIFEST_FILENAME,
  type SyncManifest,
  saveSyncManifest,
  sha256,
} from './sync-manifest'
import { isSafeRelativeFilePath, projectFilesDir } from './sync-paths'

/** Sync workspace state updated alongside a publish. */
export interface PublishMirror {
  rootDir: string
  filesDirAbsolute: string
  /** Root-relative POSIX mirror path. */
  filesDir: string
  manifest: SyncManifest
  record: ManifestProjectRecord
}

/** A sync folder to update, `false` to never update a mirror, or `undefined` to discover one. */
export type SyncRootOption = string | false | undefined

/**
 * Why the sync folder cannot be updated.
 * - `sync-root-unusable`: the folder exists but cannot be used (an invalid or symlinked manifest, an unreadable
 *   or symlinked tracked directory). Publishing with `syncRoot: false` skips the sync folder.
 * - `project-not-in-sync-root`: an explicit `syncRoot` does not track the project, or tracks it in a directory
 *   that does not exist. Syncing the workspace first, or publishing with `syncRoot: false`, resolves it.
 */
export type PublishErrorCode = 'sync-root-unusable' | 'project-not-in-sync-root'

export const PUBLISH_ERROR_HINTS = {
  'sync-root-unusable': { option: 'syncRoot', value: false },
  'project-not-in-sync-root': { option: 'syncRoot', value: false },
} as const satisfies Record<PublishErrorCode, OptionHint>

/** The option change that resolves publish error code `C`. */
export type PublishErrorHint<C extends PublishErrorCode = PublishErrorCode> = (typeof PUBLISH_ERROR_HINTS)[C]

/**
 * An unusable sync folder, or a publish directory that overlaps the project's app mirror. `publishApp` rethrows
 * one raised while resolving the folder as `PublishError` with reason `invalid-input` and the same `code` (none
 * for an overlap), and reports one raised while updating it in a `mirror-incomplete` event.
 */
export class PublishMirrorError extends Error {
  constructor(
    message: string,
    readonly code?: PublishErrorCode
  ) {
    super(message)
  }
}

function contains(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

/**
 * Compared case-insensitively because a case variant of the mirror can be the same directory (macOS, Windows).
 * On a case-sensitive filesystem a distinct case variant is refused as well.
 */
function overlaps(mirrorDir: string, publishPath: string): boolean {
  const mirror = mirrorDir.toLowerCase()
  const publish = publishPath.toLowerCase()
  return contains(mirror, publish) || contains(publish, mirror)
}

async function directoryExists(absolutePath: string): Promise<boolean> {
  try {
    return (await fs.stat(absolutePath)).isDirectory()
  } catch (error) {
    if (isErrnoENOENT(error)) {
      return false
    }
    throw error
  }
}

interface ResolvePublishMirrorArgs {
  syncRoot: SyncRootOption
  publishDir: string
  projectId: string
  /** Called with the absolute project directory and workspace root when a discovered workspace lacks that directory. */
  onMirrorSkipped?: (projectDir: string, rootDir: string) => void
  /** Skip refusing a `publishDir` that overlaps the app mirror, for a caller that writes back only one file. */
  allowMirrorOverlap?: boolean
}

export async function resolvePublishMirror(args: ResolvePublishMirrorArgs): Promise<PublishMirror | undefined> {
  if (args.syncRoot === false) {
    return undefined
  }
  try {
    return await locateMirror(args)
  } catch (error) {
    if (error instanceof PublishMirrorError) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)
    throw new PublishMirrorError(message, 'sync-root-unusable')
  }
}

async function locateMirror(args: ResolvePublishMirrorArgs): Promise<PublishMirror | undefined> {
  const { syncRoot, publishDir, projectId, onMirrorSkipped, allowMirrorOverlap } = args
  const explicitRoot = typeof syncRoot === 'string' ? path.resolve(syncRoot) : undefined
  if (explicitRoot !== undefined && !(await hasSyncManifest(explicitRoot))) {
    throw new PublishMirrorError(`No ${SYNC_MANIFEST_FILENAME} found in ${explicitRoot}.`)
  }
  const rootDir =
    explicitRoot ??
    (await findSyncManifestRoot(path.resolve(publishDir))) ??
    (await findSyncManifestRoot(await fs.realpath(publishDir)))
  if (rootDir === undefined) {
    return undefined
  }

  const manifest = await loadSyncManifest(rootDir)
  const record = manifest.projects[projectId]
  if (!record) {
    if (explicitRoot !== undefined) {
      throw new PublishMirrorError(
        `The sync manifest at ${path.join(explicitRoot, SYNC_MANIFEST_FILENAME)} does not track project ${projectId}.`,
        'project-not-in-sync-root'
      )
    }
    return undefined
  }

  // Creating this directory would make sync interpret every notebook as locally deleted.
  const projectDirAbsolute = path.join(rootDir, ...record.dir.split('/'))
  if (!(await directoryExists(projectDirAbsolute))) {
    if (explicitRoot !== undefined) {
      throw new PublishMirrorError(
        `The sync manifest at ${path.join(explicitRoot, SYNC_MANIFEST_FILENAME)} tracks project ${projectId} ` +
          `in ${record.dir}, but that directory does not exist.`,
        'project-not-in-sync-root'
      )
    }
    onMirrorSkipped?.(projectDirAbsolute, rootDir)
    return undefined
  }

  const filesDir = projectFilesDir(record.dir)
  // Real-path the sync root and the publish dir, so a symlink to either cannot hide an overlap. The rest of the
  // mirror path is joined on, because it may not exist yet and realpath would throw on it.
  const mirrorDir = path.join(await fs.realpath(rootDir), ...filesDir.split('/'), PROJECT_STATIC_ROOT)
  if (!allowMirrorOverlap && overlaps(mirrorDir, await fs.realpath(publishDir))) {
    throw new PublishMirrorError(
      `Refusing to publish ${publishDir}: it overlaps ${mirrorDir}, the local copy of the project's app folder, ` +
        'where publishing and working-file sync replace and delete files. ' +
        `Keep the app source and its build output outside ${mirrorDir}, ` +
        'and publish the build output directory from there.'
    )
  }
  return {
    rootDir,
    filesDir,
    filesDirAbsolute: path.join(rootDir, ...filesDir.split('/')),
    manifest,
    record,
  }
}

/** Returns publish targets whose cloud metadata diverged from a comparable mirror baseline. */
export function findDivergedPublishPaths(
  mirror: PublishMirror,
  inventory: readonly ProjectFileEntry[],
  paths: readonly string[]
): string[] {
  const baselines = mirror.record.files ?? {}
  const remote = new Map(inventory.map(entry => [entry.path, entry]))
  return paths
    .filter(filePath => {
      const baseline = baselines[filePath]
      const current = remote.get(filePath)
      return baseline !== undefined && current !== undefined && baselineDiverged(baseline, current)
    })
    .sort((a, b) => a.localeCompare(b))
}

/** A path publish just wrote or pruned is no longer a sync upload awaiting retry; a stale entry
 * would make the next sync fail on (or silently redo) a replacement publish already settled. */
function clearPendingUpload(mirror: PublishMirror, filePath: string): void {
  const pending = mirror.record.pendingFileUploads
  if (!pending?.includes(filePath)) {
    return
  }
  const remaining = pending.filter(pendingPath => pendingPath !== filePath)
  if (remaining.length > 0) {
    mirror.record.pendingFileUploads = remaining
  } else {
    delete mirror.record.pendingFileUploads
  }
}

async function assertWritableMirrorPath(mirror: PublishMirror, filePath: string): Promise<void> {
  if (!isSafeRelativeFilePath(filePath)) {
    throw new PublishMirrorError(`Refusing to mirror unsafe path "${filePath}"`)
  }
  await assertNoSymbolicLinkAncestors(mirror.rootDir, `${mirror.filesDir}/${filePath}`)
}

/**
 * Writes a published file to the sync mirror and records its cloud metadata. A `sourceFile` at the mirror
 * copy's path is not rewritten, because `content` may be older than a save made while it was uploaded.
 */
export async function recordPublishedFile(
  mirror: PublishMirror,
  filePath: string,
  content: Uint8Array,
  stored: UploadedFile,
  sourceFile?: string
): Promise<void> {
  await assertWritableMirrorPath(mirror, filePath)
  const absolute = path.join(mirror.filesDirAbsolute, ...filePath.split('/'))
  if (sourceFile === undefined || path.resolve(sourceFile) !== absolute) {
    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, content)
  }
  mirror.record.files ??= {}
  mirror.record.files[filePath] = {
    size: stored.size ?? content.length,
    hash: sha256(content),
    ...(stored.updatedAt ? { updatedAt: stored.updatedAt } : {}),
  }
  clearPendingUpload(mirror, filePath)
}

/** Removes a pruned file from the sync mirror and manifest. */
export async function recordPrunedFile(mirror: PublishMirror, filePath: string): Promise<void> {
  await assertWritableMirrorPath(mirror, filePath)
  await fs.rm(path.join(mirror.filesDirAbsolute, ...filePath.split('/')), { force: true })
  if (mirror.record.files) {
    delete mirror.record.files[filePath]
  }
  clearPendingUpload(mirror, filePath)
}

export async function savePublishMirror(mirror: PublishMirror): Promise<void> {
  await saveSyncManifest(mirror.rootDir, mirror.manifest)
}
