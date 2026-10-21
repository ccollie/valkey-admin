import { describe, it, expect } from "vitest"
import { MRANGE } from "@common/src/timeseries-mrange"
import { buildMrangeChart, countSeries, describeQuery, MAX_CHART_SERIES, toMrangeCommand } from "./mrange-chart-data"
import { createColorAssigner, seriesColor } from "../timeseries-chart/chart-data"
import { newQuery, type MrangeQuery, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"

const query = (id: string, ref: string, changes: Partial<MrangeQuery> = {}): MrangeQuery => ({ ...newQuery(id, ref), ...changes })

const run = (names: string[], totalSeries = names.length): MrangeRun => ({
  requestId: "r",
  status: "fulfilled",
  commandKey: "",
  series: names.map((name, i) => ({ name, labels: { host: `h${i}` }, samples: [[1000, i], [2000, null]] })),
  totalSeries,
  elapsedMs: 1,
  error: null,
})

// "s0", "s1", … for a run of this many series.
const names = (count: number): string[] => Array.from({ length: count }, (_, i) => `s${i}`)

describe("toMrangeCommand", () => {
  it("sends each line of the filter as its own selector", () => {
    const command = toMrangeCommand(query("a", "A", { filter: "region=us\n{env=\"prod\"}\n" }))
    expect(command.filters).toEqual(["region=us", "{env=\"prod\"}"])
  })
})

describe("describeQuery", () => {
  it("summarizes aggregation and grouping", () => {
    expect(describeQuery(query("a", "A"))).toBe("raw")
    expect(describeQuery(query("a", "A", {
      aggregation: { aggregator: "countif", condition: { op: ">", value: "5" }, bucket: " 1m " },
      groupBy: { label: "host", reducer: "sum", condition: null },
    }))).toBe("countif>5 1m · by host (sum)")
  })
})

describe("countSeries", () => {
  it("says when the server sent only some series", () => {
    expect(countSeries({ series: run(["a"]).series, totalSeries: 1 })).toBe("1 series")
    expect(countSeries({ series: run(["a"]).series, totalSeries: 1200 })).toBe("1 of 1,200 series")
  })
})

describe("buildMrangeChart", () => {
  it("keys, colors, and groups every query's series in row order", () => {
    const queries = [query("a", "A"), query("b", "B", { aggregation: { aggregator: "avg", condition: null, bucket: "1m" } })]
    const chart = buildMrangeChart(queries, { a: run(["s1", "s2"]), b: run(["s3"], 40) })
    expect(chart.series.map((s) => [s.key, s.name, s.group])).toEqual([
      ["A:s1", "A: s1", "A · raw · 2 series"],
      ["A:s2", "A: s2", "A · raw · 2 series"],
      ["B:s3", "B: s3", "B · avg 1m · 1 of 40 series"],
    ])
    expect(chart.series.map((s) => s.color)).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"])
    expect(chart.series[0].points).toEqual([{ t: 1000, v: 0 }, { t: 2000, v: null }])
    expect(chart.series[0].legendName).toBeUndefined()
  })

  it("keeps a series' color when an earlier series disappears", () => {
    const colorFor = createColorAssigner()
    const queries = [query("a", "A")]
    const before = buildMrangeChart(queries, { a: run(["s1", "s2"]) }, undefined, colorFor)
    const after = buildMrangeChart(queries, { a: run(["s2"]) }, undefined, colorFor)
    const colorOf = (chart: ReturnType<typeof buildMrangeChart>, key: string) => chart.series.find((s) => s.key === key)?.color
    expect(colorOf(before, "A:s2")).toBe(seriesColor(1))
    expect(colorOf(after, "A:s2")).toBe(colorOf(before, "A:s2"))
  })

  it("names series by the query's legend template", () => {
    const chart = buildMrangeChart([query("a", "A", { legend: "{{host}} cpu" })], { a: run(["s1"]) })
    expect(chart.series[0]).toMatchObject({ name: "h0 cpu", legendName: "h0 cpu" })
  })

  it("leaves out disabled queries and queries without results", () => {
    const queries = [query("a", "A", { enabled: false }), query("b", "B"), query("c", "C")]
    expect(buildMrangeChart(queries, { a: run(["s1"]), c: run(["s2"]) }).series.map((s) => s.key)).toEqual(["C:s2"])
  })

  it("draws at most the given number of series and counts the rest", () => {
    const chart = buildMrangeChart([query("a", "A"), query("b", "B")], { a: run(["1", "2"]), b: run(["3", "4"]) }, 3)
    expect(chart.series.map((s) => s.key)).toEqual(["A:1", "A:2", "B:3"])
    expect(chart.totalSeries).toBe(4)
  })

  it("draws at most MAX_CHART_SERIES across queries", () => {
    // A leaves room for two of B's five series, so the cap falls inside B and the other three are left out.
    const chart = buildMrangeChart(
      [query("a", "A"), query("b", "B")],
      { a: run(names(MAX_CHART_SERIES - 2)), b: run(names(5)) },
    )
    expect(chart.series).toHaveLength(MAX_CHART_SERIES)
    expect(chart.series.at(-1)?.key).toBe("B:s1")
    expect(chart.totalSeries).toBe(MAX_CHART_SERIES + 3)
  })

  it("fits two full queries within MAX_CHART_SERIES, so one cannot hide every later one", () => {
    const queries = [query("a", "A"), query("b", "B")]
    const full = names(MRANGE.MAX_SERIES_PER_QUERY)
    const chart = buildMrangeChart(queries, { a: run(full), b: run(full) })
    expect(chart.totalSeries).toBe(2 * MRANGE.MAX_SERIES_PER_QUERY)
    expect(chart.series).toHaveLength(2 * MRANGE.MAX_SERIES_PER_QUERY)
    expect(chart.series.at(-1)?.key).toBe(`B:${full.at(-1)}`)
  })

  it("draws a thousand series across queries in full", () => {
    const queries = ["A", "B", "C", "D"].map((ref) => query(ref.toLowerCase(), ref))
    const runs = Object.fromEntries(queries.map((q) => [q.id, run(names(250))]))
    const chart = buildMrangeChart(queries, runs)
    expect(chart.series).toHaveLength(1000)
    expect(chart.totalSeries).toBe(1000)
  })
})
