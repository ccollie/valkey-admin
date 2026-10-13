import { describe, it, expect } from "vitest"
import { buildChartRows } from "../timeseries-chart/chart-data"
import { buildGraphData } from "./promql-graph-data"

describe("buildGraphData", () => {
  it("names and groups series, keeping each one's samples", () => {
    const data = buildGraphData([
      { metric: { __name__: "a" }, values: [[1000, "1"], [2000, "2"]] },
      { metric: { __name__: "b", job: "x" }, values: [[2000, "5"], [3000, "6"]] },
    ], "a or b")
    expect(data.series.map((s) => [s.key, s.name, s.group])).toEqual([["s0", "a{}", "a or b"], ["s1", "b{job=\"x\"}", "a or b"]])
    expect(buildChartRows(data.series)).toEqual([
      { t: 1000, s0: 1 },
      { t: 2000, s0: 2, s1: 5 },
      { t: 3000, s1: 6 },
    ])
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
})
