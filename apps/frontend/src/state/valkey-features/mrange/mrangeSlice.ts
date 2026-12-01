import { createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants.ts"
import {
  DEFAULT_MRANGE_ADVANCED,
  type MrangeAdvanced,
  type MrangeAggregation,
  type MrangeCommand,
  type MrangeGroupBy,
  type MrangeRange,
  type MrangeSeries,
  type ResolvedRange
} from "@common/src/timeseries-mrange"
import type { RootState } from "@/store.ts"
import { DEFAULT_LEGEND_SETTINGS, type GraphLegendSettings, type LineAreaMode } from "@/components/timeseries-chart/legend-settings"

// The MRANGE view: queries kept for the session, each with its latest run. Nothing is persisted.

export interface MrangeQuery {
  id: string
  // "A", "B", … "Z", "AA", …: names the query in the legend; never reused while the page is open.
  ref: string
  // A disabled query is skipped by Run all and left off the chart.
  enabled: boolean
  collapsed: boolean
  // One selector per line, each sent as its own FILTER argument.
  filter: string
  // A "{{label}}" template naming the query's series; empty names them "<ref>: <series>".
  legend: string
  aggregation: MrangeAggregation | null
  empty: boolean
  groupBy: MrangeGroupBy | null
  advanced: MrangeAdvanced
}

export type MrangeRunStatus = "pending" | "fulfilled" | "failed"

export interface MrangeRun {
  requestId: string
  status: MrangeRunStatus
  // The command fields the run was made with, to tell when the query has been edited since.
  commandKey: string
  series: MrangeSeries[]
  totalSeries: number
  elapsedMs: number | null
  error: string | null
}

export interface MrangeEntry {
  queries: MrangeQuery[]
  // How many refs have been handed out, so removed letters are not reused.
  refCount: number
  range: MrangeRange
  // The range before the chart's first zoom, kept for Reset zoom; null when not zoomed. It lives
  // here, not in the chart, because the chart unmounts on an error or an empty result.
  zoomOrigin: MrangeRange | null
  legend: GraphLegendSettings
  // How the chart draws each series: filled down to zero, or as a plain line.
  displayMode: LineAreaMode
  runs: Record<string, MrangeRun>
  // The window of the latest run, which sets the chart's time axis.
  window: ResolvedRange | null
  lastRunAt: number | null
  // The server lacks the valkey-timeseries module.
  unsupported: boolean
}

interface MrangeState {
  connections: Record<string, MrangeEntry>
}

export const DEFAULT_MRANGE_RANGE: MrangeRange = { kind: "relative", durationMs: 60 * 60 * 1000 }

// 0 → "A", 25 → "Z", 26 → "AA".
export const refFor = (n: number): string =>
  (n >= 26 ? refFor(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26))

export const newQuery = (id: string, ref: string): MrangeQuery => ({
  id,
  ref,
  enabled: true,
  collapsed: false,
  filter: "",
  legend: "",
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
})

// The fields that go into the command; a change to any of them makes the last run stale.
export const commandKey = (q: MrangeQuery): string =>
  JSON.stringify([q.filter, q.aggregation, q.empty, q.groupBy, q.advanced])

const newEntry = (): MrangeEntry => ({
  queries: [],
  refCount: 0,
  range: DEFAULT_MRANGE_RANGE,
  zoomOrigin: null,
  legend: DEFAULT_LEGEND_SETTINGS,
  displayMode: "area",
  runs: {},
  window: null,
  lastRunAt: null,
  unsupported: false,
})

const addQuery = (entry: MrangeEntry, id: string, from?: MrangeQuery) => {
  const ref = refFor(entry.refCount++)
  entry.queries.push(from ? { ...from, id, ref, collapsed: false } : newQuery(id, ref))
}

type ConnectionPayload<T = object> = PayloadAction<{ connectionId: string } & T>

export type MrangeQueryChanges = Partial<Omit<MrangeQuery, "id" | "ref">>

const mrangeSlice = createSlice({
  name: VALKEY.MRANGE.name,
  initialState: { connections: {} } as MrangeState,
  reducers: {
    // The first visit starts with one empty query.
    pageOpened: {
      reducer: (state, action: ConnectionPayload<{ queryId: string }>) => {
        const { connectionId, queryId } = action.payload
        if (state.connections[connectionId]) return
        const entry = newEntry()
        addQuery(entry, queryId)
        state.connections[connectionId] = entry
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, queryId: nanoid() } }),
    },
    queryAdded: {
      reducer: (state, action: ConnectionPayload<{ queryId: string }>) => {
        const { connectionId, queryId } = action.payload
        addQuery((state.connections[connectionId] ??= newEntry()), queryId)
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, queryId: nanoid() } }),
    },
    queryDuplicated: {
      reducer: (state, action: ConnectionPayload<{ queryId: string; newQueryId: string }>) => {
        const { connectionId, queryId, newQueryId } = action.payload
        const entry = state.connections[connectionId]
        const source = entry?.queries.find((q) => q.id === queryId)
        if (entry && source) addQuery(entry, newQueryId, source)
      },
      prepare: (payload: { connectionId: string; queryId: string }) => ({ payload: { ...payload, newQueryId: nanoid() } }),
    },
    queryRemoved: (state, action: ConnectionPayload<{ queryId: string }>) => {
      const { connectionId, queryId } = action.payload
      const entry = state.connections[connectionId]
      if (!entry) return
      entry.queries = entry.queries.filter((q) => q.id !== queryId)
      delete entry.runs[queryId]
    },
    queryChanged: (state, action: ConnectionPayload<{ queryId: string; changes: MrangeQueryChanges }>) => {
      const { connectionId, queryId, changes } = action.payload
      const query = state.connections[connectionId]?.queries.find((q) => q.id === queryId)
      if (query) Object.assign(query, changes)
    },
    // A zoom passes the range from before it as `zoomOrigin`, and Reset zoom passes null. Any
    // other change omits it, which clears it, since a hand-set range leaves nothing to reset to.
    rangeChanged: (state, action: ConnectionPayload<{ range: MrangeRange; zoomOrigin?: MrangeRange | null }>) => {
      const { connectionId, range, zoomOrigin } = action.payload
      const entry = (state.connections[connectionId] ??= newEntry())
      entry.range = range
      entry.zoomOrigin = zoomOrigin ?? null
    },
    legendChanged: (state, action: ConnectionPayload<{ changes: Partial<GraphLegendSettings> }>) => {
      const entry = state.connections[action.payload.connectionId]
      if (entry) entry.legend = { ...entry.legend, ...action.payload.changes }
    },
    displayModeChanged: (state, action: ConnectionPayload<{ displayMode: LineAreaMode }>) => {
      const { connectionId, displayMode } = action.payload
      const entry = (state.connections[connectionId] ??= newEntry())
      entry.displayMode = displayMode
    },
    queryRequested: {
      reducer: (
        state,
        action: ConnectionPayload<{
          queryId: string
          requestId: string
          command: MrangeCommand
          window: ResolvedRange
          commandKey: string
          requestedAt: number
        }>,
      ) => {
        const { connectionId, queryId, requestId, window, commandKey, requestedAt } = action.payload
        const entry = state.connections[connectionId]
        if (!entry) return
        const previous = entry.runs[queryId]
        // Keeps the previous series on the chart until the new ones arrive.
        entry.runs[queryId] = {
          requestId,
          status: "pending",
          commandKey,
          series: previous?.series ?? [],
          totalSeries: previous?.totalSeries ?? 0,
          elapsedMs: null,
          error: null,
        }
        entry.window = window
        entry.lastRunAt = requestedAt
      },
      prepare: (payload: { connectionId: string; queryId: string; command: MrangeCommand; window: ResolvedRange; commandKey: string }) =>
        ({ payload: { ...payload, requestId: nanoid(), requestedAt: Date.now() } }),
    },
    queryFulfilled: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; series: MrangeSeries[]; totalSeries: number; elapsedMs: number }>,
    ) => {
      const { connectionId, queryId, requestId, series, totalSeries, elapsedMs } = action.payload
      const run = state.connections[connectionId]?.runs[queryId]
      // A reply to a run that has since been replaced is dropped.
      if (!run || run.requestId !== requestId) return
      Object.assign(run, { status: "fulfilled", series, totalSeries, elapsedMs, error: null })
    },
    queryFailed: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; error: string; unsupported: boolean; missingCommand?: string | null }>,
    ) => {
      const { connectionId, queryId, requestId, error, unsupported, missingCommand = null } = action.payload
      const entry = state.connections[connectionId]
      const run = entry?.runs[queryId]
      if (!entry || !run || run.requestId !== requestId) return
      Object.assign(run, { status: "failed", series: [], totalSeries: 0, elapsedMs: null, error })
      if (unsupported && !missingCommand) entry.unsupported = true
    },
  },
})

export const selectMrangeEntry = (connectionId: string) => (state: RootState): MrangeEntry | undefined =>
  state[VALKEY.MRANGE.name].connections[connectionId]

export const {
  pageOpened,
  queryAdded,
  queryDuplicated,
  queryRemoved,
  queryChanged,
  rangeChanged,
  legendChanged,
  displayModeChanged,
  queryRequested,
  queryFulfilled,
  queryFailed,
} = mrangeSlice.actions

export default mrangeSlice.reducer
