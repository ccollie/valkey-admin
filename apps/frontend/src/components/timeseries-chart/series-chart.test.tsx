import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { SeriesChart } from "./series-chart"
import { attachGestures } from "./chart-gestures"
import { DEFAULT_LEGEND_SETTINGS } from "./legend-settings"
import { drawBand, drawMarkers, type ChartOverlay } from "./chart-overlay"
import type { ChartPoint, GraphSeries } from "./chart-data"
import type { GraphDisplayMode } from "./legend-settings"
import type { TimeWindow } from "./zoom"
import type uPlot from "uplot"

// jsdom has no canvas, so uPlot is replaced by a recorder of what the chart asks of it.
const recorder = vi.hoisted(() => {
  class FakePlot {
    // Pads nothing, so a test sees the range the chart asked for.
    static rangeNum = vi.fn((min: number, max: number) => [min, max])
    opts: uPlot.Options
    data: uPlot.AlignedData
    root: HTMLElement
    // The interactive overlay, where the hover dots' canvas goes.
    over = document.createElement("div")
    // Where the pointer is on the plot area, in CSS pixels; negative when it is off the plot.
    cursor: { left?: number | null; top?: number | null } = { left: -10, top: -10 }
    // The drag selection, in CSS pixels on the plot area.
    select = { left: 0, top: 0, width: 0, height: 0 }
    // What each scale shows: as uPlot does, a scale is set to what its range function answers.
    scales: Record<string, { min: number | null; max: number | null }> = {}
    // A pixel across is 10 ms, and a unit up is 10 px.
    posToVal = vi.fn((pos: number) => pos * 10)
    valToPos = vi.fn((val: number, scale: string) => (scale === "x" ? val / 10 : val * 10))
    setData = vi.fn()
    setSize = vi.fn()
    setSeries = vi.fn()
    setScale = vi.fn((key: string, limits: { min: number | null; max: number | null }) => this.applyRange(key, limits))
    setSelect = vi.fn((select: { left: number; top: number; width: number; height: number }) => {
      this.select = { ...select }
    })
    destroy = vi.fn()
    batch = vi.fn((fn: () => void) => fn())
    redraw = vi.fn()
    // As uPlot does, the chart's series are the ones its options gave it.
    get series() {
      return this.opts.series
    }
    constructor(opts: uPlot.Options, data: uPlot.AlignedData, root: HTMLElement) {
      this.opts = opts
      this.data = data
      this.root = root
      const xs = data[0]
      this.applyRange("x", { min: xs[0] ?? null, max: xs[xs.length - 1] ?? null })
      recorder.plots.push(this)
    }
    applyRange(key: string, { min, max }: { min: number | null; max: number | null }) {
      const range = this.opts.scales?.[key]?.range
      const [from, to] = typeof range === "function" ? range(this as never, min as number, max as number, key) : [min, max]
      this.scales[key] = { min: from, max: to }
    }
  }
  return {
    plots: [] as FakePlot[],
    FakePlot,
    maxCells: undefined as number | undefined,
    // What the chart last gave the legend.
    legend: null as { onFocusSeries: (key: string | null) => void } | null,
  }
})

vi.mock("uplot", () => ({ default: recorder.FakePlot }))

// The real gestures, watched, so a test can see when they attach and detach.
vi.mock("./chart-gestures", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./chart-gestures")>()
  return { ...actual, attachGestures: vi.fn(actual.attachGestures) }
})

// The legend is covered by its own tests; here it only has to render, and hand back its callbacks.
vi.mock("./graph-legend", () => ({
  GraphLegend: (props: { onFocusSeries: (key: string | null) => void }) => {
    recorder.legend = props
    return <div>legend</div>
  },
}))

// The overlay's drawing is covered by its own tests; here the hooks only have to call it.
vi.mock("./chart-overlay", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./chart-overlay")>()
  return { ...actual, drawBand: vi.fn(), drawMarkers: vi.fn() }
})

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
  onZoom?: (window: TimeWindow) => void
  maxZoomSpan?: number
  overlay?: ChartOverlay | null
}

const chart = ({ series: s = [a, b], hidden = new Set(), domain = null, displayMode = "lines", onZoom, maxZoomSpan, overlay }: Props = {}) => (
  <SeriesChart
    displayMode={displayMode}
    domain={domain}
    hidden={hidden}
    legend={DEFAULT_LEGEND_SETTINGS}
    maxZoomSpan={maxZoomSpan}
    onChangeLegend={() => {}}
    onHiddenChange={() => {}}
    onZoom={onZoom}
    overlay={overlay}
    series={s}
  />
)

// jsdom has no canvas either, so the hover dots' canvas gets a recorder of what is drawn on it.
interface DrawnDot {
  x: number
  y: number
  radius: number
  fill: string
  ring: string
  ringWidth: number
}
interface FakeContext {
  fillStyle: string
  strokeStyle: string
  lineWidth: number
  setTransform: ReturnType<typeof vi.fn>
  clearRect: ReturnType<typeof vi.fn>
  beginPath: ReturnType<typeof vi.fn>
  arc: ReturnType<typeof vi.fn>
  fill: ReturnType<typeof vi.fn>
  stroke: ReturnType<typeof vi.fn>
}
let dots: DrawnDot[] = []
let context: FakeContext

const fakeContext = (): FakeContext => {
  let dot = { x: 0, y: 0, radius: 0, fill: "" }
  const ctx: FakeContext = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn((x: number, y: number, radius: number) => {
      dot = { x, y, radius, fill: "" }
    }),
    // A dot is complete once its ring is stroked.
    fill: vi.fn(() => {
      dot.fill = ctx.fillStyle
    }),
    stroke: vi.fn(() => {
      dots.push({ ...dot, ring: ctx.strokeStyle, ringWidth: ctx.lineWidth })
    }),
  }
  return ctx
}

beforeEach(() => {
  recorder.plots.length = 0
  recorder.maxCells = undefined
  recorder.FakePlot.rangeNum.mockClear()
  vi.mocked(drawBand).mockClear()
  vi.mocked(drawMarkers).mockClear()
  resizeCallbacks.length = 0
  vi.mocked(attachGestures).mockClear()
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
  // Hover updates wait for an animation frame; here it comes at once, unless a test holds it back.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  dots = []
  context = fakeContext()
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as never)
})

afterEach(() => {
  // Unmounts the chart before the class is removed, which its theme observer would otherwise see
  // outside act.
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.classList.remove("dark")
})

type FakePlot = (typeof recorder.plots)[number]

// Moves the fake pointer over the plot area (CSS pixels from its top left) and runs the chart's cursor hook.
function movePointer(plot: FakePlot, left: number, top = 50) {
  plot.cursor = { left, top }
  const hook = plot.opts.hooks?.setCursor?.[0]
  if (!hook) throw new Error("the chart sets no setCursor hook")
  act(() => hook(plot as unknown as uPlot))
}

const tooltip = () => document.querySelector<HTMLElement>("[data-slot=chart-tooltip]")
// The series named in the tooltip, in order. The legend is mocked, so only the tooltip has these names.
const listed = () => screen.queryAllByText(/^[ab]$/).map((el) => el.textContent)

const rect = (width: number, height: number, left = 0, top = 0): DOMRect =>
  ({ width, height, left, top, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect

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
    expect(screen.getByRole("figure", { name: "Graph of 2 series" })).toContainElement(plot.root)
    expect(screen.getByText("legend")).toBeInTheDocument()
  })

  it("sizes the y axis to its longest label, never below the width compact values need", () => {
    render(chart())
    const size = recorder.plots[0].opts.axes?.[1]?.size as (u: unknown, values: string[] | null, axisIdx: number, cycleNum: number) => number
    // Each character 6 px wide; the tick and its gap take 15.
    const axis: { ticks: { size: number }; gap: number; font: string[]; _size?: number } =
      { ticks: { size: 10 }, gap: 5, font: ["12px sans-serif"] }
    const u = { axes: [{}, axis], ctx: { font: "", measureText: (text: string) => ({ width: text.length * 6 }) } }

    expect(size(u, ["1.25M", "500K"], 1, 0)).toBe(64)
    expect(size(u, null, 1, 0)).toBe(64)
    // "-0.000135" is 9 characters: 15 + 54.
    expect(size(u, ["0.0001", "-0.000135"], 1, 0)).toBe(69)
    expect(u.ctx.font).toBe("12px sans-serif")
    // Once uPlot has settled on a size, later cycles keep it.
    axis._size = 80
    expect(size(u, ["0.000135"], 1, 2)).toBe(80)
  })

  it("draws with colors a canvas can use", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) => ({ color: `resolved ${(el as HTMLElement).style.color}` }) as CSSStyleDeclaration,
    )
    render(chart())
    const { opts } = recorder.plots[0]
    expect(opts.series.slice(1).map((s) => s.stroke)).toEqual(["resolved var(--chart-a)", "resolved var(--chart-b)"])
    expect(opts.axes?.[1]?.grid).toMatchObject({ stroke: "resolved var(--border)", dash: [3, 3] })
    expect(opts.axes?.[0]?.grid).toMatchObject({ stroke: "resolved var(--border)", dash: [3, 3] })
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

  it("creates no chart and does not throw when a stack has every series hidden", () => {
    const hiddenAll = new Set(["a", "b"])
    const { rerender } = render(chart({ displayMode: "stacked", hidden: hiddenAll }))
    expect(recorder.plots).toHaveLength(0)
    expect(screen.getByRole("figure", { name: "Graph of 2 series" })).toBeInTheDocument()
    expect(screen.getByText("legend")).toBeInTheDocument()

    // Hiding the last visible series of a stack removes the chart rather than building an empty one.
    rerender(chart({ displayMode: "stacked", hidden: new Set(["a"]) }))
    expect(recorder.plots).toHaveLength(1)
    rerender(chart({ displayMode: "stacked", hidden: hiddenAll }))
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

  it("fills each series down to zero, unstacked and with no bands, in area mode", () => {
    const { rerender } = render(chart())
    expect(recorder.plots[0].opts.series[1].fill).toBeUndefined()
    rerender(chart({ displayMode: "area" }))
    expect(recorder.plots).toHaveLength(2)
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    const plot = recorder.plots[1]
    // The series' own values, not running totals.
    expect(plot.data).toEqual(recorder.plots[0].data)
    expect(plot.opts.bands).toBeUndefined()
    expect(plot.opts.series.slice(1).map((s) => s.fill)).toEqual([
      "color-mix(in srgb, var(--chart-a) 25%, transparent)",
      "color-mix(in srgb, var(--chart-b) 25%, transparent)",
    ])
  })

  it("hides a series in area mode with setSeries, as lines do, without rebuilding", () => {
    const { rerender } = render(chart({ displayMode: "area" }))
    const [plot] = recorder.plots
    rerender(chart({ displayMode: "area", hidden: new Set(["b"]) }))
    expect(recorder.plots).toHaveLength(1)
    expect(plot.setSeries).toHaveBeenCalledWith(2, { show: false })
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

describe("SeriesChart hover", () => {
  it("lists the samples near the pointer, highest first, and removes the tooltip when the pointer leaves", () => {
    render(chart())
    const [plot] = recorder.plots
    expect(tooltip()).not.toBeInTheDocument()

    // Pixel 100 is 1000 ms, where both series have a sample.
    movePointer(plot, 100)
    expect(listed()).toEqual(["b", "a"])
    expect(screen.getByText(formatSampleTime(1000))).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(3))).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(1))).toBeInTheDocument()

    // At 2600 ms only b has a sample within half its usual spacing, the one at 3000.
    movePointer(plot, 260)
    expect(listed()).toEqual(["b"])
    expect(screen.getByText(formatSampleTime(3000))).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(4))).toBeInTheDocument()

    movePointer(plot, -1)
    expect(tooltip()).not.toBeInTheDocument()
    expect(listed()).toEqual([])
  })

  it("shows no tooltip where no series has a sample near the pointer", () => {
    render(chart())
    movePointer(recorder.plots[0], 600)
    expect(tooltip()).not.toBeInTheDocument()
  })

  it("leaves hidden series out and follows the series on show", () => {
    const { rerender } = render(chart({ hidden: new Set(["b"]) }))
    movePointer(recorder.plots[0], 100)
    expect(listed()).toEqual(["a"])
    rerender(chart())
    expect(listed()).toEqual(["b", "a"])
  })

  it("reads the samples as drawn, not as given, when the data was snapped", () => {
    // 100 and 900 snap to 0, and 4100 and 4900 to 4000, as the budget allows two columns.
    recorder.maxCells = 4
    const wide = [
      series("a", [{ t: 100, v: 1 }, { t: 4100, v: 2 }]),
      series("b", [{ t: 900, v: 3 }, { t: 4900, v: 4 }]),
    ]
    render(chart({ series: wide }))
    movePointer(recorder.plots[0], 400)
    expect(listed()).toEqual(["b", "a"])
    expect(screen.getByText(formatSampleTime(4000))).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(4))).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(2))).toBeInTheDocument()
  })

  it("lists a stack's own values, not the running totals, and marks nothing", () => {
    render(chart({ displayMode: "stacked" }))
    // The stack holds 1 and 4 at 1000 ms; the tooltip lists 1 and 3.
    movePointer(recorder.plots[0], 100)
    expect(listed()).toEqual(["b", "a"])
    expect(screen.getByText(formatSampleValue(3))).toBeInTheDocument()
    expect(screen.queryByText(formatSampleValue(4))).not.toBeInTheDocument()
    expect(context.arc).not.toHaveBeenCalled()
  })

  it("marks every listed sample with a dot in its series' color and a ring in the background color", () => {
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) => ({ color: `resolved ${(el as HTMLElement).style.color}` }) as CSSStyleDeclaration,
    )
    render(chart())
    const [plot] = recorder.plots
    Object.defineProperty(plot.over, "clientWidth", { configurable: true, value: 500 })
    Object.defineProperty(plot.over, "clientHeight", { configurable: true, value: 300 })

    movePointer(plot, 100)
    // x is 10 ms to the pixel and y 10 px to the unit.
    expect(dots).toEqual([
      { x: 100, y: 10, radius: 4, fill: "resolved var(--chart-a)", ring: "resolved var(--background)", ringWidth: 2 },
      { x: 100, y: 30, radius: 4, fill: "resolved var(--chart-b)", ring: "resolved var(--background)", ringWidth: 2 },
    ])
  })

  it("draws the dots on a canvas over the plot that ignores the pointer, sized for the screen", () => {
    vi.stubGlobal("devicePixelRatio", 2)
    render(chart())
    const [plot] = recorder.plots
    Object.defineProperty(plot.over, "clientWidth", { configurable: true, value: 500 })
    Object.defineProperty(plot.over, "clientHeight", { configurable: true, value: 300 })
    const canvas = plot.over.querySelector("canvas")
    expect(canvas).not.toBeNull()
    expect(canvas).toHaveStyle({ position: "absolute", pointerEvents: "none" })

    movePointer(plot, 100)
    expect(canvas?.width).toBe(1000)
    expect(canvas?.height).toBe(600)
    expect(canvas).toHaveStyle({ width: "500px", height: "300px" })
    expect(context.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0)
  })

  it("leaves out samples that fall outside the plot area", () => {
    render(chart())
    const [plot] = recorder.plots
    // Narrower than the 100 px the samples at 1000 ms are drawn at.
    Object.defineProperty(plot.over, "clientWidth", { configurable: true, value: 50 })
    Object.defineProperty(plot.over, "clientHeight", { configurable: true, value: 300 })
    movePointer(plot, 100)
    expect(listed()).toEqual(["b", "a"])
    expect(dots).toEqual([])
  })

  it("clears the dots when the pointer leaves", () => {
    render(chart())
    const [plot] = recorder.plots
    Object.defineProperty(plot.over, "clientWidth", { configurable: true, value: 500 })
    Object.defineProperty(plot.over, "clientHeight", { configurable: true, value: 300 })
    movePointer(plot, 100)
    expect(dots).toHaveLength(2)

    context.clearRect.mockClear()
    movePointer(plot, -1)
    expect(context.clearRect).toHaveBeenCalledWith(0, 0, 500, 300)
    expect(dots).toHaveLength(2)
  })

  it("moves the dots with the lines when the chart redraws", () => {
    render(chart())
    const [plot] = recorder.plots
    Object.defineProperty(plot.over, "clientWidth", { configurable: true, value: 500 })
    Object.defineProperty(plot.over, "clientHeight", { configurable: true, value: 300 })
    movePointer(plot, 100)
    dots = []

    // The y axis rescaled: now 20 px to the unit.
    plot.valToPos.mockImplementation((val: number, scale: string) => (scale === "x" ? val / 10 : val * 20))
    const redraw = plot.opts.hooks?.draw?.[0]
    expect(redraw).toBeTypeOf("function")
    act(() => redraw?.(plot as unknown as uPlot))
    expect(dots.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 100, y: 20 }, { x: 100, y: 60 }])
  })

  it("takes the dots' canvas away with the chart", () => {
    const { unmount } = render(chart())
    const [plot] = recorder.plots
    expect(plot.over.querySelector("canvas")).not.toBeNull()
    unmount()
    expect(plot.over.querySelector("canvas")).toBeNull()
  })

  it("updates at most once per animation frame, with where the pointer is by then", () => {
    const frames: FrameRequestCallback[] = []
    const request = vi.fn((callback: FrameRequestCallback) => frames.push(callback))
    vi.stubGlobal("requestAnimationFrame", request)
    render(chart())
    const [plot] = recorder.plots

    movePointer(plot, 100)
    movePointer(plot, 150)
    movePointer(plot, 260)
    expect(request).toHaveBeenCalledTimes(1)
    expect(tooltip()).not.toBeInTheDocument()

    act(() => frames.forEach((callback) => callback(0)))
    expect(listed()).toEqual(["b"])
    expect(screen.getByText(formatSampleTime(3000))).toBeInTheDocument()

    // The next move needs a frame of its own.
    movePointer(plot, 100)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it("drops a pending frame when the chart unmounts", () => {
    const cancel = vi.fn()
    vi.stubGlobal("requestAnimationFrame", () => 7)
    vi.stubGlobal("cancelAnimationFrame", cancel)
    const { unmount } = render(chart())
    movePointer(recorder.plots[0], 100)
    unmount()
    expect(cancel).toHaveBeenCalledWith(7)
  })

  it("drops a pending frame, and the hover, when the chart is rebuilt", () => {
    const frames: FrameRequestCallback[] = []
    const cancel = vi.fn()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback))
    vi.stubGlobal("cancelAnimationFrame", cancel)
    const { rerender } = render(chart())
    movePointer(recorder.plots[0], 100)
    act(() => frames.splice(0).forEach((callback) => callback(0)))
    expect(listed()).toEqual(["b", "a"])

    // A second move is still waiting for its frame when the series change.
    movePointer(recorder.plots[0], 260)
    rerender(chart({ series: [a] }))
    expect(recorder.plots).toHaveLength(2)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(tooltip()).not.toBeInTheDocument()

    // The old frame, were it to run anyway, does nothing.
    expect(frames).toHaveLength(1)
    act(() => frames.forEach((callback) => callback(0)))
    expect(tooltip()).not.toBeInTheDocument()
  })

  it("places the tooltip beside the pointer inside the figure and flips it at the edges", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this instanceof HTMLElement && this.dataset.slot === "chart-tooltip" ? rect(100, 60) : rect(0, 0)
    })
    render(chart())
    const [plot] = recorder.plots
    const figure = screen.getByRole("figure")
    Object.defineProperty(figure, "clientWidth", { configurable: true, value: 600 })
    Object.defineProperty(figure, "clientHeight", { configurable: true, value: 360 })
    // The plot area starts 70 px right of and 8 px below the figure's corner.
    plot.over.getBoundingClientRect = () => rect(530, 300, 70, 8)
    // Wherever the pointer is, it is over 1000 ms, where both series have a sample.
    plot.posToVal.mockImplementation(() => 1000)

    // From the corner of the figure: (170, 58), right of and below it.
    movePointer(plot, 100, 50)
    expect(tooltip()).toHaveClass("pointer-events-none", "absolute")
    expect(tooltip()).toHaveStyle({ left: "182px", top: "70px" })

    // (550, 58) leaves no room on the right.
    movePointer(plot, 480, 50)
    expect(tooltip()).toHaveStyle({ left: "438px", top: "70px" })

    // (170, 308) leaves no room below.
    movePointer(plot, 100, 300)
    expect(tooltip()).toHaveStyle({ left: "182px", top: "236px" })
  })
})

// A drag selection from `left`, `width` px across, released: uPlot runs the chart's setSelect hooks.
function dragSelect(plot: FakePlot, left: number, width: number) {
  plot.select = { left, top: 0, width, height: 300 }
  const hooks = plot.opts.hooks?.setSelect ?? []
  act(() => hooks.forEach((hook) => hook?.(plot as unknown as uPlot)))
}

const pointerEnters = (plot: FakePlot) => act(() => plot.over.dispatchEvent(new MouseEvent("mouseenter")))

const pressKey = (key: string) =>
  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })))

// What the x scale's range function answers now, whatever uPlot asks for.
const xRange = (plot: FakePlot) => (plot.opts.scales?.x?.range as uPlot.Range.Function)(plot as unknown as uPlot, 0, 0, "x")

// The gestures' commit waits on a timer; the hover's animation frames stay as stubbed.
const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })

describe("SeriesChart gestures", () => {
  it("does not attach gestures or enable drag when onZoom is absent", () => {
    render(chart())
    const [plot] = recorder.plots
    expect(plot.opts.cursor).toEqual({
      y: false,
      points: { show: false },
      focus: { prox: 30 },
      drag: { x: false, y: false, setScale: false },
    })
    expect(plot.opts.hooks?.setSelect).toBeUndefined()
    expect(plot.opts.hooks?.ready).toBeUndefined()
    expect(attachGestures).not.toHaveBeenCalled()
  })

  it("enables a drag selection that leaves the zoom to onZoom", () => {
    render(chart({ onZoom: vi.fn() }))
    const { cursor } = recorder.plots[0].opts
    expect(cursor?.drag).toEqual({ x: true, y: false, setScale: false })
    // The rest of the cursor is as before.
    expect(cursor).toMatchObject({ y: false, points: { show: false } })
  })

  it("a drag selection calls onZoom with the selected window and clears the selection", () => {
    const onZoom = vi.fn()
    render(chart({ domain: [0, 10_000], onZoom }))
    const [plot] = recorder.plots

    // 10 ms to the pixel: 100 to 300 px is 1000 to 3000 ms.
    dragSelect(plot, 100, 200)

    expect(onZoom).toHaveBeenCalledTimes(1)
    expect(onZoom).toHaveBeenCalledWith([1000, 3000])
    expect(plot.setSelect).toHaveBeenCalledWith({ left: 0, top: 0, width: 0, height: 0 }, false)
    expect(plot.select.width).toBe(0)
    // The axis shows the selection at once, before the page re-runs its query.
    expect(plot.setScale).toHaveBeenCalledWith("x", { min: 1000, max: 3000 })
    expect(plot.scales.x).toEqual({ min: 1000, max: 3000 })
  })

  it("ignores a selection narrower than one second", () => {
    const onZoom = vi.fn()
    render(chart({ domain: [0, 10_000], onZoom }))
    const [plot] = recorder.plots

    dragSelect(plot, 100, 90) // 900 ms

    expect(onZoom).not.toHaveBeenCalled()
    expect(plot.setScale).not.toHaveBeenCalled()
    expect(plot.setSelect).toHaveBeenCalledWith({ left: 0, top: 0, width: 0, height: 0 }, false)
  })

  it("narrows a selection wider than maxZoomSpan around its center", () => {
    const onZoom = vi.fn()
    render(chart({ domain: [0, 10_000], onZoom, maxZoomSpan: 1_500 }))

    dragSelect(recorder.plots[0], 100, 200)

    expect(onZoom).toHaveBeenCalledWith([1250, 2750])
  })

  it("the mousedown bind returns null with Ctrl held and passes through otherwise", () => {
    render(chart({ onZoom: vi.fn() }))
    const [plot] = recorder.plots
    const factory = plot.opts.cursor?.bind?.mousedown
    expect(factory).toBeTypeOf("function")
    const handler = vi.fn(() => null)
    const listener = factory?.(plot as unknown as uPlot, plot.over, handler)
    expect(listener).toBeTypeOf("function")
    if (!listener) return
    plot.over.addEventListener("mousedown", listener)
    const press = (init: MouseEventInit) => plot.over.dispatchEvent(new MouseEvent("mousedown", { button: 0, ...init }))

    // Ctrl or Cmd + drag is a pan, not a selection.
    press({ ctrlKey: true })
    press({ metaKey: true })
    expect(handler).not.toHaveBeenCalled()

    press({})
    expect(handler).toHaveBeenCalledTimes(1)
    // As with uPlot's own bind, only the left button selects.
    press({ button: 2 })
    expect(handler).toHaveBeenCalledTimes(1)
    plot.over.removeEventListener("mousedown", listener)
  })

  it("attaches gestures when the chart is built and detaches them before destroying it", () => {
    const order: string[] = []
    const real = vi.mocked(attachGestures).getMockImplementation()
    vi.mocked(attachGestures).mockImplementationOnce((u, options) => {
      const detach = real?.(u, options)
      return () => {
        order.push("detach")
        detach?.()
      }
    })
    const { unmount } = render(chart({ onZoom: vi.fn() }))
    const [plot] = recorder.plots
    expect(attachGestures).toHaveBeenCalledTimes(1)
    expect(vi.mocked(attachGestures).mock.calls[0][0]).toBe(plot)

    plot.destroy.mockImplementation(() => order.push("destroy"))
    unmount()
    expect(order).toEqual(["detach", "destroy"])
  })

  it("a key zoom previews on the axis and calls onZoom once, 300 ms after the last key", () => {
    fakeTimers()
    const onZoom = vi.fn()
    render(chart({ domain: [0, 10_000], onZoom }))
    const [plot] = recorder.plots
    pointerEnters(plot)

    pressKey("+")

    // The range function answers the previewed window, so setScale takes it.
    expect(plot.setScale).toHaveBeenLastCalledWith("x", { min: 1000, max: 9000 })
    expect(plot.scales.x).toEqual({ min: 1000, max: 9000 })
    expect(xRange(plot)).toEqual([1000, 9000])
    expect(onZoom).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(300))
    expect(onZoom).toHaveBeenCalledTimes(1)
    expect(onZoom).toHaveBeenCalledWith([1000, 9000])
  })

  it("starts a gesture from what the x scale shows", () => {
    render(chart({ domain: [0, 10_000], onZoom: vi.fn() }))
    const [plot] = recorder.plots
    pointerEnters(plot)

    plot.scales.x = { min: 2000, max: 12_000 }
    pressKey("+")
    expect(plot.setScale).toHaveBeenLastCalledWith("x", { min: 3000, max: 11_000 })
  })

  it("starts a gesture from the domain when the x scale has no window yet", () => {
    render(chart({ domain: [0, 10_000], onZoom: vi.fn() }))
    const [plot] = recorder.plots
    pointerEnters(plot)

    plot.scales.x = { min: null, max: null }
    pressKey("+")
    expect(plot.setScale).toHaveBeenLastCalledWith("x", { min: 1000, max: 9000 })
  })

  it("reads maxZoomSpan when a gesture runs, without rebuilding the chart", () => {
    const onZoom = vi.fn()
    const { rerender } = render(chart({ domain: [0, 10_000], onZoom, maxZoomSpan: 10_000 }))
    const [plot] = recorder.plots
    pointerEnters(plot)

    // Already the widest window.
    pressKey("-")
    expect(plot.setScale).not.toHaveBeenCalled()

    rerender(chart({ domain: [0, 10_000], onZoom, maxZoomSpan: 20_000 }))
    pressKey("-")
    expect(plot.setScale).toHaveBeenLastCalledWith("x", { min: -1000, max: 11_000 })
    expect(recorder.plots).toHaveLength(1)
  })

  it("calls the latest onZoom without rebuilding the chart", () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(chart({ domain: [0, 10_000], onZoom: first }))
    rerender(chart({ domain: [0, 10_000], onZoom: second }))
    expect(recorder.plots).toHaveLength(1)
    expect(attachGestures).toHaveBeenCalledTimes(1)

    dragSelect(recorder.plots[0], 100, 200)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith([1000, 3000])
  })

  it("rebuilds with gestures when onZoom is first passed", () => {
    const { rerender } = render(chart())
    rerender(chart({ onZoom: vi.fn() }))
    expect(recorder.plots).toHaveLength(2)
    expect(recorder.plots[0].destroy).toHaveBeenCalledTimes(1)
    expect(recorder.plots[1].opts.cursor?.drag).toEqual({ x: true, y: false, setScale: false })
    expect(vi.mocked(attachGestures).mock.calls[0][0]).toBe(recorder.plots[1])
  })

  it("ignores domain changes while a gesture is previewing, and follows them once it commits", () => {
    fakeTimers()
    const onZoom = vi.fn()
    const { rerender } = render(chart({ domain: [0, 10_000], onZoom }))
    const [plot] = recorder.plots
    pointerEnters(plot)
    pressKey("+")
    plot.setScale.mockClear()

    rerender(chart({ domain: [0, 20_000], onZoom }))
    expect(plot.setScale).not.toHaveBeenCalled()
    expect(xRange(plot)).toEqual([1000, 9000])

    act(() => vi.advanceTimersByTime(300))
    expect(onZoom).toHaveBeenCalledWith([1000, 9000])

    // The page takes the window the axis already shows: nothing to redraw.
    rerender(chart({ domain: [1000, 9000], onZoom }))
    expect(plot.setScale).not.toHaveBeenCalled()
    rerender(chart({ domain: [0, 20_000], onZoom }))
    expect(plot.setScale).toHaveBeenCalledWith("x", { min: 0, max: 20_000 })
    expect(plot.scales.x).toEqual({ min: 0, max: 20_000 })
  })

  it("commits an uncommitted preview when a rebuild cuts it short, and builds the new chart on it", () => {
    fakeTimers()
    const onZoom = vi.fn()
    const { rerender } = render(chart({ domain: [0, 10_000], onZoom }))
    pointerEnters(recorder.plots[0])
    pressKey("+")
    expect(onZoom).not.toHaveBeenCalled()

    // A new series set, as the reply to an earlier zoom may bring, rebuilds the chart.
    rerender(chart({ series: [a], domain: [0, 10_000], onZoom }))
    expect(recorder.plots).toHaveLength(2)
    expect(onZoom).toHaveBeenCalledTimes(1)
    expect(onZoom).toHaveBeenCalledWith([1000, 9000])
    const next = recorder.plots[1]
    expect(next.scales.x).toEqual({ min: 1000, max: 9000 })
    expect(xRange(next)).toEqual([1000, 9000])

    // The old chart's timer was cancelled: no second commit.
    act(() => vi.advanceTimersByTime(300))
    expect(onZoom).toHaveBeenCalledTimes(1)

    // The page takes the window, then later domains apply again.
    rerender(chart({ series: [a], domain: [1000, 9000], onZoom }))
    expect(next.setScale).not.toHaveBeenCalled()
    rerender(chart({ series: [a], domain: [0, 20_000], onZoom }))
    expect(next.setScale).toHaveBeenCalledWith("x", { min: 0, max: 20_000 })
  })

  it("commits nothing when it unmounts with an uncommitted preview", () => {
    fakeTimers()
    const onZoom = vi.fn()
    const { unmount } = render(chart({ domain: [0, 10_000], onZoom }))
    pointerEnters(recorder.plots[0])
    pressKey("+")

    unmount()
    act(() => vi.advanceTimersByTime(300))
    expect(onZoom).not.toHaveBeenCalled()
  })

  it("commits nothing when it rebuilds with no preview waiting", () => {
    fakeTimers()
    const onZoom = vi.fn()
    const { rerender } = render(chart({ domain: [0, 10_000], onZoom }))
    pointerEnters(recorder.plots[0])
    pressKey("+")
    act(() => vi.advanceTimersByTime(300))
    expect(onZoom).toHaveBeenCalledTimes(1)

    rerender(chart({ series: [a], domain: [1000, 9000], onZoom }))
    expect(recorder.plots).toHaveLength(2)
    expect(onZoom).toHaveBeenCalledTimes(1)
  })
})

describe("SeriesChart focused series", () => {
  // Runs the chart's setSeries hook, as uPlot does after it focuses a series or none (null).
  const runFocusHook = (plot: FakePlot, seriesIdx: number | null, opts: Parameters<uPlot["setSeries"]>[1]) => {
    const hook = plot.opts.hooks?.setSeries?.[0]
    if (!hook) throw new Error("the chart sets no setSeries hook")
    hook(plot as unknown as uPlot, seriesIdx, opts as uPlot.Series)
  }
  const widths = (plot: FakePlot) => plot.series.map((s) => s.width)

  it("focuses the line nearest the pointer and leaves the others unfaded", () => {
    render(chart())
    const { opts } = recorder.plots[0]
    expect(opts.cursor?.focus?.prox).toBe(30)
    expect(opts.focus?.alpha).toBe(1)
  })

  it.each<GraphDisplayMode>(["lines", "stacked"])("draws the focused series' line thicker in %s mode", (displayMode) => {
    render(chart({ displayMode }))
    const [plot] = recorder.plots
    expect(widths(plot)).toEqual([undefined, 1.5, 1.5])

    runFocusHook(plot, 1, { focus: true })
    expect(widths(plot)).toEqual([undefined, 3, 1.5])
    expect(plot.redraw).toHaveBeenLastCalledWith(false, false)
    runFocusHook(plot, 1, { focus: true })
    expect(plot.redraw).toHaveBeenCalledTimes(1)

    runFocusHook(plot, 2, { focus: true })
    expect(widths(plot)).toEqual([undefined, 1.5, 3])

    // uPlot focuses none with a null series and focus still true.
    runFocusHook(plot, null, { focus: true })
    expect(widths(plot)).toEqual([undefined, 1.5, 1.5])
    expect(plot.redraw).toHaveBeenCalledTimes(3)
    expect(plot.setData).not.toHaveBeenCalled()
  })

  it("leaves the lines alone when a series is shown or hidden", () => {
    render(chart())
    const [plot] = recorder.plots
    runFocusHook(plot, 1, { show: false })
    expect(widths(plot)).toEqual([undefined, 1.5, 1.5])
    expect(plot.redraw).not.toHaveBeenCalled()
  })

  it("focuses the line of the series whose legend entry is hovered", () => {
    render(chart())
    const [plot] = recorder.plots
    recorder.legend?.onFocusSeries("b")
    expect(plot.setSeries).toHaveBeenLastCalledWith(2, { focus: true })
    recorder.legend?.onFocusSeries(null)
    expect(plot.setSeries).toHaveBeenLastCalledWith(null, { focus: true })
  })

  it("focuses no line for a hidden series' legend entry", () => {
    render(chart({ hidden: new Set(["a"]) }))
    recorder.legend?.onFocusSeries("a")
    expect(recorder.plots[0].setSeries).toHaveBeenLastCalledWith(null, { focus: true })
  })

  it("finds a stacked series' line among the visible series only", () => {
    render(chart({ displayMode: "stacked", hidden: new Set(["a"]) }))
    recorder.legend?.onFocusSeries("b")
    expect(recorder.plots[0].setSeries).toHaveBeenLastCalledWith(1, { focus: true })
  })
})

describe("SeriesChart overlay", () => {
  const band = { lower: -5, upper: 9, center: 2 }
  const overlay: ChartOverlay = { markers: [{ t: 2000, v: 2, direction: 1 }], band }
  // Runs the chart's hooks as uPlot does when it draws: drawClear under the series, draw over them.
  const drawHooks = (plot: FakePlot) => {
    for (const hook of plot.opts.hooks?.drawClear ?? []) hook?.(plot as unknown as uPlot)
    for (const hook of plot.opts.hooks?.draw ?? []) hook?.(plot as unknown as uPlot)
  }
  const yRange = (plot: FakePlot, min: number | null, max: number | null) =>
    (plot.opts.scales?.y?.range as uPlot.Range.Function)(plot as unknown as uPlot, min as number, max as number, "y")

  it("adds drawClear and draw hooks only when given an overlay", () => {
    const { rerender } = render(chart())
    const plain = recorder.plots[0]
    expect(plain.opts.hooks?.drawClear).toBeUndefined()
    // Only the hover's draw hook, which moves its dots with the lines.
    expect(plain.opts.hooks?.draw).toHaveLength(1)
    expect(plain.opts.scales?.y).toEqual({})
    drawHooks(plain)
    expect(drawBand).not.toHaveBeenCalled()
    expect(drawMarkers).not.toHaveBeenCalled()

    rerender(chart({ overlay }))
    expect(recorder.plots).toHaveLength(2)
    const plot = recorder.plots[1]
    expect(plot.opts.hooks?.drawClear).toHaveLength(1)
    expect(plot.opts.hooks?.draw).toHaveLength(2)
    drawHooks(plot)
    const colors = {
      marker: "var(--destructive)",
      band: "color-mix(in srgb, var(--chart-2) 12%, transparent)",
      fence: "var(--muted-foreground)",
      ring: "var(--background)",
    }
    expect(drawBand).toHaveBeenCalledWith(plot, band, colors)
    expect(drawMarkers).toHaveBeenCalledWith(plot, overlay.markers, colors)
  })

  it("draws no band when the overlay has none", () => {
    render(chart({ overlay: { markers: overlay.markers, band: null } }))
    drawHooks(recorder.plots[0])
    expect(drawBand).not.toHaveBeenCalled()
    expect(drawMarkers).toHaveBeenCalledTimes(1)
  })

  it("redraws without rebuilding when only the overlay changes", () => {
    const { rerender } = render(chart({ overlay }))
    const [plot] = recorder.plots
    expect(plot.redraw).not.toHaveBeenCalled()

    // New markers, same fences: the paths and scales are kept.
    const markers: ChartOverlay["markers"] = [{ t: 3000, v: 4, direction: -1 }]
    rerender(chart({ overlay: { markers, band } }))
    expect(recorder.plots).toHaveLength(1)
    expect(plot.redraw).toHaveBeenCalledTimes(1)
    expect(plot.redraw).toHaveBeenLastCalledWith(false)
    drawHooks(plot)
    expect(drawMarkers).toHaveBeenLastCalledWith(plot, markers, expect.anything())

    // New fences re-range the y axis to fit them.
    const wider = { lower: -50, upper: 90, center: 20 }
    const widened: ChartOverlay = { markers, band: wider }
    rerender(chart({ overlay: widened }))
    expect(recorder.plots).toHaveLength(1)
    expect(plot.redraw).toHaveBeenCalledTimes(2)
    expect(plot.redraw).toHaveBeenLastCalledWith()
    drawHooks(plot)
    expect(drawBand).toHaveBeenLastCalledWith(plot, wider, expect.anything())

    // The same overlay again draws nothing new.
    rerender(chart({ overlay: widened }))
    expect(plot.redraw).toHaveBeenCalledTimes(2)
    expect(recorder.plots).toHaveLength(1)
  })

  it("widens the y range to include the fences", () => {
    const { rerender } = render(chart({ overlay }))
    const [plot] = recorder.plots
    expect(yRange(plot, 1, 4)).toEqual([-5, 9])
    expect(recorder.FakePlot.rangeNum).toHaveBeenLastCalledWith(-5, 9, 0.1, true)
    // Samples beyond the fences keep their own reach.
    expect(yRange(plot, -10, 4)).toEqual([-10, 9])
    // With no samples in the window, the fences alone set the range.
    expect(yRange(plot, null, null)).toEqual([-5, 9])

    // Without fences the range is uPlot's own: the samples, padded.
    rerender(chart({ overlay: { markers: overlay.markers, band: null } }))
    expect(yRange(plot, 1, 4)).toEqual([1, 4])
    expect(recorder.FakePlot.rangeNum).toHaveBeenLastCalledWith(1, 4, 0.1, true)
    expect(yRange(plot, null, null)).toEqual([null, null])
  })
})
