import { beforeEach, describe, expect, it, vi } from "vitest"
import { combineReducers, configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { MemoryRouter, Route, Routes } from "react-router"
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { resolveRange, type MrangeRange, type MrangeSample } from "@common/src/timeseries-mrange"
import { RangeView } from "./RangeView"
import type { ComponentProps } from "react"
import type { SeriesChart } from "../timeseries-chart/series-chart"
import type { TimeWindow } from "../timeseries-chart/zoom"
import anomaliesReducer from "@/state/valkey-features/anomalies/anomaliesSlice"
import rangeReducer, { newRangeQuery, rangeCommandKey, toRangeCommand, type RangeEntry } from "@/state/valkey-features/range/rangeSlice"

type ChartProps = ComponentProps<typeof SeriesChart>

const mocked = vi.hoisted(() => ({ chartProps: [] as ChartProps[] }))

// The header reads the connection's details, which these tests do not set up.
vi.mock("../ui/app-header", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

// The chart needs a laid-out DOM; what it is given is covered by range-chart-data.test.ts.
vi.mock("../timeseries-chart/series-chart", () => ({
  SeriesChart: (props: ChartProps) => {
    mocked.chartProps.push(props)
    return <div data-testid="series-chart">chart</div>
  },
}))

// The picker itself is covered by key-picker-dialog.test.tsx; this stand-in shows the page's
// selector, sets one, picks k:2, and closes.
vi.mock("./key-picker-dialog", () => ({
  KeyPickerDialog: ({ open, source, onPick, onClose }: {
    open: boolean
    source: { selector: string; onSelectorChange: (s: string) => void }
    onPick: (key: string) => void
    onClose: () => void
  }) => open ? (
    <div role="dialog">
      <span data-testid="picker-selector">{source.selector}</span>
      <button onClick={() => source.onSelectorChange("cpu")}>Set selector</button>
      <button onClick={() => onPick("k:2")}>Pick k:2</button>
      <button onClick={onClose}>Close picker</button>
    </div>
  ) : null,
}))

const reducer = combineReducers({ [VALKEY.RANGE.name]: rangeReducer, [VALKEY.ANOMALIES.name]: anomaliesReducer })
type State = ReturnType<typeof reducer>

const renderView = (preloaded?: State) => {
  const store = configureStore({ reducer, preloadedState: preloaded })
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/c1/range"]}>
        <Routes>
          <Route element={<RangeView />} path="/:id/range" />
          <Route element={<p>Anomalies page</p>} path="/:id/anomalies" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, user: userEvent.setup() }
}

type Store = ReturnType<typeof renderView>["store"]
const entryOf = (store: Store) => store.getState()[VALKEY.RANGE.name].connections.c1
const runs = (store: Store) => {
  const entry = entryOf(store)
  return entry.queries.filter((q) => entry.runs[q.id]).map((q) => q.ref)
}

const T = Date.UTC(2026, 9, 20, 1, 10)
const LAST_HOUR: MrangeRange = { kind: "relative", durationMs: 3_600_000 }

const entry = (changes: Partial<RangeEntry> = {}): RangeEntry => ({
  queries: [],
  refCount: 0,
  range: LAST_HOUR,
  zoomOrigin: null,
  displayMode: "area",
  runs: {},
  window: null,
  lastRunAt: null,
  unsupported: false,
  ...changes,
})

// A page whose query A has run over the last hour and returned the given samples.
function viewState(samples: MrangeSample[] = [[T, 1], [T + 15_000, 2]]) {
  const query = { ...newRangeQuery("q1", "A"), key: "cpu:1" }
  const state = entry({
    queries: [query],
    refCount: 1,
    runs: {
      [query.id]: {
        command: toRangeCommand(query),
        requestId: "r1", status: "fulfilled", commandKey: rangeCommandKey(query), samples, truncated: false, elapsedMs: 3, error: null,
      },
    },
    window: resolveRange(LAST_HOUR, T),
    lastRunAt: T,
  })
  return { state: { [VALKEY.RANGE.name]: { connections: { c1: state } } } as State, query }
}

function zoomTo(window: TimeWindow) {
  const onZoom = mocked.chartProps.at(-1)?.onZoom
  if (!onZoom) throw new Error("The chart was given no onZoom")
  act(() => onZoom(window))
}

beforeEach(() => {
  mocked.chartProps = []
})

describe("RangeView", () => {
  it("opens with query A focused on its key", () => {
    renderView()
    expect(screen.getByRole("region", { name: "Query A" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Key for query A" })).toHaveFocus()
    expect(screen.getByText("Run a query to draw its key here.")).toBeInTheDocument()
  })

  it("keeps the key picker's selector across queries", async () => {
    const { user } = renderView()
    await user.click(screen.getByRole("button", { name: "Add query" }))
    await user.click(screen.getByRole("button", { name: "Pick a key by labels for query A" }))
    expect(screen.getByTestId("picker-selector")).toHaveTextContent("")
    await user.click(screen.getByRole("button", { name: "Set selector" }))
    await user.click(screen.getByRole("button", { name: "Close picker" }))
    await user.click(screen.getByRole("button", { name: "Pick a key by labels for query B" }))
    expect(screen.getByTestId("picker-selector")).toHaveTextContent("cpu")
  })

  it("Run all dispatches only enabled, valid queries", async () => {
    const { store, user } = renderView()
    fireEvent.change(screen.getByRole("combobox", { name: "Key for query A" }), { target: { value: "cpu:1" } })
    await user.click(screen.getByRole("button", { name: "Add query" }))
    // B has no key, so it is skipped.
    await user.click(screen.getByRole("button", { name: "Add query" }))
    fireEvent.change(screen.getByRole("combobox", { name: "Key for query C" }), { target: { value: "cpu:3" } })
    await user.click(screen.getByRole("button", { name: "Hide query C" }))

    await user.click(screen.getByRole("button", { name: "Run all" }))

    expect(runs(store)).toEqual(["A"])
  })

  it("draws a run's samples on the chart", () => {
    renderView(viewState().state)
    expect(mocked.chartProps.at(-1)?.series.map((s) => s.name)).toEqual(["A: cpu:1"])
  })

  it("draws areas by default, and the Line and Area buttons switch the chart", async () => {
    const { store, user } = renderView(viewState().state)
    const line = screen.getByRole("button", { name: "Line" })
    const area = screen.getByRole("button", { name: "Area" })
    expect(area).toHaveAttribute("aria-pressed", "true")
    expect(line).toHaveAttribute("aria-pressed", "false")
    expect(mocked.chartProps.at(-1)?.displayMode).toBe("area")

    await user.click(line)
    expect(entryOf(store).displayMode).toBe("lines")
    expect(line).toHaveAttribute("aria-pressed", "true")
    expect(mocked.chartProps.at(-1)?.displayMode).toBe("lines")

    await user.click(area)
    expect(mocked.chartProps.at(-1)?.displayMode).toBe("area")
  })

  it("gives the chart no legend settings, so it shows the simple legend", () => {
    renderView(viewState().state)
    expect(mocked.chartProps.at(-1)?.legend).toBeUndefined()
    expect(mocked.chartProps.at(-1)?.onChangeLegend).toBeUndefined()
  })

  it("says when a key returned no samples in the window", () => {
    renderView(viewState([]).state)
    expect(screen.getByText(/^No samples between/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Show all data" })).toBeInTheDocument()
  })

  it("shows the module-missing state", () => {
    renderView({ [VALKEY.RANGE.name]: { connections: { c1: entry({ unsupported: true }) } } } as State)
    expect(screen.getByText("TimeSeries module not available")).toBeInTheDocument()
    expect(screen.getByText(/TS\.RANGE is provided by the valkey-timeseries module/)).toBeInTheDocument()
  })

  it("shows Add a query when every query is removed", () => {
    renderView({ [VALKEY.RANGE.name]: { connections: { c1: entry() } } } as State)
    expect(screen.getByText("Add a query")).toBeInTheDocument()
    expect(screen.getByText("Each query runs TS.RANGE on one key and adds its line to the chart.")).toBeInTheDocument()
  })

  it("a zoom sets an absolute range and Reset zoom restores it", async () => {
    const { state, query } = viewState()
    const { store, user } = renderView(state)
    zoomTo([T + 0.4, T + 60_000.6])

    expect(entryOf(store).range).toEqual({ kind: "absolute", start: T, end: T + 60_001 })
    expect(entryOf(store).zoomOrigin).toEqual(LAST_HOUR)
    expect(entryOf(store).runs[query.id].requestId).not.toBe("r1")

    await user.click(screen.getByRole("button", { name: "Reset zoom" }))
    expect(entryOf(store)).toMatchObject({ range: LAST_HOUR, zoomOrigin: null })
  })

  it("Find anomalies opens ANOMALIES on the query's key and the page's range", async () => {
    const { state } = viewState()
    const { store, user } = renderView(state)
    zoomTo([T, T + 60_000])

    await user.click(screen.getByRole("button", { name: "More actions for query A" }))
    await user.click(screen.getByRole("menuitem", { name: "Find anomalies" }))

    expect(screen.getByText("Anomalies page")).toBeInTheDocument()
    const anomalies = store.getState()[VALKEY.ANOMALIES.name].connections.c1
    expect(anomalies.query.key).toBe("cpu:1")
    // The zoomed range, as a range of its own there: ANOMALIES has nothing to reset it to.
    expect(anomalies).toMatchObject({ range: { kind: "absolute", start: T, end: T + 60_000 }, zoomOrigin: null, run: null })
  })
})
