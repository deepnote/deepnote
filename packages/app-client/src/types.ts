import type * as z from 'zod/mini'

import type {
  DeepnoteAppDataSchema,
  DeepnoteCreateRunResponseSchema,
  DeepnoteDataframeColumnSchema,
  DeepnoteDataframePageSchema,
  DeepnoteErrorResponseSchema,
  DeepnoteInputSchema,
  DeepnoteNotebookResponseSchema,
  DeepnoteRunResponseSchema,
  DeepnoteRunSchema,
  DeepnoteSnapshotBlockSchema,
} from './schemas'

// The schemas keep undeclared fields at runtime; the public types list only the declared ones.
type Declared<T> = T extends readonly (infer Item)[]
  ? Declared<Item>[]
  : T extends object
    ? keyof { [K in keyof T as string extends K ? never : K]: 0 } extends never
      ? T
      : { [K in keyof T as string extends K ? never : number extends K ? never : K]: Declared<T[K]> }
    : T

export type DeepnoteInputValue = string | boolean | string[]
type DeepnoteRunPhase = 'executing' | 'storing-result'

export interface DeepnoteAuth {
  token: string
  apiOrigin: string
  expiresAtMs: number
  projectId: string | null
  // The data app's own notebook, which `notebook()` connects to when the page names none.
  notebookId: string | null
}

export type DeepnoteInput = Declared<z.output<typeof DeepnoteInputSchema>>

export type DeepnoteSnapshotBlock = Declared<z.output<typeof DeepnoteSnapshotBlockSchema>>

export type DeepnoteRun = Declared<z.output<typeof DeepnoteRunSchema>>

export interface DeepnoteRunOptions {
  onProgress: (run: DeepnoteRun, phase: DeepnoteRunPhase) => void
  timeoutMs: number
}

export type DeepnoteAppData = Declared<z.output<typeof DeepnoteAppDataSchema>>

export interface DeepnoteRunResult {
  run: DeepnoteRun
  result: (schema?: string) => Record<string, unknown> | null
}

export interface DeepnoteNotebook {
  inputs: () => Promise<DeepnoteInput[]>
  appData: () => Promise<DeepnoteAppData>
  run: (inputs: Record<string, DeepnoteInputValue>, options?: Partial<DeepnoteRunOptions>) => Promise<DeepnoteRunResult>
}

export type DeepnoteDataframeColumn = Declared<z.output<typeof DeepnoteDataframeColumnSchema>>

export type DeepnoteDataframePage = Declared<z.output<typeof DeepnoteDataframePageSchema>>

export interface DeepnoteDataframePageOptions {
  pageIndex: number
  pageSize: number
}

export interface DeepnoteClient {
  notebook: (notebookId?: string) => DeepnoteNotebook
  dataframe: (name: string, options?: Partial<DeepnoteDataframePageOptions>) => Promise<DeepnoteDataframePage>
}

export interface DeepnoteConnectOptions {
  onAuthExpired: () => void
}

/** The body of `GET /v2/notebooks/{notebookId}`. */
export type DeepnoteNotebookResponse = Declared<z.output<typeof DeepnoteNotebookResponseSchema>>

/** The request body of `POST /v2/runs`. */
export interface DeepnoteCreateRunRequest {
  notebookId: string
  inputs: Record<string, DeepnoteInputValue>
  detachedRunStorageMode: 'readonly'
}

/** The response body of `POST /v2/runs`. */
export type DeepnoteCreateRunResponse = z.output<typeof DeepnoteCreateRunResponseSchema>

/** The body of `GET /v2/runs/{runId}`. */
export type DeepnoteRunResponse = Declared<z.output<typeof DeepnoteRunResponseSchema>>

/** The body of any non-2xx answer from the `/v2` API. */
export type DeepnoteErrorResponse = z.output<typeof DeepnoteErrorResponseSchema>
