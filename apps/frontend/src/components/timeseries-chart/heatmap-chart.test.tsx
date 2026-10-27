import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HeatmapChart } from "./heatmap-chart"
import { heatmapRamp, type HeatmapCells, type HeatmapScale } from "./heatmap-cells"
import type { TimeWindow } from "./zoom"
import type uPlot from "uplot"

// jsdom has no canvas, so uPlot is replaced by a recorder of what the chart asks of it. A pixel
// across is 1 ms from 90 ms, and a row is 10 px tall from the bottom at 100 px.
const recorder = vi.hoisted(() => {
  class FakePlot {
    opts: uPlot.Options
    over = document.createElement("div")
    cursor: { left?: number | null; top?: number | null } = { left: -10, top: -10 }
    select = { left: 0, top: 0, width: 0, height: 0 }
    scales: Record<string, { min: number | null; max: number | null }> = {}
    bbox = { left: 0, top: 0, width: 100, height: 100 }
    fills: string[] = []
    ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fillStyle: "",
      fill: vi.fn(() => this.fills.push(this.ctx.fillStyle)),
    }
    posToVal = (pos: number, scale: string) => (scale === "x" ? pos + 90 : (100 - pos) / 10)
    valToPos = (val: number, scale: string) => (scale === "x" ? val - 90 : 100 - val * 10)
    setScale = vi.fn((key: string, limits: { min: number; max: number }) => {
      this.scales[key] = limits
    })
    setSelect = vi.fn((select: { left: number; top: number; width: number; height: number }) => {
      this.select = { ...select }
    })
    setSize = vi.fn()
    redraw = vi.fn()
    destroy = vi.fn()
    constructor(opts: uPlot.Options) {
      this.opts = opts
      const range = opts.scales?.x?.range
      const [min, max] = typeof range === "function" ? range(this as never, 0, 0, "x") : [null, null]
      this.scales.x = { min, max }
      recorder.plots.push(this)
    }
    hook<K extends keyof uPlot.Hooks.Defs>(name: K) {
      const hooks = this.opts.hooks?.[name] as ((u: uPlot) => void)[] | undefined
      if (!hooks) throw new Error(`No ${name} hook`)
      act(() => hooks.forEach((h) => h(this as never)))
    }
  }
  return { plots: [] as FakePlot[], FakePlot }
})

vi.mock("uplot", () => ({ default: recorder.FakePlot }))

class FakePath2D {
  static made: FakePath2D[] = []
  rects: number[][] = []
  constructor() {
    FakePath2D.made.push(this)
  }
  rect(...args: number[]) {
    this.rects.push(args)
  }
}

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const cells: HeatmapCells = {
  times: [100, 110, 120],
  step: 10,
  buckets: [
    { lower: 0, upper: 0.5 },
    { lower: 0.5, upper: Infinity },
  ],
  counts: [
    [1, 0, null],
    [3, 0, 4],
  ],
  totals: [4, 0, 4],
}

const plot = () => {
  const p = recorder.plots.at(-1)
  if (!p) throw new Error("No chart was built")
  return p
}

function renderChart({ scale = "percent", onZoom }: { scale?: HeatmapScale; onZoom?: (w: TimeWindow) => void } = {}) {
  return render(<HeatmapChart cells={cells} domain={[90, 120]} height={200} label="Heatmap" onZoom={onZoom} scale={scale} />)
}

beforeEach(() => {
  recorder.plots.length = 0
  FakePath2D.made = []
  vi.stubGlobal("Path2D", FakePath2D)
  vi.stubGlobal("ResizeObserver", FakeResizeObserver)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("HeatmapChart", () => {
  it("puts the buckets on the y axis, labeled by their bounds, and the domain on the x axis", () => {
    renderChart()
    const { opts } = plot()
    expect(opts.scales?.y?.range).toEqual([0, 2])
    expect(plot().scales.x).toEqual({ min: 90, max: 120 })
    const yAxis = opts.axes?.[1]
    const splits = (yAxis?.splits as (u: unknown) => number[])(plot())
    expect(splits).toEqual([0, 1, 2])
    expect((yAxis?.values as (u: unknown, s: number[]) => string[])(plot(), splits)).toEqual(["0", "0.5", "+Inf"])
  })

  it("paints each cell with observations in its ramp step, and leaves out the rest", () => {
    renderChart()
    plot().hook("draw")
    const paths = FakePath2D.made.slice(-13)
    const painted = paths.map((p, i) => [i, p.rects.length]).filter(([, n]) => n > 0)
    // Shares of 25%, 75% and 100%, from the least to the most.
    expect(painted).toEqual([[0, 1], [8, 1], [12, 1]])
    // The first column, from 90 to 100 ms, less a pixel's gap; the bottom row, from 100 px up to 90.
    expect(paths[0].rects[0]).toEqual([0, 90, 9, 9])
    expect(plot().fills).toEqual(heatmapRamp(false))
  })

  it("reads out the cell under the pointer", () => {
    renderChart({ scale: "count" })
    plot().cursor = { left: 5, top: 85 }
    plot().hook("setCursor")
    const tooltip = document.querySelector("[data-slot=chart-tooltip]")
    expect(tooltip?.textContent).toContain("(0.5, +Inf]")
    expect(tooltip?.textContent).toContain("Count3")
    expect(tooltip?.textContent).toContain("Share of step75%")
    expect(document.querySelector("[data-slot=heatmap-hover-cell]")).not.toBeNull()

    plot().cursor = { left: -10, top: -10 }
    plot().hook("setCursor")
    expect(document.querySelector("[data-slot=chart-tooltip]")).toBeNull()
  })

  it("shows the ramp's range in the scale's units", () => {
    renderChart({ scale: "count" })
    const legend = document.querySelector("[data-slot=heatmap-legend]")
    expect(legend?.textContent).toBe("14")
  })

  it("says when nothing was observed", () => {
    render(
      <HeatmapChart
        cells={{ ...cells, counts: [[0, 0, 0], [0, 0, 0]], totals: [0, 0, 0] }}
        domain={[90, 120]}
        height={200}
        label="Heatmap"
        scale="percent"
      />,
    )
    expect(screen.getByText("No observations in this range.")).toBeTruthy()
  })

  it("zooms to a dragged selection", () => {
    const onZoom = vi.fn()
    renderChart({ onZoom })
    // A window is at least a second wide.
    plot().select = { left: 10, top: 0, width: 2_000, height: 0 }
    plot().hook("setSelect")
    expect(onZoom).toHaveBeenCalledWith([100, 2_100])
    expect(plot().scales.x).toEqual({ min: 100, max: 2_100 })
  })

  it("has no drag zoom without onZoom", () => {
    renderChart()
    expect(plot().opts.cursor?.drag?.x).toBe(false)
    expect(plot().opts.hooks?.setSelect).toBeUndefined()
  })
})
