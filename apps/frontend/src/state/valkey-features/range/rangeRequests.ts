import { filter, firstValueFrom, take, timeout } from "rxjs"
import { keysFailed, keysFulfilled, keysRequested, seriesFailed, seriesFulfilled, seriesRequested } from "./rangeSlice"
import type { RangeSeriesRow } from "@common/src/timeseries-range"
import type { AppDispatch } from "@/store"
import { action$, selectMany } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"

const LOOKUP_TIMEOUT_MS = 10_000
const SERIES_TIMEOUT_MS = 15_000

export const MODULE_MISSING_MESSAGE =
  "TS.MGET is provided by the valkey-timeseries module. Load the module on this server to pick keys by labels."

export interface RangeSeriesResult {
  rows: RangeSeriesRow[]
  // Every series the selector matched; more than rows.length when the server capped the list.
  total: number
}

// Time-series keys matching the typed text, for the key field's suggestions. The reply is taken
// off the action stream rather than stored.
export async function requestRangeKeys(dispatch: AppDispatch, connectionId: string, prefix: string): Promise<string[]> {
  const action = keysRequested({ connectionId, prefix })
  const reply = firstValueFrom(
    action$.pipe(
      selectMany(keysFulfilled, keysFailed),
      filter(({ payload }) => payload.requestId === action.payload.requestId),
      take(1),
      timeout(LOOKUP_TIMEOUT_MS),
    ),
  )
  dispatch(action)
  const result = await reply
  if (keysFailed.match(result)) throw new Error(result.payload.error)
  return result.payload.keys
}

// The series a selector matches, with their labels, for the key picker.
export async function requestRangeSeries(dispatch: AppDispatch, connectionId: string, selector: string): Promise<RangeSeriesResult> {
  const action = seriesRequested({ connectionId, selector })
  const reply = firstValueFrom(
    action$.pipe(
      selectMany(seriesFulfilled, seriesFailed),
      filter(({ payload }) => payload.requestId === action.payload.requestId),
      take(1),
      timeout(SERIES_TIMEOUT_MS),
    ),
  )
  dispatch(action)
  const result = await reply
  if (seriesFailed.match(result)) throw new Error(result.payload.unsupported ? MODULE_MISSING_MESSAGE : result.payload.error)
  return { rows: result.payload.rows, total: result.payload.total }
}
