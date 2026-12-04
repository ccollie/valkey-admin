import { beforeEach, describe, expect, it, vi } from "vitest"
import { combineReducers, configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { MemoryRouter, Route, Routes } from "react-router"
import { act, cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { resolveRange, type MrangeRange } from "@common/src/timeseries-mrange"
import { DEFAULT_OUTLIER_PARAMS, OUTLIERS, type Anomaly, type OutliersPayload } from "@common/src/timeseries-outliers"
import { formatSampleTime } from "../key-browser/key-details/timeseries/format"
import { AnomaliesView } from "./AnomaliesView"
import type { ComponentProps } from "react"
import type { SeriesChart } from "../timeseries-chart/series-chart"
import type { TimeWindow } from "../timeseries-chart/zoom"
import anomaliesReducer, {
  anomaliesCommandKey,
  toOutliersCommand,
  type AnomaliesEntry,
  type AnomaliesQuery,
  type AnomaliesRun
} from "@/state/valkey-features/anomalies/anomaliesSlice"

type ChartProps = ComponentProps<typeof SeriesChart>

const mocked = vi.hoisted(() => ({ chartProps: [] as ChartProps[] }))

// The header reads the connection's details, which these tests do not set up.
vi.mock("../ui/app-header", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

// The chart needs a laid-out DOM; what it is given is covered by anomalies-chart-data.test.ts.
vi.mock("../timeseries-chart/series-chart", () => ({
  SeriesChart: (props: ChartProps) => {
    mocked.chartProps.push(props)
    return <div data-testid="series-chart">chart</div>
  },
}))

// The picker itself is covered by key-picker-dialog.test.tsx.
vi.mock("../range-view/key-picker-dialog", () => ({ KeyPickerDialog: () => null }))

const reducer = combineReducers({ [VALKEY.ANOMALIES.name]: anomaliesReducer })
type State = ReturnType<typeof reducer>

const renderView = (preloaded?: State) => {
  const store = configureStore({
    reducer,
    preloadedState: preloaded,
    // The decimation test holds 100,000 points, which the dev-only state checks would time and warn about.
    middleware: (getDefaultMiddleware) => getDefaultMiddleware({ serializableCheck: false, immutableCheck: false }),
  })
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/c1/anomalies"]}>
        <Routes>
          <Route element={<AnomaliesView />} path="/:id/anomalies" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, user: userEvent.setup() }
}

type Store = ReturnType<typeof renderView>["store"]
const entryOf = (store: Store) => store.getState()[VALKEY.ANOMALIES.name].connections.c1

const T = Date.UTC(2026, 9, 20, 1, 10)
const LAST_HOUR: MrangeRange = { kind: "relative", durationMs: 3_600_000 }
const FENCES = { lower: -1.2, upper: 8.4, center: 3.6 }

const query = (changes: Partial<AnomaliesQuery> = {}): AnomaliesQuery =>
  ({ key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both", ...changes })

const payload = (changes: Partial<OutliersPayload> = {}): OutliersPayload => ({
  method: "zscore",
  direction: "both",
  parameters: {},
  fences: FENCES,
  controlLimits: null,
  points: Array.from({ length: 1440 }, (_, i): [number, number] => [T + i * 1000, i % 7]),
  anomalies: [{ t: T + 5000, value: 9, score: 4.2, signal: 1 }, { t: T + 9000, value: -4, score: 3.14159, signal: -1 }],
  sampleCount: 1440,
  anomalyCount: 2,
  decimated: false,
  anomaliesTruncated: false,
  ...changes,
})

const run = (q: AnomaliesQuery, changes: Partial<AnomaliesRun> = {}): AnomaliesRun => ({
  command: toOutliersCommand(q),
  requestId: "r1",
  status: "fulfilled",
  commandKey: anomaliesCommandKey(q),
  result: payload(),
  resultCommand: toOutliersCommand(q),
  elapsedMs: 12,
  error: null,
  reason: null,
  ...changes,
})

const entry = (changes: Partial<AnomaliesEntry> = {}): AnomaliesEntry => ({
  query: query(),
  range: LAST_HOUR,
  zoomOrigin: null,
  displayMode: "lines",
  showFences: true,
  run: null,
  window: null,
  lastRunAt: null,
  unsupported: false,
  missingCommand: null,
  ...changes,
})

const stateWith = (changes: Partial<AnomaliesEntry> = {}) =>
  ({ [VALKEY.ANOMALIES.name]: { connections: { c1: entry(changes) } } }) as State

// A page whose query has run over the last hour and returned the given result.
const ranWith = (changes: Partial<AnomaliesRun> = {}, q = query()) =>
  stateWith({ query: q, run: run(q, changes), window: resolveRange(LAST_HOUR, T), lastRunAt: T })

const lastChart = () => {
  const props = mocked.chartProps.at(-1)
  if (!props) throw new Error("The chart was not drawn")
  return props
}

function zoomTo(window: TimeWindow) {
  const { onZoom } = lastChart()
  if (!onZoom) throw new Error("The chart was given no onZoom")
  act(() => onZoom(window))
}

beforeEach(() => {
  mocked.chartProps = []
})

describe("AnomaliesView", () => {
  it("asks for a key before the first run", () => {
    renderView()
    expect(screen.getByRole("heading", { name: "Anomalies" })).toBeInTheDocument()
    expect(screen.getByText("Enter a key and run it to mark its anomalies here.")).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Key" })).toHaveFocus()
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled()
    expect(screen.queryByTestId("series-chart")).toBeNull()
  })

  it("runs the query over the page's range", async () => {
    const { store, user } = renderView(stateWith())
    await user.click(screen.getByRole("button", { name: "Run" }))
    expect(entryOf(store).run).toMatchObject({ status: "pending", command: toOutliersCommand(query()) })
    expect(entryOf(store).window?.domain?.[1]).toBeGreaterThan(0)
  })

  it("draws the key's line with its anomalies marked", () => {
    renderView(ranWith())
    expect(lastChart().series.map((s) => s.name)).toEqual(["cpu:1"])
    expect(lastChart().series[0].color).toBe("var(--chart-1)")
    expect(lastChart().displayMode).toBe("lines")
    expect(lastChart().overlay).toEqual({
      markers: [{ t: T + 5000, v: 9, direction: 1 }, { t: T + 9000, v: -4, direction: -1 }],
      band: FENCES,
    })
  })

  it("keeps the same overlay across renders that do not change it", async () => {
    const { user } = renderView(ranWith())
    const overlay = lastChart().overlay
    await user.click(screen.getByRole("button", { name: "Area" }))
    expect(lastChart().displayMode).toBe("area")
    expect(lastChart().overlay).toBe(overlay)
  })

  it("hides the band with the Fences switch", async () => {
    const { store, user } = renderView(ranWith())
    const fences = screen.getByRole("switch", { name: "Fences" })
    expect(fences).toBeChecked()
    await user.click(fences)
    expect(entryOf(store).showFences).toBe(false)
    expect(lastChart().overlay?.band).toBeNull()
    expect(lastChart().overlay?.markers).toHaveLength(2)
  })

  it("drops the markers while the line is hidden", () => {
    renderView(ranWith())
    act(() => lastChart().onHiddenChange(new Set(["cpu:1"])))
    expect(lastChart().overlay).toEqual({ markers: [], band: FENCES })
    act(() => lastChart().onHiddenChange(new Set()))
    expect(lastChart().overlay?.markers).toHaveLength(2)
  })

  it("shows 'No time series named cpu:9' for a missing key", () => {
    const q = query({ key: "cpu:9" })
    renderView(ranWith({ status: "failed", result: null, error: "TSDB: the key does not exist", reason: "missingKey" }, q))
    expect(screen.getByText("No time series named cpu:9")).toBeInTheDocument()
    expect(screen.queryByText("TSDB: the key does not exist")).toBeNull()
    expect(screen.queryByTestId("series-chart")).toBeNull()
  })

  it("explains too few samples", () => {
    renderView(ranWith({ status: "failed", result: null, error: "TSDB: not enough data", reason: "tooFewSamples" }))
    expect(screen.getByText("Not enough samples in this range to detect anomalies (needs at least 3)")).toBeInTheDocument()
    expect(screen.queryByText("TSDB: not enough data")).toBeNull()
  })

  it("explains too few samples when the module returns an empty result", async () => {
    const result = payload({ points: [[T, 1], [T + 1000, 2]], anomalies: [], sampleCount: 2, anomalyCount: 0 })
    const { store, user } = renderView(ranWith({ result }))
    expect(screen.getByText("Not enough samples in this range to detect anomalies (needs at least 3)")).toBeInTheDocument()
    expect(screen.queryByTestId("series-chart")).toBeNull()
    expect(screen.queryByText(/anomalies in/)).toBeNull()
    await user.click(screen.getByRole("button", { name: "Show all data" }))
    expect(entryOf(store).range).toEqual({ kind: "all" })
    expect(entryOf(store).run?.status).toBe("pending")
  })

  it("names TS.OUTLIERS when this module build lacks it", () => {
    renderView(stateWith({ missingCommand: "TS.OUTLIERS", run: run(query(), { status: "failed", result: null, error: "ERR unknown command" }) }))
    expect(
      screen.getByText("This server's valkey-timeseries module has no TS.OUTLIERS. Outlier detection needs a build that includes it."),
    ).toBeInTheDocument()
    expect(screen.queryByText("TimeSeries module not available")).toBeNull()
    // The raw error would only repeat what the page already says.
    expect(screen.queryByText("ERR unknown command")).toBeNull()
    // The form stays, so the query can run again once the module has the command.
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled()
  })

  it("explains a missing module", () => {
    renderView(stateWith({ unsupported: true }))
    expect(screen.getByText("TimeSeries module not available")).toBeInTheDocument()
    expect(screen.getByText(/TS\.OUTLIERS is provided by the valkey-timeseries module/)).toBeInTheDocument()
  })

  it("summarizes the run", () => {
    renderView(ranWith())
    expect(screen.getByText("2 anomalies in 1,440 samples · zscore · fences -1.2 to 8.4 · 12 ms")).toBeInTheDocument()
  })

  it("leaves the fences out of an ESD summary, and the time out while pending", () => {
    renderView(ranWith({ status: "pending", elapsedMs: null, result: payload({ method: "esd", fences: null, anomalies: [], anomalyCount: 1 }) }))
    expect(screen.getByText("1 anomaly in 1,440 samples · esd")).toBeInTheDocument()
  })

  it("gives EWMA's control limits in place of fences", () => {
    const controlLimits = { lower: 202_860_000, upper: 339_470_000, center: 271_000_000 }
    const result = payload({ method: "ewma", fences: null, controlLimits, anomalies: [], anomalyCount: 0, sampleCount: 240 })
    renderView(ranWith({ elapsedMs: 5, result }))
    expect(screen.getByText("0 anomalies in 240 samples · ewma · control limits 202.86M to 339.47M · 5 ms")).toBeInTheDocument()
  })

  it("leaves a missing control limit open", () => {
    const controlLimits = { lower: null, upper: 8.4, center: null }
    renderView(ranWith({ result: payload({ method: "ewma", fences: null, controlLimits }) }))
    expect(screen.getByText("2 anomalies in 1,440 samples · ewma · control limits -∞ to 8.4 · 12 ms")).toBeInTheDocument()
  })

  it("gives CUSUM's control limits as a decision interval", () => {
    // CUSUM reports ±offsets that bound the cumulative sum, not levels of the series.
    const controlLimits = { lower: -12.5, upper: 12.5, center: 300 }
    renderView(ranWith({ result: payload({ method: "cusum", fences: null, controlLimits }) }))
    expect(screen.getByText("2 anomalies in 1,440 samples · cusum · decision interval ±12.5 · 12 ms")).toBeInTheDocument()
  })

  it("gives the fences of a Double MAD run", () => {
    renderView(ranWith({ result: payload({ method: "double-mad", fences: { lower: 8, upper: 95.5, center: 50 } }) }))
    expect(screen.getByText("2 anomalies in 1,440 samples · double-mad · fences 8 to 95.5 · 12 ms")).toBeInTheDocument()
  })

  it("notes a decimated line and a capped anomaly list", () => {
    const points = Array.from({ length: 100_000 }, (_, i): [number, number] => [T + i, 1])
    renderView(ranWith({ result: payload({ points, sampleCount: 250_000, decimated: true }) }))
    expect(screen.getByText("Showing 100,000 of 250,000 samples on the chart; every anomaly is marked.")).toBeInTheDocument()
    expect(screen.queryByText(/anomalies marked/)).toBeNull()

    cleanup()
    const anomalies = Array.from({ length: OUTLIERS.MAX_ANOMALIES }, (_, i): Anomaly => ({ t: T + i, value: 9, score: 2, signal: 1 }))
    renderView(ranWith({ result: payload({ anomalies, anomalyCount: 12_345, anomaliesTruncated: true }) }))
    expect(screen.getByText("First 10,000 of 12,345 anomalies marked.")).toBeInTheDocument()
    expect(screen.queryByText(/every anomaly is marked/)).toBeNull()
  })

  it("lists anomalies in time order, first 500 rows", () => {
    // Out of order, to show the table sorts them.
    const anomalies: Anomaly[] = Array.from({ length: 600 }, (_, i) => ({
      t: T + (599 - i) * 1000, value: i, score: 1.23456, signal: i % 2 === 0 ? 1 : -1,
    }))
    renderView(ranWith({ result: payload({ anomalies, anomalyCount: 600 }) }))
    const table = screen.getByRole("table", { name: "Anomalies" })
    const rows = within(table).getAllByRole("row")
    expect(rows).toHaveLength(501)
    expect(within(rows[0]).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Time", "Epoch (ms)", "Value", "Direction", "Score"])
    expect(within(rows[1]).getAllByRole("cell").map((c) => c.textContent)).toEqual([formatSampleTime(T), String(T), "599", "▼ below", "1.235"])
    expect(within(rows[2]).getAllByRole("cell").map((c) => c.textContent))
      .toEqual([formatSampleTime(T + 1000), String(T + 1000), "598", "▲ above", "1.235"])
    expect(screen.getByText("Showing the first 500 of 600 anomalies.")).toBeInTheDocument()
  })

  it("says when no anomalies were found", () => {
    renderView(ranWith({ result: payload({ anomalies: [], anomalyCount: 0 }) }))
    expect(screen.getByText("No anomalies found.")).toBeInTheDocument()
    expect(screen.queryByRole("table", { name: "Anomalies" })).toBeNull()
  })

  it("re-runs on a range change once a result exists", async () => {
    const { store, user } = renderView(ranWith())
    zoomTo([T + 0.4, T + 60_000.6])
    expect(entryOf(store)).toMatchObject({ range: { kind: "absolute", start: T, end: T + 60_001 }, zoomOrigin: LAST_HOUR })
    expect(entryOf(store).run).toMatchObject({ status: "pending" })
    expect(entryOf(store).run?.requestId).not.toBe("r1")

    await user.click(screen.getByRole("button", { name: "Reset zoom" }))
    expect(entryOf(store)).toMatchObject({ range: LAST_HOUR, zoomOrigin: null })
  })

  it("does not run on a range change before the first run", async () => {
    const { store, user } = renderView(stateWith())
    await user.click(screen.getByRole("button", { name: /^Time range:/ }))
    await user.click(screen.getByRole("button", { name: "All data" }))
    expect(entryOf(store)).toMatchObject({ range: { kind: "all" }, run: null })
  })
})
