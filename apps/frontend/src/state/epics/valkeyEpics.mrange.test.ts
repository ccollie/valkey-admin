import { describe, it, expect, vi, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants"
import { DEFAULT_MRANGE_ADVANCED } from "@common/src/timeseries-mrange"
import { rxjsMiddleware } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import mrangeReducer, { pageOpened, queryRequested } from "../valkey-features/mrange/mrangeSlice"
import { getMrangeEpic } from "./valkeyEpics"
import type { Subscription } from "rxjs"

const next = vi.fn()
vi.mock("./wsEpics", () => ({ getSocket: () => ({ next }) }))

let subscription: Subscription | undefined
afterEach(() => subscription?.unsubscribe())

describe("getMrangeEpic", () => {
  it("sends the query's command and window to the server", () => {
    const store = configureStore({
      reducer: { [VALKEY.MRANGE.name]: mrangeReducer },
      middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false, serializableCheck: false }).concat(rxjsMiddleware),
    })
    subscription = getMrangeEpic().subscribe()
    store.dispatch(pageOpened({ connectionId: "c1" }))
    const command = { filters: ["a=1"], aggregation: null, empty: false, groupBy: null, advanced: DEFAULT_MRANGE_ADVANCED }
    const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }
    const action = queryRequested({ connectionId: "c1", queryId: "q1", command, window, commandKey: "k" })
    store.dispatch(action)

    expect(next).toHaveBeenCalledWith({
      type: VALKEY.MRANGE.queryRequested,
      payload: { connectionId: "c1", queryId: "q1", requestId: action.payload.requestId, command, window: { from: "1", to: "2" } },
    })
  })
})
