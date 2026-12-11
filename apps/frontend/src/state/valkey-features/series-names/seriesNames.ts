import { createAction, nanoid } from "@reduxjs/toolkit"
import { filter, firstValueFrom, take, timeout } from "rxjs"
import { VALKEY } from "@common/src/constants.ts"
import type { SeriesNameLookup, SeriesNamePage } from "@common/src/timeseries-names"
import type { AppDispatch } from "@/store"
import { action$, selectMany } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"

// Metric names, label names, and label values for the series filter editor's autocompletion.
// The reply is awaited off the action stream rather than stored, so these change no state.

const LOOKUP_TIMEOUT_MS = 10_000

export const namesRequested = createAction(
  `${VALKEY.SERIES_NAMES.name}/namesRequested`,
  (payload: { connectionId: string; lookup: SeriesNameLookup }) => ({ payload: { ...payload, requestId: nanoid() } }),
)
export const namesFulfilled = createAction<{
  connectionId: string
  requestId: string
  lookup: SeriesNameLookup
  names: string[]
  hasMore: boolean
}>(`${VALKEY.SERIES_NAMES.name}/namesFulfilled`)
export const namesFailed = createAction<{
  connectionId: string
  requestId: string
  lookup: SeriesNameLookup
  error: string
  unsupported: boolean
  missingCommand?: string | null
}>(`${VALKEY.SERIES_NAMES.name}/namesFailed`)

// Asks the server for metric names, label names, or label values.
export async function requestSeriesNames(
  dispatch: AppDispatch,
  connectionId: string,
  lookup: SeriesNameLookup,
): Promise<SeriesNamePage> {
  const action = namesRequested({ connectionId, lookup })
  const reply = firstValueFrom(
    action$.pipe(
      selectMany(namesFulfilled, namesFailed),
      filter(({ payload }) => payload.requestId === action.payload.requestId),
      take(1),
      timeout(LOOKUP_TIMEOUT_MS),
    ),
  )
  dispatch(action)
  const result = await reply
  if (namesFailed.match(result)) throw new Error(result.payload.error)
  const { names, hasMore } = result.payload
  return { names, hasMore }
}
