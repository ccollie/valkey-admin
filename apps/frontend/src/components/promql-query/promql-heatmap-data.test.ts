import { describe, expect, it } from "vitest"
import { buildHeatmaps, graphModeFor, groupHistograms } from "./promql-heatmap-data"
import type { PromqlMatrixSeries } from "@common/src/timeseries-promql"

const STEP = 10_000
const T0 = 1_000_000
const grid = { start: T0, end: T0 + 2 * STEP, step: STEP }
const times = [T0, T0 + STEP, T0 + 2 * STEP]

// A bucket series with one cumulative count per step of the grid; null leaves that step out.
const bucket = (le: string, counts: (number | null)[], labels: Record<string, string> = {}): PromqlMatrixSeries => ({
  metric: { ...labels, le },
  values: counts.flatMap((c, i) => (c === null ? [] : [[times[i], String(c)] as [number, string]])),
})

describe("groupHistograms", () => {
  it("groups bucket series by their labels without le, in the order they first appear", () => {
    const groups = groupHistograms([
      bucket("1", [1, 1, 1], { instance: "a" }),
      bucket("1", [2, 2, 2], { instance: "b" }),
      bucket("+Inf", [3, 3, 3], { instance: "a" }),
      bucket("+Inf", [4, 4, 4], { instance: "b" }),
    ])
    expect(groups?.map((g) => [g.name, g.series.length])).toEqual([
      ["{instance=\"a\"}", 2],
      ["{instance=\"b\"}", 2],
    ])
    expect(groups?.[0].labels).toEqual({ instance: "a" })
  })

  it("is null for a result that is not only histogram buckets", () => {
    expect(groupHistograms([])).toBeNull()
    // A series without le.
    expect(groupHistograms([bucket("1", [1]), bucket("+Inf", [2]), { metric: { job: "x" }, values: [] }])).toBeNull()
    // An le that is not a number.
    expect(groupHistograms([bucket("1", [1]), bucket("high", [2])])).toBeNull()
    // A histogram needs two buckets.
    expect(groupHistograms([bucket("1", [1], { instance: "a" }), bucket("+Inf", [2], { instance: "b" })])).toBeNull()
    // Two buckets with the same bound, written differently.
    expect(groupHistograms([bucket("1", [1]), bucket("1.0", [2])])).toBeNull()
  })
})

describe("buildHeatmaps", () => {
  const heatmapOf = (matrix: PromqlMatrixSeries[]) => {
    const groups = groupHistograms(matrix)
    if (!groups) throw new Error("not a histogram")
    return buildHeatmaps(groups, grid)[0]
  }

  it("turns cumulative buckets into each bucket's own count at every step, ascending by bound", () => {
    const heatmap = heatmapOf([bucket("+Inf", [10, 20, 30]), bucket("0.5", [4, 8, 12]), bucket("0.1", [1, 2, 3])])
    expect(heatmap.times).toEqual(times)
    expect(heatmap.step).toBe(STEP)
    expect(heatmap.buckets).toEqual([
      { lower: 0, upper: 0.1 },
      { lower: 0.1, upper: 0.5 },
      { lower: 0.5, upper: Infinity },
    ])
    expect(heatmap.counts).toEqual([
      [1, 2, 3],
      [3, 6, 9],
      [6, 12, 18],
    ])
    expect(heatmap.totals).toEqual([10, 20, 30])
  })

  it("starts the first bucket at -Inf when its bound is not above 0", () => {
    const heatmap = heatmapOf([bucket("-1", [1, 1, 1]), bucket("+Inf", [2, 2, 2])])
    expect(heatmap.buckets[0]).toEqual({ lower: -Infinity, upper: -1 })
  })

  it("leaves a cell empty where a sample it needs is missing or not finite", () => {
    const heatmap = heatmapOf([
      bucket("1", [1, null, 1]),
      { metric: { le: "+Inf" }, values: [[times[0], "NaN"], [times[1], "5"], [times[2], "3"]] },
    ])
    expect(heatmap.counts).toEqual([
      [1, null, 1],
      [null, null, 2],
    ])
    expect(heatmap.totals).toEqual([1, null, 3])
  })

  it("counts a bucket below the one under it as empty, as rate noise can make it", () => {
    const heatmap = heatmapOf([bucket("1", [5, 5, 5]), bucket("+Inf", [4.9999, 6, 7])])
    expect(heatmap.counts[1]).toEqual([0, 1, 2])
  })

  it("drops empty buckets at either end but keeps those between", () => {
    const heatmap = heatmapOf([
      bucket("0.1", [0, 0, 0]),
      bucket("0.2", [1, 1, 1]),
      bucket("0.3", [1, 1, 1]),
      bucket("0.4", [2, 2, 2]),
      bucket("+Inf", [2, 2, 2]),
    ])
    expect(heatmap.buckets).toEqual([
      { lower: 0.1, upper: 0.2 },
      { lower: 0.2, upper: 0.3 },
      { lower: 0.3, upper: 0.4 },
    ])
    expect(heatmap.counts).toEqual([
      [1, 1, 1],
      [0, 0, 0],
      [1, 1, 1],
    ])
  })

  it("keeps every bucket of a histogram with no observations", () => {
    const heatmap = heatmapOf([bucket("1", [0, 0, 0]), bucket("+Inf", [0, 0, 0])])
    expect(heatmap.buckets).toHaveLength(2)
    expect(heatmap.empty).toBe(true)
  })

  it("flags buckets that are still the raw cumulative counters", () => {
    const raw = heatmapOf([bucket("1", [1, 2, 3], { __name__: "latency_bucket" }), bucket("+Inf", [2, 3, 4], { __name__: "latency_bucket" })])
    expect(raw.rawCounters).toBe(true)
    // rate() and sum() drop the name.
    expect(heatmapOf([bucket("1", [1, 2, 3]), bucket("+Inf", [2, 3, 4])]).rawCounters).toBe(false)
  })
})

describe("graphModeFor", () => {
  it("draws a histogram as a heatmap unless another mode was picked", () => {
    expect(graphModeFor("auto", true)).toBe("heatmap")
    expect(graphModeFor("heatmap", true)).toBe("heatmap")
    expect(graphModeFor("lines", true)).toBe("lines")
    expect(graphModeFor("stacked", true)).toBe("stacked")
  })

  it("draws anything else as lines when a heatmap was asked for", () => {
    expect(graphModeFor("auto", false)).toBe("lines")
    expect(graphModeFor("heatmap", false)).toBe("lines")
    expect(graphModeFor("stacked", false)).toBe("stacked")
  })
})
