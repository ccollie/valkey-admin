import { describe, it, expect } from "vitest"
import { buildGraphData, seriesColor } from "./promql-graph-data"

describe("buildGraphData", () => {
  it("aligns series on shared timestamps and leaves gaps where a series has no sample", () => {
    const data = buildGraphData([
      { metric: { __name__: "a" }, values: [[1000, "1"], [2000, "2"]] },
      { metric: { __name__: "b", job: "x" }, values: [[2000, "5"], [3000, "6"]] },
    ])
    expect(data.series.map((s) => [s.key, s.name])).toEqual([["s0", "a{}"], ["s1", "b{job=\"x\"}"]])
    expect(data.rows).toEqual([
      { t: 1000, s0: 1 },
      { t: 2000, s0: 2, s1: 5 },
      { t: 3000, s1: 6 },
    ])
  })

  it("turns NaN and infinite values into gaps", () => {
    const data = buildGraphData([{ metric: {}, values: [[1000, "NaN"], [2000, "+Inf"], [3000, "3"]] }])
    expect(data.rows.map((r) => r.s0)).toEqual([null, null, 3])
  })

  it("draws at most the given number of series but counts them all", () => {
    const matrix = Array.from({ length: 5 }, (_, i) => ({ metric: { i: String(i) }, values: [[1000, "1"] as [number, string]] }))
    const data = buildGraphData(matrix, 2)
    expect(data.series).toHaveLength(2)
    expect(data.totalSeries).toBe(5)
  })
})

describe("seriesColor", () => {
  it("uses the theme chart colors before generated ones", () => {
    expect(seriesColor(0)).toBe("var(--chart-1)")
    expect(seriesColor(6)).toBe("var(--chart-7)")
    expect(seriesColor(7)).toMatch(/^hsl\(/)
  })
})
