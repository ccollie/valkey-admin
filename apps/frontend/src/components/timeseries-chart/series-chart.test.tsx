import { act, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SeriesChart } from "./series-chart"
import { DEFAULT_LEGEND_SETTINGS } from "./legend-settings"
import type { ChartPoint, GraphSeries } from "./chart-data"
import type { GraphDisplayMode } from "./legend-settings"
import type uPlot from "uplot"

// jsdom has no canvas, so uPlot is replaced by a recorder of what the chart asks of it.
const recorder = vi.hoisted(() => {
  class FakePlot {
    opts: uPlot.Options
    data: uPlot.AlignedData
    root: HTMLElement
    setData = vi.fn()
    setSize = vi.fn()
    setSeries = vi.fn()
    setScale = vi.fn()
    destroy = vi.fn()
    batch = vi.fn((fn: () => void) => fn())
    constructor(opts: uPlot.Options, data: uPlot.AlignedData, root: HTMLElement) {
      this.opts = opts
      this.data = data
      this.root = root
      recorder.plots.push(this)
    }
  }
  return { plots: [] as FakePlot[], FakePlot, maxCells: undefined as number | undefined }
})

vi.mock("uplot", () => ({ default: recorder.FakePlot }))

// The legend is covered by its own tests; here it only has to render.
vi.mock("./graph-legend", () => ({ GraphLegend: () => <div>legend</div> }))

// Lets a test force snapping with a tiny cell budget.
vi.mock("./uplot-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./uplot-data")>()
  return { ...actual, buildUplotData: (series: GraphSeries[]) => actual.buildUplotData(series, recorder.maxCells) }
})

// Lets a test resize the chart's container.
const resizeCallbacks: ResizeObserverCallback[] = []
class FakeResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeCallbacks.push(callback)
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

const series = (key: string, points: ChartPoint[]): GraphSeries => ({
  key,
  name: key,
  labels: {},
  color: `var(--chart-${key})`,
  stats: { min: null, median: null, max: null, range: null, last: null },
  points,
  group: "q",
})

const a = series("a", [{ t: 1000, v: 1 }, { t: 2000, v: 2 }])
const b = series("b", [{ t: 1000, v: 3 }, { t: 3000, v: 4 }])

interface Props {
  series?: GraphSeries[]
  hidden?: ReadonlySet<string>
  domain?: [number, number] | null
  displayMode?: GraphDisplayMode
}

const chart = ({ series: s = [a, b], hidden = new Set(), domain = null, displayMode = "lines" }: Props = {}) => (
  <SeriesChart
    displayMode={displayMode}
    domain={domain}
    hidden={hidden}
    legend={DEFAULT_LEGEND_SETTINGS}
    onChangeLegend={() => {}}
    onHiddenChange={() => {}}
    series={s}
  />
)

beforeEach(() => {
  recorder.plots.length = 0
  recorder.maxCells = undefined
  resizeCallbacks.length = 0
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.classList.remove("dark")
})

describe("SeriesChart", () => {
  it("creates one chart with a series per input and the joined data", () => {
    render(chart())
    expect(recorder.plots).toHaveLength(1)
    const [plot] = recorder.plots
    expect(plot.data).toEqual([[1000, 2000, 3000], [1, 2, undefined], [3, undefined, 4]])
    expect(plot.opts.ms).toBe(1)
    expect(plot.opts.legend?.show).toBe(false)
    expect(plot.opts.scales?.x?.time).toBe(true)
    expect(plot.opts.height).toBe(360)
    expect(plot.opts.series).toHaveLength(3)
    for (const s of plot.opts.series.slice(1)) {
      expect(s).toMatchObject({ width: 1.5, spanGaps: false, points: { show: false }, show: true })
    }
    expect(plot.opts.axes?.[1]?.size).toBe(64)
    expect(screen.getByRole("figure", { name: "Graph of 2 series" })).toContainElement(plot.root)
    expect(screen.getByText("legend")).toBeInTheDocument()
  })

  it("draws with colors a canvas can use", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) => ({ color: `resolved ${(el as HTMLElement).style.color}` }) as CSSStyleDeclaration,
    )
    render(chart())
    const { opts } = recorder.plots[0]
    expect(opts.series.slice(1).map((s) => s.stroke)).toEqual(["resolved var(--chart-a)", "resolved var(--chart-b)"])
    expect(opts.axes?.[1]?.grid).toMatchObject({ stroke: "resolved var(--border)", dash: [3, 3] })
    expect(opts.axes?.[0]?.grid?.show).toBe(false)
    expect(opts.axes?.[1]?.stroke).toBe("resolved var(--muted-foreground)")
  })

  it("hiding a series calls setSeries(i, { show: false }) and does not rebuild", () => {
    const { rerender } = render(chart())
    const [plot] = recorder.plots
    rerender(chart({ hidden: new Set(["b"]) }))
    expect(recorder.plots).toHaveLength(1)
    expect(plot.destroy).not.toHaveBeenCalled()
    expect(plot.setSeries).toHaveBeenCalledTimes(1)
    expect(plot.setSeries).toHaveBeenCalledWith(2, { show: false })
    rerender(chart({ hidden: new Set() }))
    expect(plot.setSeries).toHaveBeenLastCalledWith(2, { show: true })
  })

  it("starts with hidden series not shown", () => {
    render(chart({ hidden: new Set(["a"]) }))
    expect(recorder.plots[0].opts.series.slice(1).map((s) => s.show)).toEqual([false, true])
  })

  it("creates no chart and renders the figure when every series is hidden", () => {
    const { rerender } = render(chart({ hidden: new Set(["a", "b"]) }))
    expect(recorder.plots).toHaveLength(0)
    expect(screen.getByRole("figure", { name: "Graph of 2 series" })).toBeInTheDocument()
    expect(screen.getByText("legend")).toBeInTheDocument()

    rerender(chart({ hidden: new Set(["a"]) }))
    expect(recorder.plots).toHaveLength(1)
    rerender(chart({ hidden: new Set(["a", "b"]) }))
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    expect(recorder.plots).toHaveLength(1)
  })

  it("creates no chart for no series at all", () => {
    render(chart({ series: [] }))
    expect(recorder.plots).toHaveLength(0)
    expect(screen.getByRole("figure", { name: "Graph of 0 series" })).toBeInTheDocument()
  })

  it("updates the data without rebuilding when only values change", () => {
    const { rerender } = render(chart())
    const [plot] = recorder.plots
    rerender(chart({ series: [series("a", [{ t: 1000, v: 5 }]), b] }))
    expect(recorder.plots).toHaveLength(1)
    expect(plot.setData).toHaveBeenCalledWith([[1000, 3000], [5, undefined], [3, 4]])
  })

  it("rebuilds when the series change", () => {
    const { rerender } = render(chart())
    rerender(chart({ series: [a] }))
    expect(recorder.plots).toHaveLength(2)
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    expect(recorder.plots[1].opts.series).toHaveLength(2)
  })

  it("rebuilds with stacked data and bands when the display mode becomes stacked", () => {
    const { rerender } = render(chart())
    rerender(chart({ displayMode: "stacked" }))
    expect(recorder.plots).toHaveLength(2)
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    const plot = recorder.plots[1]
    expect(plot.data).toEqual([[1000, 2000, 3000], [1, 2, 0], [4, 2, 4]])
    const fill = "color-mix(in srgb, var(--chart-b) 25%, transparent)"
    expect(plot.opts.bands).toEqual([{ series: [2, 1], fill }])
    expect(plot.opts.series[1].fill).toBe("color-mix(in srgb, var(--chart-a) 25%, transparent)")
    expect(plot.opts.series[2].fill).toBe(fill)
  })

  it("stacks only the visible series and restacks when one is hidden", () => {
    const { rerender } = render(chart({ displayMode: "stacked" }))
    const [plot] = recorder.plots
    rerender(chart({ displayMode: "stacked", hidden: new Set(["a"]) }))
    expect(plot.setSeries).not.toHaveBeenCalled()
    // One series fewer is a different set of series, so the chart is rebuilt with b alone.
    const last = recorder.plots[recorder.plots.length - 1]
    expect(last.data).toEqual([[1000, 3000], [3, 4]])
    expect(last.opts.bands).toEqual([])
  })

  it("calls setScale when the domain changes", () => {
    const { rerender } = render(chart({ domain: [0, 5000] }))
    const [plot] = recorder.plots
    const range = plot.opts.scales?.x?.range as uPlot.Range.Function
    expect(range(plot as unknown as uPlot, 1000, 3000, "x")).toEqual([0, 5000])
    expect(plot.setScale).not.toHaveBeenCalled()

    rerender(chart({ domain: [0, 6000] }))
    expect(plot.setScale).toHaveBeenCalledWith("x", { min: 0, max: 6000 })
    expect(range(plot as unknown as uPlot, 1000, 3000, "x")).toEqual([0, 6000])
    expect(recorder.plots).toHaveLength(1)
  })

  it("fits the time axis to the samples without a domain", () => {
    render(chart())
    const [plot] = recorder.plots
    const range = plot.opts.scales?.x?.range as uPlot.Range.Function
    expect(range(plot as unknown as uPlot, 0, 0, "x")).toEqual([1000, 3000])
  })

  it("widens the time axis around a single sample time", () => {
    render(chart({ series: [series("a", [{ t: 60_000, v: 1 }])] }))
    const [plot] = recorder.plots
    const range = plot.opts.scales?.x?.range as uPlot.Range.Function
    expect(range(plot as unknown as uPlot, 0, 0, "x")).toEqual([30_000, 90_000])
  })

  it("resizes the chart with its container", () => {
    render(chart())
    const [plot] = recorder.plots
    const figure = screen.getByRole("figure")
    Object.defineProperty(figure, "clientWidth", { configurable: true, value: 640 })
    act(() => resizeCallbacks.forEach((cb) => cb([], {} as ResizeObserver)))
    expect(plot.setSize).toHaveBeenCalledWith({ width: 640, height: 360 })
  })

  it("rebuilds with the new theme's colors when the theme changes", async () => {
    let dark = false
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) => ({ color: `${dark ? "dark" : "light"} ${(el as HTMLElement).style.color}` }) as CSSStyleDeclaration,
    )
    render(chart())
    expect(recorder.plots).toHaveLength(1)
    dark = true
    await act(async () => {
      document.documentElement.classList.add("dark")
      // The class change is seen through a MutationObserver, whose callback runs as a microtask.
      await Promise.resolve()
    })
    expect(recorder.plots).toHaveLength(2)
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    expect(recorder.plots[1].opts.series[1].stroke).toBe("dark var(--chart-a)")
    expect(recorder.plots[1].opts.axes?.[1]?.grid?.stroke).toBe("dark var(--border)")
  })

  it("destroys the chart on unmount", () => {
    const { unmount } = render(chart())
    unmount()
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
  })

  it("shows the alignment note when the data was snapped", () => {
    const { rerender } = render(chart())
    expect(screen.queryByText(/Samples aligned to/)).not.toBeInTheDocument()
    recorder.maxCells = 2
    rerender(chart({ series: [a, { ...b }] }))
    expect(screen.getByText("Samples aligned to 4s for display.")).toBeInTheDocument()
  })
})
