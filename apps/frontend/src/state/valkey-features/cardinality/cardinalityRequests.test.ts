import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { TimeoutError, type Subscription } from "rxjs"
import { VALKEY } from "@common/src/constants"
import { DEFAULT_CARDINALITY_QUERY, type CardinalityStats } from "@common/src/timeseries-cardinality"
import cardinalityReducer, {
  cardinalityRequested,
  labelStatsFailed,
  labelStatsFulfilled,
  labelStatsRequested
} from "./cardinalitySlice"
import { LabelStatsError, requestLabelStats } from "./cardinalityRequests"
import type { AppDispatch } from "@/store"
import { action$, rxjsMiddleware } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"
import { getCardinalityEpic } from "@/state/epics/valkeyEpics"

const next = vi.fn()
vi.mock("@/state/epics/wsEpics", () => ({ getSocket: () => ({ next }) }))

const query = { ...DEFAULT_CARDINALITY_QUERY, match: "{__name__=\"cpu\"}" }
const statsA: CardinalityStats = {
  totalSeries: 1,
  totalLabels: 1,
  totalLabelValuePairs: 1,
  seriesCountByMetricName: [{ name: "cpu", count: 1 }],
  seriesCountByLabelName: [{ name: "host", count: 1 }],
  seriesCountByLabelValuePair: [{ name: "host=a", count: 1 }],
}
const statsB: CardinalityStats = { ...statsA, totalSeries: 2 }

const store = configureStore({
  reducer: { [VALKEY.CARDINALITY.name]: cardinalityReducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false }).concat(rxjsMiddleware),
})
const dispatch = store.dispatch as AppDispatch

let sent: ReturnType<typeof labelStatsRequested>[] = []
let subscriptions: Subscription[] = []

beforeEach(() => {
  sent = []
  next.mockReset()
  subscriptions = [
    action$.subscribe((action) => {
      if (labelStatsRequested.match(action)) sent.push(action)
    }),
    getCardinalityEpic().subscribe(),
  ]
})
afterEach(() => {
  subscriptions.forEach((s) => s.unsubscribe())
  vi.useRealTimers()
})

describe("requestLabelStats", () => {
  it("resolves with the stats of the reply carrying its request id", async () => {
    const pending = requestLabelStats(dispatch, "c1", query)
    const { requestId } = sent[0].payload
    dispatch(labelStatsFulfilled({ connectionId: "c1", requestId: "other", stats: statsA }))
    dispatch(labelStatsFulfilled({ connectionId: "c1", requestId, stats: statsB }))
    await expect(pending).resolves.toEqual(statsB)
  })

  it("rejects with a LabelStatsError carrying unsupported", async () => {
    const pending = requestLabelStats(dispatch, "c1", query)
    dispatch(labelStatsFailed({
      connectionId: "c1",
      requestId: sent[0].payload.requestId,
      error: "unknown command 'TS.LABELSTATS'",
      unsupported: true,
    }))
    const error = await pending.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LabelStatsError)
    expect(error).toMatchObject({ message: "unknown command 'TS.LABELSTATS'", unsupported: true })
  })

  it("rejects when no reply arrives within 30 seconds", async () => {
    vi.useFakeTimers()
    const pending = requestLabelStats(dispatch, "c1", query)
    const rejected = expect(pending).rejects.toBeInstanceOf(TimeoutError)
    await vi.advanceTimersByTimeAsync(30_000)
    await rejected
  })

  it("sends the connection, request id and query to the server", () => {
    void requestLabelStats(dispatch, "c1", query)
    expect(next).toHaveBeenCalledWith({
      type: VALKEY.CARDINALITY.labelStatsRequested,
      payload: { connectionId: "c1", requestId: sent[0].payload.requestId, query },
    })
  })
})

describe("one-off label stats actions", () => {
  it("are the ones the server sends", () => {
    expect(labelStatsFulfilled.type).toBe(VALKEY.CARDINALITY.labelStatsFulfilled)
    expect(labelStatsFailed.type).toBe(VALKEY.CARDINALITY.labelStatsFailed)
  })

  it("leave the cardinality page's state untouched", () => {
    const state = cardinalityReducer({}, cardinalityRequested({ connectionId: "c1", query }))
    const requested = labelStatsRequested({ connectionId: "c1", query })
    expect(requested.payload.requestId).toEqual(expect.any(String))
    expect(cardinalityReducer(state, requested)).toBe(state)
    expect(cardinalityReducer(state, labelStatsFulfilled({ connectionId: "c1", requestId: "r", stats: statsA }))).toBe(state)
    expect(cardinalityReducer(state, labelStatsFailed({ connectionId: "c1", requestId: "r", error: "e", unsupported: false }))).toBe(state)
  })
})
