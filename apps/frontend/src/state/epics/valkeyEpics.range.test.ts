import { describe, it, expect, vi, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants"
import { DEFAULT_RANGE_ADVANCED } from "@common/src/timeseries-range"
import { rxjsMiddleware } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import rangeReducer, { keysRequested, pageOpened, queryRequested } from "../valkey-features/range/rangeSlice"
import { getRangeEpic } from "./valkeyEpics"
import type { Subscription } from "rxjs"

const next = vi.fn()
vi.mock("./wsEpics", () => ({ getSocket: () => ({ next }) }))

let subscription: Subscription | undefined
afterEach(() => {
  subscription?.unsubscribe()
  next.mockClear()
})

const makeStore = () => configureStore({
  reducer: { [VALKEY.RANGE.name]: rangeReducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false, serializableCheck: false }).concat(rxjsMiddleware),
})

describe("getRangeEpic", () => {
  it("sends a RANGE query with only from and to", () => {
    const store = makeStore()
    subscription = getRangeEpic().subscribe()
    store.dispatch(pageOpened({ connectionId: "c1" }))
    const command = { key: "cpu:1", aggregation: null, empty: false, advanced: DEFAULT_RANGE_ADVANCED }
    const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }
    const action = queryRequested({ connectionId: "c1", queryId: "q1", command, window, commandKey: "k" })
    store.dispatch(action)

    expect(next).toHaveBeenCalledWith({
      type: VALKEY.RANGE.queryRequested,
      payload: { connectionId: "c1", queryId: "q1", requestId: action.payload.requestId, command, window: { from: "1", to: "2" } },
    })
  })

  it("sends a key lookup as is", () => {
    const store = makeStore()
    subscription = getRangeEpic().subscribe()
    const action = keysRequested({ connectionId: "c1", prefix: "cpu" })
    store.dispatch(action)

    expect(next).toHaveBeenCalledWith({ type: VALKEY.RANGE.keysRequested, payload: action.payload })
  })
})
