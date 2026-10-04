import { describe, it, expect } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import {
  TS_DASHBOARD,
  aggregateTsModuleStats,
  parseTsModuleStats,
  type TsDashboardSnapshot
} from "@common/src/timeseries-dashboard"
import reducer, {
  computeTsDashboardRates,
  pollingStarted,
  pollingStopped,
  statsFailed,
  statsFulfilled,
  statsRequested,
  stringPoolFulfilled,
  stringPoolRequested
} from "./timeSeriesDashboardSlice"

const node = (nodeId: string, { adds = 0, ranges = 0, rejected = 0, series = 1 } = {}) => ({
  nodeId,
  ...parseTsModuleStats({
    ts_index_series: String(series),
    ts_queries_rejected: String(rejected),
    "cmdstat_ts.add": `calls=${adds},usec=${adds * 10},failed_calls=0`,
    "cmdstat_ts.range": `calls=${ranges},usec=${ranges * 50},failed_calls=0`,
  }),
})

const snapshot = (takenAt: number, nodes = [node("n1")]): TsDashboardSnapshot => ({ nodes, config: {}, takenAt })
const withTotals = (s: TsDashboardSnapshot) => ({ snapshot: s, totals: aggregateTsModuleStats(s.nodes) })

describe("computeTsDashboardRates", () => {
  it("derives per-second rates and latency from counter deltas", () => {
    const rates = computeTsDashboardRates(
      withTotals(snapshot(0, [node("n1", { adds: 100, ranges: 10, rejected: 1 })])),
      withTotals(snapshot(10_000, [node("n1", { adds: 300, ranges: 20, rejected: 3 })])),
    )
    expect(rates).toMatchObject({ ingestCallsPerSec: 20, readCallsPerSec: 1, writeCallsPerSec: 0, promqlRejectedPerSec: 0.2 })
    expect(rates?.commands[0]).toEqual({
      command: "ts.add", kind: "ingest", callsPerSec: 20, usecPerCall: 10, failedPerSec: 0,
    })
  })

  it("has no latency for a command not called during the interval", () => {
    const s = snapshot(0, [node("n1", { adds: 5 })])
    const rates = computeTsDashboardRates(withTotals(s), withTotals({ ...s, takenAt: 1000 }))
    expect(rates?.commands.find((c) => c.command === "ts.add")?.usecPerCall).toBeNull()
  })

  it("gives up when a counter goes backwards or the primaries change", () => {
    expect(computeTsDashboardRates(
      withTotals(snapshot(0, [node("n1", { adds: 100 })])),
      withTotals(snapshot(1000, [node("n1", { adds: 5 })])),
    )).toBeNull()
    expect(computeTsDashboardRates(
      withTotals(snapshot(0, [node("n1")])),
      withTotals(snapshot(1000, [node("n2")])),
    )).toBeNull()
  })
})

describe("timeSeriesDashboardSlice", () => {
  it("aggregates, rates and records history across polls", () => {
    let state = reducer({}, statsRequested({ connectionId: "c1" }))
    expect(state["c1"].status).toBe(PENDING)

    state = reducer(state, statsFulfilled({ connectionId: "c1", snapshot: snapshot(0, [node("a", { adds: 10 }), node("b", { series: 4 })]) }))
    expect(state["c1"].status).toBe(FULFILLED)
    expect(state["c1"].totals?.index.series).toBe(5)
    expect(state["c1"].rates).toBeNull()

    state = reducer(state, statsFulfilled({ connectionId: "c1", snapshot: snapshot(5000, [node("a", { adds: 60 }), node("b", { series: 4 })]) }))
    expect(state["c1"].rates?.ingestCallsPerSec).toBe(10)
    expect(state["c1"].history.map((p) => p.ingestCallsPerSec)).toEqual([null, 10])
  })

  it("caps the history", () => {
    let state = reducer({}, statsRequested({ connectionId: "c1" }))
    for (let i = 0; i < TS_DASHBOARD.HISTORY_LENGTH + 5; i++) {
      state = reducer(state, statsFulfilled({ connectionId: "c1", snapshot: snapshot(i * 1000) }))
    }
    expect(state["c1"].history).toHaveLength(TS_DASHBOARD.HISTORY_LENGTH)
    expect(state["c1"].history[0].t).toBe(5000)
  })

  it("keeps the last figures on a transient failure but clears them when the module is missing", () => {
    const loaded = reducer({}, statsFulfilled({ connectionId: "c1", snapshot: snapshot(0) }))
    const transient = reducer(loaded, statsFailed({ connectionId: "c1", error: "timeout", unsupported: false }))
    expect(transient["c1"]).toMatchObject({ status: ERROR, error: { message: "timeout", unsupported: false } })
    expect(transient["c1"].totals).not.toBeNull()

    const missing = reducer(loaded, statsFailed({ connectionId: "c1", error: "unknown command", unsupported: true }))
    expect(missing["c1"].totals).toBeNull()
    expect(missing["c1"].history).toEqual([])
  })

  it("tracks polling", () => {
    const started = reducer({}, pollingStarted({ connectionId: "c1" }))
    expect(started["c1"].polling).toBe(true)
    expect(reducer(started, pollingStopped({ connectionId: "c1" }))["c1"].polling).toBe(false)
  })

  it("drops string pool replies for a replaced top-k", () => {
    let state = reducer({}, stringPoolRequested({ connectionId: "c1", topK: 10 }))
    state = reducer(state, stringPoolRequested({ connectionId: "c1", topK: 50 }))
    const stale = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 10, nodes: [] }))
    expect(stale["c1"].stringPool.status).toBe(PENDING)
    const fresh = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 50, nodes: [] }))
    expect(fresh["c1"].stringPool.status).toBe(FULFILLED)
  })
})
