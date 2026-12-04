import { beforeEach, describe, expect, it, vi } from "vitest"
import { combineReducers, configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { MemoryRouter, Route, Routes } from "react-router"
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { resolveRange, type MrangeRange, type MrangeSample } from "@common/src/timeseries-mrange"
import { MrangeView } from "./MrangeView"
import { toMrangeCommand } from "./mrange-chart-data"
import { DEFAULT_LEGEND_SETTINGS } from "../timeseries-chart/legend-settings"
import type { ComponentProps } from "react"
import type { SeriesChart } from "../timeseries-chart/series-chart"
import type { TimeWindow } from "../timeseries-chart/zoom"
import mrangeReducer, {
  commandKey,
  newQuery,
  queryAdded,
  queryChanged,
  queryFulfilled,
  queryRequested,
  rangeChanged,
  type MrangeEntry
} from "@/state/valkey-features/mrange/mrangeSlice"

type ChartProps = ComponentProps<typeof SeriesChart>

// The props the chart was given on each render, which the mock below shares with the tests.
const mocked = vi.hoisted(() => ({ chartProps: [] as ChartProps[] }))

// The filter editor is covered by its own tests; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

// The header reads the connection's details, which these tests do not set up.
vi.mock("../ui/app-header", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

// The chart needs a laid-out DOM; what it is given is covered by mrange-chart-data.test.ts. The
// stand-in records its props, so a test can zoom through the onZoom it was given.
vi.mock("../timeseries-chart/series-chart", () => ({
  SeriesChart: (props: ChartProps) => {
    mocked.chartProps.push(props)
    return <div data-testid="series-chart">chart</div>
  },
}))

const reducer = combineReducers({ [VALKEY.MRANGE.name]: mrangeReducer })
type State = ReturnType<typeof reducer>

const renderView = (preloaded?: State) => {
  const store = configureStore({ reducer, preloadedState: preloaded })
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/c1/mrange"]}>
        <Routes>
          <Route element={<MrangeView />} path="/:id/mrange" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, user: userEvent.setup() }
}

type Store = ReturnType<typeof renderView>["store"]

const entryOf = (store: Store) => store.getState()[VALKEY.MRANGE.name].connections.c1

const runs = (store: Store) => {
  const entry = entryOf(store)
  return entry.queries.filter((q) => entry.runs[q.id]).map((q) => q.ref)
}

const HOUR = 3_600_000
// An arbitrary instant.
const T = Date.UTC(2026, 9, 20, 1, 10)
const LAST_HOUR: MrangeRange = { kind: "relative", durationMs: HOUR }

interface ViewOptions {
  range?: MrangeRange
  zoomOrigin?: MrangeRange | null
  samples?: MrangeSample[]
}

// A page whose query A has run over `range` and returned one series with the given samples.
function viewState({ range = LAST_HOUR, zoomOrigin = null, samples = [[T, 1], [T + 15_000, 2]] }: ViewOptions = {}) {
  const query = { ...newQuery("q1", "A"), filter: "region=us" }
  const entry: MrangeEntry = {
    queries: [query],
    refCount: 1,
    range,
    zoomOrigin,
    legend: DEFAULT_LEGEND_SETTINGS,
    displayMode: "area",
    runs: {
      [query.id]: {
        requestId: "r1",
        status: "fulfilled",
        commandKey: commandKey(query),
        series: [{ name: "s1", labels: {}, samples }],
        totalSeries: 1,
        elapsedMs: 3,
        error: null,
      },
    },
    window: resolveRange(range, T),
    lastRunAt: T,
    unsupported: false,
  }
  return { state: { [VALKEY.MRANGE.name]: { connections: { c1: entry } } } as State, query }
}

// What the chart was given on its latest render.
function chartProps(): ChartProps {
  const props = mocked.chartProps.at(-1)
  if (!props) throw new Error("The chart was not rendered")
  return props
}

function zoomTo(window: TimeWindow, props: ChartProps = chartProps()) {
  const { onZoom } = props
  if (!onZoom) throw new Error("The chart was given no onZoom")
  act(() => onZoom(window))
}

const resetButtons = () => screen.queryAllByRole("button", { name: "Reset zoom" })

beforeEach(() => {
  mocked.chartProps = []
})

describe("MrangeView", () => {
  it("starts with query A and prompts to run it", () => {
    renderView()
    expect(screen.getByRole("region", { name: "Query A" })).toBeInTheDocument()
    expect(screen.getByText("Run a query to draw its series here.")).toBeInTheDocument()
  })

  it("runs every enabled, valid query with Run all", async () => {
    const { store, user } = renderView()
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query A" }), { target: { value: "region=us" } })
    await user.click(screen.getByRole("button", { name: "Add query" }))
    // B has no filter, so it is skipped.
    await user.click(screen.getByRole("button", { name: "Add query" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query C" }), { target: { value: "region=eu" } })
    await user.click(screen.getByRole("button", { name: "Hide query C" }))

    await user.click(screen.getByRole("button", { name: "Run all" }))

    expect(runs(store)).toEqual(["A"])
  })

  it("draws areas by default, and the Line and Area buttons switch the chart", async () => {
    const { store, user } = renderView(viewState().state)
    const line = screen.getByRole("button", { name: "Line" })
    const area = screen.getByRole("button", { name: "Area" })
    expect(area).toHaveAttribute("aria-pressed", "true")
    expect(line).toHaveAttribute("aria-pressed", "false")
    expect(chartProps().displayMode).toBe("area")

    await user.click(line)
    expect(entryOf(store).displayMode).toBe("lines")
    expect(line).toHaveAttribute("aria-pressed", "true")
    expect(chartProps().displayMode).toBe("lines")

    await user.click(area)
    expect(chartProps().displayMode).toBe("area")
  })

  it("explains a server without the module", () => {
    renderView({
      [VALKEY.MRANGE.name]: {
        connections: {
          c1: {
            queries: [],
            refCount: 0,
            range: { kind: "all" },
            zoomOrigin: null,
            legend: { view: "lines", hideCommonLabels: false, hideStats: false, format: "", groupBy: "" },
            displayMode: "area",
            runs: {},
            window: null,
            lastRunAt: null,
            unsupported: true,
          },
        },
      },
    })
    expect(screen.getByText("TimeSeries module not available")).toBeInTheDocument()
  })

  it("Clear Group by ungroups the query", async () => {
    const { store, user } = renderView()
    expect(screen.queryByRole("button", { name: "Clear Group by" })).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole("combobox", { name: "Group by label" }), { target: { value: "host" } })
    expect(entryOf(store).queries[0].groupBy).toEqual({ label: "host", reducer: "sum", condition: null })

    await user.click(screen.getByRole("button", { name: "Clear Group by" }))
    expect(entryOf(store).queries[0].groupBy).toBeNull()
    expect(screen.getByRole("combobox", { name: "Group by label" })).toHaveValue("")
    expect(screen.queryByRole("combobox", { name: "Reducer" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Clear Group by" })).not.toBeInTheDocument()
  })
})

describe("MrangeView zoom", () => {
  it("zooming applies an absolute range, remembers the previous one, and reruns", () => {
    const { state, query } = viewState({ range: LAST_HOUR })
    const { store } = renderView(state)
    zoomTo([T + 0.4, T + 60_000.6])

    const entry = entryOf(store)
    expect(entry.range).toEqual({ kind: "absolute", start: T, end: T + 60_001 })
    expect(entry.zoomOrigin).toEqual(LAST_HOUR)
    expect(entry.runs[query.id]).toMatchObject({ status: "pending" })
    expect(entry.runs[query.id].requestId).not.toBe("r1")
    expect(entry.window?.domain).toEqual([T, T + 60_001])
    expect(resetButtons()).toHaveLength(1)
  })

  it("a second zoom keeps the range from before the first one", () => {
    const zoomOrigin = LAST_HOUR
    const { state } = viewState({ range: { kind: "absolute", start: T, end: T + 60_000 }, zoomOrigin })
    const { store } = renderView(state)
    zoomTo([T + 10_000, T + 20_000])
    expect(entryOf(store).range).toEqual({ kind: "absolute", start: T + 10_000, end: T + 20_000 })
    expect(entryOf(store).zoomOrigin).toEqual(zoomOrigin)
  })

  it("reads the latest page when called through a callback from an earlier render", () => {
    const { state } = viewState({ range: LAST_HOUR })
    const { store } = renderView(state)
    // The chart commits a gesture that a rebuild cuts short with the onZoom of an earlier render.
    const stale = chartProps()
    const zoomOrigin: MrangeRange = { kind: "relative", durationMs: 6 * HOUR }
    const zoomed: MrangeRange = { kind: "absolute", start: T, end: T + 60_000 }
    act(() => {
      store.dispatch(rangeChanged({ connectionId: "c1", range: zoomed, zoomOrigin }))
    })
    zoomTo([T + 10_000, T + 20_000], stale)
    expect(entryOf(store).zoomOrigin).toEqual(zoomOrigin)
  })

  it("starts a first zoom from the latest range, through a callback from an earlier render", () => {
    const { state } = viewState({ range: LAST_HOUR })
    const { store } = renderView(state)
    const stale = chartProps()
    const picked: MrangeRange = { kind: "absolute", start: T, end: T + 60_000 }
    act(() => {
      store.dispatch(rangeChanged({ connectionId: "c1", range: picked }))
    })
    zoomTo([T + 10_000, T + 20_000], stale)
    expect(entryOf(store).zoomOrigin).toEqual(picked)
  })

  it("reruns the latest queries, through a callback from an earlier render", () => {
    const { state } = viewState({ range: LAST_HOUR })
    const { store } = renderView(state)
    const stale = chartProps()

    // Query B is added, given a filter, and run after the chart was given that callback. Each step
    // reads B from the store as the step before left it.
    act(() => {
      store.dispatch(queryAdded({ connectionId: "c1" }))
      const added = entryOf(store).queries[1]
      store.dispatch(queryChanged({ connectionId: "c1", queryId: added.id, changes: { filter: "region=eu" } }))
      const b = entryOf(store).queries[1]
      const window = resolveRange(LAST_HOUR, T)
      store.dispatch(queryRequested({ connectionId: "c1", queryId: b.id, command: toMrangeCommand(b), window, commandKey: commandKey(b) }))
      const { requestId } = entryOf(store).runs[b.id]
      store.dispatch(queryFulfilled({ connectionId: "c1", queryId: b.id, requestId, series: [], totalSeries: 0, elapsedMs: 1 }))
    })
    const b = entryOf(store).queries[1]
    const firstRequest = entryOf(store).runs[b.id].requestId

    zoomTo([T + 10_000, T + 20_000], stale)
    expect(entryOf(store).runs[b.id]).toMatchObject({ status: "pending" })
    expect(entryOf(store).runs[b.id].requestId).not.toBe(firstRequest)
  })

  it("keeps hidden series across a zoom", () => {
    const { state } = viewState()
    renderView(state)
    act(() => chartProps().onHiddenChange(new Set(["A:s1"])))
    zoomTo([T + 10_000, T + 20_000])
    expect([...chartProps().hidden]).toEqual(["A:s1"])
  })
})

describe("MrangeView Reset zoom", () => {
  it("Reset zoom restores the earlier range and clears the origin", async () => {
    const { state, query } = viewState({ range: { kind: "absolute", start: T, end: T + 60_000 }, zoomOrigin: LAST_HOUR })
    const { store, user } = renderView(state)

    await user.click(screen.getByRole("button", { name: "Reset zoom" }))

    const entry = entryOf(store)
    expect(entry.range).toEqual(LAST_HOUR)
    expect(entry.zoomOrigin).toBeNull()
    expect(entry.runs[query.id].requestId).not.toBe("r1")
    expect(resetButtons()).toHaveLength(0)
  })

  it("has no button when not zoomed", () => {
    const { state } = viewState()
    renderView(state)
    expect(resetButtons()).toHaveLength(0)
  })

  it("sits beside the range picker", () => {
    const { state } = viewState({ range: { kind: "absolute", start: T, end: T + 60_000 }, zoomOrigin: LAST_HOUR })
    renderView(state)
    const row = screen.getByRole("button", { name: /^Time range:/ }).closest(".flex-wrap")?.parentElement
    expect(row).toContainElement(screen.getByRole("button", { name: "Reset zoom" }))
    expect(row).toContainElement(screen.getByRole("button", { name: "Run all" }))
  })

  it("stays in the toolbar while the chart is replaced by the empty state", async () => {
    const zoomed: MrangeRange = { kind: "absolute", start: T, end: T + 60_000 }
    const { state } = viewState({ range: zoomed, zoomOrigin: LAST_HOUR, samples: [] })
    const { store, user } = renderView(state)
    expect(screen.getByText(/^No samples between/)).toBeInTheDocument()
    expect(screen.queryByTestId("series-chart")).toBeNull()

    // One beside the range picker, one beside Show all data.
    const toolbar = screen.getByRole("button", { name: "Run all" }).parentElement
    const [inToolbar, inEmptyState] = resetButtons()
    expect(toolbar).toContainElement(inToolbar)
    expect(inEmptyState.parentElement).toContainElement(screen.getByRole("button", { name: "Show all data" }))

    await user.click(inEmptyState)
    expect(entryOf(store).range).toEqual(LAST_HOUR)
    expect(entryOf(store).zoomOrigin).toBeNull()
  })

  it("a range picked by hand clears the origin", async () => {
    const { state } = viewState({ range: LAST_HOUR })
    const { store, user } = renderView(state)
    zoomTo([T + 10_000, T + 20_000])
    expect(resetButtons()).toHaveLength(1)

    await user.click(screen.getByRole("button", { name: /^Time range:/ }))
    await user.click(screen.getByRole("button", { name: "Last 15 minutes" }))

    expect(entryOf(store).range).toEqual({ kind: "relative", durationMs: 15 * 60_000 })
    expect(entryOf(store).zoomOrigin).toBeNull()
    expect(resetButtons()).toHaveLength(0)
  })

  it("Show all data clears the origin", async () => {
    const { state } = viewState({ range: { kind: "absolute", start: T, end: T + 60_000 }, zoomOrigin: LAST_HOUR, samples: [] })
    const { store, user } = renderView(state)
    await user.click(screen.getByRole("button", { name: "Show all data" }))
    expect(entryOf(store).range).toEqual({ kind: "all" })
    expect(entryOf(store).zoomOrigin).toBeNull()
  })
})
