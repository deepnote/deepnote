import * as z from 'zod/mini'

export const DeepnoteInputSchema = z.looseObject({
  blockId: z.string(),
  name: z.string(),
  type: z.string(),
  value: z.optional(z.unknown()),
  label: z.optional(z.string()),
  min: z.optional(z.number()),
  max: z.optional(z.number()),
  step: z.optional(z.number()),
  options: z.optional(z.array(z.string())),
  multiple: z.optional(z.boolean()),
})

export const DeepnoteSnapshotBlockSchema = z.looseObject({
  id: z.string(),
  type: z.string(),
  outputs: z.array(z.unknown()),
  metadata: z.record(z.string(), z.unknown()),
})

export const DeepnoteRunSchema = z.looseObject({
  runId: z.string(),
  notebookId: z.string(),
  status: z.string(),
  // A status this client doesn't know reads as none, so a new one can't fail runs on pages already loaded.
  snapshotStatus: z.catch(z.optional(z.enum(['pending', 'available', 'unavailable'])), undefined),
  snapshotBlocks: z.optional(z.nullable(z.array(DeepnoteSnapshotBlockSchema))),
  error: z.optional(z.nullable(z.string())),
  createdAt: z.string(),
  completedAt: z.optional(z.nullable(z.string())),
})

/** The body of `GET /v2/notebooks/{notebookId}/app-data`. */
export const DeepnoteAppDataSchema = z.looseObject({
  appData: z.record(z.string(), z.unknown()),
  agentBlockSummary: z.nullable(z.string()),
  runCreatedAt: z.string(),
})

export const DeepnoteDataframeColumnSchema = z.looseObject({
  name: z.string(),
  type: z.string(),
  timezone: z.nullable(z.string()),
})

/** The body of `GET /v2/projects/{projectId}/dataframes/{name}`. */
export const DeepnoteDataframePageSchema = z.looseObject({
  referenceId: z.string(),
  rowCount: z.number(),
  columnCount: z.number(),
  pageIndex: z.number(),
  pageSize: z.number(),
  pageCount: z.number(),
  columns: z.array(DeepnoteDataframeColumnSchema),
  rows: z.array(z.array(z.unknown())),
})

/** The body of `GET /v2/notebooks/{notebookId}`. */
export const DeepnoteNotebookResponseSchema = z.object({
  notebook: z.object({ inputs: z.optional(z.array(DeepnoteInputSchema)) }),
})

/** The response body of `POST /v2/runs`. */
export const DeepnoteCreateRunResponseSchema = z.object({ runId: z.string() })

/** The body of `GET /v2/runs/{runId}`. */
export const DeepnoteRunResponseSchema = z.object({ run: DeepnoteRunSchema })

/** The body of any non-2xx answer from the `/v2` API. */
export const DeepnoteErrorResponseSchema = z.object({ message: z.string() })
