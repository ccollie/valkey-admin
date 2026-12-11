import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { namesFailed, namesFulfilled, namesRequested, requestSeriesNames } from "./seriesNames"
import type { Subscription } from "rxjs"
import type { AppDispatch } from "@/store"
import { action$, rxjsMiddleware } from "@/state/middleware/rxjsMiddleware/rxjsMiddleware"
import { getSeriesNamesEpic } from "@/state/epics/valkeyEpics"

const next = vi.fn()
vi.mock("@/state/epics/wsEpics", () => ({ getSocket: () => ({ next }) }))

const store = configureStore({
  reducer: { noop: (state: null = null) => state },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false }).concat(rxjsMiddleware),
})
const dispatch = store.dispatch as AppDispatch

const lookup = { kind: "labelNames", metric: "cpu" } as const

let sent: ReturnType<typeof namesRequested>[] = []
let subscriptions: Subscription[] = []

beforeEach(() => {
  sent = []
  next.mockReset()
  subscriptions = [
    action$.subscribe((action) => {
      if (namesRequested.match(action)) sent.push(action)
    }),
    getSeriesNamesEpic().subscribe(),
  ]
})
afterEach(() => subscriptions.forEach((s) => s.unsubscribe()))

describe("requestSeriesNames", () => {
  it("sends the lookup and resolves with the names of the reply carrying its request id", async () => {
    const pending = requestSeriesNames(dispatch, "c1", lookup)
    const { requestId } = sent[0].payload
    expect(next).toHaveBeenCalledWith({
      type: namesRequested.type,
      payload: { connectionId: "c1", requestId, lookup },
    })
    dispatch(namesFulfilled({ connectionId: "c1", requestId: "other", lookup, names: ["x"], hasMore: false }))
    dispatch(namesFulfilled({ connectionId: "c1", requestId, lookup, names: ["host", "job"], hasMore: true }))
    await expect(pending).resolves.toEqual({ names: ["host", "job"], hasMore: true })
  })

  it("rejects with the server's error", async () => {
    const pending = requestSeriesNames(dispatch, "c1", lookup)
    const { requestId } = sent[0].payload
    dispatch(namesFailed({ connectionId: "c1", requestId, lookup, error: "boom", unsupported: false }))
    await expect(pending).rejects.toThrow("boom")
  })
})
