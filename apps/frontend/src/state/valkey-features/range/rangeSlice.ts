import { createAction, createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants.ts"
import {
  DEFAULT_RANGE_ADVANCED,
  type RangeAdvanced,
  type RangeCommand,
  type RangeSeriesRow
} from "@common/src/timeseries-range"
import type { MrangeAggregation, MrangeRange, MrangeSample, ResolvedRange } from "@common/src/timeseries-mrange"
import type { RootState } from "@/store.ts"
import type { GraphDisplayMode } from "@/components/timeseries-chart/legend-settings"
import { DEFAULT_MRANGE_RANGE, refFor } from "@/state/valkey-features/mrange/mrangeSlice"

// The RANGE view: queries on single keys, kept for the session, each with its latest run.
// It mirrors the MRANGE slice; nothing is persisted.

export interface RangeQuery {
  id: string
  // "A", "B", … "Z", "AA", …: names the query in the legend; never reused while the page is open.
  ref: string
  // A disabled query is skipped by Run all and left off the chart.
  enabled: boolean
  collapsed: boolean
  key: string
  // Plain text naming the query's line; empty names it "<ref>: <key>".
  legend: string
  aggregation: MrangeAggregation | null
  empty: boolean
  advanced: RangeAdvanced
}

export type RangeRunStatus = "pending" | "fulfilled" | "failed"

export interface RangeRun {
  // The command the run was made with: the chart names and colors its line by this key, so
  // editing the query before running it again does not relabel the samples already drawn.
  command: RangeCommand
  requestId: string
  status: RangeRunStatus
  // The command fields the run was made with, to tell when the query has been edited since.
  commandKey: string
  samples: MrangeSample[]
  // The server held back samples past RANGE.MAX_SAMPLES_PER_QUERY.
  truncated: boolean
  elapsedMs: number | null
  error: string | null
}

// How the chart draws each key: filled down to zero, or as a plain line.
export type RangeDisplayMode = Extract<GraphDisplayMode, "area" | "lines">

export interface RangeEntry {
  queries: RangeQuery[]
  // How many refs have been handed out, so removed letters are not reused.
  refCount: number
  range: MrangeRange
  // The range before the chart's first zoom, kept for Reset zoom; null when not zoomed.
  zoomOrigin: MrangeRange | null
  displayMode: RangeDisplayMode
  runs: Record<string, RangeRun>
  // The window of the latest run, which sets the chart's time axis.
  window: ResolvedRange | null
  lastRunAt: number | null
  // The server lacks the valkey-timeseries module.
  unsupported: boolean
}

interface RangeState {
  connections: Record<string, RangeEntry>
}

export const newRangeQuery = (id: string, ref: string): RangeQuery => ({
  id,
  ref,
  enabled: true,
  collapsed: false,
  key: "",
  legend: "",
  aggregation: null,
  empty: false,
  advanced: DEFAULT_RANGE_ADVANCED,
})

// The fields that go into the command; a change to any of them makes the last run stale.
export const rangeCommandKey = (q: RangeQuery): string => JSON.stringify([q.key, q.aggregation, q.empty, q.advanced])

export const toRangeCommand = (q: RangeQuery): RangeCommand => ({
  key: q.key,
  aggregation: q.aggregation,
  empty: q.empty,
  advanced: q.advanced,
})

const newEntry = (): RangeEntry => ({
  queries: [],
  refCount: 0,
  range: DEFAULT_MRANGE_RANGE,
  zoomOrigin: null,
  displayMode: "area",
  runs: {},
  window: null,
  lastRunAt: null,
  unsupported: false,
})

const addQuery = (entry: RangeEntry, id: string, from?: RangeQuery) => {
  const ref = refFor(entry.refCount++)
  entry.queries.push(from ? { ...from, id, ref, collapsed: false } : newRangeQuery(id, ref))
}

type ConnectionPayload<T = object> = PayloadAction<{ connectionId: string } & T>

export type RangeQueryChanges = Partial<Omit<RangeQuery, "id" | "ref">>

const rangeSlice = createSlice({
  name: VALKEY.RANGE.name,
  initialState: { connections: {} } as RangeState,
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
    queryChanged: (state, action: ConnectionPayload<{ queryId: string; changes: RangeQueryChanges }>) => {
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
    displayModeChanged: (state, action: ConnectionPayload<{ displayMode: RangeDisplayMode }>) => {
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
          command: RangeCommand
          window: ResolvedRange
          commandKey: string
          requestedAt: number
        }>,
      ) => {
        const { connectionId, queryId, requestId, command, window, commandKey, requestedAt } = action.payload
        const entry = state.connections[connectionId]
        if (!entry) return
        const previous = entry.runs[queryId]
        // Keeps the previous samples on the chart until the new ones arrive.
        entry.runs[queryId] = {
          command,
          requestId,
          status: "pending",
          commandKey,
          samples: previous?.samples ?? [],
          truncated: previous?.truncated ?? false,
          elapsedMs: null,
          error: null,
        }
        entry.window = window
        entry.lastRunAt = requestedAt
      },
      prepare: (payload: { connectionId: string; queryId: string; command: RangeCommand; window: ResolvedRange; commandKey: string }) =>
        ({ payload: { ...payload, requestId: nanoid(), requestedAt: Date.now() } }),
    },
    queryFulfilled: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; samples: MrangeSample[]; truncated: boolean; elapsedMs: number }>,
    ) => {
      const { connectionId, queryId, requestId, samples, truncated, elapsedMs } = action.payload
      const run = state.connections[connectionId]?.runs[queryId]
      // A reply to a run that has since been replaced, or a removed query, is dropped.
      if (!run || run.requestId !== requestId) return
      Object.assign(run, { status: "fulfilled", samples, truncated, elapsedMs, error: null })
    },
    queryFailed: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; error: string; unsupported: boolean; missingCommand?: string | null }>,
    ) => {
      const { connectionId, queryId, requestId, error, unsupported, missingCommand = null } = action.payload
      const entry = state.connections[connectionId]
      const run = entry?.runs[queryId]
      if (!entry || !run || run.requestId !== requestId) return
      Object.assign(run, { status: "failed", samples: [], truncated: false, elapsedMs: null, error })
      if (unsupported && !missingCommand) entry.unsupported = true
    },
  },
})

// Key completion: answered on the action stream by requestRangeKeys, so the slice keeps no state for it.
export const keysRequested = createAction(
  VALKEY.RANGE.keysRequested,
  (payload: { connectionId: string; prefix: string }) => ({ payload: { ...payload, requestId: nanoid() } }),
)
export const keysFulfilled = createAction<{ connectionId: string; requestId: string; keys: string[] }>(VALKEY.RANGE.keysFulfilled)
export const keysFailed = createAction<{ connectionId: string; requestId: string; error: string }>(VALKEY.RANGE.keysFailed)

// The key picker's search: answered on the action stream by requestRangeSeries, like key completion.
export const seriesRequested = createAction(
  VALKEY.RANGE.seriesRequested,
  (payload: { connectionId: string; selector: string }) => ({ payload: { ...payload, requestId: nanoid() } }),
)
export const seriesFulfilled = createAction<{ connectionId: string; requestId: string; rows: RangeSeriesRow[]; total: number }>(
  VALKEY.RANGE.seriesFulfilled,
)
export const seriesFailed = createAction<{ connectionId: string; requestId: string; error: string; unsupported: boolean }>(
  VALKEY.RANGE.seriesFailed,
)

export const selectRangeEntry = (connectionId: string) => (state: RootState): RangeEntry | undefined =>
  state[VALKEY.RANGE.name].connections[connectionId]

export const {
  pageOpened,
  queryAdded,
  queryDuplicated,
  queryRemoved,
  queryChanged,
  rangeChanged,
  displayModeChanged,
  queryRequested,
  queryFulfilled,
  queryFailed,
} = rangeSlice.actions

export default rangeSlice.reducer
