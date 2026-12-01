import { describe, it, expect } from "vitest"
import { DEFAULT_RANGE_ADVANCED, type RangeCommand } from "@common/src/timeseries-range"
import reducer, {
  displayModeChanged,
  newRangeQuery,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryFailed,
  queryFulfilled,
  queryRemoved,
  queryRequested,
  rangeChanged,
  rangeCommandKey,
  toRangeCommand
} from "./rangeSlice"

const C = "c1"
const command: RangeCommand = { key: "cpu:1", aggregation: null, empty: false, advanced: DEFAULT_RANGE_ADVANCED }
const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }

type State = ReturnType<typeof reducer>
const opened = () => reducer(undefined, pageOpened({ connectionId: C }))
const entryOf = (state: State) => state.connections[C]
const firstId = (state: State) => entryOf(state).queries[0].id

const request = (state: State, queryId: string) => {
  const action = queryRequested({ connectionId: C, queryId, command, window, commandKey: "k" })
  return { state: reducer(state, action), requestId: action.payload.requestId }
}
const fulfil = (state: State, queryId: string, requestId: string, samples: [number, number | null][] = [[1, 1]]) =>
  reducer(state, queryFulfilled({ connectionId: C, queryId, requestId, samples, truncated: false, elapsedMs: 3 }))

describe("rangeSlice", () => {
  it("opens with one empty query A", () => {
    const state = opened()
    expect(entryOf(state).queries).toEqual([{ ...newRangeQuery(firstId(state), "A") }])
    expect(entryOf(state).queries[0].key).toBe("")
    expect(entryOf(state).range).toEqual({ kind: "relative", durationMs: 3_600_000 })
    expect(entryOf(reducer(state, pageOpened({ connectionId: C })))).toBe(entryOf(state))
  })

  it("adds, duplicates and removes queries without reusing refs", () => {
    let state = opened()
    state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { key: "cpu:1", collapsed: true } }))
    state = reducer(state, queryDuplicated({ connectionId: C, queryId: firstId(state) }))
    expect(entryOf(state).queries.map((q) => [q.ref, q.key, q.collapsed])).toEqual([["A", "cpu:1", true], ["B", "cpu:1", false]])
    state = reducer(state, queryRemoved({ connectionId: C, queryId: entryOf(state).queries[1].id }))
    state = reducer(state, queryAdded({ connectionId: C }))
    expect(entryOf(state).queries.map((q) => q.ref)).toEqual(["A", "C"])
  })

  it("marks a run stale when the key changes", () => {
    const q = newRangeQuery("q", "A")
    expect(rangeCommandKey({ ...q, key: "a" })).not.toBe(rangeCommandKey({ ...q, key: "b" }))
    expect(rangeCommandKey({ ...q, legend: "x" })).toBe(rangeCommandKey(q))
    expect(toRangeCommand({ ...q, key: "a" })).toEqual({ key: "a", aggregation: null, empty: false, advanced: DEFAULT_RANGE_ADVANCED })
  })

  it("keeps only the latest requestId", () => {
    const state0 = opened()
    const id = firstId(state0)
    const a = request(state0, id)
    const b = request(a.state, id)
    let state = fulfil(b.state, id, a.requestId)
    expect(entryOf(state).runs[id].status).toBe("pending")
    state = fulfil(state, id, b.requestId, [[5, 2]])
    expect(entryOf(state).runs[id]).toMatchObject({ status: "fulfilled", samples: [[5, 2]], elapsedMs: 3, truncated: false })
    expect(entryOf(state).runs[id].command).toEqual(command)
  })

  it("drops a reply for a removed query", () => {
    let state = opened()
    const id = firstId(state)
    const run = request(state, id)
    state = reducer(run.state, queryRemoved({ connectionId: C, queryId: id }))
    state = fulfil(state, id, run.requestId)
    state = reducer(state, queryFailed({ connectionId: C, queryId: id, requestId: run.requestId, error: "x", unsupported: false }))
    expect(entryOf(state).runs[id]).toBeUndefined()
  })

  it("keeps the previous samples while a re-run is pending", () => {
    const state0 = opened()
    const id = firstId(state0)
    const run = request(state0, id)
    const state = request(fulfil(run.state, id, run.requestId, [[1, 9]]), id).state
    expect(entryOf(state).runs[id]).toMatchObject({ status: "pending", samples: [[1, 9]] })
    expect(entryOf(state).window).toEqual(window)
  })

  it("sets unsupported only without missingCommand", () => {
    const state0 = opened()
    const id = firstId(state0)
    const a = request(state0, id)
    const missing = queryFailed({
      connectionId: C, queryId: id, requestId: a.requestId, error: "x", unsupported: true, missingCommand: "TS.RANGE",
    })
    let state = reducer(a.state, missing)
    expect(entryOf(state).unsupported).toBe(false)
    expect(entryOf(state).runs[id]).toMatchObject({ status: "failed", error: "x", samples: [] })
    const b = request(state, id)
    state = reducer(b.state, queryFailed({ connectionId: C, queryId: id, requestId: b.requestId, error: "x", unsupported: true }))
    expect(entryOf(state).unsupported).toBe(true)
  })

  it("stores and clears zoomOrigin", () => {
    const hour = { kind: "relative" as const, durationMs: 3_600_000 }
    let state = reducer(opened(), rangeChanged({ connectionId: C, range: { kind: "absolute", start: 1, end: 2 }, zoomOrigin: hour }))
    expect(entryOf(state).zoomOrigin).toEqual(hour)
    state = reducer(state, rangeChanged({ connectionId: C, range: { kind: "all" } }))
    expect(entryOf(state)).toMatchObject({ range: { kind: "all" }, zoomOrigin: null })
  })

  it("draws areas by default and switches to lines and back", () => {
    let state = opened()
    expect(entryOf(state).displayMode).toBe("area")
    state = reducer(state, displayModeChanged({ connectionId: C, displayMode: "lines" }))
    expect(entryOf(state).displayMode).toBe("lines")
    state = reducer(state, displayModeChanged({ connectionId: C, displayMode: "area" }))
    expect(entryOf(state).displayMode).toBe("area")
  })
})
