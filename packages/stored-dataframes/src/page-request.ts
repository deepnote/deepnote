import { z } from 'zod'

export const MAX_DATAFRAME_PAGE_SIZE = 1000

/** A page request given as numbers, with both parameters required. */
export const dataframePageRequestSchema = z.object({
  pageIndex: z.int().nonnegative(),
  pageSize: z.int().min(1).max(MAX_DATAFRAME_PAGE_SIZE),
})

export type DataframePageRequest = z.infer<typeof dataframePageRequestSchema>

/**
 * Parses page parameters into a `DataframePageRequest`, converting each value with `Number()`, so numeric strings are
 * accepted. An absent `pageIndex` is 0 and an absent `pageSize` is 10. Any other key is refused.
 */
export const dataframePageParamsSchema = z.strictObject({
  pageIndex: z.coerce.number().int().min(0).default(0),
  pageSize: z.coerce.number().int().min(1).max(MAX_DATAFRAME_PAGE_SIZE).default(10),
})
