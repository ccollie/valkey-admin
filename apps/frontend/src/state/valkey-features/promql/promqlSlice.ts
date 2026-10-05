import { createAction, createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import * as R from "ramda"
import { ERROR, FULFILLED, PENDING, VALKEY } from "@common/src/constants.ts"
import type { PromqlNameLookup, PromqlQuery, PromqlResult } from "@common/src/timeseries-promql"
import type { RootState } from "@/store.ts"

type PromqlStatus = typeof PENDING | typeof FULFILLED | typeof ERROR

export type PromqlTab = "table" | "graph" | "json"
export type GraphDisplayMode = "lines" | "stacked"
export type GraphLegendView = "lines" | "table"
export type QueryKind = PromqlQuery["kind"]

export interface GraphLegendSettings {
  view: GraphLegendView
  // Leaves out labels every series shares, listing them once in the group header instead.
  hideCommonLabels: boolean
  hideStats: boolean
  // Names series by a template such as "{{instance}}"; empty shows the full series name.
  format: string
  // Groups series by this label's value; empty puts them all under the query.
  groupBy: string
}

export type GraphResolution =
  | { type: "auto"; density: "low" | "medium" | "high" }
  // Steps in ms.
  | { type: "fixed"; step: number }
  | { type: "custom"; step: number }

export interface PromqlPanel {
  id: string
  expr: string
  tab: PromqlTab
  // Evaluation (table, JSON) or graph end time in ms; null means now.
  endTime: number | null
  // Graph range in ms.
  range: number
  resolution: GraphResolution
  displayMode: GraphDisplayMode
  legend: GraphLegendSettings
  // Shows the expression's syntax tree, each node with its own result.
  showTree: boolean
  // Bumped by each Execute, so re-running an unchanged expression queries again.
  runCount: number
}

export interface PromqlError {
  message: string
  // The server has no valkey-timeseries module.
  unsupported: boolean
}

export interface PromqlQueryResult {
  requestId: string
  // The panel settings the query was built from; a tab queries again when they change.
  key: string
  query: PromqlQuery
  status: PromqlStatus
  result: PromqlResult | null
  error: PromqlError | null
  elapsedMs: number | null
}

interface MetricNamesEntry {
  requestId: string | null
  status: PromqlStatus | undefined
  names: string[]
  error: PromqlError | null
}

interface PromqlEntry {
  panels: PromqlPanel[]
  // By panel id, then by query kind: the table and JSON tabs share the instant result.
  results: Record<string, Partial<Record<QueryKind, PromqlQueryResult>>>
  metricNames: MetricNamesEntry
}

interface PromqlState {
  // Keyed by connectionId: series are per logical database.
  connections: Record<string, PromqlEntry>
  // Shared by every connection, most recent first.
  history: string[]
}

export const PROMQL_HISTORY_STORAGE_KEY = "promqlQueryHistory"
export const MAX_PROMQL_HISTORY = 50

export const newPromqlPanel = (id: string): PromqlPanel => ({
  id,
  expr: "",
  tab: "table",
  endTime: null,
  range: 60 * 60 * 1000,
  resolution: { type: "auto", density: "medium" },
  displayMode: "lines",
  legend: { view: "lines", hideCommonLabels: false, hideStats: false, format: "", groupBy: "" },
  showTree: false,
  runCount: 0,
})

const newEntry = (panelId: string): PromqlEntry => ({
  panels: [newPromqlPanel(panelId)],
  results: {},
  metricNames: { requestId: null, status: undefined, names: [], error: null },
})

// Points per graph for the automatic resolutions; the step is rounded down to whole seconds.
const AUTO_RESOLUTION_POINTS = { low: 100, medium: 250, high: 750 } as const

export function getEffectiveResolution(resolution: GraphResolution, range: number): number {
  if (resolution.type !== "auto") return resolution.step
  return Math.max(Math.floor(range / AUTO_RESOLUTION_POINTS[resolution.density] / 1000) * 1000, 1000)
}

// Identifies what a tab shows; anything outside it (the tab, the display mode) changes nothing.
export function promqlQueryKey(panel: PromqlPanel, kind: QueryKind): string {
  const { expr, endTime, range, resolution, runCount } = panel
  return JSON.stringify(kind === "instant" ? [kind, expr, endTime, runCount] : [kind, expr, endTime, range, resolution, runCount])
}

export function buildPanelQuery(panel: PromqlPanel, kind: QueryKind, now: number): PromqlQuery {
  if (kind === "instant") return { kind, expr: panel.expr, time: panel.endTime }
  const end = panel.endTime ?? now
  return { kind, expr: panel.expr, start: end - panel.range, end, step: getEffectiveResolution(panel.resolution, panel.range) }
}

const loadHistory = (): string[] => {
  try {
    const stored = JSON.parse(localStorage.getItem(PROMQL_HISTORY_STORAGE_KEY) ?? "[]")
    return Array.isArray(stored) ? stored.filter((q): q is string => typeof q === "string").slice(0, MAX_PROMQL_HISTORY) : []
  } catch {
    return []
  }
}

const NO_PANELS: PromqlPanel[] = []
const NO_NAMES: string[] = []

const entryPath = (connectionId: string) => [VALKEY.PROMQL.name, "connections", connectionId]

export const selectPromqlPanels = (connectionId: string) => (state: RootState) =>
  R.pathOr<PromqlPanel[]>(NO_PANELS, [...entryPath(connectionId), "panels"], state)

export const selectPromqlPanel = (connectionId: string, panelId: string) => (state: RootState) =>
  selectPromqlPanels(connectionId)(state).find((p) => p.id === panelId)

export const selectPromqlResult = (connectionId: string, panelId: string, kind: QueryKind) => (state: RootState) =>
  R.path<PromqlQueryResult>([...entryPath(connectionId), "results", panelId, kind], state)

export const selectPromqlMetricNames = (connectionId: string) => (state: RootState) =>
  R.pathOr<string[]>(NO_NAMES, [...entryPath(connectionId), "metricNames", "names"], state)

export const selectPromqlMetricNamesError = (connectionId: string) => (state: RootState) =>
  R.pathOr<PromqlError | null>(null, [...entryPath(connectionId), "metricNames", "error"], state)

export const selectPromqlMetricNamesStatus = (connectionId: string) => (state: RootState) =>
  R.path<PromqlStatus>([...entryPath(connectionId), "metricNames", "status"], state)

export const selectPromqlHistory = (state: RootState) => state[VALKEY.PROMQL.name].history

// Finds the result a reply belongs to; replies for superseded requests find nothing.
function findResult(entry: PromqlEntry | undefined, requestId: string): PromqlQueryResult | undefined {
  if (!entry) return undefined
  return Object.values(entry.results)
    .flatMap((byKind) => Object.values(byKind))
    .find((result) => result?.requestId === requestId)
}

type ConnectionPayload<T = object> = PayloadAction<{ connectionId: string } & T>

// Runs a subexpression for the tree view. The server answers it like any query, with
// queryFulfilled or queryFailed; its result is awaited (see promqlRequests.ts) rather than
// stored, so it changes no state.
export const subexpressionQueryRequested = createAction(
  `${VALKEY.PROMQL.name}/subexpressionQueryRequested`,
  (payload: { connectionId: string; query: PromqlQuery }) => ({ payload: { ...payload, requestId: nanoid() } }),
)

const promqlSlice = createSlice({
  name: VALKEY.PROMQL.name,
  initialState: { connections: {}, history: loadHistory() } as PromqlState,
  reducers: {
    // Gives a connection its first, empty panel.
    pageOpened: {
      reducer: (state, action: ConnectionPayload<{ panelId: string }>) => {
        const { connectionId, panelId } = action.payload
        state.connections[connectionId] ??= newEntry(panelId)
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, panelId: nanoid() } }),
    },
    panelAdded: {
      reducer: (state, action: ConnectionPayload<{ panelId: string }>) => {
        const { connectionId, panelId } = action.payload
        const entry = (state.connections[connectionId] ??= { ...newEntry(panelId), panels: [] })
        entry.panels.push(newPromqlPanel(panelId))
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, panelId: nanoid() } }),
    },
    // Inserts a copy just below the original, with the expression as currently typed.
    panelDuplicated: {
      reducer: (state, action: ConnectionPayload<{ panelId: string; expr: string; newPanelId: string }>) => {
        const { connectionId, panelId, expr, newPanelId } = action.payload
        const panels = state.connections[connectionId]?.panels
        const idx = panels?.findIndex((p) => p.id === panelId) ?? -1
        if (!panels || idx < 0) return
        panels.splice(idx + 1, 0, { ...panels[idx], id: newPanelId, expr, runCount: 0 })
      },
      prepare: (payload: { connectionId: string; panelId: string; expr: string }) =>
        ({ payload: { ...payload, newPanelId: nanoid() } }),
    },
    panelRemoved: (state, action: ConnectionPayload<{ panelId: string }>) => {
      const { connectionId, panelId } = action.payload
      const entry = state.connections[connectionId]
      if (!entry) return
      entry.panels = entry.panels.filter((p) => p.id !== panelId)
      delete entry.results[panelId]
    },
    panelUpdated: (
      state,
      action: ConnectionPayload<{ panelId: string; changes: Partial<Omit<PromqlPanel, "id" | "runCount">> }>,
    ) => {
      const { connectionId, panelId, changes } = action.payload
      const panel = state.connections[connectionId]?.panels.find((p) => p.id === panelId)
      if (panel) Object.assign(panel, changes)
    },
    queryExecuted: (state, action: ConnectionPayload<{ panelId: string; expr: string }>) => {
      const { connectionId, panelId, expr } = action.payload
      const panel = state.connections[connectionId]?.panels.find((p) => p.id === panelId)
      if (!panel) return
      panel.expr = expr
      panel.runCount += 1
      const trimmed = expr.trim()
      if (trimmed) {
        state.history = [trimmed, ...state.history.filter((q) => q !== trimmed)].slice(0, MAX_PROMQL_HISTORY)
      }
    },
    queryRequested: {
      reducer: (state, action: ConnectionPayload<{ panelId: string; key: string; query: PromqlQuery; requestId: string }>) => {
        const { connectionId, panelId, key, query, requestId } = action.payload
        const entry = state.connections[connectionId]
        if (!entry) return
        const byKind = (entry.results[panelId] ??= {})
        const previous = byKind[query.kind]
        // The previous result stays visible (dimmed) until the new one arrives.
        byKind[query.kind] = {
          requestId,
          key,
          query,
          status: PENDING,
          result: previous?.result ?? null,
          error: null,
          elapsedMs: previous?.elapsedMs ?? null,
        }
      },
      prepare: (payload: { connectionId: string; panelId: string; key: string; query: PromqlQuery }) =>
        ({ payload: { ...payload, requestId: nanoid() } }),
    },
    queryFulfilled: (
      state,
      action: ConnectionPayload<{ requestId: string; result: PromqlResult; elapsedMs: number }>,
    ) => {
      const { connectionId, requestId, result, elapsedMs } = action.payload
      const target = findResult(state.connections[connectionId], requestId)
      if (!target) return
      target.status = FULFILLED
      target.result = result
      target.error = null
      target.elapsedMs = elapsedMs
    },
    queryFailed: (state, action: ConnectionPayload<{ requestId: string; error: string; unsupported: boolean }>) => {
      const { connectionId, requestId, error, unsupported } = action.payload
      const target = findResult(state.connections[connectionId], requestId)
      if (!target) return
      target.status = ERROR
      target.result = null
      target.error = { message: error, unsupported }
    },
    // Only the page-wide metric name list is kept here; autocompletion lookups wait for
    // their reply directly (see promqlRequests.ts).
    namesRequested: {
      reducer: (state, action: ConnectionPayload<{ lookup: PromqlNameLookup; requestId: string }>) => {
        const { connectionId, lookup, requestId } = action.payload
        const metricNames = state.connections[connectionId]?.metricNames
        if (!metricNames || lookup.kind !== "metricNames") return
        metricNames.requestId = requestId
        metricNames.status = PENDING
        metricNames.error = null
      },
      prepare: (payload: { connectionId: string; lookup: PromqlNameLookup }) =>
        ({ payload: { ...payload, requestId: nanoid() } }),
    },
    namesFulfilled: (state, action: ConnectionPayload<{ requestId: string; names: string[] }>) => {
      const { connectionId, requestId, names } = action.payload
      const metricNames = state.connections[connectionId]?.metricNames
      if (!metricNames || metricNames.requestId !== requestId) return
      metricNames.status = FULFILLED
      metricNames.names = [...names].sort()
    },
    namesFailed: (state, action: ConnectionPayload<{ requestId: string; error: string; unsupported: boolean }>) => {
      const { connectionId, requestId, error, unsupported } = action.payload
      const metricNames = state.connections[connectionId]?.metricNames
      if (!metricNames || metricNames.requestId !== requestId) return
      metricNames.status = ERROR
      metricNames.names = []
      metricNames.error = { message: error, unsupported }
    },
  },
})

export default promqlSlice.reducer
export const {
  pageOpened,
  panelAdded,
  panelDuplicated,
  panelRemoved,
  panelUpdated,
  queryExecuted,
  queryRequested,
  queryFulfilled,
  queryFailed,
  namesRequested,
  namesFulfilled,
  namesFailed,
} = promqlSlice.actions
