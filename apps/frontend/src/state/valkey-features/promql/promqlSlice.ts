import { createAction, createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import * as R from "ramda"
import { ERROR, FULFILLED, LOCAL_STORAGE, PENDING, SESSION_STORAGE, VALKEY } from "@common/src/constants.ts"
import type { PromqlNameLookup, PromqlQuery, PromqlResult } from "@common/src/timeseries-promql"
import type { RootState } from "@/store.ts"
import type { GraphDisplayMode, GraphLegendSettings, GraphLegendView } from "@/components/timeseries-chart/legend-settings"
import { connectPending, deleteConnection } from "@/state/valkey-features/connection/connectionSlice.ts"

type PromqlStatus = typeof PENDING | typeof FULFILLED | typeof ERROR

export type PromqlTab = "table" | "graph" | "json" | "explain"
export type { GraphDisplayMode, GraphLegendSettings, GraphLegendView }
export type QueryKind = PromqlQuery["kind"]
// "auto" draws a histogram as a heatmap and anything else as lines; a heatmap of anything but a
// histogram is drawn as lines too.
export type PromqlGraphDisplayMode = "auto" | GraphDisplayMode | "heatmap"

export type GraphResolution =
  | { type: "auto"; density: "low" | "medium" | "high" }
  // Steps in ms.
  | { type: "fixed"; step: number }
  | { type: "custom"; step: number }

// The range and end time a graph had before its first zoom, kept for Reset zoom.
export interface PromqlZoomOrigin {
  endTime: number | null
  range: number
}

export interface PromqlPanel {
  id: string
  expr: string
  tab: PromqlTab
  // Evaluation (table, JSON) or graph end time in ms; null means now.
  endTime: number | null
  // Graph range in ms.
  range: number
  // Set by the first zoom; null when the graph is not zoomed. Lives here, not in the chart,
  // because the chart unmounts on an error or a tab change. See panelUpdated for what clears it.
  zoomOrigin: PromqlZoomOrigin | null
  resolution: GraphResolution
  displayMode: PromqlGraphDisplayMode
  legend: GraphLegendSettings
  // Shows the expression's syntax tree, each node with its own result.
  showTree: boolean
  // Bumped by each Execute, so re-running an unchanged expression queries again.
  runCount: number
}

export interface PromqlError {
  message: string
  // The server does not have the command: no valkey-timeseries module, or a build without it.
  unsupported: boolean
  // Set when the module is loaded but this build lacks the command, such as "TS.QUERY".
  missingCommand: string | null
}

type FailurePayload = { requestId: string; error: string; unsupported: boolean; missingCommand?: string | null }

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

// Executed and starred expressions, most recent first. The session list lasts as long as the
// browser session; the saved list and favorites are kept in the connection's stored record.
export type PromqlQueryList = "session" | "saved" | "favorites"
export type PromqlQueryLists = Record<PromqlQueryList, string[]>
export type PersistedPromqlQueries = Pick<PromqlQueryLists, "saved" | "favorites">

interface PromqlState {
  // Keyed by connectionId: series are per logical database.
  connections: Record<string, PromqlEntry>
  // Keyed by connectionId, and deleted along with the connection.
  queryLists: Record<string, PromqlQueryLists>
}

// Favorites are only added by hand, so they are never evicted.
export const PROMQL_QUERY_LIST_LIMITS: Record<PromqlQueryList, number> = { session: 50, saved: 100, favorites: Infinity }

export const newPromqlPanel = (id: string): PromqlPanel => ({
  id,
  expr: "",
  tab: "table",
  endTime: null,
  range: 60 * 60 * 1000,
  zoomOrigin: null,
  resolution: { type: "auto", density: "medium" },
  displayMode: "auto",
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

const emptyQueryLists = (): PromqlQueryLists => ({ session: [], saved: [], favorites: [] })

const queryList = (value: unknown, list: PromqlQueryList): string[] =>
  Array.isArray(value)
    ? value.filter((q): q is string => typeof q === "string" && q.trim() !== "").slice(0, PROMQL_QUERY_LIST_LIMITS[list])
    : []

const readStoredObject = (storage: Storage, key: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "{}")
    return parsed !== null && typeof parsed === "object" ? parsed as Record<string, unknown> : {}
  } catch (e) {
    console.error("Could not restore PromQL query history:", e)
    return {}
  }
}

// Only stored connections get lists, so nothing outlives the connection it was run on.
const loadQueryLists = (): Record<string, PromqlQueryLists> => {
  const records = readStoredObject(localStorage, LOCAL_STORAGE.VALKEY_CONNECTIONS)
  const sessions = readStoredObject(sessionStorage, SESSION_STORAGE.PROMQL_HISTORY)
  const lists = Object.keys(records).map((connectionId): [string, PromqlQueryLists] => {
    const persisted = R.pathOr<Partial<PersistedPromqlQueries>>({}, [connectionId, "promqlQueries"], records)
    return [connectionId, {
      session: queryList(sessions[connectionId], "session"),
      saved: queryList(persisted.saved, "saved"),
      favorites: queryList(persisted.favorites, "favorites"),
    }]
  })
  return Object.fromEntries(lists.filter(([, l]) => l.session.length + l.saved.length + l.favorites.length > 0))
}

// Moves the expression to the front, dropping the oldest past the list's limit.
const recordQuery = (lists: PromqlQueryLists, list: PromqlQueryList, expr: string) => {
  lists[list] = [expr, ...lists[list].filter((q) => q !== expr)].slice(0, PROMQL_QUERY_LIST_LIMITS[list])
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

const NO_QUERY_LISTS: PromqlQueryLists = emptyQueryLists()

export const selectPromqlQueryLists = (connectionId: string) => (state: RootState) =>
  state[VALKEY.PROMQL.name].queryLists[connectionId] ?? NO_QUERY_LISTS

// What the connection's stored record keeps; undefined when there is nothing to keep.
export const selectPersistedPromqlQueries = (connectionId: string) => (state: RootState): PersistedPromqlQueries | undefined => {
  const lists = state[VALKEY.PROMQL.name].queryLists[connectionId]
  return lists && { saved: lists.saved, favorites: lists.favorites }
}

export const selectPromqlSessionHistory = (state: RootState) =>
  R.map((lists) => lists.session, state[VALKEY.PROMQL.name].queryLists)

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
  initialState: { connections: {}, queryLists: loadQueryLists() } as PromqlState,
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
    // Inserts a copy just below the original, with the expression as currently typed. The copy
    // keeps the range on show but not the original's zoom origin, so it starts unzoomed.
    panelDuplicated: {
      reducer: (state, action: ConnectionPayload<{ panelId: string; expr: string; newPanelId: string }>) => {
        const { connectionId, panelId, expr, newPanelId } = action.payload
        const panels = state.connections[connectionId]?.panels
        const idx = panels?.findIndex((p) => p.id === panelId) ?? -1
        if (!panels || idx < 0) return
        panels.splice(idx + 1, 0, { ...panels[idx], id: newPanelId, expr, runCount: 0, zoomOrigin: null })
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
      if (!panel) return
      Object.assign(panel, changes)
      // A zoom carries its origin with the new range, and Reset zoom carries null. Any update to
      // the range or end time without the key is a hand-set one (the graph controls, or the end
      // time of a Table or JSON evaluation), which leaves nothing to reset to.
      if (Object.hasOwn(changes, "zoomOrigin")) panel.zoomOrigin = changes.zoomOrigin ?? null
      else if (Object.hasOwn(changes, "range") || Object.hasOwn(changes, "endTime")) panel.zoomOrigin = null
    },
    queryExecuted: (state, action: ConnectionPayload<{ panelId: string; expr: string }>) => {
      const { connectionId, panelId, expr } = action.payload
      const panel = state.connections[connectionId]?.panels.find((p) => p.id === panelId)
      if (!panel) return
      panel.expr = expr
      panel.runCount += 1
      const trimmed = expr.trim()
      if (!trimmed) return
      const lists = (state.queryLists[connectionId] ??= emptyQueryLists())
      recordQuery(lists, "session", trimmed)
      recordQuery(lists, "saved", trimmed)
    },
    favoriteToggled: (state, action: ConnectionPayload<{ expr: string }>) => {
      const { connectionId } = action.payload
      const expr = action.payload.expr.trim()
      if (!expr) return
      const lists = (state.queryLists[connectionId] ??= emptyQueryLists())
      if (lists.favorites.includes(expr)) lists.favorites = lists.favorites.filter((q) => q !== expr)
      else recordQuery(lists, "favorites", expr)
    },
    queryListCleared: (state, action: ConnectionPayload<{ list: PromqlQueryList }>) => {
      const { connectionId, list } = action.payload
      const lists = state.queryLists[connectionId]
      if (lists) lists[list] = []
    },
    queryListEntryRemoved: (state, action: ConnectionPayload<{ list: PromqlQueryList; expr: string }>) => {
      const { connectionId, list, expr } = action.payload
      const lists = state.queryLists[connectionId]
      if (lists) lists[list] = lists[list].filter((q) => q !== expr)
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
    queryFailed: (state, action: ConnectionPayload<FailurePayload>) => {
      const { connectionId, requestId, error, unsupported, missingCommand = null } = action.payload
      const target = findResult(state.connections[connectionId], requestId)
      if (!target) return
      target.status = ERROR
      target.result = null
      target.error = { message: error, unsupported, missingCommand }
    },
    // Only the page-wide metric name list is kept here; autocompletion lookups wait for
    // their reply directly (see promqlRequests.ts). A search is completion's, not the list's.
    namesRequested: {
      reducer: (state, action: ConnectionPayload<{ lookup: PromqlNameLookup; requestId: string }>) => {
        const { connectionId, lookup, requestId } = action.payload
        const metricNames = state.connections[connectionId]?.metricNames
        if (!metricNames || lookup.kind !== "metricNames" || lookup.search) return
        metricNames.requestId = requestId
        metricNames.status = PENDING
        metricNames.error = null
      },
      prepare: (payload: { connectionId: string; lookup: PromqlNameLookup }) =>
        ({ payload: { ...payload, requestId: nanoid() } }),
    },
    namesFulfilled: (state, action: ConnectionPayload<{ requestId: string; names: string[]; hasMore: boolean }>) => {
      const { connectionId, requestId, names } = action.payload
      const metricNames = state.connections[connectionId]?.metricNames
      if (!metricNames || metricNames.requestId !== requestId) return
      metricNames.status = FULFILLED
      metricNames.names = [...names].sort()
    },
    namesFailed: (state, action: ConnectionPayload<FailurePayload>) => {
      const { connectionId, requestId, error, unsupported, missingCommand = null } = action.payload
      const metricNames = state.connections[connectionId]?.metricNames
      if (!metricNames || metricNames.requestId !== requestId) return
      metricNames.status = ERROR
      metricNames.names = []
      metricNames.error = { message: error, unsupported, missingCommand }
    },
  },
  extraReducers: (builder) => {
    builder
      // A silent delete is the first half of an edit, whose connect below carries the lists over.
      .addCase(deleteConnection, (state, { payload: { connectionId, silent } }) => {
        if (silent) return
        delete state.connections[connectionId]
        delete state.queryLists[connectionId]
      })
      // An edit that changes the host, port, or database changes the connection id.
      .addCase(connectPending, (state, { payload: { connectionId, previousConnectionId } }) => {
        const previous = previousConnectionId && state.queryLists[previousConnectionId]
        if (!previous || previousConnectionId === connectionId) return
        const current = state.queryLists[connectionId] ?? emptyQueryLists()
        state.queryLists[connectionId] = R.mapObjIndexed(
          (queries, list) => R.uniq([...queries, ...current[list]]).slice(0, PROMQL_QUERY_LIST_LIMITS[list]),
          previous,
        )
        delete state.queryLists[previousConnectionId]
      })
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
  favoriteToggled,
  queryListCleared,
  queryListEntryRemoved,
  queryRequested,
  queryFulfilled,
  queryFailed,
  namesRequested,
  namesFulfilled,
  namesFailed,
} = promqlSlice.actions
