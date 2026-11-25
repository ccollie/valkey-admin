import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { TimeoutError, type Subscription } from "rxjs"
import { VALKEY } from "@common/src/constants"
import rangeReducer, { seriesFailed, seriesFulfilled, seriesRequested } from "./rangeSlice"
import { MODULE_MISSING_MESSAGE, requestRangeSeries } from "./rangeRequests"
import type { RangeSeriesRow } from "@common/src/timeseries-range"
import type { AppDispatch } from "@/store"
import { action$, rxjsMiddleware } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"
import { getRangeEpic } from "@/state/epics/valkeyEpics"

const next = vi.fn()
vi.mock("@/state/epics/wsEpics", () => ({ getSocket: () => ({ next }) }))

const store = configureStore({
  reducer: { [VALKEY.RANGE.name]: rangeReducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false }).concat(rxjsMiddleware),
})
const dispatch = store.dispatch as AppDispatch

const rowsA: RangeSeriesRow[] = [{ key: "k:1", labels: { pod: "a" } }]
const rowsB: RangeSeriesRow[] = [{ key: "k:2", labels: { pod: "b" } }]

let sent: ReturnType<typeof seriesRequested>[] = []
let subscriptions: Subscription[] = []

beforeEach(() => {
  sent = []
  next.mockReset()
  subscriptions = [
    action$.subscribe((action) => {
      if (seriesRequested.match(action)) sent.push(action)
    }),
    getRangeEpic().subscribe(),
  ]
})
afterEach(() => {
  subscriptions.forEach((s) => s.unsubscribe())
  vi.useRealTimers()
})

describe("requestRangeSeries", () => {
  it("sends the connection, request id and selector to the server", () => {
    void requestRangeSeries(dispatch, "c1", "cpu").catch(() => {})
    expect(next).toHaveBeenCalledWith({
      type: VALKEY.RANGE.seriesRequested,
      payload: { connectionId: "c1", selector: "cpu", requestId: sent[0].payload.requestId },
    })
  })

  it("resolves with the rows and total of the reply carrying its request id", async () => {
    const pending = requestRangeSeries(dispatch, "c1", "cpu")
    const { requestId } = sent[0].payload
    dispatch(seriesFulfilled({ connectionId: "c1", requestId: "other", rows: rowsA, total: 1 }))
    dispatch(seriesFulfilled({ connectionId: "c1", requestId, rows: rowsB, total: 7 }))
    await expect(pending).resolves.toEqual({ rows: rowsB, total: 7 })
  })

  it("rejects with the server's error", async () => {
    const pending = requestRangeSeries(dispatch, "c1", "cpu")
    dispatch(seriesFailed({
      connectionId: "c1",
      requestId: sent[0].payload.requestId,
      error: "TSDB: please provide at least one matcher",
      unsupported: false,
    }))
    await expect(pending).rejects.toThrow("TSDB: please provide at least one matcher")
  })

  it("rejects with the module message when the module is missing", async () => {
    const pending = requestRangeSeries(dispatch, "c1", "cpu")
    dispatch(seriesFailed({ connectionId: "c1", requestId: sent[0].payload.requestId, error: "unknown command", unsupported: true }))
    await expect(pending).rejects.toThrow(MODULE_MISSING_MESSAGE)
    expect(MODULE_MISSING_MESSAGE).toBe(
      "TS.MGET is provided by the valkey-timeseries module. Load the module on this server to pick keys by labels.",
    )
  })

  it("rejects when no reply arrives within 15 seconds", async () => {
    vi.useFakeTimers()
    const pending = requestRangeSeries(dispatch, "c1", "cpu")
    const rejected = expect(pending).rejects.toBeInstanceOf(TimeoutError)
    await vi.advanceTimersByTimeAsync(15_000)
    await rejected
  })
})
