import { createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants.ts"
import {
  DEFAULT_OUTLIER_PARAMS,
  buildOutliersArgs,
  type OutlierDirection,
  type OutlierMethod,
  type OutlierParams,
  type OutliersCommand,
  type OutliersPayload
} from "@common/src/timeseries-outliers"
import type { MrangeRange, ResolvedRange } from "@common/src/timeseries-mrange"
import type { RootState } from "@/store.ts"
import type { LineAreaMode } from "@/components/timeseries-chart/legend-settings"
import { DEFAULT_MRANGE_RANGE } from "@/state/valkey-features/mrange/mrangeSlice"

// The ANOMALIES view: one TS.OUTLIERS query per connection, kept for the session, with its latest run.
// It mirrors the RANGE slice, with a single query in place of a list; nothing is persisted.

export interface AnomaliesQuery {
  key: string
  method: OutlierMethod
  params: OutlierParams
  direction: OutlierDirection
}

export type AnomaliesRunStatus = "pending" | "fulfilled" | "failed"

// Why the server could not score the key, when it can tell.
export type AnomaliesFailureReason = "missingKey" | "tooFewSamples"

export interface AnomaliesRun {
  // The command this run sends, or sent.
  command: OutliersCommand
  requestId: string
  status: AnomaliesRunStatus
  // The command the run was made with, to tell when the query has been edited since.
  commandKey: string
  result: OutliersPayload | null
  // The command that produced `result`. It is kept with the result, so the chart labels the line it
  // draws by the key it was scored under: while a re-run is pending `command` is already the new
  // one but `result` is still the old. Null whenever `result` is.
  resultCommand: OutliersCommand | null
  elapsedMs: number | null
  error: string | null
  reason: AnomaliesFailureReason | null
}

export interface AnomaliesEntry {
  query: AnomaliesQuery
  range: MrangeRange
  // The range before the chart's first zoom, kept for Reset zoom; null when not zoomed.
  zoomOrigin: MrangeRange | null
  // How the chart draws the line: filled down to zero, or as a plain line.
  displayMode: LineAreaMode
  // Draws the normal band of a fence method behind the line.
  showFences: boolean
  run: AnomaliesRun | null
  // The window of the latest run, which sets the chart's time axis.
  window: ResolvedRange | null
  lastRunAt: number | null
  // The server lacks the valkey-timeseries module.
  unsupported: boolean
  // The module is there but lacks this command, which only some builds include.
  missingCommand: string | null
}

interface AnomaliesState {
  connections: Record<string, AnomaliesEntry>
}

export const toOutliersCommand = (q: AnomaliesQuery): OutliersCommand => ({
  key: q.key,
  method: q.method,
  params: q.params,
  direction: q.direction,
})

// The command the query sends, minus the window: a change to anything it sends makes the last run
// stale, and a field it does not send (ALPHA under Z-score, say) does not. buildOutliersArgs only
// formats strings, so it is safe on a query that has not been validated.
export const anomaliesCommandKey = (q: AnomaliesQuery): string =>
  JSON.stringify(buildOutliersArgs(toOutliersCommand(q), { from: "", to: "" }))

const newEntry = (): AnomaliesEntry => ({
  query: { key: "", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" },
  range: DEFAULT_MRANGE_RANGE,
  zoomOrigin: null,
  // Lines, not areas as on RANGE, so the markers stay readable.
  displayMode: "lines",
  showFences: true,
  run: null,
  window: null,
  lastRunAt: null,
  unsupported: false,
  missingCommand: null,
})

type ConnectionPayload<T = object> = PayloadAction<{ connectionId: string } & T>

const anomaliesSlice = createSlice({
  name: VALKEY.ANOMALIES.name,
  initialState: { connections: {} } as AnomaliesState,
  reducers: {
    pageOpened: (state, action: ConnectionPayload) => {
      const { connectionId } = action.payload
      state.connections[connectionId] ??= newEntry()
    },
    queryChanged: (state, action: ConnectionPayload<{ changes: Partial<AnomaliesQuery> }>) => {
      const { connectionId, changes } = action.payload
      const { query } = (state.connections[connectionId] ??= newEntry())
      const methodChanged = changes.method !== undefined && changes.method !== query.method
      Object.assign(query, changes)
      // A threshold means something different to each method, and ESD and EWMA give alpha a different
      // default and range, so neither carries over. The selects (ESD variant, estimator) are kept.
      if (methodChanged) query.params = { ...query.params, threshold: "", alpha: "" }
    },
    // A zoom passes the range from before it as `zoomOrigin`, and Reset zoom passes null. Any
    // other change omits it, which clears it, since a hand-set range leaves nothing to reset to.
    rangeChanged: (state, action: ConnectionPayload<{ range: MrangeRange; zoomOrigin?: MrangeRange | null }>) => {
      const { connectionId, range, zoomOrigin } = action.payload
      const entry = (state.connections[connectionId] ??= newEntry())
      entry.range = range
      entry.zoomOrigin = zoomOrigin ?? null
    },
    displayModeChanged: (state, action: ConnectionPayload<{ displayMode: LineAreaMode }>) => {
      const { connectionId, displayMode } = action.payload
      const entry = (state.connections[connectionId] ??= newEntry())
      entry.displayMode = displayMode
    },
    showFencesChanged: (state, action: ConnectionPayload<{ showFences: boolean }>) => {
      const { connectionId, showFences } = action.payload
      const entry = (state.connections[connectionId] ??= newEntry())
      entry.showFences = showFences
    },
    queryRequested: {
      reducer: (
        state,
        action: ConnectionPayload<{
          requestId: string
          command: OutliersCommand
          window: ResolvedRange
          commandKey: string
          requestedAt: number
        }>,
      ) => {
        const { connectionId, requestId, command, window, commandKey, requestedAt } = action.payload
        const entry = state.connections[connectionId]
        if (!entry) return
        // Keeps the previous result, and the command it came from, on the chart until the new one arrives.
        const previous = entry.run?.result ? entry.run : null
        entry.run = {
          command,
          requestId,
          status: "pending",
          commandKey,
          result: previous?.result ?? null,
          resultCommand: previous?.resultCommand ?? null,
          elapsedMs: null,
          error: null,
          reason: null,
        }
        entry.window = window
        entry.lastRunAt = requestedAt
      },
      prepare: (payload: { connectionId: string; command: OutliersCommand; window: ResolvedRange; commandKey: string }) =>
        ({ payload: { ...payload, requestId: nanoid(), requestedAt: Date.now() } }),
    },
    queryFulfilled: (
      state,
      action: ConnectionPayload<{ requestId: string; result: OutliersPayload; elapsedMs: number }>,
    ) => {
      const { connectionId, requestId, result, elapsedMs } = action.payload
      const entry = state.connections[connectionId]
      const run = entry?.run
      // A reply to a run that has since been replaced is dropped.
      if (!entry || !run || run.requestId !== requestId) return
      Object.assign(run, { status: "fulfilled", result, resultCommand: run.command, elapsedMs, error: null, reason: null })
      // The command ran, so the module and the command are there now, e.g. after a module upgrade.
      entry.unsupported = false
      entry.missingCommand = null
    },
    queryFailed: (
      state,
      action: ConnectionPayload<{
        requestId: string
        error: string
        reason: AnomaliesFailureReason | null
        unsupported: boolean
        missingCommand: string | null
      }>,
    ) => {
      const { connectionId, requestId, error, reason, unsupported, missingCommand } = action.payload
      const entry = state.connections[connectionId]
      const run = entry?.run
      if (!entry || !run || run.requestId !== requestId) return
      Object.assign(run, { status: "failed", result: null, resultCommand: null, elapsedMs: null, error, reason })
      if (missingCommand) entry.missingCommand = missingCommand
      else if (unsupported) entry.unsupported = true
    },
  },
})

export const selectAnomaliesEntry = (connectionId: string) => (state: RootState): AnomaliesEntry | undefined =>
  state[VALKEY.ANOMALIES.name].connections[connectionId]

export const {
  pageOpened,
  queryChanged,
  rangeChanged,
  displayModeChanged,
  showFencesChanged,
  queryRequested,
  queryFulfilled,
  queryFailed,
} = anomaliesSlice.actions

export default anomaliesSlice.reducer
