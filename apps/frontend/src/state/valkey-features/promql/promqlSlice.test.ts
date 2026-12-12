import { describe, it, expect } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import { connectPending, deleteConnection, type ConnectionDetails } from "../connection/connectionSlice"
import promqlReducer, {
  PROMQL_QUERY_LIST_LIMITS,
  buildPanelQuery,
  favoriteToggled,
  getEffectiveResolution,
  namesFailed,
  namesFulfilled,
  namesRequested,
  newPromqlPanel,
  pageOpened,
  panelAdded,
  panelDuplicated,
  panelRemoved,
  panelUpdated,
  promqlQueryKey,
  queryExecuted,
  queryFailed,
  queryFulfilled,
  queryListCleared,
  queryListEntryRemoved,
  queryRequested
} from "./promqlSlice"
import type { PromqlResult } from "@common/src/timeseries-promql"

const C = "c1"
type State = ReturnType<typeof promqlReducer>

const opened = (): State => promqlReducer({ connections: {}, queryLists: {} }, pageOpened({ connectionId: C }))
const panelIdOf = (state: State, idx = 0) => state.connections[C].panels[idx].id

const vector: PromqlResult = { resultType: "vector", result: [{ metric: { __name__: "up" }, value: [1000, "1"] }] }

describe("promqlSlice panels", () => {
  it("opens with one empty panel and keeps existing panels on later visits", () => {
    const state = opened()
    expect(state.connections[C].panels).toHaveLength(1)
    expect(state.connections[C].panels[0]).toMatchObject({ expr: "", tab: "table", runCount: 0 })
    expect(promqlReducer(state, pageOpened({ connectionId: C }))).toBe(state)
  })

  it("adds, duplicates below the original, updates, and removes panels", () => {
    let state = promqlReducer(opened(), panelAdded({ connectionId: C }))
    const [first, second] = state.connections[C].panels.map((p) => p.id)
    state = promqlReducer(state, panelDuplicated({ connectionId: C, panelId: first, expr: "up" }))
    expect(state.connections[C].panels.map((p) => p.id)[2]).toBe(second)
    expect(state.connections[C].panels[1].expr).toBe("up")

    state = promqlReducer(state, panelUpdated({ connectionId: C, panelId: first, changes: { tab: "graph" } }))
    expect(state.connections[C].panels[0].tab).toBe("graph")

    state = promqlReducer(state, panelRemoved({ connectionId: C, panelId: first }))
    expect(state.connections[C].panels.map((p) => p.id)).not.toContain(first)
  })

  it("runs the executed expression again on every Execute", () => {
    let state = opened()
    const panelId = panelIdOf(state)
    state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr: "up" }))
    state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr: "up" }))
    expect(state.connections[C].panels[0]).toMatchObject({ expr: "up", runCount: 2 })
  })
})

describe("promqlSlice zoom origin", () => {
  const ORIGIN = { endTime: null, range: 3_600_000 }
  const ZOOMED = { range: 60_000, endTime: 1_700_000_060_000 }

  const update = (state: State, changes: Parameters<typeof panelUpdated>[0]["changes"], idx = 0) =>
    promqlReducer(state, panelUpdated({ connectionId: C, panelId: panelIdOf(state, idx), changes }))
  const zoomed = (): State => update(opened(), { ...ZOOMED, zoomOrigin: ORIGIN })
  const originOf = (state: State, idx = 0) => state.connections[C].panels[idx].zoomOrigin

  it("starts a panel unzoomed", () => {
    expect(newPromqlPanel("p").zoomOrigin).toBeNull()
    expect(originOf(opened())).toBeNull()
    expect(originOf(promqlReducer(opened(), panelAdded({ connectionId: C })), 1)).toBeNull()
  })

  it("a zoom update stores the origin", () => {
    const state = zoomed()
    expect(originOf(state)).toEqual(ORIGIN)
    expect(state.connections[C].panels[0]).toMatchObject(ZOOMED)
  })

  it("keeps the first origin when a later zoom passes it again", () => {
    const state = update(zoomed(), { range: 10_000, endTime: 1_700_000_030_000, zoomOrigin: ORIGIN })
    expect(originOf(state)).toEqual(ORIGIN)
  })

  it("Reset zoom restores the range and clears the origin", () => {
    const state = update(zoomed(), { ...ORIGIN, zoomOrigin: null })
    expect(state.connections[C].panels[0]).toMatchObject({ ...ORIGIN, zoomOrigin: null })
  })

  it("setting range or end time by hand clears the origin", () => {
    expect(originOf(update(zoomed(), { range: 300_000 }))).toBeNull()
    expect(originOf(update(zoomed(), { endTime: 1_700_000_000_000 }))).toBeNull()
    expect(originOf(update(zoomed(), { range: 300_000, endTime: null }))).toBeNull()
  })

  it("setting only the end time, as the Table and JSON tabs do, clears the origin", () => {
    const state = update(zoomed(), { endTime: 1_700_000_000_000 })
    expect(state.connections[C].panels[0]).toMatchObject({ endTime: 1_700_000_000_000, zoomOrigin: null })
  })

  it("changing other fields keeps it", () => {
    let state = zoomed()
    state = update(state, { tab: "graph", displayMode: "stacked", showTree: true })
    state = update(state, { resolution: { type: "fixed", step: 15_000 } })
    expect(originOf(state)).toEqual(ORIGIN)
    expect(state.connections[C].panels[0]).toMatchObject(ZOOMED)
  })

  it("keeps it across a new execution of the same expression", () => {
    const before = zoomed()
    const state = promqlReducer(before, queryExecuted({ connectionId: C, panelId: panelIdOf(before), expr: "up" }))
    // runCount shows the reducer found the panel and ran.
    expect(state.connections[C].panels[0]).toMatchObject({ expr: "up", runCount: 1 })
    expect(originOf(state)).toEqual(ORIGIN)
  })

  it("stores null rather than undefined when the key is present without a value", () => {
    expect(originOf(update(zoomed(), { range: 300_000, zoomOrigin: undefined }))).toBeNull()
  })

  it("starts a duplicate unzoomed and leaves the original zoomed", () => {
    let state = zoomed()
    state = promqlReducer(state, panelDuplicated({ connectionId: C, panelId: panelIdOf(state), expr: "up" }))
    expect(originOf(state, 0)).toEqual(ORIGIN)
    expect(originOf(state, 1)).toBeNull()
    expect(state.connections[C].panels[1]).toMatchObject(ZOOMED)
  })

  it("is per panel", () => {
    let state = promqlReducer(opened(), panelAdded({ connectionId: C }))
    state = update(state, { ...ZOOMED, zoomOrigin: ORIGIN }, 1)
    expect(originOf(state, 0)).toBeNull()
    expect(originOf(state, 1)).toEqual(ORIGIN)
  })
})

describe("promqlSlice query history", () => {
  const executed = (...exprs: string[]): State => {
    let state = opened()
    const panelId = panelIdOf(state)
    for (const expr of exprs) state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr }))
    return state
  }

  it("records executed expressions per connection, most recent first and without duplicates", () => {
    const state = executed("up", " rate(x[5m]) ", "up", "  ")
    expect(state.queryLists[C]).toEqual({ session: ["up", "rate(x[5m])"], saved: ["up", "rate(x[5m])"], favorites: [] })
    expect(state.queryLists.other).toBeUndefined()
  })

  it("drops the oldest queries past each list's limit", () => {
    const exprs = Array.from({ length: PROMQL_QUERY_LIST_LIMITS.saved + 1 }, (_, i) => `q${i}`)
    const { session, saved } = executed(...exprs).queryLists[C]
    expect(session).toHaveLength(PROMQL_QUERY_LIST_LIMITS.session)
    expect(saved).toHaveLength(PROMQL_QUERY_LIST_LIMITS.saved)
    expect(saved[0]).toBe(exprs.at(-1))
    expect(saved).not.toContain("q0")
  })

  it("toggles favorites, newest first", () => {
    let state = promqlReducer(opened(), favoriteToggled({ connectionId: C, expr: "up" }))
    state = promqlReducer(state, favoriteToggled({ connectionId: C, expr: " sum(x) " }))
    expect(state.queryLists[C].favorites).toEqual(["sum(x)", "up"])
    state = promqlReducer(state, favoriteToggled({ connectionId: C, expr: "up" }))
    expect(state.queryLists[C].favorites).toEqual(["sum(x)"])
    expect(promqlReducer(state, favoriteToggled({ connectionId: C, expr: " " }))).toBe(state)
  })

  it("removes single entries and clears one list at a time", () => {
    let state = executed("up", "sum(x)")
    state = promqlReducer(state, queryListEntryRemoved({ connectionId: C, list: "saved", expr: "up" }))
    expect(state.queryLists[C]).toMatchObject({ session: ["sum(x)", "up"], saved: ["sum(x)"] })
    state = promqlReducer(state, queryListCleared({ connectionId: C, list: "session" }))
    expect(state.queryLists[C]).toMatchObject({ session: [], saved: ["sum(x)"] })
  })

  it("deletes the lists and panels with the connection, but not on the silent delete of an edit", () => {
    const state = executed("up")
    expect(promqlReducer(state, deleteConnection({ connectionId: C, silent: true }))).toBe(state)
    const deleted = promqlReducer(state, deleteConnection({ connectionId: C }))
    expect(deleted.queryLists[C]).toBeUndefined()
    expect(deleted.connections[C]).toBeUndefined()
  })

  describe("when an edit changes the connection id", () => {
    const details = { host: "h", port: "6380", tls: false, verifyTlsCertificate: false, endpointType: "node", db: 0 } as ConnectionDetails
    const editedTo = (connectionId: string) =>
      connectPending({ connectionId, connectionDetails: details, isEdit: true, previousConnectionId: C })

    it("moves the lists to the new id", () => {
      const state = promqlReducer(executed("up"), editedTo("c2"))
      expect(state.queryLists.c2.saved).toEqual(["up"])
      expect(state.queryLists[C]).toBeUndefined()
    })

    it("merges them with lists the new id already has", () => {
      let state = promqlReducer(executed("up", "sum(x)"), favoriteToggled({ connectionId: "c2", expr: "up" }))
      state = promqlReducer(state, favoriteToggled({ connectionId: C, expr: "sum(x)" }))
      state = promqlReducer(state, editedTo("c2"))
      expect(state.queryLists.c2).toEqual({ session: ["sum(x)", "up"], saved: ["sum(x)", "up"], favorites: ["sum(x)", "up"] })
    })

    it("leaves them alone on a plain connect", () => {
      const state = executed("up")
      expect(promqlReducer(state, connectPending({ connectionId: C, connectionDetails: details }))).toBe(state)
    })
  })
})

describe("promqlSlice queries", () => {
  const requested = () => {
    const state = opened()
    const panelId = panelIdOf(state)
    const action = queryRequested({ connectionId: C, panelId, key: "k", query: { kind: "instant", expr: "up", time: null } })
    return { state: promqlReducer(state, action), panelId, requestId: action.payload.requestId }
  }

  it("stores the result of the latest request", () => {
    const { state, panelId, requestId } = requested()
    expect(state.connections[C].results[panelId].instant?.status).toBe(PENDING)

    const next = promqlReducer(state, queryFulfilled({ connectionId: C, requestId, result: vector, elapsedMs: 4 }))
    expect(next.connections[C].results[panelId].instant).toMatchObject({ status: FULFILLED, result: vector, elapsedMs: 4 })
  })

  it("drops replies to superseded requests", () => {
    const { state } = requested()
    const next = promqlReducer(state, queryFulfilled({ connectionId: C, requestId: "stale", result: vector, elapsedMs: 4 }))
    expect(next).toBe(state)
  })

  it("keeps the previous result visible while a new query runs, and clears it on error", () => {
    const first = requested()
    let state = promqlReducer(first.state, queryFulfilled({ connectionId: C, requestId: first.requestId, result: vector, elapsedMs: 4 }))
    const again = queryRequested({ connectionId: C, panelId: first.panelId, key: "k2", query: { kind: "instant", expr: "up", time: 5 } })
    state = promqlReducer(state, again)
    expect(state.connections[C].results[first.panelId].instant).toMatchObject({ status: PENDING, result: vector })

    state = promqlReducer(state, queryFailed({ connectionId: C, requestId: again.payload.requestId, error: "bad", unsupported: false }))
    expect(state.connections[C].results[first.panelId].instant).toMatchObject({
      status: ERROR,
      result: null,
      error: { message: "bad", unsupported: false, missingCommand: null },
    })
  })
})

describe("promqlSlice metric names", () => {
  it("stores sorted metric names for the latest lookup only", () => {
    const action = namesRequested({ connectionId: C, lookup: { kind: "metricNames" } })
    let state = promqlReducer(opened(), action)
    expect(state.connections[C].metricNames.status).toBe(PENDING)
    state = promqlReducer(state, namesFulfilled({ connectionId: C, requestId: "other", names: ["x"], hasMore: false }))
    expect(state.connections[C].metricNames.names).toEqual([])
    state = promqlReducer(state, namesFulfilled({ connectionId: C, requestId: action.payload.requestId, names: ["up", "cpu"], hasMore: false }))
    expect(state.connections[C].metricNames).toMatchObject({ status: FULFILLED, names: ["cpu", "up"] })
  })

  it("ignores label lookups and searches, which are awaited by autocompletion instead", () => {
    const state = opened()
    expect(promqlReducer(state, namesRequested({ connectionId: C, lookup: { kind: "labelNames" } }))).toBe(state)
    expect(promqlReducer(state, namesRequested({ connectionId: C, lookup: { kind: "metricNames", search: "cp" } }))).toBe(state)
  })

  it("records an unsupported server", () => {
    const action = namesRequested({ connectionId: C, lookup: { kind: "metricNames" } })
    const state = promqlReducer(
      promqlReducer(opened(), action),
      namesFailed({ connectionId: C, requestId: action.payload.requestId, error: "unknown command", unsupported: true }),
    )
    expect(state.connections[C].metricNames.error).toEqual({ message: "unknown command", unsupported: true, missingCommand: null })
  })

  it("records a command missing from a loaded module", () => {
    const action = namesRequested({ connectionId: C, lookup: { kind: "metricNames" } })
    const state = promqlReducer(
      promqlReducer(opened(), action),
      namesFailed({
        connectionId: C,
        requestId: action.payload.requestId,
        error: "unknown command",
        unsupported: true,
        missingCommand: "TS.METRICNAMES",
      }),
    )
    expect(state.connections[C].metricNames.error?.missingCommand).toBe("TS.METRICNAMES")
  })
})

describe("panel queries", () => {
  const panel = { ...newPromqlPanel("p"), expr: "up", range: 3_600_000 }

  it("derives the automatic step from the range, in whole seconds and at least 1s", () => {
    expect(getEffectiveResolution({ type: "auto", density: "medium" }, 3_600_000)).toBe(14_000)
    expect(getEffectiveResolution({ type: "auto", density: "high" }, 60_000)).toBe(1000)
    expect(getEffectiveResolution({ type: "fixed", step: 30_000 }, 3_600_000)).toBe(30_000)
  })

  it("builds range queries ending now or at the chosen end time", () => {
    expect(buildPanelQuery(panel, "range", 10_000_000)).toEqual({
      kind: "range", expr: "up", start: 6_400_000, end: 10_000_000, step: 14_000,
    })
    expect(buildPanelQuery({ ...panel, endTime: 5_000_000 }, "instant", 10_000_000)).toEqual({
      kind: "instant", expr: "up", time: 5_000_000,
    })
  })

  it("keys instant queries independently of graph-only settings", () => {
    const zoomed = { ...panel, range: 60_000 }
    expect(promqlQueryKey(zoomed, "instant")).toBe(promqlQueryKey(panel, "instant"))
    expect(promqlQueryKey(zoomed, "range")).not.toBe(promqlQueryKey(panel, "range"))
  })
})
