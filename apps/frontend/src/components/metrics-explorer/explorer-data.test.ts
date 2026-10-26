import { describe, expect, it } from "vitest"
import { CARDINALITY, type CardinalityStat, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { buildLabelRows, filterMetrics, fuzzyMatch, groupPairs } from "./explorer-data"

const stat = (name: string, count: number): CardinalityStat => ({ name, count })

function makeStats(labels: [string, number][], pairs: [string, number][]): CardinalityStats {
  return {
    totalSeries: 0,
    totalLabels: labels.length,
    totalLabelValuePairs: pairs.length,
    seriesCountByMetricName: [],
    seriesCountByLabelName: labels.map(([name, count]) => stat(name, count)),
    seriesCountByLabelValuePair: pairs.map(([name, count]) => stat(name, count)),
  }
}

const statsWithPairs = (...pairs: [string, number][]) => makeStats([], pairs)

const manyStats = (prefix: string, length: number) =>
  Array.from({ length }, (_, i) => stat(`${prefix}${i}`, length - i))

describe("fuzzyMatch", () => {
  it("scores the sum of squared run lengths", () => {
    expect(fuzzyMatch("cpu", "cpu_usage")).toEqual({ indices: [0, 1, 2], score: 9 })
    expect(fuzzyMatch("cu", "cpu")?.score).toBeCloseTo(2 - 1 / 3)
  })

  it("prefers the start that gives the longest runs", () => {
    expect(fuzzyMatch("ab", "aabb")?.indices).toEqual([1, 2])
    expect(fuzzyMatch("cpu", "container_cpu_usage")).toEqual({ indices: [10, 11, 12], score: 9 })
    expect(fuzzyMatch("cpu", "process_cpu_seconds_total")?.indices).toEqual([8, 9, 10])
  })

  it("breaks ties between equal runs by the characters skipped", () => {
    expect(fuzzyMatch("mu", "memory_used")?.indices).toEqual([2, 7])
  })

  it("keeps indices on the original text when lowercasing changes a character's length", () => {
    // "İ" lowercases to two code units.
    expect(fuzzyMatch("x", "İx")?.indices).toEqual([1])
  })

  it("ignores case and spaces in the query", () => expect(fuzzyMatch("C U", "cpu")).not.toBeNull())

  it("returns null when the query is not a subsequence", () => expect(fuzzyMatch("uc", "cpu")).toBeNull())
})

describe("filterMetrics", () => {
  it("ranks contiguous matches above scattered ones", () => {
    const out = filterMetrics("cpu", [
      stat("cache_pull_used", 50),
      stat("container_cpu_usage", 3),
      stat("node_cpu_seconds_total", 2),
      stat("process_cpu_seconds_total", 1),
      stat("memory", 5),
    ])
    expect(out.map((m) => m.name)).toEqual([
      "container_cpu_usage",
      "node_cpu_seconds_total",
      "process_cpu_seconds_total",
      "cache_pull_used",
    ])
    expect(out.map((m) => m.indices)).toEqual([[10, 11, 12], [5, 6, 7], [8, 9, 10], [2, 6, 7]])
  })

  it("breaks score ties by series count", () => {
    const out = filterMetrics("cpu", [stat("cpu_a", 1), stat("cpu_b", 5)])
    expect(out.map((m) => m.name)).toEqual(["cpu_b", "cpu_a"])
  })

  it("returns every metric in input order for an empty query", () => {
    const metrics = [stat("b", 1), stat("a", 9), stat("c", 5)]
    expect(filterMetrics("", metrics).map(({ name, count }) => ({ name, count }))).toEqual(metrics)
    expect(filterMetrics("  ", metrics)).toHaveLength(3)
  })

  it("keeps the series count on each match", () => {
    expect(filterMetrics("mem", [stat("memory", 5)])).toEqual([{ name: "memory", count: 5, indices: [0, 1, 2], score: 9 }])
  })
})

describe("groupPairs", () => {
  it("splits pairs at the first =", () => {
    expect(groupPairs([stat("k=a=b", 2)]).get("k")).toEqual([stat("a=b", 2)])
  })

  it("groups values by label in input order", () => {
    const groups = groupPairs([stat("env=prod", 3), stat("host=a", 2), stat("env=dev", 1)])
    expect(groups.get("env")).toEqual([stat("prod", 3), stat("dev", 1)])
    expect(groups.get("host")).toEqual([stat("a", 2)])
  })
})

describe("buildLabelRows", () => {
  const noFilter = { metric: "http", matchers: [] }

  it("keeps listing a filtered label's other values from its own request", () => {
    const rows = buildLabelRows({
      selector: { metric: "http", matchers: [{ label: "env", op: "=", value: "prod" }] },
      main: statsWithPairs(["env=prod", 2140]),
      ownValues: { env: [stat("staging", 5900), stat("prod", 2140), stat("dev", 270)] },
      expanded: {},
      sort: "cardinality",
    })
    const env = rows.find((r) => r.name === "env")!
    expect(env.values.map((v) => v.name)).toEqual(["staging", "prod", "dev"])
    expect([...env.selected]).toEqual(["prod"])
    expect(env.matchers).toEqual([{ label: "env", op: "=", value: "prod" }])
  })

  it("falls back to the main pairs when the label's own request had no positive matcher", () => {
    const rows = buildLabelRows({
      selector: { metric: null, matchers: [{ label: "host", op: "!=", value: "a" }] },
      main: makeStats([["host", 3]], [["host=a", 2], ["host=b", 1]]),
      ownValues: { host: null },
      expanded: {},
      sort: "cardinality",
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].values).toEqual([stat("a", 2), stat("b", 1)])
    expect([...rows[0].selected]).toEqual(["b"])
  })

  it("prefers a fetched full list over the label's own request and the main pairs", () => {
    const rows = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 3]], [["env=prod", 2]]),
      ownValues: { env: [stat("prod", 2), stat("dev", 1)] },
      expanded: { env: [stat("prod", 2), stat("dev", 1), stat("qa", 1)] },
      sort: "cardinality",
    })
    expect(rows[0].values.map((v) => v.name)).toEqual(["prod", "dev", "qa"])
  })

  it("lists a label that has a matcher but is missing from the label names", () => {
    const rows = buildLabelRows({
      selector: { metric: "http", matchers: [{ label: "zone", op: "=", value: "a" }] },
      main: makeStats([["env", 3]], [["env=prod", 3]]),
      ownValues: { zone: [stat("a", 4), stat("b", 1)] },
      expanded: {},
      sort: "alphabetic",
    })
    expect(rows.map((r) => r.name)).toEqual(["env", "zone"])
    expect(rows[1].values.map((v) => v.name)).toEqual(["a", "b"])
  })

  it("lists a label with no known values as an empty row", () => {
    const rows = buildLabelRows({
      selector: { metric: "http", matchers: [{ label: "zone", op: "=", value: "a" }] },
      main: makeStats([], []),
      ownValues: {},
      expanded: {},
      sort: "cardinality",
    })
    expect(rows).toEqual([{
      name: "zone",
      values: [],
      truncated: false,
      matchers: [{ label: "zone", op: "=", value: "a" }],
      selected: new Set(),
    }])
  })

  it("marks lists cut at 1000 as truncated", () => {
    const limit = CARDINALITY.MAX_TOP_N
    const pairs = Array.from({ length: limit }, (_, i): [string, number] => [`env=v${i}`, limit - i])
    const rows = buildLabelRows({ selector: noFilter, main: makeStats([["env", 5]], pairs), ownValues: {}, expanded: {}, sort: "cardinality" })
    expect(rows[0].truncated).toBe(true)

    const own = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: { env: manyStats("v", limit) },
      expanded: {},
      sort: "cardinality",
    })
    expect(own[0].truncated).toBe(true)

    const expanded = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: {},
      expanded: { env: manyStats("v", limit) },
      sort: "cardinality",
    })
    expect(expanded[0].truncated).toBe(true)
  })

  it("does not mark shorter lists as truncated", () => {
    const rows = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: {},
      expanded: {},
      sort: "cardinality",
    })
    expect(rows[0].truncated).toBe(false)

    const own = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: { env: manyStats("v", CARDINALITY.MAX_TOP_N - 1) },
      expanded: {},
      sort: "cardinality",
    })
    expect(own[0].truncated).toBe(false)
  })

  it("does not blame a cut pair list on a label with its own list", () => {
    const pairs = Array.from({ length: CARDINALITY.MAX_TOP_N }, (_, i): [string, number] => [`env=v${i}`, 1])
    const rows = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], pairs),
      ownValues: { env: [stat("prod", 5)] },
      expanded: {},
      sort: "cardinality",
    })
    expect(rows[0].truncated).toBe(false)
  })

  it("leaves __name__ out and sorts alphabetically on request", () => {
    const main = makeStats(
      [["__name__", 9], ["zone", 9], ["env", 5], ["host", 7]],
      [["zone=a", 4], ["zone=b", 3], ["zone=c", 2], ["env=prod", 5], ["host=a", 4], ["host=b", 3]],
    )
    const input = { selector: noFilter, main, ownValues: {}, expanded: {} }
    expect(buildLabelRows({ ...input, sort: "alphabetic" }).map((r) => r.name)).toEqual(["env", "host", "zone"])
    expect(buildLabelRows({ ...input, sort: "cardinality" }).map((r) => r.name)).toEqual(["zone", "host", "env"])
  })

  it("sorts by value count, then name, by cardinality", () => {
    const main = makeStats(
      [["b", 1], ["a", 1], ["c", 3]],
      [["b=1", 1], ["a=1", 1], ["c=1", 1], ["c=2", 1], ["c=3", 1]],
    )
    const rows = buildLabelRows({ selector: noFilter, main, ownValues: {}, expanded: {}, sort: "cardinality" })
    expect(rows.map((r) => r.name)).toEqual(["c", "a", "b"])
  })

  it("selects only the values every matcher of the label selects", () => {
    const rows = buildLabelRows({
      selector: {
        metric: "http",
        matchers: [
          { label: "env", op: "=~", value: "p.*" },
          { label: "env", op: "!=", value: "prod" },
          { label: "host", op: "=", value: "a" },
        ],
      },
      main: makeStats([["env", 5], ["host", 5]], [["host=a", 5]]),
      ownValues: { env: [stat("prod", 3), stat("preprod", 2), stat("dev", 1)] },
      expanded: {},
      sort: "alphabetic",
    })
    expect([...rows.find((r) => r.name === "env")!.selected]).toEqual(["preprod"])
    expect(rows.find((r) => r.name === "env")!.matchers).toHaveLength(2)
    expect([...rows.find((r) => r.name === "host")!.selected]).toEqual(["a"])
  })

  it("selects nothing for a label without matchers", () => {
    const rows = buildLabelRows({
      selector: noFilter,
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: {},
      expanded: {},
      sort: "cardinality",
    })
    expect(rows[0].matchers).toEqual([])
    expect(rows[0].selected.size).toBe(0)
  })

  it("selected stays empty for an invalid regex matcher", () => {
    const rows = buildLabelRows({
      selector: { metric: "http", matchers: [{ label: "env", op: "=~", value: "(" }] },
      main: makeStats([["env", 5]], [["env=prod", 5]]),
      ownValues: {},
      expanded: {},
      sort: "cardinality",
    })
    expect(rows[0].selected.size).toBe(0)
  })
})
