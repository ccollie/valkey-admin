import { describe, it, expect } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import promqlReducer, {
  buildPanelQuery,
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
  queryRequested
} from "./promqlSlice"
import type { PromqlResult } from "@common/src/timeseries-promql"

const C = "c1"
type State = ReturnType<typeof promqlReducer>

const opened = (): State => promqlReducer({ connections: {}, history: [] }, pageOpened({ connectionId: C }))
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

  it("records executed expressions in the history, most recent first and without duplicates", () => {
    let state = opened()
    const panelId = panelIdOf(state)
    state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr: "up" }))
    state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr: "rate(x[5m])" }))
    state = promqlReducer(state, queryExecuted({ connectionId: C, panelId, expr: "up" }))
    expect(state.history).toEqual(["up", "rate(x[5m])"])
    expect(state.connections[C].panels[0]).toMatchObject({ expr: "up", runCount: 3 })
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
      error: { message: "bad", unsupported: false },
    })
  })
})

describe("promqlSlice metric names", () => {
  it("stores sorted metric names for the latest lookup only", () => {
    const action = namesRequested({ connectionId: C, lookup: { kind: "metricNames" } })
    let state = promqlReducer(opened(), action)
    expect(state.connections[C].metricNames.status).toBe(PENDING)
    state = promqlReducer(state, namesFulfilled({ connectionId: C, requestId: "other", names: ["x"] }))
    expect(state.connections[C].metricNames.names).toEqual([])
    state = promqlReducer(state, namesFulfilled({ connectionId: C, requestId: action.payload.requestId, names: ["up", "cpu"] }))
    expect(state.connections[C].metricNames).toMatchObject({ status: FULFILLED, names: ["cpu", "up"] })
  })

  it("ignores label lookups, which are awaited by autocompletion instead", () => {
    const state = opened()
    expect(promqlReducer(state, namesRequested({ connectionId: C, lookup: { kind: "labelNames" } }))).toBe(state)
  })

  it("records an unsupported server", () => {
    const action = namesRequested({ connectionId: C, lookup: { kind: "metricNames" } })
    const state = promqlReducer(
      promqlReducer(opened(), action),
      namesFailed({ connectionId: C, requestId: action.payload.requestId, error: "unknown command", unsupported: true }),
    )
    expect(state.connections[C].metricNames.error).toEqual({ message: "unknown command", unsupported: true })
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
