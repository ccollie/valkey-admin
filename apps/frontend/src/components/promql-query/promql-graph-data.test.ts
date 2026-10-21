import { describe, it, expect } from "vitest"
import { createColorAssigner, seriesColor } from "../timeseries-chart/chart-data"
import { buildGraphData, MAX_GRAPH_SERIES } from "./promql-graph-data"

// A matrix of this many series, each with one sample and a label of its own.
const matrixOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ metric: { i: String(i) }, values: [[1000, "1"] as [number, string]] }))

describe("buildGraphData", () => {
  it("names and groups series, keeping each one's samples", () => {
    const data = buildGraphData([
      { metric: { __name__: "a" }, values: [[1000, "1"], [2000, "2"]] },
      { metric: { __name__: "b", job: "x" }, values: [[2000, "5"], [3000, "6"]] },
    ], "a or b")
    expect(data.series.map((s) => [s.key, s.name, s.group])).toEqual([["a{}", "a{}", "a or b"], ["b{job=\"x\"}", "b{job=\"x\"}", "a or b"]])
    expect(data.series.map((s) => s.points)).toEqual([
      [{ t: 1000, v: 1 }, { t: 2000, v: 2 }],
      [{ t: 2000, v: 5 }, { t: 3000, v: 6 }],
    ])
  })

  it("keeps a series' key and color when the result changes", () => {
    const colorFor = createColorAssigner()
    const a = { metric: { __name__: "a" }, values: [[1000, "1"] as [number, string]] }
    const b = { metric: { __name__: "b", job: "x" }, values: [[1000, "2"] as [number, string]] }
    const before = buildGraphData([a, b], "x", undefined, undefined, colorFor).series.find((s) => s.name === "b{job=\"x\"}")
    const after = buildGraphData([b], "x", undefined, undefined, colorFor).series.find((s) => s.name === "b{job=\"x\"}")
    expect(before).toBeDefined()
    expect(after).toBeDefined()
    expect(after?.key).toBe(before?.key)
    expect(after?.color).toBe(before?.color)
    expect(after?.color).toBe(seriesColor(1))
  })

  it("suffixes a repeated label set", () => {
    const twice = { metric: { __name__: "a" }, values: [[1000, "1"] as [number, string]] }
    const data = buildGraphData([twice, twice, twice], "x")
    expect(data.series.map((s) => s.key)).toEqual(["a{}", "a{}#2", "a{}#3"])
  })

  it("turns NaN and infinite values into gaps", () => {
    const data = buildGraphData([{ metric: {}, values: [[1000, "NaN"], [2000, "+Inf"], [3000, "3"]] }], "x")
    expect(data.series[0].points.map((p) => p.v)).toEqual([null, null, 3])
  })

  it("breaks a line at steps where the series has no sample", () => {
    const data = buildGraphData([{ metric: {}, values: [[0, "1"], [3000, "4"]] }], "x", undefined, { start: 0, end: 3000, step: 1000 })
    expect(data.series[0].points).toEqual([{ t: 0, v: 1 }, { t: 1000, v: null }, { t: 2000, v: null }, { t: 3000, v: 4 }])
  })

  it("draws at most the given number of series but counts them all", () => {
    const matrix = Array.from({ length: 5 }, (_, i) => ({ metric: { i: String(i) }, values: [[1000, "1"] as [number, string]] }))
    const data = buildGraphData(matrix, "x", 2)
    expect(data.series).toHaveLength(2)
    expect(data.totalSeries).toBe(5)
  })

  it("draws at most MAX_GRAPH_SERIES series but counts them all", () => {
    const total = MAX_GRAPH_SERIES + 5
    const data = buildGraphData(matrixOf(total), "x")
    expect(data.series).toHaveLength(MAX_GRAPH_SERIES)
    // The first ones are kept, and the extra five are the ones left out.
    expect(data.series[MAX_GRAPH_SERIES - 1].labels).toEqual({ i: String(MAX_GRAPH_SERIES - 1) })
    expect(data.totalSeries).toBe(total)
  })

  it("draws a result of a thousand series in full", () => {
    const data = buildGraphData(matrixOf(1000), "x")
    expect(data.series).toHaveLength(1000)
    expect(data.totalSeries).toBe(1000)
  })
})
