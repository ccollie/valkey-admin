import { filter, firstValueFrom, take, timeout } from "rxjs"
import { labelStatsFailed, labelStatsFulfilled, labelStatsRequested } from "./cardinalitySlice"
import type { CardinalityQuery, CardinalityStats } from "@common/src/timeseries-cardinality"
import type { AppDispatch } from "@/store"
import { action$, selectMany } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"

// Label statistics whose answer is awaited rather than rendered from the store: the metrics
// explorer's lookups. The reply is taken off the action stream.

const LABEL_STATS_TIMEOUT_MS = 30_000

export class LabelStatsError extends Error {
  // The server has no valkey-timeseries module.
  readonly unsupported: boolean

  constructor(message: string, unsupported: boolean) {
    super(message)
    this.name = "LabelStatsError"
    this.unsupported = unsupported
  }
}

// Runs one TS.LABELSTATS query outside the cardinality page.
export async function requestLabelStats(
  dispatch: AppDispatch,
  connectionId: string,
  query: CardinalityQuery,
): Promise<CardinalityStats> {
  const action = labelStatsRequested({ connectionId, query })
  const reply = firstValueFrom(
    action$.pipe(
      selectMany(labelStatsFulfilled, labelStatsFailed),
      filter(({ payload }) => payload.requestId === action.payload.requestId),
      take(1),
      timeout(LABEL_STATS_TIMEOUT_MS),
    ),
  )
  dispatch(action)
  const result = await reply
  if (labelStatsFailed.match(result)) throw new LabelStatsError(result.payload.error, result.payload.unsupported)
  return result.payload.stats
}
