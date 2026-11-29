import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import { MAX_HEATMAPS, PromqlGraphTab } from "./promql-graph-tab"
import { PromqlResultView } from "./promql-result-view"
import { MAX_ZOOM_SPAN, type TimeWindow } from "../timeseries-chart/zoom"
import type { ComponentProps } from "react"
import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
import type { HeatmapChart } from "../timeseries-chart/heatmap-chart"
import type { SeriesChart } from "../timeseries-chart/series-chart"
import { newPromqlPanel, type PromqlPanel, type PromqlQueryResult } from "@/state/valkey-features/promql/promqlSlice"

type ChartProps = ComponentProps<typeof SeriesChart>
type HeatmapProps = ComponentProps<typeof HeatmapChart>

// The query result the tab reads and the props the chart was given on each render, which the
// mocks below share with the tests.
const mocked = vi.hoisted(() => ({
  query: undefined as PromqlQueryResult | undefined,
  // Whether the tab last asked for its query to run.
  queryEnabled: undefined as boolean | undefined,
  chartProps: [] as ChartProps[],
  chartMounts: 0,
  heatmapProps: [] as HeatmapProps[],
}))

vi.mock("./use-panel-query", () => ({
  usePanelQuery: (_connectionId: string, _panel: PromqlPanel, _kind: string, enabled = true) => {
    mocked.queryEnabled = enabled
    return enabled ? mocked.query : undefined
  },
}))

// jsdom has no canvas: the chart is a stand-in that records what it was given and how often it mounted.
vi.mock("../timeseries-chart/series-chart", async () => {
  const { useEffect } = await import("react")
  return {
    SeriesChart: (props: ChartProps) => {
      mocked.chartProps.push(props)
      useEffect(() => {
        mocked.chartMounts += 1
      }, [])
      return <div data-testid="series-chart" />
    },
  }
})

vi.mock("../timeseries-chart/heatmap-chart", () => ({
  HeatmapChart: (props: HeatmapProps) => {
    mocked.heatmapProps.push(props)
    return <div aria-label={props.label} role="figure" />
  },
}))

const HOUR = 3_600_000
// An arbitrary instant.
const T = Date.UTC(2026, 9, 20, 2, 10)

const up = (...times: number[]): PromqlMatrixSeries => ({ metric: { __name__: "up" }, values: times.map((t) => [t, "1"]) })

interface ResultOptions {
  expr?: string
  start?: number
  end?: number
  step?: number
  status?: PromqlQueryResult["status"]
  matrix?: PromqlMatrixSeries[] | null
}

// A range query's stored result, as the slice keeps it.
function rangeResult({
  expr = "up",
  start = T - HOUR,
  end = T,
  step = 14_000,
  status = FULFILLED,
  matrix = [up(T - 28_000, T - 14_000, T)],
}: ResultOptions = {}): PromqlQueryResult {
  return {
    requestId: "r1",
    key: "k1",
    query: { kind: "range", expr, start, end, step },
    status,
    result: matrix && { resultType: "matrix", result: matrix },
    error: null,
    elapsedMs: 12,
  }
}

const failedResult = (): PromqlQueryResult => ({
  ...rangeResult({ matrix: null, status: ERROR }),
  error: { message: "boom", unsupported: false, missingCommand: null },
})

const panelWith = (changes: Partial<PromqlPanel> = {}): PromqlPanel => ({ ...newPromqlPanel("p1"), expr: "up", tab: "graph", ...changes })

function renderTab(changes: Partial<PromqlPanel> = {}) {
  const onChange = vi.fn()
  const view = render(<PromqlGraphTab connectionId="c1" onChange={onChange} panel={panelWith(changes)} />)
  return {
    onChange,
    user: userEvent.setup(),
    rerender: (next: Partial<PromqlPanel>) =>
      view.rerender(<PromqlGraphTab connectionId="c1" onChange={onChange} panel={panelWith(next)} />),
  }
}

// What the chart was given on its latest render.
function chartProps(): ChartProps {
  const props = mocked.chartProps.at(-1)
  if (!props) throw new Error("The chart was not rendered")
  return props
}

function zoomTo(window: TimeWindow, props: ChartProps = chartProps()) {
  if (!props.onZoom) throw new Error("The chart was given no onZoom")
  props.onZoom(window)
}

const resetButton = () => screen.queryByRole("button", { name: "Reset zoom" })

beforeEach(() => {
  mocked.query = rangeResult()
  mocked.queryEnabled = undefined
  mocked.chartProps = []
  mocked.chartMounts = 0
  mocked.heatmapProps = []
})

describe("PromqlGraphTab zoom", () => {
  it("a zoom sets range and end time and records the origin", () => {
    const { onChange } = renderTab({ range: HOUR, endTime: null })
    zoomTo([T, T + 60_000])
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ range: 60_000, endTime: T + 60_000, zoomOrigin: { endTime: null, range: HOUR } })
  })

  it("rounds the window to whole milliseconds", () => {
    const { onChange } = renderTab()
    zoomTo([T + 0.4, T + 60_000.6])
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ range: 60_000, endTime: T + 60_001 }))
  })

  it("a second zoom keeps the first origin", () => {
    const zoomOrigin = { endTime: null, range: HOUR }
    const { onChange } = renderTab({ range: 60_000, endTime: T + 60_000, zoomOrigin })
    zoomTo([T + 10_000, T + 40_000])
    expect(onChange).toHaveBeenCalledWith({ range: 30_000, endTime: T + 40_000, zoomOrigin })
  })

  it("reads the latest panel when it is called through a callback from an earlier render", () => {
    const { onChange, rerender } = renderTab({ range: HOUR, endTime: null, zoomOrigin: null })
    // The chart calls the onZoom it was given on the render before the current one when a rebuild cuts a gesture short.
    const stale = chartProps()
    const zoomOrigin = { endTime: 5_000, range: 2 * HOUR }
    rerender({ range: 600_000, endTime: T, zoomOrigin })
    zoomTo([T - 30_000, T - 10_000], stale)
    expect(onChange).toHaveBeenCalledWith({ range: 20_000, endTime: T - 10_000, zoomOrigin })
  })

  it("starts a first zoom from the current range, through a callback from an earlier render", () => {
    const { onChange, rerender } = renderTab({ range: HOUR, endTime: null })
    const stale = chartProps()
    rerender({ range: 600_000, endTime: T })
    zoomTo([T - 30_000, T - 10_000], stale)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ zoomOrigin: { endTime: T, range: 600_000 } }))
  })

  it.each([
    ["a fixed step", { type: "fixed", step: 10_000 } as const, 109_990_000],
    ["a custom step", { type: "custom", step: 20_000 } as const, 219_980_000],
    ["an automatic step", { type: "auto", density: "medium" } as const, MAX_ZOOM_SPAN],
  ])("passes the step limit for %s", (_name, resolution, maxZoomSpan) => {
    renderTab({ resolution })
    expect(chartProps().maxZoomSpan).toBe(maxZoomSpan)
  })

  it("does not remount the chart when only the range changes", () => {
    const { rerender } = renderTab({ range: HOUR })
    mocked.query = rangeResult({ start: T - 60_000, end: T, step: 1_000 })
    rerender({ range: 60_000 })
    expect(chartProps().domain).toEqual([T - 60_000, T])
    expect(mocked.chartMounts).toBe(1)
  })

  it("remounts the chart for another expression", () => {
    const { rerender } = renderTab({ expr: "up" })
    mocked.query = rangeResult({ expr: "down" })
    rerender({ expr: "down" })
    expect(mocked.chartMounts).toBe(2)
  })

  it("keeps the chart's time axis on the stored query", () => {
    mocked.query = rangeResult({ start: T - 5_000, end: T })
    renderTab()
    expect(chartProps().domain).toEqual([T - 5_000, T])
  })
})

describe("PromqlGraphTab Reset zoom", () => {
  it.each([
    ["an end time", T],
    ["an end time of now", null],
  ])("restores range and end time, including %s", async (_name, endTime) => {
    const { onChange, user } = renderTab({ range: 60_000, endTime: T + 1, zoomOrigin: { endTime, range: HOUR } })
    await user.click(screen.getByRole("button", { name: "Reset zoom" }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ range: HOUR, endTime, zoomOrigin: null })
  })

  it("has no button without an origin", () => {
    renderTab({ zoomOrigin: null })
    expect(resetButton()).toBeNull()
  })

  it("sits in the row with the time range picker and resolution input", () => {
    renderTab({ zoomOrigin: { endTime: null, range: HOUR } })
    const row = screen.getByRole("button", { name: /^Time range:/ }).closest(".flex-wrap")
    expect(row).toContainElement(screen.getByRole("button", { name: "Reset zoom" }))
    expect(row).toContainElement(screen.getByRole("combobox", { name: "Resolution" }))
  })

  it.each([
    ["a failed query", failedResult(), "Error executing query"],
    ["an empty result", rangeResult({ matrix: [] }), "Empty query result"],
    ["a query with no result yet", rangeResult({ matrix: null, status: PENDING }), "Running query..."],
  ])("stays over %s", (_name, query, shown) => {
    mocked.query = query
    renderTab({ range: 60_000, endTime: T, zoomOrigin: { endTime: null, range: HOUR } })
    expect(screen.getByText(shown)).toBeInTheDocument()
    expect(resetButton()).toBeInTheDocument()
  })
})

describe("PromqlGraphTab while a query loads", () => {
  // What the store holds while a query loads: the new query is in place and the result is still the last one's.
  const reloading = (arrived: PromqlQueryResult, changes: Partial<PromqlRangeQuery> = {}): PromqlQueryResult => {
    if (arrived.query.kind !== "range") throw new Error("The arrived result is not a range result")
    return { ...arrived, requestId: "r2", key: "k2", status: PENDING, query: { ...arrived.query, ...changes } }
  }

  // The element that dims the graph.
  const graph = () => screen.getByTestId("series-chart").parentElement

  it("does not dim the graph while the same expression reloads, as it does for a zoom", () => {
    const arrived = rangeResult()
    mocked.query = arrived
    const { rerender } = renderTab({ range: HOUR })

    mocked.query = reloading(arrived, { start: T - 30_000, step: 1_000 })
    rerender({ range: 30_000 })

    expect(screen.getByLabelText("Loading")).toBeInTheDocument()
    expect(graph()).not.toHaveClass("opacity-50")
    expect(graph()).not.toHaveClass("pointer-events-none")
  })

  it("dims the previous expression's graph while a new expression loads", () => {
    const arrived = rangeResult({ expr: "up" })
    mocked.query = arrived
    const { rerender } = renderTab({ expr: "up" })

    mocked.query = reloading(arrived, { expr: "down" })
    rerender({ expr: "down" })

    expect(screen.getByLabelText("Loading")).toBeInTheDocument()
    expect(graph()).toHaveClass("opacity-50", "pointer-events-none")
  })

  it("dims a graph mounted while its query is already loading", () => {
    mocked.query = reloading(rangeResult())
    renderTab()

    expect(screen.getByLabelText("Loading")).toBeInTheDocument()
    expect(graph()).toHaveClass("opacity-50", "pointer-events-none")
  })

  it("keeps the graph interactive for a reload after the new expression's result arrives", () => {
    const first = rangeResult({ expr: "up" })
    mocked.query = first
    const { rerender } = renderTab({ expr: "up" })

    mocked.query = reloading(first, { expr: "down" })
    rerender({ expr: "down" })
    expect(graph()).toHaveClass("opacity-50", "pointer-events-none")

    const second = rangeResult({ expr: "down" })
    mocked.query = second
    rerender({ expr: "down" })
    expect(graph()).not.toHaveClass("opacity-50")

    mocked.query = reloading(second, { start: T - 30_000, step: 1_000 })
    rerender({ expr: "down", range: 30_000 })
    expect(screen.getByLabelText("Loading")).toBeInTheDocument()
    expect(graph()).not.toHaveClass("opacity-50")
    expect(graph()).not.toHaveClass("pointer-events-none")
  })

  it("shows a loading indicator beside the stats only while pending", () => {
    mocked.query = rangeResult({ status: PENDING })
    const { rerender } = renderTab()
    expect(screen.getByLabelText("Loading")).toHaveClass("animate-spin")
    expect(screen.queryByText(/Load time/)).toBeNull()

    mocked.query = rangeResult({ status: FULFILLED })
    rerender({})
    expect(screen.queryByLabelText("Loading")).toBeNull()
    expect(screen.getByText(/Load time: 12ms/)).toBeInTheDocument()
  })

  it("draws the last result on its own steps until the next one arrives", () => {
    // The old result: a 42 s window on 14 s steps, every step answered.
    const old = [T, T + 14_000, T + 28_000, T + 42_000]
    const arrived = rangeResult({ start: T, end: T + 42_000, step: 14_000, matrix: [up(...old)] })
    mocked.query = arrived
    const { rerender } = renderTab()

    // A zoom asks for a window inside it on 1 s steps that fall between the old samples. As in the
    // store, the new query is in place while the result is still the old one.
    mocked.query = { ...rangeResult({ start: T + 10_500, end: T + 40_500, step: 1_000, status: PENDING }), result: arrived.result }
    rerender({ range: 30_000, endTime: T + 40_500 })

    expect(chartProps().series[0].points).toEqual(old.map((t) => ({ t, v: 1 })))
    expect(chartProps().domain).toEqual([T + 10_500, T + 40_500])
  })

  it("draws a result that arrives on its own query's steps", () => {
    const firstTimes = [T, T + 14_000, T + 28_000, T + 42_000]
    const first = rangeResult({ start: T, end: T + 42_000, step: 14_000, matrix: [up(...firstTimes)] })
    mocked.query = first
    const { rerender } = renderTab()

    // The zoom's query is in place while the result is still the first one: drawn on the first one's steps.
    const zoomed = { start: T + 10_500, end: T + 13_500, step: 1_000 }
    mocked.query = { ...rangeResult({ ...zoomed, status: PENDING }), result: first.result }
    rerender({ range: 3_000, endTime: zoomed.end })
    expect(chartProps().series[0].points).toEqual(firstTimes.map((t) => ({ t, v: 1 })))

    // The reply has no sample for the 11.5 s step: drawn on the zoom's steps, with a gap there.
    const secondTimes = [T + 10_500, T + 12_500, T + 13_500]
    mocked.query = rangeResult({ ...zoomed, matrix: [up(...secondTimes)] })
    rerender({ range: 3_000, endTime: zoomed.end })
    expect(chartProps().series[0].points).toEqual([
      { t: T + 10_500, v: 1 },
      { t: T + 11_500, v: null },
      { t: T + 12_500, v: 1 },
      { t: T + 13_500, v: 1 },
    ])
  })

  it("keeps drawing each result on its own steps through a second zoom", () => {
    const first = rangeResult({ start: T, end: T + 42_000, step: 14_000, matrix: [up(T, T + 14_000, T + 28_000, T + 42_000)] })
    mocked.query = first
    const { rerender } = renderTab()

    // The first zoom's reply, which has no sample for the 11.5 s step.
    const zoomed = { start: T + 10_500, end: T + 13_500, step: 1_000 }
    const second = rangeResult({ ...zoomed, matrix: [up(T + 10_500, T + 12_500, T + 13_500)] })
    mocked.query = second
    rerender({ range: 3_000, endTime: zoomed.end })

    // The second zoom's query, on steps that fall between the second result's samples, is in place while
    // the result is still the second one: its lines stay on the second one's steps.
    mocked.query = { ...rangeResult({ start: T + 11_100, end: T + 12_900, step: 100, status: PENDING }), result: second.result }
    rerender({ range: 1_800, endTime: T + 12_900 })
    expect(chartProps().series[0].points).toEqual([
      { t: T + 10_500, v: 1 },
      { t: T + 11_500, v: null },
      { t: T + 12_500, v: 1 },
      { t: T + 13_500, v: 1 },
    ])
  })

  it("breaks a line at a step the arrived result has no sample for", () => {
    mocked.query = rangeResult({ start: T, end: T + 42_000, step: 14_000, matrix: [up(T, T + 28_000, T + 42_000)] })
    renderTab()
    expect(chartProps().series[0].points).toEqual([
      { t: T, v: 1 },
      { t: T + 14_000, v: null },
      { t: T + 28_000, v: 1 },
      { t: T + 42_000, v: 1 },
    ])
  })
})

describe("PromqlResultView", () => {
  const shown = () => screen.getByText("shown").parentElement

  it("dims a result that is loading the next one", () => {
    render(<PromqlResultView query={rangeResult({ status: PENDING })}>{() => <p>shown</p>}</PromqlResultView>)
    expect(shown()).toHaveClass("opacity-50", "pointer-events-none")
  })

  it("leaves a loading result as it is when asked to stay interactive", () => {
    render(<PromqlResultView interactiveWhilePending query={rangeResult({ status: PENDING })}>{() => <p>shown</p>}</PromqlResultView>)
    expect(shown()).not.toHaveClass("opacity-50")
    expect(shown()).not.toHaveClass("pointer-events-none")
  })

  it("does not dim an arrived result", () => {
    render(<PromqlResultView query={rangeResult()}>{() => <p>shown</p>}</PromqlResultView>)
    expect(shown()).not.toHaveClass("opacity-50")
  })
})

describe("PromqlGraphTab heatmap", () => {
  // A histogram's bucket series at the default result's three steps.
  const buckets = (labels: Record<string, string> = {}): PromqlMatrixSeries[] =>
    ["0.1", "1", "+Inf"].map((le, i) => ({
      metric: { ...labels, le },
      values: [T - 28_000, T - 14_000, T].map((t) => [t, String(i + 1)] as [number, string]),
    }))
  const heatmapButton = () => screen.queryByRole("button", { name: "Heatmap" })

  it("draws a histogram as a heatmap until another mode is picked", () => {
    mocked.query = rangeResult({ matrix: buckets() })
    renderTab()
    expect(mocked.heatmapProps).not.toHaveLength(0)
    expect(mocked.chartProps).toHaveLength(0)
    expect(heatmapButton()).not.toBeNull()
    const { cells, domain, scale } = mocked.heatmapProps.at(-1)!
    expect(cells.buckets.map((b) => b.upper)).toEqual([0.1, 1, Infinity])
    expect(domain).toEqual([T - HOUR, T])
    expect(scale).toBe("percent")
  })

  it("offers no heatmap for anything but histogram buckets", () => {
    renderTab({ displayMode: "heatmap" })
    expect(heatmapButton()).toBeNull()
    expect(chartProps().displayMode).toBe("lines")
    expect(mocked.heatmapProps).toHaveLength(0)
  })

  it("draws a histogram as lines once Unstacked is picked", () => {
    mocked.query = rangeResult({ matrix: buckets() })
    renderTab({ displayMode: "lines" })
    expect(chartProps().displayMode).toBe("lines")
    expect(chartProps().series).toHaveLength(3)
    expect(mocked.heatmapProps).toHaveLength(0)
  })

  it("stores a picked mode, but not the one already drawn", async () => {
    mocked.query = rangeResult({ matrix: buckets() })
    const { onChange, user } = renderTab()
    await user.click(heatmapButton()!)
    expect(onChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Unstacked" }))
    expect(onChange).toHaveBeenCalledWith({ displayMode: "lines" })
  })

  it("draws one heatmap per histogram, named by its labels", () => {
    mocked.query = rangeResult({ matrix: [...buckets({ instance: "a" }), ...buckets({ instance: "b" })] })
    renderTab()
    expect(screen.getByRole("figure", { name: "Heatmap of {instance=\"a\"}" })).toBeTruthy()
    expect(screen.getByRole("figure", { name: "Heatmap of {instance=\"b\"}" })).toBeTruthy()
    expect(mocked.heatmapProps.at(-1)!.height).toBeLessThan(360)
  })

  it("draws at most MAX_HEATMAPS histograms and says so", () => {
    const matrix = Array.from({ length: MAX_HEATMAPS + 1 }, (_, i) => buckets({ instance: String(i) })).flat()
    mocked.query = rangeResult({ matrix })
    renderTab()
    expect(screen.getAllByRole("figure")).toHaveLength(MAX_HEATMAPS)
    expect(screen.getByText("Showing limited results")).toBeTruthy()
  })

  it("warns when the buckets are still cumulative counters", () => {
    mocked.query = rangeResult({ matrix: buckets({ __name__: "latency_bucket" }) })
    renderTab()
    expect(screen.getByText("Cumulative bucket counters")).toBeTruthy()
  })

  it("switches the cells between shares and counts", async () => {
    mocked.query = rangeResult({ matrix: buckets() })
    const { user } = renderTab()
    await user.click(screen.getByRole("button", { name: "Count" }))
    expect(mocked.heatmapProps.at(-1)!.scale).toBe("count")
  })

  it("zooms as the line chart does", () => {
    mocked.query = rangeResult({ matrix: buckets() })
    const { onChange } = renderTab({ range: HOUR, endTime: null })
    mocked.heatmapProps.at(-1)!.onZoom!([T, T + 60_000])
    expect(onChange).toHaveBeenCalledWith({ range: 60_000, endTime: T + 60_000, zoomOrigin: { endTime: null, range: HOUR } })
  })
})

describe("PromqlGraphTab time range picker", () => {
  it("shows a range with no end time as the last range, ending now", () => {
    renderTab({ range: HOUR, endTime: null })
    expect(screen.getByRole("button", { name: /^Time range:/ })).toHaveTextContent("Last 1 hour")
  })

  it("sets the range and clears the end time for a preset", async () => {
    const { onChange, user } = renderTab({ range: HOUR, endTime: T })
    await user.click(screen.getByRole("button", { name: /^Time range:/ }))
    await user.click(screen.getByRole("button", { name: "Last 15 minutes" }))
    expect(onChange).toHaveBeenCalledWith({ range: 15 * 60_000, endTime: null })
  })

  it("sets the range and end time for an absolute range", async () => {
    const { onChange, user } = renderTab({ range: HOUR, endTime: T })
    await user.click(screen.getByRole("button", { name: "Move time range back" }))
    expect(onChange).toHaveBeenCalledWith({ range: HOUR, endTime: T - HOUR / 2 })
  })
})

describe("PromqlGraphTab expressions a range query refuses", () => {
  const notice = () => screen.queryByText("This expression cannot be graphed")

  it.each([
    ["a range selector", "http_request_duration_seconds_bucket{job=\"cart-web\"}[5m]"],
    ["a subquery", "rate(up[5m])[1h:1m]"],
    ["a parenthesized range selector", "(up[5m])"],
  ])("does not run %s and says why", (_name, expr) => {
    renderTab({ expr })
    expect(mocked.queryEnabled).toBe(false)
    expect(notice()).toBeInTheDocument()
    expect(screen.getByText(/evaluates to a range vector/)).toBeInTheDocument()
    expect(screen.queryByTestId("series-chart")).not.toBeInTheDocument()
  })

  it("does not run a string", () => {
    renderTab({ expr: "\"hello\"" })
    expect(mocked.queryEnabled).toBe(false)
    expect(screen.getByText(/evaluates to a string/)).toBeInTheDocument()
  })

  it.each([
    ["an instant vector", "up"],
    ["a function of a range vector", "rate(up[5m])"],
    ["a scalar", "1 + 2"],
    ["the histogram_quantile of a rate", "histogram_quantile(0.95, sum by (le) (rate(up[5m])))"],
  ])("runs %s", (_name, expr) => {
    renderTab({ expr })
    expect(mocked.queryEnabled).toBe(true)
    expect(notice()).not.toBeInTheDocument()
  })

  it("still runs an expression that does not parse, so the server reports the error", () => {
    renderTab({ expr: "rate(up[5m]" })
    expect(mocked.queryEnabled).toBe(true)
    expect(notice()).not.toBeInTheDocument()
  })

  it("runs again once the expression can be graphed", () => {
    const { rerender } = renderTab({ expr: "up[5m]" })
    expect(mocked.queryEnabled).toBe(false)
    rerender({ expr: "rate(up[5m])" })
    expect(mocked.queryEnabled).toBe(true)
    expect(screen.getByTestId("series-chart")).toBeInTheDocument()
  })
})
