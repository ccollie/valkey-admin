import { describe, it, expect } from "vitest"
import {
  chartTimes,
  createColorAssigner,
  nearestPoint,
  pointsAt,
  seriesColor,
  seriesExtent,
  typicalStep,
  type ChartPoint,
  type GraphSeries
} from "./chart-data"

const series = (key: string, points: ChartPoint[]): GraphSeries => ({
  key,
  name: key,
  labels: {},
  color: "red",
  stats: { min: null, median: null, max: null, range: null, last: null },
  points,
  group: "q",
})

describe("seriesColor", () => {
  it("uses the theme chart colors before generated ones", () => {
    expect(seriesColor(0)).toBe("var(--chart-1)")
    expect(seriesColor(6)).toBe("var(--chart-7)")
    expect(seriesColor(7)).toMatch(/^hsl\(/)
  })
})

describe("createColorAssigner", () => {
  it("colors keys in first-seen order and repeats a known key's color", () => {
    const colorFor = createColorAssigner()
    expect(colorFor("a")).toBe(seriesColor(0))
    expect(colorFor("b")).toBe(seriesColor(1))
    expect(colorFor("a")).toBe(seriesColor(0))
  })

  it("gives each assigner its own sequence", () => {
    const first = createColorAssigner()
    const second = createColorAssigner()
    first("a")
    expect(second("b")).toBe(seriesColor(0))
  })
})

describe("chartTimes", () => {
  it("lists every series' sample times once, in order", () => {
    const a = series("a", [{ t: 0, v: 1 }, { t: 1000, v: 2 }])
    const b = series("b", [{ t: 500, v: 3 }, { t: 1000, v: null }])
    expect(chartTimes([a, b])).toEqual([{ t: 0 }, { t: 500 }, { t: 1000 }])
  })
})

describe("seriesExtent", () => {
  it("spans the earliest to the latest sample", () => {
    expect(seriesExtent([series("a", [{ t: 5, v: 1 }, { t: 9, v: 1 }]), series("b", [{ t: 2, v: 1 }]), series("c", [])])).toEqual([2, 9])
    expect(seriesExtent([series("c", [])])).toBeNull()
  })
})

describe("typicalStep", () => {
  it("is the median spacing between samples", () => {
    expect(typicalStep([{ t: 0, v: 1 }, { t: 10, v: 1 }, { t: 20, v: 1 }, { t: 100, v: 1 }])).toBe(10)
    expect(typicalStep([{ t: 0, v: 1 }])).toBe(0)
  })
})

describe("pointsAt", () => {
  it("gives each series' nearest sample within its usual spacing, skipping gaps", () => {
    const a = series("a", [{ t: 0, v: 1 }, { t: 60, v: 2 }, { t: 120, v: 3 }])
    const b = series("b", [{ t: 0, v: 5 }, { t: 30, v: null }, { t: 90, v: 7 }])
    const c = series("c", [{ t: 500, v: 9 }])
    const steps = new Map([["a", 60], ["b", 30], ["c", 0]])
    expect(pointsAt([a, b, c], 30, steps).map((p) => [p.series.key, p.point])).toEqual([["a", { t: 0, v: 1 }]])
    expect(pointsAt([a, b, c], 90, steps).map((p) => [p.series.key, p.point])).toEqual([
      ["a", { t: 60, v: 2 }],
      ["b", { t: 90, v: 7 }],
    ])
  })
})

describe("pointsAt at a missing sample", () => {
  it("leaves out a series with no sample near the hovered time", () => {
    const b = series("b", [{ t: 0, v: 1 }, { t: 1000, v: 1 }, { t: 3000, v: 1 }, { t: 4000, v: 1 }])
    const steps = new Map([["b", 1000]])
    expect(pointsAt([b], 2000, steps)).toEqual([])
    expect(pointsAt([b], 2400, steps)).toEqual([])
    expect(pointsAt([b], 2600, steps).map((p) => p.point)).toEqual([{ t: 3000, v: 1 }])
  })
})

describe("nearestPoint", () => {
  const points = [{ t: 0, v: 1 }, { t: 60, v: 2 }, { t: 120, v: 3 }]

  it("finds the closest sample within the distance", () => {
    expect(nearestPoint(points, 70, 60)).toEqual({ t: 60, v: 2 })
    expect(nearestPoint(points, 100, 60)).toEqual({ t: 120, v: 3 })
    expect(nearestPoint(points, 120, 0)).toEqual({ t: 120, v: 3 })
  })

  it("finds nothing farther away than the distance", () => {
    expect(nearestPoint(points, 300, 60)).toBeNull()
    expect(nearestPoint(points, 30, 0)).toBeNull()
    expect(nearestPoint([], 30, 60)).toBeNull()
  })
})
