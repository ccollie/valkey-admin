import { describe, it, expect, vi, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants"
import { DEFAULT_OUTLIER_PARAMS, type OutliersCommand } from "@common/src/timeseries-outliers"
import { rxjsMiddleware } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import anomaliesReducer, { pageOpened, queryRequested } from "../valkey-features/anomalies/anomaliesSlice"
import { getAnomaliesEpic } from "./valkeyEpics"
import type { Subscription } from "rxjs"

const next = vi.fn()
vi.mock("./wsEpics", () => ({ getSocket: () => ({ next }) }))

let subscription: Subscription | undefined
afterEach(() => {
  subscription?.unsubscribe()
  next.mockClear()
})

const makeStore = () => configureStore({
  reducer: { [VALKEY.ANOMALIES.name]: anomaliesReducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false, serializableCheck: false }).concat(rxjsMiddleware),
})

describe("getAnomaliesEpic", () => {
  it("sends a TS.OUTLIERS query with only from and to", () => {
    const store = makeStore()
    subscription = getAnomaliesEpic().subscribe()
    store.dispatch(pageOpened({ connectionId: "c1" }))
    const command: OutliersCommand = { key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }
    const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }
    const action = queryRequested({ connectionId: "c1", command, window, commandKey: "k" })
    store.dispatch(action)

    expect(next).toHaveBeenCalledTimes(1)
    expect(next).toHaveBeenCalledWith({
      type: VALKEY.ANOMALIES.queryRequested,
      payload: { connectionId: "c1", requestId: action.payload.requestId, command, window: { from: "1", to: "2" } },
    })
  })
})
