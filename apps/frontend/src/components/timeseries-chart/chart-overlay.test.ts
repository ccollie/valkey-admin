import { afterEach, describe, expect, it, vi } from "vitest"
import { drawBand, drawMarkers, overlayYExtent, type ChartBand, type OverlayColors } from "./chart-overlay"
import type uPlot from "uplot"

const colors: OverlayColors = { marker: "red", band: "lightblue", fence: "gray", ring: "white" }

// A canvas context that records the calls the overlay makes, with the styles in force for fills and strokes.
function fakeContext() {
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    setLineDash: vi.fn(),
    fillRect: vi.fn(),
    fill: vi.fn(() => fills.push(ctx.fillStyle)),
    stroke: vi.fn(() => strokes.push({ style: ctx.strokeStyle, width: ctx.lineWidth })),
  }
  const fills: string[] = []
  const strokes: { style: string; width: number }[] = []
  return { ctx, fills, strokes }
}

// The plot area is 200 by 100 canvas pixels at (10, 20); x runs 0 to 100 and y 0 to 10, linearly.
function fakePlot() {
  const { ctx, fills, strokes } = fakeContext()
  const bbox = { left: 10, top: 20, width: 200, height: 100 }
  const scales = { x: { min: 0, max: 100 }, y: { min: 0, max: 10 } }
  const valToPos = (v: number, scale: string) =>
    scale === "x"
      ? bbox.left + ((v - scales.x.min) / (scales.x.max - scales.x.min)) * bbox.width
      : bbox.top + bbox.height - ((v - scales.y.min) / (scales.y.max - scales.y.min)) * bbox.height
  const u = { ctx, bbox, scales, valToPos } as unknown as uPlot
  return { u, ctx, fills, strokes }
}

// The corners each path was drawn through, one list per path.
function paths(ctx: ReturnType<typeof fakeContext>["ctx"]): [number, number][][] {
  const order = [...ctx.moveTo.mock.invocationCallOrder.map((n, i) => ({ n, kind: "move", i })),
    ...ctx.lineTo.mock.invocationCallOrder.map((n, i) => ({ n, kind: "line", i }))].sort((p, q) => p.n - q.n)
  const out: [number, number][][] = []
  for (const { kind, i } of order) {
    const [x, y] = (kind === "move" ? ctx.moveTo : ctx.lineTo).mock.calls[i] as [number, number]
    if (kind === "move") out.push([])
    out[out.length - 1].push([x, y])
  }
  return out
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("drawMarkers", () => {
  it("draws one triangle per marker inside the x scale", () => {
    const { u, ctx, fills, strokes } = fakePlot()
    drawMarkers(u, [{ t: 10, v: 5, direction: 1 }, { t: 50, v: 5, direction: -1 }, { t: 150, v: 5, direction: 1 }], colors)
    expect(ctx.fill).toHaveBeenCalledTimes(2)
    expect(fills).toEqual(["red", "red"])
    // Each triangle is ringed in the background color, 1.5 px wide.
    expect(strokes).toEqual([{ style: "white", width: 1.5 }, { style: "white", width: 1.5 }])
    expect(paths(ctx).map((p) => p.length)).toEqual([3, 3])
  })

  it("points ▲ up for direction 1 and ▼ down for -1", () => {
    // t 50 is x 110, and v 5 is y 70, in canvas pixels.
    const up = fakePlot()
    drawMarkers(up.u, [{ t: 50, v: 5, direction: 1 }], colors)
    const [upPath] = paths(up.ctx)
    const upApex = upPath.find(([x]) => x === 110)
    expect(upApex?.[1]).toBeLessThan(70)
    // The whole triangle sits above the sample, 6 px tall.
    expect(upPath.every(([, y]) => y < 70)).toBe(true)
    expect(Math.max(...upPath.map(([, y]) => y)) - Math.min(...upPath.map(([, y]) => y))).toBeCloseTo(6)

    const down = fakePlot()
    drawMarkers(down.u, [{ t: 50, v: 5, direction: -1 }], colors)
    const [downPath] = paths(down.ctx)
    const downApex = downPath.find(([x]) => x === 110)
    expect(downApex?.[1]).toBeGreaterThan(70)
    expect(downPath.every(([, y]) => y > 70)).toBe(true)
  })

  it("skips a marker whose value is outside the y scale", () => {
    const { u, ctx } = fakePlot()
    drawMarkers(u, [{ t: 50, v: 20, direction: 1 }, { t: 50, v: -1, direction: -1 }], colors)
    expect(ctx.fill).not.toHaveBeenCalled()
  })

  it("scales the triangles and their ring by the device pixel ratio", () => {
    vi.stubGlobal("devicePixelRatio", 2)
    const { u, ctx, strokes } = fakePlot()
    drawMarkers(u, [{ t: 50, v: 5, direction: 1 }], colors)
    const [path] = paths(ctx)
    expect(Math.max(...path.map(([, y]) => y)) - Math.min(...path.map(([, y]) => y))).toBeCloseTo(12)
    expect(strokes).toEqual([{ style: "white", width: 3 }])
  })

  it("clips the markers to the plot area", () => {
    const { u, ctx } = fakePlot()
    drawMarkers(u, [{ t: 50, v: 5, direction: 1 }], colors)
    expect(ctx.rect).toHaveBeenCalledWith(10, 20, 200, 100)
    expect(ctx.clip).toHaveBeenCalled()
    expect(ctx.restore).toHaveBeenCalledTimes(ctx.save.mock.calls.length)
  })
})

describe("drawBand", () => {
  // Fences at 2 and 8 are y 100 and 40; the center at 5 is y 70.
  const band: ChartBand = { lower: 2, upper: 8, center: 5 }

  it("fills the band between the fences across the plot width", () => {
    const { u, ctx } = fakePlot()
    let fillStyle = ""
    ctx.fillRect.mockImplementation(() => {
      fillStyle = ctx.fillStyle
    })
    drawBand(u, band, colors)
    expect(ctx.fillRect).toHaveBeenCalledTimes(1)
    expect(ctx.fillRect).toHaveBeenCalledWith(10, 40, 200, 60)
    expect(fillStyle).toBe("lightblue")
    expect(ctx.rect).toHaveBeenCalledWith(10, 20, 200, 100)
    expect(ctx.clip).toHaveBeenCalled()
  })

  it("draws an open band to the plot edge when one fence is null", () => {
    const upperOnly = fakePlot()
    drawBand(upperOnly.u, { lower: null, upper: 8, center: null }, colors)
    // From the upper fence down to the plot's bottom edge.
    expect(upperOnly.ctx.fillRect).toHaveBeenCalledWith(10, 40, 200, 80)

    const lowerOnly = fakePlot()
    drawBand(lowerOnly.u, { lower: 2, upper: null, center: null }, colors)
    // From the plot's top edge down to the lower fence.
    expect(lowerOnly.ctx.fillRect).toHaveBeenCalledWith(10, 20, 200, 80)

    const neither = fakePlot()
    drawBand(neither.u, { lower: null, upper: null, center: null }, colors)
    expect(neither.ctx.fillRect).not.toHaveBeenCalled()
  })

  it("draws dashed fence lines and a dotted center line", () => {
    const { u, ctx, strokes } = fakePlot()
    drawBand(u, band, colors)
    expect(ctx.setLineDash.mock.calls.map(([dash]) => dash)).toEqual([[6, 4], [2, 3]])
    // Both fences, then the center, each across the plot width.
    expect(paths(ctx)).toEqual([
      [[10, 100], [210, 100]],
      [[10, 40], [210, 40]],
      [[10, 70], [210, 70]],
    ])
    expect(strokes.map((s) => s.style)).toEqual(["gray", "gray", "gray"])
  })
})

describe("overlayYExtent", () => {
  it("overlayYExtent spans the finite fences", () => {
    expect(overlayYExtent({ markers: [], band: { lower: -5, upper: 9, center: 2 } })).toEqual([-5, 9])
    expect(overlayYExtent({ markers: [], band: { lower: null, upper: 9, center: null } })).toEqual([9, 9])
    expect(overlayYExtent({ markers: [], band: { lower: null, upper: null, center: 2 } })).toBeNull()
    expect(overlayYExtent({ markers: [{ t: 1, v: 100, direction: 1 }], band: null })).toBeNull()
    expect(overlayYExtent(null)).toBeNull()
    expect(overlayYExtent(undefined)).toBeNull()
  })
})
