import { describe, it, expect } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import {
  TS_DASHBOARD,
  aggregateTsModuleStats,
  parseTsModuleStats,
  type TsDashboardSnapshot,
  type TsMetric,
  type TsMetricsSource
} from "@common/src/timeseries-dashboard"
import reducer, {
  computeTsDashboardRates,
  computeTsMetricRates,
  metricsResetFailed,
  metricsResetRequested,
  pollingStarted,
  pollingStopped,
  statsFailed,
  statsFulfilled,
  statsRequested,
  stringPoolFulfilled,
  stringPoolRequested
} from "./timeSeriesDashboardSlice"

const node = (nodeId: string, { adds = 0, ranges = 0, rejected = 0, cancelled = 0, series = 1 } = {}) => ({
  nodeId,
  ...parseTsModuleStats({
    ts_index_series: String(series),
    ts_promql_queries_rejected_total: String(rejected),
    ts_promql_queries_cancelled_total: String(cancelled),
    "cmdstat_ts.add": `calls=${adds},usec=${adds * 10},failed_calls=0`,
    "cmdstat_ts.range": `calls=${ranges},usec=${ranges * 50},failed_calls=0`,
  }),
})

const snapshot = (
  takenAt: number,
  nodes = [node("n1")],
  metrics: TsMetric[] | null = null,
  metricsSource: TsMetricsSource | null = metrics && "debug",
): TsDashboardSnapshot => ({
  cluster: false,
  nodes,
  config: {},
  debug: { metrics, metricsSource, inflight: null, configParams: null, error: null },
  takenAt,
})
const withTotals = (s: TsDashboardSnapshot) => ({ snapshot: s, totals: aggregateTsModuleStats(s.nodes) })

describe("computeTsDashboardRates", () => {
  it("derives per-second rates and latency from counter deltas", () => {
    const rates = computeTsDashboardRates(
      withTotals(snapshot(0, [node("n1", { adds: 100, ranges: 10, rejected: 1, cancelled: 0 })])),
      withTotals(snapshot(10_000, [node("n1", { adds: 300, ranges: 20, rejected: 3, cancelled: 5 })])),
    )
    expect(rates).toMatchObject({
      ingestCallsPerSec: 20, readCallsPerSec: 1, writeCallsPerSec: 0, promqlRejectedPerSec: 0.2, promqlCancelledPerSec: 0.5,
    })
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

describe("computeTsMetricRates", () => {
  const metrics = (ops: number, observations: number, queued = 0): TsMetric[] => [
    { name: "fanout_operations_total", section: "fanout", description: "", kind: "counter", value: ops },
    { name: "exec_fanout_queued", section: "exec", description: "", kind: "gauge", value: queued },
    {
      name: "fanout_duration_seconds",
      section: "fanout",
      description: "",
      kind: "histogram",
      value: { count: observations, sum: observations * 0.001, buckets: [{ le: 0.001, count: observations }] },
    },
  ]

  it("rates counters and histograms but not gauges", () => {
    const rates = computeTsMetricRates(snapshot(0, undefined, metrics(10, 4)), snapshot(2000, undefined, metrics(30, 10, 3)))
    expect(rates?.fanout_operations_total).toEqual({ perSec: 10, interval: null })
    expect(rates?.fanout_duration_seconds.perSec).toBe(3)
    expect(rates?.fanout_duration_seconds.interval?.buckets).toEqual([{ le: 0.001, count: 6 }])
    expect(rates).not.toHaveProperty("exec_fanout_queued")
  })

  it("leaves out metrics that went backwards after METRICS RESET", () => {
    const rates = computeTsMetricRates(snapshot(0, undefined, metrics(10, 4)), snapshot(1000, undefined, metrics(2, 1)))
    expect(rates).toEqual({})
  })

  it("does not compare METRICS with its INFO fallback", () => {
    expect(computeTsMetricRates(
      snapshot(0, undefined, metrics(10, 4), "info"),
      snapshot(1000, undefined, metrics(30, 10), "debug"),
    )).toBeNull()
  })

  it("has nothing to compare without metrics on both sides", () => {
    expect(computeTsMetricRates(snapshot(0), snapshot(1000, undefined, metrics(1, 1)))).toBeNull()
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
    let state = reducer({}, stringPoolRequested({ connectionId: "c1", topK: 10, target: null }))
    state = reducer(state, stringPoolRequested({ connectionId: "c1", topK: 50, target: null }))
    const stale = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 10, nodes: [] }))
    expect(stale["c1"].stringPool.status).toBe(PENDING)
    const fresh = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 50, nodes: [] }))
    expect(fresh["c1"].stringPool.status).toBe(FULFILLED)
  })

  it("keeps each string pool target's result until the top-k changes", () => {
    const stats = (key: number) => ({ nodeId: "", stats: { total: { count: key } } }) as never
    const result = (nodeId: string) => ({ ...(stats(1) as object), nodeId }) as never
    let state = reducer({}, stringPoolRequested({ connectionId: "c1", topK: 10, target: "cluster" }))
    state = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 10, nodes: [result("cluster")] }))
    state = reducer(state, stringPoolRequested({ connectionId: "c1", topK: 10, target: "10.0.0.1:6379" }))
    state = reducer(state, stringPoolFulfilled({ connectionId: "c1", topK: 10, nodes: [result("10.0.0.1:6379")] }))
    expect(state["c1"].stringPool.nodes.map((n) => n.nodeId)).toEqual(["cluster", "10.0.0.1:6379"])

    state = reducer(state, stringPoolRequested({ connectionId: "c1", topK: 20, target: "cluster" }))
    expect(state["c1"].stringPool.nodes).toEqual([])
  })

  it("tracks a metrics reset", () => {
    let state = reducer({}, metricsResetRequested({ connectionId: "c1" }))
    expect(state["c1"].metricsReset.status).toBe(PENDING)
    state = reducer(state, metricsResetFailed({ connectionId: "c1", error: "NOPERM", unsupported: false }))
    expect(state["c1"].metricsReset).toEqual({ status: ERROR, error: { message: "NOPERM", unsupported: false } })
  })
})
