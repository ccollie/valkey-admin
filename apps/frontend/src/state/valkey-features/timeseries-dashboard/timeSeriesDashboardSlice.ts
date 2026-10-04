import { createSlice, type PayloadAction } from "@reduxjs/toolkit"
import * as R from "ramda"
import { ERROR, FULFILLED, PENDING, VALKEY } from "@common/src/constants.ts"
import {
  TS_DASHBOARD,
  aggregateTsModuleStats,
  type StringPoolNodeStats,
  type TsCommandKind,
  type TsDashboardSnapshot,
  type TsModuleStats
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
  commands: TsCommandRate[]
}

// One sample for the trend charts. Rates are null where the counters could not be compared.
export interface TsDashboardPoint {
  t: number
  series: number
  indexBytes: number
  internedBytes: number
  // Index plus string pool: what the module holds outside any key.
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

interface TsDashboardEntry {
  status: Status
  polling: boolean
  snapshot: TsDashboardSnapshot | null
  // Summed over primaries.
  totals: TsModuleStats | null
  rates: TsDashboardRates | null
  history: TsDashboardPoint[]
  error: TsDashboardError | null
  lastUpdatedAt: number | null
  stringPool: StringPoolState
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
  history: [],
  error: null,
  lastUpdatedAt: null,
  stringPool: emptyStringPool(),
})

const sameNodes = (a: TsDashboardSnapshot, b: TsDashboardSnapshot) =>
  R.equals(a.nodes.map((n) => n.nodeId).sort(), b.nodes.map((n) => n.nodeId).sort())

// Per-second rates between two snapshots. Returns null when the counters are not comparable:
// a node restarted (a counter went backwards), the primaries changed, or no time passed.
export function computeTsDashboardRates(
  prev: { snapshot: TsDashboardSnapshot; totals: TsModuleStats },
  next: { snapshot: TsDashboardSnapshot; totals: TsModuleStats },
): TsDashboardRates | null {
  const seconds = (next.snapshot.takenAt - prev.snapshot.takenAt) / 1000
  if (seconds <= 0 || !sameNodes(prev.snapshot, next.snapshot)) return null

  const before = new Map(prev.totals.commands.map((c) => [c.command, c]))
  const commands: TsCommandRate[] = []
  for (const stat of next.totals.commands) {
    // commandstats lists a command only once it has been called, so a missing entry is zero.
    const was = before.get(stat.command)
    const calls = stat.calls - (was?.calls ?? 0)
    const usec = stat.usec - (was?.usec ?? 0)
    const failed = stat.failedCalls - (was?.failedCalls ?? 0)
    if (calls < 0 || usec < 0 || failed < 0) return null
    commands.push({
      command: stat.command,
      kind: stat.kind,
      callsPerSec: calls / seconds,
      usecPerCall: calls > 0 ? usec / calls : null,
      failedPerSec: failed / seconds,
    })
  }
  const rejected = next.totals.promql.rejected - prev.totals.promql.rejected
  if (rejected < 0) return null

  const rateOf = (kind: TsCommandKind) =>
    commands.filter((c) => c.kind === kind).reduce((total, c) => total + c.callsPerSec, 0)
  return {
    ingestCallsPerSec: rateOf("ingest"),
    writeCallsPerSec: rateOf("write"),
    readCallsPerSec: rateOf("read"),
    promqlRejectedPerSec: rejected / seconds,
    commands: commands.sort((a, b) => b.callsPerSec - a.callsPerSec || a.command.localeCompare(b.command)),
  }
}

const toPoint = (takenAt: number, totals: TsModuleStats, rates: TsDashboardRates | null): TsDashboardPoint => ({
  t: takenAt,
  series: totals.index.series,
  indexBytes: totals.index.totalBytes,
  internedBytes: totals.internedStringsBytes,
  heapBytes: totals.index.totalBytes + totals.internedStringsBytes,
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
      const rates = entry.snapshot && entry.totals
        ? computeTsDashboardRates({ snapshot: entry.snapshot, totals: entry.totals }, { snapshot, totals })
        : null
      entry.status = FULFILLED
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
    stringPoolRequested: (state, action: PayloadAction<{ connectionId: string; topK: number }>) => {
      const { connectionId, topK } = action.payload
      const pool = entryFor(state, connectionId).stringPool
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
      pool.nodes = nodes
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
      pool.nodes = []
      pool.error = { message: error, unsupported }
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
} = timeSeriesDashboardSlice.actions
