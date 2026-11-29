import { createSlice, type PayloadAction } from "@reduxjs/toolkit"
import * as R from "ramda"
import { ERROR, FULFILLED, PENDING, VALKEY } from "@common/src/constants.ts"
import {
  TS_DASHBOARD,
  aggregateTsModuleStats,
  type StringPoolNodeStats,
  type TsCommandKind,
  type TsCommandStat,
  type TsDashboardSnapshot,
  type TsHistogram,
  type TsModuleStats,
  type TsNodeStats
} from "@common/src/timeseries-dashboard"
import type { RootState } from "@/store.ts"

type Status = typeof PENDING | typeof FULFILLED | typeof ERROR

export interface TsDashboardError {
  message: string
  // The server has no valkey-timeseries module.
  unsupported: boolean
}

export interface TsCommandRate {
  command: string
  kind: TsCommandKind
  callsPerSec: number
  // Null when the command was not called during the interval.
  usecPerCall: number | null
  failedPerSec: number
}

export interface TsDashboardRates {
  ingestCallsPerSec: number
  writeCallsPerSec: number
  readCallsPerSec: number
  promqlRejectedPerSec: number
  promqlCancelledPerSec: number
  commands: TsCommandRate[]
}

export interface TsMetricRate {
  // Increments per second for a counter, observations per second for a histogram.
  perSec: number
  // Histograms only: the observations made during the interval.
  interval: TsHistogram | null
}

// One sample for the trend charts. Rates are null where the counters could not be compared.
export interface TsDashboardPoint {
  t: number
  series: number
  indexBytes: number
  internedBytes: number
  // Index, string pool, and PromQL query cache: what the module holds outside any key.
  heapBytes: number
  promqlRunning: number
  promqlQueued: number
  ingestCallsPerSec: number | null
  readCallsPerSec: number | null
  promqlRejectedPerSec: number | null
}

interface StringPoolState {
  topK: number
  status: Status | null
  nodes: StringPoolNodeStats[]
  error: TsDashboardError | null
  lastUpdatedAt: number | null
}

interface MetricsResetState {
  status: Status | null
  error: TsDashboardError | null
}

interface TsDashboardEntry {
  status: Status
  polling: boolean
  snapshot: TsDashboardSnapshot | null
  // Summed over primaries.
  totals: TsModuleStats | null
  rates: TsDashboardRates | null
  // TS._DEBUG METRICS counters and histograms, keyed by metric name. A metric is missing where it
  // could not be compared, such as right after METRICS RESET.
  metricRates: Record<string, TsMetricRate> | null
  history: TsDashboardPoint[]
  error: TsDashboardError | null
  lastUpdatedAt: number | null
  stringPool: StringPoolState
  metricsReset: MetricsResetState
}

// Keyed by connectionId.
type TsDashboardState = Record<string, TsDashboardEntry>

const emptyStringPool = (): StringPoolState => ({
  topK: TS_DASHBOARD.DEFAULT_STRING_POOL_TOP_K,
  status: null,
  nodes: [],
  error: null,
  lastUpdatedAt: null,
})

const emptyEntry = (): TsDashboardEntry => ({
  status: PENDING,
  polling: false,
  snapshot: null,
  totals: null,
  rates: null,
  metricRates: null,
  history: [],
  error: null,
  lastUpdatedAt: null,
  stringPool: emptyStringPool(),
  metricsReset: { status: null, error: null },
})

const sameNodes = (a: TsDashboardSnapshot, b: TsDashboardSnapshot) =>
  R.equals(a.nodes.map((n) => n.nodeId).sort(), b.nodes.map((n) => n.nodeId).sort())

// One node's counter increases over an interval. A counter that went backwards means its family
// restarted from zero: commandstats after a restart or CONFIG RESETSTAT, the PromQL pool's counters
// after a restart. That family then counts from zero, as Prometheus' rate() does, so the node still
// contributes what it did since the reset and no other node loses its rate.
interface NodeDeltas {
  commands: TsCommandStat[]
  rejected: number
  cancelled: number
}

function nodeDeltas(prev: TsNodeStats, next: TsNodeStats): NodeDeltas {
  // commandstats lists a command only once it has been called, so a missing entry is zero.
  const before = new Map(prev.commands.map((c) => [c.command, c]))
  const commandsReset = next.commands.some((stat) => {
    const was = before.get(stat.command)
    return was !== undefined && (stat.calls < was.calls || stat.usec < was.usec || stat.failedCalls < was.failedCalls)
  }) || prev.commands.some((was) => was.calls > 0 && !next.commands.some((stat) => stat.command === was.command))
  const commands = next.commands.map((stat) => {
    const was = commandsReset ? undefined : before.get(stat.command)
    return {
      ...stat,
      calls: stat.calls - (was?.calls ?? 0),
      usec: stat.usec - (was?.usec ?? 0),
      failedCalls: stat.failedCalls - (was?.failedCalls ?? 0),
      rejectedCalls: stat.rejectedCalls - (was?.rejectedCalls ?? 0),
    }
  })
  const promqlReset = next.promql.rejected < prev.promql.rejected || next.promql.cancelled < prev.promql.cancelled
  const since = promqlReset ? { rejected: 0, cancelled: 0 } : prev.promql
  return {
    commands,
    rejected: next.promql.rejected - since.rejected,
    cancelled: next.promql.cancelled - since.cancelled,
  }
}

// Per-second rates between two snapshots, computed on each node and then summed, so a node that
// restarted (or ran CONFIG RESETSTAT) counts from zero without blanking the others. Returns null
// when the nodes changed (a failover or resharding) or no time passed.
export function computeTsDashboardRates(prev: TsDashboardSnapshot, next: TsDashboardSnapshot): TsDashboardRates | null {
  const seconds = (next.takenAt - prev.takenAt) / 1000
  if (seconds <= 0 || !sameNodes(prev, next)) return null

  const prevNodes = new Map(prev.nodes.map((node) => [node.nodeId, node]))
  const deltas = next.nodes.map((node) => nodeDeltas(prevNodes.get(node.nodeId)!, node))

  const byCommand = new Map<string, TsCommandStat>()
  for (const stat of deltas.flatMap((d) => d.commands)) {
    const sum = byCommand.get(stat.command)
    if (sum) {
      sum.calls += stat.calls
      sum.usec += stat.usec
      sum.failedCalls += stat.failedCalls
    } else {
      byCommand.set(stat.command, { ...stat })
    }
  }
  const commands: TsCommandRate[] = [...byCommand.values()].map((stat) => ({
    command: stat.command,
    kind: stat.kind,
    callsPerSec: stat.calls / seconds,
    usecPerCall: stat.calls > 0 ? stat.usec / stat.calls : null,
    failedPerSec: stat.failedCalls / seconds,
  }))
  const sum = (pick: (d: NodeDeltas) => number) => deltas.reduce((total, d) => total + pick(d), 0)

  const rateOf = (kind: TsCommandKind) =>
    commands.filter((c) => c.kind === kind).reduce((total, c) => total + c.callsPerSec, 0)
  return {
    ingestCallsPerSec: rateOf("ingest"),
    writeCallsPerSec: rateOf("write"),
    readCallsPerSec: rateOf("read"),
    promqlRejectedPerSec: sum((d) => d.rejected) / seconds,
    promqlCancelledPerSec: sum((d) => d.cancelled) / seconds,
    commands: commands.sort((a, b) => b.callsPerSec - a.callsPerSec || a.command.localeCompare(b.command)),
  }
}

function intervalHistogram(prev: TsHistogram, next: TsHistogram): TsHistogram | null {
  const count = next.count - prev.count
  const sameBounds = prev.buckets.length === next.buckets.length &&
    prev.buckets.every((bucket, i) => bucket.le === next.buckets[i].le)
  if (count < 0 || !sameBounds) return null
  const buckets = next.buckets.map((bucket, i) => ({ le: bucket.le, count: bucket.count - prev.buckets[i].count }))
  if (buckets.some((bucket) => bucket.count < 0)) return null
  return { count, sum: next.sum - prev.sum, buckets }
}

// Per-second rates for TS._DEBUG METRICS between two snapshots, which also need the same nodes and
// some time between them. Counters are compared one by one: METRICS RESET rebases them without
// touching commandstats, so only the metrics lose their rate for that interval. Nothing compares
// across a switch between METRICS and its INFO fallback, whose counters ignore the reset baseline.
export function computeTsMetricRates(
  prev: TsDashboardSnapshot,
  next: TsDashboardSnapshot,
): Record<string, TsMetricRate> | null {
  const seconds = (next.takenAt - prev.takenAt) / 1000
  const before = new Map(prev.debug?.metrics?.map((metric) => [metric.name, metric]))
  if (seconds <= 0 || before.size === 0 || !next.debug?.metrics || !sameNodes(prev, next)) return null
  if (prev.debug.metricsSource !== next.debug.metricsSource) return null

  const rates: Record<string, TsMetricRate> = {}
  for (const metric of next.debug.metrics) {
    const was = before.get(metric.name)
    if (metric.kind === "counter" && was?.kind === "counter") {
      const delta = metric.value - was.value
      if (delta >= 0) rates[metric.name] = { perSec: delta / seconds, interval: null }
    } else if (metric.kind === "histogram" && was?.kind === "histogram") {
      const interval = intervalHistogram(was.value, metric.value)
      if (interval) rates[metric.name] = { perSec: interval.count / seconds, interval }
    }
  }
  return rates
}

const toPoint = (takenAt: number, totals: TsModuleStats, rates: TsDashboardRates | null): TsDashboardPoint => ({
  t: takenAt,
  series: totals.index.series,
  indexBytes: totals.index.totalBytes,
  internedBytes: totals.internedStringsBytes,
  heapBytes: totals.index.totalBytes + totals.internedStringsBytes + totals.promql.cache.bytes,
  promqlRunning: totals.promql.running,
  promqlQueued: totals.promql.queued,
  ingestCallsPerSec: rates?.ingestCallsPerSec ?? null,
  readCallsPerSec: rates?.readCallsPerSec ?? null,
  promqlRejectedPerSec: rates?.promqlRejectedPerSec ?? null,
})

const NO_HISTORY: TsDashboardPoint[] = []
const NO_NODES: StringPoolNodeStats[] = []
const path = (connectionId: string, ...rest: string[]) => [VALKEY.TIMESERIES_DASHBOARD.name, connectionId, ...rest]

export const selectTsDashboardStatus = (connectionId: string) => (state: RootState) =>
  R.path<Status>(path(connectionId, "status"), state)

export const selectTsDashboardPolling = (connectionId: string) => (state: RootState) =>
  R.pathOr<boolean>(false, path(connectionId, "polling"), state)

export const selectTsDashboardSnapshot = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardSnapshot | null>(null, path(connectionId, "snapshot"), state)

export const selectTsDashboardTotals = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsModuleStats | null>(null, path(connectionId, "totals"), state)

export const selectTsDashboardRates = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardRates | null>(null, path(connectionId, "rates"), state)

export const selectTsMetricRates = (connectionId: string) => (state: RootState) =>
  R.pathOr<Record<string, TsMetricRate> | null>(null, path(connectionId, "metricRates"), state)

export const selectTsMetricsResetStatus = (connectionId: string) => (state: RootState) =>
  R.pathOr<Status | null>(null, path(connectionId, "metricsReset", "status"), state)

export const selectTsMetricsResetError = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardError | null>(null, path(connectionId, "metricsReset", "error"), state)

export const selectTsDashboardHistory = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardPoint[]>(NO_HISTORY, path(connectionId, "history"), state)

export const selectTsDashboardError = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardError | null>(null, path(connectionId, "error"), state)

export const selectTsDashboardLastUpdatedAt = (connectionId: string) => (state: RootState) =>
  R.pathOr<number | null>(null, path(connectionId, "lastUpdatedAt"), state)

export const selectTsStringPoolStatus = (connectionId: string) => (state: RootState) =>
  R.pathOr<Status | null>(null, path(connectionId, "stringPool", "status"), state)

export const selectTsStringPoolNodes = (connectionId: string) => (state: RootState) =>
  R.pathOr<StringPoolNodeStats[]>(NO_NODES, path(connectionId, "stringPool", "nodes"), state)

export const selectTsStringPoolError = (connectionId: string) => (state: RootState) =>
  R.pathOr<TsDashboardError | null>(null, path(connectionId, "stringPool", "error"), state)

export const selectTsStringPoolTopK = (connectionId: string) => (state: RootState) =>
  R.pathOr<number>(TS_DASHBOARD.DEFAULT_STRING_POOL_TOP_K, path(connectionId, "stringPool", "topK"), state)

const entryFor = (state: TsDashboardState, connectionId: string) =>
  (state[connectionId] ??= emptyEntry())

const timeSeriesDashboardSlice = createSlice({
  name: VALKEY.TIMESERIES_DASHBOARD.name,
  initialState: {} as TsDashboardState,
  reducers: {
    // Manual refresh. Polled requests go straight to the socket so the page does not flicker.
    statsRequested: (state, action: PayloadAction<{ connectionId: string }>) => {
      const entry = entryFor(state, action.payload.connectionId)
      entry.status = PENDING
    },
    statsFulfilled: (
      state,
      action: PayloadAction<{ connectionId: string; snapshot: TsDashboardSnapshot }>,
    ) => {
      const { connectionId, snapshot } = action.payload
      const entry = entryFor(state, connectionId)
      const totals = aggregateTsModuleStats(snapshot.nodes)
      const rates = entry.snapshot ? computeTsDashboardRates(entry.snapshot, snapshot) : null
      entry.status = FULFILLED
      entry.metricRates = entry.snapshot ? computeTsMetricRates(entry.snapshot, snapshot) : null
      entry.snapshot = snapshot
      entry.totals = totals
      entry.rates = rates
      entry.history = [...entry.history, toPoint(snapshot.takenAt, totals, rates)].slice(-TS_DASHBOARD.HISTORY_LENGTH)
      entry.error = null
      entry.lastUpdatedAt = Date.now()
    },
    statsFailed: (
      state,
      action: PayloadAction<{ connectionId: string; error: string; unsupported: boolean }>,
    ) => {
      const { connectionId, error, unsupported } = action.payload
      const entry = entryFor(state, connectionId)
      entry.status = ERROR
      entry.error = { message: error, unsupported }
      // A transient failure leaves the last figures on screen; a missing module has none.
      if (unsupported) {
        entry.snapshot = null
        entry.totals = null
        entry.rates = null
        entry.metricRates = null
        entry.history = []
      }
    },
    pollingStarted: (state, action: PayloadAction<{ connectionId: string }>) => {
      entryFor(state, action.payload.connectionId).polling = true
    },
    pollingStopped: (state, action: PayloadAction<{ connectionId: string }>) => {
      const entry = state[action.payload.connectionId]
      if (entry) entry.polling = false
    },
    stringPoolRequested: (
      state,
      action: PayloadAction<{ connectionId: string; topK: number; target: string | null }>,
    ) => {
      const { connectionId, topK } = action.payload
      const pool = entryFor(state, connectionId).stringPool
      // Results for other targets were listed with the old top-k.
      if (pool.topK !== topK) pool.nodes = []
      pool.topK = topK
      pool.status = PENDING
      pool.error = null
    },
    stringPoolFulfilled: (
      state,
      action: PayloadAction<{ connectionId: string; topK: number; nodes: StringPoolNodeStats[] }>,
    ) => {
      const { connectionId, topK, nodes } = action.payload
      const pool = state[connectionId]?.stringPool
      // A reply for a top-k the user has since changed is dropped.
      if (!pool || pool.topK !== topK) return
      pool.status = FULFILLED
      // One target per request; earlier targets stay viewable.
      const fresh = new Set(nodes.map((node) => node.nodeId))
      pool.nodes = [...pool.nodes.filter((node) => !fresh.has(node.nodeId)), ...nodes]
      pool.error = null
      pool.lastUpdatedAt = Date.now()
    },
    stringPoolFailed: (
      state,
      action: PayloadAction<{ connectionId: string; topK: number; error: string; unsupported: boolean }>,
    ) => {
      const { connectionId, topK, error, unsupported } = action.payload
      const pool = state[connectionId]?.stringPool
      if (!pool || pool.topK !== topK) return
      pool.status = ERROR
      pool.error = { message: error, unsupported }
    },
    metricsResetRequested: (state, action: PayloadAction<{ connectionId: string }>) => {
      entryFor(state, action.payload.connectionId).metricsReset = { status: PENDING, error: null }
    },
    metricsResetFulfilled: (state, action: PayloadAction<{ connectionId: string }>) => {
      const entry = state[action.payload.connectionId]
      if (entry) entry.metricsReset = { status: FULFILLED, error: null }
    },
    metricsResetFailed: (
      state,
      action: PayloadAction<{ connectionId: string; error: string; unsupported: boolean }>,
    ) => {
      const { connectionId, error, unsupported } = action.payload
      const entry = state[connectionId]
      if (entry) entry.metricsReset = { status: ERROR, error: { message: error, unsupported } }
    },
  },
})

export default timeSeriesDashboardSlice.reducer
export const {
  statsRequested,
  statsFulfilled,
  statsFailed,
  pollingStarted,
  pollingStopped,
  stringPoolRequested,
  stringPoolFulfilled,
  stringPoolFailed,
  metricsResetRequested,
  metricsResetFulfilled,
  metricsResetFailed,
} = timeSeriesDashboardSlice.actions
