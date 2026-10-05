import { describe, it, expect } from "vitest"
import { seriesStats, type GraphSeries } from "./promql-graph-data"
import {
  applyLegendFormat,
  commonLabels,
  formatStat,
  groupLegendSeries,
  labelNames,
  nextHiddenSeries
} from "./promql-legend-data"

const series = (key: string, labels: Record<string, string>, values: number[] = []): GraphSeries =>
  ({ key, name: key, labels, color: "red", stats: seriesStats(values) })

describe("applyLegendFormat", () => {
  it("fills placeholders with label values and leaves missing labels empty", () => {
    expect(applyLegendFormat({ instance: "node-1", job: "app" }, "{{job}} @ {{ instance }} {{zone}}")).toBe("app @ node-1 ")
  })
})

describe("commonLabels", () => {
  it("finds labels with the same value on every series", () => {
    const s = [
      series("a", { __name__: "up", env: "dev", instance: "a" }),
      series("b", { __name__: "up", env: "dev", instance: "b" }),
    ]
    expect(commonLabels(s)).toEqual(["__name__", "env"])
  })

  it("finds none for a single series", () => {
    expect(commonLabels([series("a", { env: "dev" })])).toEqual([])
  })
})

describe("labelNames", () => {
  it("lists every label name once, sorted", () => {
    expect(labelNames([series("a", { b: "1", a: "1" }), series("b", { c: "1", a: "2" })])).toEqual(["a", "b", "c"])
  })
})

describe("groupLegendSeries", () => {
  const s = [
    series("low", { zone: "x" }, [1, 2, 3]),
    series("high", { zone: "y" }, [10, 20, 30]),
    series("empty", { zone: "x" }),
    series("mid", { zone: "x" }, [5]),
  ]

  it("puts every series under the expression, largest median first", () => {
    const groups = groupLegendSeries(s, "", "up")
    expect(groups.map((g) => g.title)).toEqual(["up"])
    expect(groups[0].series.map((x) => x.key)).toEqual(["high", "mid", "low", "empty"])
  })

  it("groups by a label's value", () => {
    const groups = groupLegendSeries(s, "zone", "up")
    expect(groups.map((g) => [g.title, g.series.map((x) => x.key)])).toEqual([
      ["zone=\"x\"", ["mid", "low", "empty"]],
      ["zone=\"y\"", ["high"]],
    ])
  })
})

describe("nextHiddenSeries", () => {
  const all = ["a", "b", "c"]

  it("shows only the clicked series when none are hidden", () => {
    expect([...nextHiddenSeries(new Set(), "b", all, false)]).toEqual(["a", "c"])
  })

  it("shows every series again on a click on a shown series while others are hidden", () => {
    expect([...nextHiddenSeries(new Set(["a", "c"]), "b", all, false)]).toEqual([])
  })

  it("shows only a hidden series that is clicked", () => {
    expect([...nextHiddenSeries(new Set(["a", "c"]), "a", all, false)]).toEqual(["b", "c"])
  })

  it("hides or shows just the clicked series with a modifier", () => {
    expect([...nextHiddenSeries(new Set(["a"]), "b", all, true)]).toEqual(["a", "b"])
    expect([...nextHiddenSeries(new Set(["a", "b"]), "a", all, true)]).toEqual(["b"])
  })
})

describe("seriesStats", () => {
  it("ignores NaN and infinite values", () => {
    expect(seriesStats([4, NaN, 1, Infinity, 3, 2, NaN])).toEqual({ min: 1, median: 2.5, max: 4, range: 3, last: 2 })
  })

  it("is empty without finite values", () => {
    expect(seriesStats([NaN])).toEqual({ min: null, median: null, max: null, range: null, last: null })
  })
})

describe("formatStat", () => {
  it("keeps about three significant digits within the series' range", () => {
    const stats = { min: 1000, max: 1100 }
    expect(formatStat(1050.123, stats)).toBe("1,050.1")
  })

  it("prints a constant series as is", () => {
    const stats = { min: 42.5, max: 42.5 }
    expect(formatStat(42.5, stats)).toBe("42.5")
    expect(formatStat(3221225472, { min: 3221225472, max: 3221225472 })).toBe("3,221,225,472")
  })

  it("prints nothing without a value", () => {
    expect(formatStat(null, { min: null, max: null })).toBe("")
  })
})
