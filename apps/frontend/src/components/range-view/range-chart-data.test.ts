import { describe, it, expect } from "vitest"
import { buildRangeChart, countSamples, describeRangeQuery } from "./range-chart-data"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import type { MrangeSample } from "@common/src/timeseries-mrange"
import { newRangeQuery, toRangeCommand, type RangeQuery, type RangeRun } from "@/state/valkey-features/range/rangeSlice"

const query = (id: string, ref: string, changes: Partial<RangeQuery> = {}): RangeQuery =>
  ({ ...newRangeQuery(id, ref), key: `cpu:${id}`, ...changes })

// A run of the query as it is now.
const ran = (q: RangeQuery, samples: MrangeSample[], changes: Partial<RangeRun> = {}): RangeRun => ({
  command: toRangeCommand(q),
  requestId: "r",
  status: "fulfilled",
  commandKey: "k",
  samples,
  truncated: false,
  elapsedMs: 4,
  error: null,
  ...changes,
})

describe("describeRangeQuery", () => {
  it("describes the aggregation, or raw", () => {
    expect(describeRangeQuery(query("1", "A"))).toBe("raw")
    expect(describeRangeQuery(query("1", "A", { aggregation: { aggregator: "avg", condition: null, bucket: "1m" } }))).toBe("avg 1m")
  })
})

describe("countSamples", () => {
  it("counts with thousands separators", () => {
    expect(countSamples(ran(query("1", "A"), Array.from({ length: 1440 }, (_, i): MrangeSample => [i, i])))).toBe("1,440 samples")
    expect(countSamples(ran(query("1", "A"), [[1, 1]]))).toBe("1 sample")
  })
})

describe("buildRangeChart", () => {
  it("names a series by its legend, or ref and key", () => {
    const a = query("1", "A")
    const b = query("2", "B", { legend: " CPU " })
    const chart = buildRangeChart([a, b], { 1: ran(a, [[1, 1]]), 2: ran(b, [[1, 2]]) })
    expect(chart.series.map((s) => s.name)).toEqual(["A: cpu:1", "CPU"])
    expect(chart.totalSeries).toBe(2)
  })

  it("keys series by ref and key, with a key label and legendName", () => {
    const q = query("1", "A")
    const [s] = buildRangeChart([q], { 1: ran(q, [[1, 1]]) }).series
    expect(s).toMatchObject({ key: "A:cpu:1", labels: { key: "cpu:1" }, legendName: "A: cpu:1" })
  })

  it("groups each series under its query", () => {
    const q = query("1", "A", { aggregation: { aggregator: "avg", condition: null, bucket: "1m" } })
    expect(buildRangeChart([q], { 1: ran(q, [[1, 1], [2, 2]]) }).series[0].group).toBe("A · avg 1m · 2 samples")
  })

  it("skips disabled, unrun, pending-without-samples and failed queries", () => {
    const queries = [query("1", "A", { enabled: false }), query("2", "B"), query("3", "C"), query("4", "D"), query("5", "E")]
    const runs = {
      1: ran(queries[0], [[1, 1]]),
      3: ran(queries[2], [], { status: "pending" }),
      4: ran(queries[3], [], { status: "failed", error: "x" }),
      5: ran(queries[4], [[1, 1]], { status: "pending" }),
    }
    expect(buildRangeChart(queries, runs).series.map((s) => s.key)).toEqual(["E:cpu:5"])
  })

  it("includes a fulfilled zero-sample run as an empty series", () => {
    const q = query("1", "A")
    const chart = buildRangeChart([q], { 1: ran(q, []) })
    expect(chart.series).toHaveLength(1)
    expect(chart.series[0].points).toEqual([])
  })

  it("keeps colours across runs with one colorFor", () => {
    const colorFor = createColorAssigner()
    const a = query("1", "A")
    const b = query("2", "B")
    const before = buildRangeChart([a, b], { 1: ran(a, [[1, 1]]), 2: ran(b, [[1, 1]]) }, colorFor)
    const after = buildRangeChart([a, b], { 2: ran(b, [[1, 1]]) }, colorFor)
    expect(after.series[0].color).toBe(before.series[1].color)
  })

  it("maps null values to null points", () => {
    const q = query("1", "A")
    const [s] = buildRangeChart([q], { 1: ran(q, [[1, null], [2, 3]]) }).series
    expect(s.points).toEqual([{ t: 1, v: null }, { t: 2, v: 3 }])
  })

  it("labels a line with the key and aggregation it was run with, not later edits", () => {
    const original = query("1", "A")
    const edited = { ...original, key: "cpu:2", aggregation: { aggregator: "max" as const, condition: null, bucket: "1m" } }
    const [s] = buildRangeChart([edited], { 1: ran(original, [[1, 1]]) }).series
    expect(s).toMatchObject({ key: "A:cpu:1", name: "A: cpu:1", labels: { key: "cpu:1" }, group: "A · raw · 1 sample" })
  })
})
