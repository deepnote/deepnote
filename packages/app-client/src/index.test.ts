// @vitest-environment node

import { describe, expect, it } from 'vitest'
import type * as z from 'zod/mini'
import type { components, operations } from '../../../openapi-types/deepnote-cloud-api.generated'
import type {
  DeepnoteAppData,
  DeepnoteAppDataSchema,
  DeepnoteCreateRunRequest,
  DeepnoteCreateRunResponseSchema,
  DeepnoteDataframeColumn,
  DeepnoteDataframePage,
  DeepnoteDataframePageSchema,
  DeepnoteErrorResponseSchema,
  DeepnoteInput,
  DeepnoteNotebookResponse,
  DeepnoteNotebookResponseSchema,
  DeepnoteRun,
  DeepnoteRunResponse,
  DeepnoteRunResponseSchema,
  DeepnoteSnapshotBlock,
} from './index'

describe('index', () => {
  it('loads in Node without a DOM', async () => {
    await expect(import('./index')).resolves.toBeDefined()
  })

  it('exports the path where the page origin mints API tokens', async () => {
    const { STATIC_FILES_API_TOKEN_PATH } = await import('./index')
    expect(STATIC_FILES_API_TOKEN_PATH).toBe('/__deepnote/api-token')
  })
})

// Compile-only: `pnpm typecheck` fails if the types reject what the API sends.
const _notebookWithInputWithoutValue = {
  notebook: { inputs: [{ blockId: 'b1', name: 'threshold', type: 'input-slider' }] },
} satisfies DeepnoteNotebookResponse

const streamOutput = { output_type: 'stream', name: 'stdout', text: 'done\n' }
const errorOutput = { output_type: 'error', ename: 'ValueError', evalue: 'bad input', traceback: [] }
const displayDataOutput = { output_type: 'display_data', data: { 'application/json': { total: 1 } }, metadata: {} }
const _blockWithOutputsWithoutData = {
  id: 'b2',
  type: 'code',
  outputs: [streamOutput, errorOutput, displayDataOutput],
  metadata: {},
} satisfies DeepnoteSnapshotBlock

// Compile-only: `pnpm typecheck` fails if a public type inherits `z.looseObject`'s catch-all, which accepts misspelt
// fields and rejects interface-typed values such as `ProducerSnapshotBlock`.
type HasNoCatchAll<T> = string extends keyof T ? false : true
type _PublicTypesDeclareTheirFields = [
  Check<HasNoCatchAll<DeepnoteInput>>,
  Check<HasNoCatchAll<DeepnoteSnapshotBlock>>,
  Check<HasNoCatchAll<DeepnoteRun>>,
  Check<HasNoCatchAll<DeepnoteAppData>>,
  Check<HasNoCatchAll<DeepnoteDataframeColumn>>,
  Check<HasNoCatchAll<DeepnoteDataframePage>>,
  Check<HasNoCatchAll<NonNullable<DeepnoteNotebookResponse['notebook']['inputs']>[number]>>,
  Check<HasNoCatchAll<DeepnoteRunResponse['run']>>,
  Check<HasNoCatchAll<NonNullable<DeepnoteRunResponse['run']['snapshotBlocks']>[number]>>,
]
interface ProducerSnapshotBlock {
  id: string
  type: string
  outputs: unknown[]
  metadata: Record<string, unknown>
  outputHead: string | null
}
const producerBlock: ProducerSnapshotBlock = { id: 'b3', type: 'code', outputs: [], metadata: {}, outputHead: null }
const _blockFromInterface: DeepnoteSnapshotBlock = producerBlock

// Compile-only: `pnpm typecheck` fails when a schema or the run request stops matching the OpenAPI types generated
// in `packages/cloud-mock`. Refresh those with `pnpm --filter @deepnote/cloud-mock generate:api-types`.
type Check<T extends true> = T
type JsonBody<Part> = Part extends { content: { 'application/json': infer Body } } ? Body : never
type KnownKeys<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: true }
type KeyOfAny<T> = T extends unknown ? keyof T : never
type FieldOfAny<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? T[K] : never) : never
type DeclaresOnlySpecFields<Ours, Theirs> =
  NonNullable<Ours> extends readonly (infer OursItem)[]
    ? NonNullable<Theirs> extends readonly (infer TheirsItem)[]
      ? DeclaresOnlySpecFields<OursItem, TheirsItem>
      : false
    : NonNullable<Ours> extends object
      ? false extends {
          [K in KnownKeys<NonNullable<Ours>>]-?: K extends KeyOfAny<NonNullable<Theirs>>
            ? DeclaresOnlySpecFields<NonNullable<Ours>[K & keyof NonNullable<Ours>], FieldOfAny<NonNullable<Theirs>, K>>
            : false
        }[KnownKeys<NonNullable<Ours>>]
        ? false
        : true
      : true
type MatchesSpec<Schema extends z.ZodMiniType, Body> = [Body] extends [z.input<Schema>]
  ? DeclaresOnlySpecFields<z.input<Schema>, Body> extends true
    ? true
    : 'the schema declares a field the spec lacks'
  : 'the schema rejects a body the spec allows'
type SendsSpecBody<Ours, Body> = [Ours] extends [Body]
  ? DeclaresOnlySpecFields<Ours, Body> extends true
    ? true
    : 'the request sends a field the spec lacks'
  : 'the spec rejects the request'

type _SchemasMatchOpenApi = [
  Check<MatchesSpec<typeof DeepnoteNotebookResponseSchema, JsonBody<operations['getNotebook']['responses'][200]>>>,
  Check<MatchesSpec<typeof DeepnoteAppDataSchema, JsonBody<operations['getNotebookAppData']['responses'][200]>>>,
  Check<MatchesSpec<typeof DeepnoteCreateRunResponseSchema, JsonBody<operations['createRun']['responses'][202]>>>,
  Check<MatchesSpec<typeof DeepnoteRunResponseSchema, JsonBody<operations['getRun']['responses'][200]>>>,
  Check<MatchesSpec<typeof DeepnoteDataframePageSchema, JsonBody<operations['getProjectDataframe']['responses'][200]>>>,
  Check<MatchesSpec<typeof DeepnoteErrorResponseSchema, components['schemas']['ErrorResponse']>>,
  Check<SendsSpecBody<DeepnoteCreateRunRequest, JsonBody<operations['createRun']['requestBody']>>>,
]
