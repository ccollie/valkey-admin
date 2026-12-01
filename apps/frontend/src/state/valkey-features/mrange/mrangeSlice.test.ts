import { describe, it, expect } from "vitest"
import { DEFAULT_MRANGE_ADVANCED, type MrangeCommand } from "@common/src/timeseries-mrange"
import reducer, {
  commandKey,
  displayModeChanged,
  legendChanged,
  newQuery,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryFailed,
  queryFulfilled,
  queryRemoved,
  queryRequested,
  rangeChanged,
  refFor
} from "./mrangeSlice"

const C = "c1"
const command: MrangeCommand = { filters: ["a=1"], aggregation: null, empty: false, groupBy: null, advanced: DEFAULT_MRANGE_ADVANCED }
const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }

const opened = () => reducer(undefined, pageOpened({ connectionId: C }))
const entryOf = (state: ReturnType<typeof reducer>) => state.connections[C]
const firstId = (state: ReturnType<typeof reducer>) => entryOf(state).queries[0].id

const request = (state: ReturnType<typeof reducer>, queryId: string) => {
  const action = queryRequested({ connectionId: C, queryId, command, window, commandKey: "k" })
  return { state: reducer(state, action), requestId: action.payload.requestId }
}

describe("refFor", () => {
  it("names queries A to Z, then AA onward", () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(refFor)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA"])
  })
})

describe("mrangeSlice", () => {
  it("starts the first visit with one empty query A, and keeps it on later visits", () => {
    const state = opened()
    expect(entryOf(state).queries.map((q) => q.ref)).toEqual(["A"])
    expect(entryOf(state).range).toEqual({ kind: "relative", durationMs: 3_600_000 })
    const again = reducer(state, pageOpened({ connectionId: C }))
    expect(entryOf(again)).toBe(entryOf(state))
  })

  it("hands out letters in sequence and never reuses a removed one", () => {
    let state = opened()
    state = reducer(state, queryAdded({ connectionId: C }))
    state = reducer(state, queryRemoved({ connectionId: C, queryId: entryOf(state).queries[1].id }))
    state = reducer(state, queryAdded({ connectionId: C }))
    expect(entryOf(state).queries.map((q) => q.ref)).toEqual(["A", "C"])
  })

  it("duplicates a query under the next letter, expanded", () => {
    let state = opened()
    state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { filter: "a=1", collapsed: true } }))
    state = reducer(state, queryDuplicated({ connectionId: C, queryId: firstId(state) }))
    const [a, b] = entryOf(state).queries
    expect([b.ref, b.filter, b.collapsed]).toEqual(["B", "a=1", false])
    expect(b.id).not.toBe(a.id)
  })

  it("changes a query's fields, the range, and the legend settings", () => {
    let state = opened()
    state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { legend: "{{host}}", enabled: false } }))
    state = reducer(state, rangeChanged({ connectionId: C, range: { kind: "all" } }))
    state = reducer(state, legendChanged({ connectionId: C, changes: { view: "table" } }))
    expect(entryOf(state).queries[0]).toMatchObject({ legend: "{{host}}", enabled: false })
    expect(entryOf(state).range).toEqual({ kind: "all" })
    expect(entryOf(state).legend.view).toBe("table")
  })

  describe("zoom origin", () => {
    const ORIGIN = { kind: "relative", durationMs: 3_600_000 } as const
    const ZOOMED = { kind: "absolute", start: 1_700_000_000_000, end: 1_700_000_060_000 } as const

    const zoomedState = () => reducer(opened(), rangeChanged({ connectionId: C, range: ZOOMED, zoomOrigin: ORIGIN }))

    it("starts an entry unzoomed", () => {
      expect(entryOf(opened()).zoomOrigin).toBeNull()
    })

    it("a zoom range change stores the origin", () => {
      const entry = entryOf(zoomedState())
      expect(entry.range).toEqual(ZOOMED)
      expect(entry.zoomOrigin).toEqual(ORIGIN)
    })

    it("a plain range change clears it", () => {
      const state = reducer(zoomedState(), rangeChanged({ connectionId: C, range: { kind: "all" } }))
      expect(entryOf(state).range).toEqual({ kind: "all" })
      expect(entryOf(state).zoomOrigin).toBeNull()
    })

    it("a range change with an undefined origin clears it", () => {
      const state = reducer(zoomedState(), rangeChanged({ connectionId: C, range: ZOOMED, zoomOrigin: undefined }))
      expect(entryOf(state).zoomOrigin).toBeNull()
    })

    it("Reset zoom restores the range and clears the origin", () => {
      const state = reducer(zoomedState(), rangeChanged({ connectionId: C, range: ORIGIN, zoomOrigin: null }))
      expect(entryOf(state).range).toEqual(ORIGIN)
      expect(entryOf(state).zoomOrigin).toBeNull()
    })

    it("keeps the origin when only a query or the legend changes", () => {
      let state = zoomedState()
      state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { filter: "a=1" } }))
      state = reducer(state, legendChanged({ connectionId: C, changes: { view: "table" } }))
      expect(entryOf(state).zoomOrigin).toEqual(ORIGIN)
    })

    it("keeps the origin when a run is requested", () => {
      const before = zoomedState()
      const queryId = firstId(before)
      const { state } = request(before, queryId)
      // The run shows the reducer ran against a query that exists in this state.
      expect(entryOf(state).runs[queryId].status).toBe("pending")
      expect(entryOf(state).zoomOrigin).toEqual(ORIGIN)
    })
  })

  it("records a run's series once its reply arrives", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state, requestId } = request(base, queryId)
    expect(entryOf(state).runs[queryId].status).toBe("pending")
    expect(entryOf(state).window).toEqual(window)
    const series = [{ name: "s", labels: {}, samples: [[1, 2]] as [number, number][] }]
    const done = reducer(state, queryFulfilled({ connectionId: C, queryId, requestId, series, totalSeries: 3, elapsedMs: 12 }))
    expect(entryOf(done).runs[queryId]).toMatchObject({ status: "fulfilled", series, totalSeries: 3, elapsedMs: 12, commandKey: "k" })
  })

  it("drops a reply to a run that has been replaced", () => {
    const base = opened()
    const queryId = firstId(base)
    const first = request(base, queryId)
    const second = request(first.state, queryId)
    const reply = { connectionId: C, queryId, requestId: first.requestId, series: [], totalSeries: 0, elapsedMs: 1 }
    const stale = reducer(second.state, queryFulfilled(reply))
    expect(entryOf(stale).runs[queryId].status).toBe("pending")
  })

  it("records a failure, and a missing module for the whole page", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state, requestId } = request(base, queryId)
    const failed = reducer(state, queryFailed({ connectionId: C, queryId, requestId, error: "ERR bad", unsupported: false }))
    expect(entryOf(failed).runs[queryId]).toMatchObject({ status: "failed", error: "ERR bad" })
    expect(entryOf(failed).unsupported).toBe(false)
    const again = request(failed, queryId)
    const failure = { connectionId: C, queryId, requestId: again.requestId, error: "unknown command", unsupported: true }
    const missing = reducer(again.state, queryFailed(failure))
    expect(entryOf(missing).unsupported).toBe(true)
  })

  it("forgets a removed query's run", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state } = request(base, queryId)
    expect(entryOf(reducer(state, queryRemoved({ connectionId: C, queryId }))).runs).toEqual({})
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

describe("commandKey", () => {
  it("changes with the command fields but not with the legend or visibility", () => {
    const q = newQuery("q", "A")
    expect(commandKey({ ...q, legend: "{{x}}", enabled: false, collapsed: true })).toBe(commandKey(q))
    expect(commandKey({ ...q, filter: "a=1" })).not.toBe(commandKey(q))
  })
})
