import { filter, firstValueFrom, take, timeout } from "rxjs"
import { keysFailed, keysFulfilled, keysRequested } from "./rangeSlice"
import type { AppDispatch } from "@/store"
import { action$, selectMany } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"

const LOOKUP_TIMEOUT_MS = 10_000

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
