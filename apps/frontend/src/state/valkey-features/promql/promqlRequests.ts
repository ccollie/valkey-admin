import { filter, firstValueFrom, take, timeout } from "rxjs"
import {
  namesFailed,
  namesFulfilled,
  namesRequested,
  queryFailed,
  queryFulfilled,
  subexpressionQueryRequested
} from "./promqlSlice"
import type { PromqlNameLookup, PromqlNamePage, PromqlQuery, PromqlResult } from "@common/src/timeseries-promql"
import type { AppDispatch } from "@/store"
import { action$, selectMany } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"

// Requests whose answer is awaited rather than rendered from the store: autocompletion
// lookups and the tree view's subexpression queries. The reply is taken off the action stream.

const LOOKUP_TIMEOUT_MS = 10_000
// Queries can wait in the module's queue before their own 4.5s limit starts.
const QUERY_TIMEOUT_MS = 30_000

// Asks the server for metric names, label names, or label values.
export async function requestPromqlNames(
  dispatch: AppDispatch,
  connectionId: string,
  lookup: PromqlNameLookup,
): Promise<PromqlNamePage> {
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

// Runs a query outside any panel.
export async function requestPromqlQuery(
  dispatch: AppDispatch,
  connectionId: string,
  query: PromqlQuery,
): Promise<{ result: PromqlResult; elapsedMs: number }> {
  const action = subexpressionQueryRequested({ connectionId, query })
  const reply = firstValueFrom(
    action$.pipe(
      selectMany(queryFulfilled, queryFailed),
      filter(({ payload }) => payload.requestId === action.payload.requestId),
      take(1),
      timeout(QUERY_TIMEOUT_MS),
    ),
  )
  dispatch(action)
  const result = await reply
  if (queryFailed.match(result)) throw new Error(result.payload.error)
  return { result: result.payload.result, elapsedMs: result.payload.elapsedMs }
}
