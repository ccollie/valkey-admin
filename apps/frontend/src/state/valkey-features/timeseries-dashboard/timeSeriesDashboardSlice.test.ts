import { describe, it, expect } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import {
  TS_DASHBOARD,
  parseTsModuleStats,
  type TsDashboardSnapshot,
  type TsMetric,
  type TsMetricsSource
} from "@common/src/timeseries-dashboard"
import reducer, {
  computeTsDashboardRates,
  computeTsMetricRates,
  pollingStarted,
  pollingStopped,
  statsFailed,
  statsFulfilled,
  statsRequested,
  stringPoolFulfilled,
  stringPoolRequested
} from "./timeSeriesDashboardSlice"

const node = (
  nodeId: string,
  { adds = 0, ranges = 0, rejected = 0, cancelled = 0, series = 1, dbLines = { 0: series } as Record<number, number> | null } = {},
) => ({
  nodeId,
  ...parseTsModuleStats({
    ts_index_series: String(series),
    ...(dbLines
      ? {
        ts_index_memory_measured_timestamp_seconds: "1",
        ...Object.fromEntries(Object.entries(dbLines).map(([db, n]) => [`ts_index_db${db}`, `series=${n},terms=0`])),
      }
      : {}),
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
  db = 0,
): TsDashboardSnapshot => ({
  cluster: false,
  db,
  nodes,
  config: {},
  debug: { metrics, metricsSource, inflight: null, configParams: null, error: null },
  takenAt,
})

describe("computeTsDashboardRates", () => {
  it("derives per-second rates and latency from counter deltas", () => {
    const rates = computeTsDashboardRates(
      snapshot(0, [node("n1", { adds: 100, ranges: 10, rejected: 1, cancelled: 0 })]),
      snapshot(10_000, [node("n1", { adds: 300, ranges: 20, rejected: 3, cancelled: 5 })]),
    )
    expect(rates).toMatchObject({
      ingestCallsPerSec: 20, readCallsPerSec: 1, writeCallsPerSec: 0, promqlRejectedPerSec: 0.2, promqlCancelledPerSec: 0.5,
    })
    expect(rates?.commands[0]).toEqual({
      command: "ts.add", kind: "ingest", callsPerSec: 20, usecPerCall: 10, failedPerSec: 0,
    })
  })

  it("sums each node's rate, weighting latency by calls", () => {
    const rates = computeTsDashboardRates(
      snapshot(0, [node("a", { adds: 0 }), node("b", { ranges: 0 })]),
      snapshot(10_000, [node("a", { adds: 100 }), node("b", { adds: 300, ranges: 50 })]),
    )
    expect(rates).toMatchObject({ ingestCallsPerSec: 40, readCallsPerSec: 5 })
    expect(rates?.commands.find((c) => c.command === "ts.add")?.usecPerCall).toBe(10)
  })

  it("has no latency for a command not called during the interval", () => {
    const s = snapshot(0, [node("n1", { adds: 5 })])
    const rates = computeTsDashboardRates(s, { ...s, takenAt: 1000 })
    expect(rates?.commands.find((c) => c.command === "ts.add")?.usecPerCall).toBeNull()
  })

  it("counts a restarted node from zero without blanking the others", () => {
    const rates = computeTsDashboardRates(
      snapshot(0, [node("a", { adds: 1000, ranges: 10, rejected: 7 }), node("b", { adds: 100 })]),
      // a restarted: every counter starts over, though ts.range has since passed its old count.
      snapshot(10_000, [node("a", { adds: 40, ranges: 30, rejected: 2 }), node("b", { adds: 200 })]),
    )
    expect(rates).toMatchObject({ ingestCallsPerSec: 14, readCallsPerSec: 3, promqlRejectedPerSec: 0.2 })
  })

  it("treats a command gone from commandstats as CONFIG RESETSTAT", () => {
    const rates = computeTsDashboardRates(
      snapshot(0, [{ ...node("a", { adds: 50 }), commands: node("a", { adds: 50, ranges: 500 }).commands }]),
      snapshot(10_000, [{ ...node("a"), commands: node("a", { adds: 60 }).commands.filter((c) => c.command === "ts.add") }]),
    )
    expect(rates?.ingestCallsPerSec).toBe(6)
  })

  it("gives up when the nodes change or no time passed", () => {
    expect(computeTsDashboardRates(snapshot(0, [node("n1")]), snapshot(1000, [node("n2")]))).toBeNull()
    expect(computeTsDashboardRates(snapshot(1000, [node("n1")]), snapshot(1000, [node("n1")]))).toBeNull()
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

  it("does not compare a cluster's metrics across a change in the nodes METRICS summed, replicas included", () => {
    const withNodes = (ops: number, nodes: string[]): TsMetric[] => [
      { name: "fanout_operations_total", section: "fanout", description: "", kind: "counter", value: ops },
      {
        name: "exec_fanout_queued",
        section: "exec",
        description: "",
        kind: "gauge",
        value: Object.fromEntries(nodes.map((n) => [n, 0])),
      },
    ]
    // The primary n1 stays; a replica joins.
    expect(computeTsMetricRates(
      snapshot(0, undefined, withNodes(10, ["n1", "r1"])),
      snapshot(1000, undefined, withNodes(30, ["n1", "r1", "r2"])),
    )).toBeNull()
    expect(computeTsMetricRates(
      snapshot(0, undefined, withNodes(10, ["r1", "n1"])),
      snapshot(1000, undefined, withNodes(30, ["n1", "r1"])),
    )?.fanout_operations_total.perSec).toBe(20)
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

  it("charts the series of the connection's database, not of the whole server", () => {
    const nodes = [node("a", { series: 9, dbLines: { 0: 6, 2: 3 } }), node("b", { series: 1, dbLines: { 2: 1 } })]
    let state = reducer({}, statsFulfilled({ connectionId: "c1", snapshot: snapshot(0, nodes, null, null, 2) }))
    state = reducer(state, statsFulfilled({ connectionId: "c1", snapshot: snapshot(1000, nodes, null, null, 1) }))
    expect(state["c1"].history.map((p) => p.series)).toEqual([4, 0])
  })

  it("has no series history on a module without the database lines", () => {
    const state = reducer({}, statsFulfilled({ connectionId: "c1", snapshot: snapshot(0, [node("a", { dbLines: null })]) }))
    expect(state["c1"].history[0].series).toBeNull()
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
})
