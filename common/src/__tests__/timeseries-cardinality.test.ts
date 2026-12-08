import { describe, it } from "node:test"
import assert from "node:assert"
import {
  CARDINALITY,
  DEFAULT_CARDINALITY_QUERY,
  addMatcher,
  buildLabelStatsArgs,
  cardinalitySections,
  clampCardinalityTopN,
  drillDownCardinality,
  isPairInSelector,
  parseLabelStats
} from "../timeseries-cardinality"

const query = (overrides: Partial<typeof DEFAULT_CARDINALITY_QUERY> = {}) => ({
  ...DEFAULT_CARDINALITY_QUERY,
  ...overrides,
})

describe("buildLabelStatsArgs", () => {
  it("sends only LIMIT for the default query", () => {
    assert.deepStrictEqual(buildLabelStatsArgs(query()), ["TS.LABELSTATS", "LIMIT", "10"])
  })

  it("puts FILTER last because it consumes the remaining arguments", () => {
    assert.deepStrictEqual(
      buildLabelStatsArgs(query({ match: "{job=\"api\"}", focusLabel: "instance", topN: 5 })),
      ["TS.LABELSTATS", "LABEL", "instance", "LIMIT", "5", "FILTER", "{job=\"api\"}"],
    )
  })

  it("clamps LIMIT into the accepted range", () => {
    assert.deepStrictEqual(buildLabelStatsArgs(query({ topN: 0 })).slice(1), ["LIMIT", "1"])
    assert.deepStrictEqual(buildLabelStatsArgs(query({ topN: 50000 })).slice(1), ["LIMIT", String(CARDINALITY.MAX_TOP_N)])
  })

  it("asks for the totals alone, without LABEL or LIMIT, which TOTALS refuses", () => {
    assert.deepStrictEqual(buildLabelStatsArgs(query({ totals: true, focusLabel: "instance" })), ["TS.LABELSTATS", "TOTALS"])
    assert.deepStrictEqual(
      buildLabelStatsArgs(query({ totals: true, match: "{job=\"api\"}" })),
      ["TS.LABELSTATS", "TOTALS", "FILTER", "{job=\"api\"}"],
    )
  })
})

describe("clampCardinalityTopN", () => {
  it("falls back to the default for non-numbers", () => {
    assert.strictEqual(clampCardinalityTopN(Number.NaN), CARDINALITY.DEFAULT_TOP_N)
  })

  it("truncates fractions", () => {
    assert.strictEqual(clampCardinalityTopN(7.9), 7)
  })
})

describe("parseLabelStats", () => {
  it("parses a flat RESP2 reply and sorts each list by count", () => {
    const stats = parseLabelStats([
      "totalSeries", 54,
      "totalLabels", 14,
      "totalLabelValuePairs", 51,
      "seriesCountByMetricName", ["http_requests_total", 10, "http_request_duration_seconds_bucket", 12],
      "labelValueCountByLabelName", ["instance", 31, "__name__", 54],
      "seriesCountByLabelValuePair", ["env=dev", 30, "source=sonda", 52],
    ])

    assert.strictEqual(stats.totalSeries, 54)
    assert.strictEqual(stats.totalLabels, 14)
    assert.strictEqual(stats.totalLabelValuePairs, 51)
    assert.deepStrictEqual(stats.seriesCountByMetricName, [
      { name: "http_request_duration_seconds_bucket", count: 12 },
      { name: "http_requests_total", count: 10 },
    ])
    assert.deepStrictEqual(stats.seriesCountByLabelName.map((s) => s.name), ["__name__", "instance"])
    assert.deepStrictEqual(stats.seriesCountByLabelValuePair.map((s) => s.name), ["source=sonda", "env=dev"])
    assert.strictEqual(stats.seriesCountByFocusLabelValue, undefined)
  })

  it("parses a RESP3 reply surfaced as Glide records", () => {
    const stats = parseLabelStats([
      { key: "totalSeries", value: 3 },
      { key: "totalLabels", value: 2 },
      { key: "totalLabelValuePairs", value: 4 },
      { key: "seriesCountByMetricName", value: [{ key: "cpu", value: 3 }] },
      { key: "labelValueCountByLabelName", value: [{ key: "host", value: 3 }] },
      { key: "seriesCountByFocusLabelValue", value: [{ key: "a", value: 1 }, { key: "b", value: 2 }] },
      { key: "seriesCountByLabelValuePair", value: [] },
    ])

    assert.deepStrictEqual(stats.seriesCountByMetricName, [{ name: "cpu", count: 3 }])
    assert.deepStrictEqual(stats.seriesCountByLabelName, [{ name: "host", count: 3 }])
    assert.deepStrictEqual(stats.seriesCountByFocusLabelValue, [{ name: "b", count: 2 }, { name: "a", count: 1 }])
    assert.deepStrictEqual(stats.seriesCountByLabelValuePair, [])
  })

  it("parses a TOTALS reply and whether its pair count is an estimate", () => {
    const resp3 = parseLabelStats([
      { key: "totalSeries", value: 10 },
      { key: "totalLabels", value: 3 },
      { key: "totalLabelValuePairs", value: 12 },
      { key: "approximate", value: true },
    ])
    assert.strictEqual(resp3.totalLabelValuePairs, 12)
    assert.strictEqual(resp3.approximate, true)
    assert.strictEqual(resp3.labelTotalsWithheld, false)

    const resp2 = parseLabelStats(["totalSeries", 10, "totalLabels", 3, "totalLabelValuePairs", 12, "approximate", 0])
    assert.strictEqual(resp2.approximate, false)
  })

  it("marks label totals withheld when TOTALS sends the series count alone", () => {
    const stats = parseLabelStats([{ key: "totalSeries", value: 10 }, { key: "approximate", value: false }])
    assert.strictEqual(stats.totalSeries, 10)
    assert.strictEqual(stats.labelTotalsWithheld, true)
  })

  it("leaves the TOTALS fields out of a full report", () => {
    const stats = parseLabelStats(["totalSeries", 1, "totalLabels", 1, "totalLabelValuePairs", 1])
    assert.strictEqual(stats.approximate, undefined)
    assert.strictEqual(stats.labelTotalsWithheld, undefined)
  })

  it("parses RESP3 lists of single-entry maps as Glide returns them", () => {
    const stats = parseLabelStats([
      { key: "totalSeries", value: 54 },
      { key: "seriesCountByMetricName", value: [[{ key: "node_memory_used_bytes", value: 10 }], [{ key: "http_bucket", value: 12 }]] },
      { key: "labelValueCountByLabelName", value: [[{ key: "__name__", value: 54 }], [{ key: "source", value: 52 }]] },
      { key: "seriesCountByLabelValuePair", value: [[{ key: "source=sonda", value: 52 }]] },
    ])

    assert.deepStrictEqual(stats.seriesCountByMetricName, [
      { name: "http_bucket", count: 12 },
      { name: "node_memory_used_bytes", count: 10 },
    ])
    assert.deepStrictEqual(stats.seriesCountByLabelName.map((s) => s.name), ["__name__", "source"])
    assert.deepStrictEqual(stats.seriesCountByLabelValuePair, [{ name: "source=sonda", count: 52 }])
  })

  it("parses RESP2 lists of [name, count] pairs", () => {
    const stats = parseLabelStats({ seriesCountByMetricName: [["a", 1], ["b", 2]] })
    assert.deepStrictEqual(stats.seriesCountByMetricName.map((s) => s.name), ["b", "a"])
  })

  it("keeps an empty focus list distinct from an absent one", () => {
    const stats = parseLabelStats({ totalSeries: 0, seriesCountByFocusLabelValue: [] })
    assert.deepStrictEqual(stats.seriesCountByFocusLabelValue, [])
  })

  it("breaks count ties by name so the order is stable", () => {
    const stats = parseLabelStats({ seriesCountByMetricName: ["b", 1, "a", 1] })
    assert.deepStrictEqual(stats.seriesCountByMetricName.map((s) => s.name), ["a", "b"])
  })

  it("orders numeric names naturally on ties", () => {
    const stats = parseLabelStats({ seriesCountByFocusLabelValue: ["10", 1, "5", 1, "0.5", 1] })
    assert.deepStrictEqual(stats.seriesCountByFocusLabelValue?.map((s) => s.name), ["0.5", "5", "10"])
  })
})

describe("cardinalitySections", () => {
  it("shows the overview tables without a filter", () => {
    assert.deepStrictEqual(cardinalitySections(query()), [
      "seriesCountByMetricName", "seriesCountByLabelName", "seriesCountByLabelValuePair",
    ])
  })

  it("shows a metric's labels when the selector names a metric", () => {
    assert.deepStrictEqual(cardinalitySections(query({ match: "{__name__=\"cpu\"}" })), [
      "seriesCountByLabelName", "seriesCountByLabelValuePair",
    ])
  })

  it("shows metrics and labels for other selectors", () => {
    assert.deepStrictEqual(cardinalitySections(query({ match: "{env=\"dev\"}" })), [
      "seriesCountByMetricName", "seriesCountByLabelName",
    ])
  })

  it("shows focus label values whenever a focus label is set", () => {
    assert.deepStrictEqual(cardinalitySections(query({ match: "{__name__=\"cpu\"}", focusLabel: "host" })), [
      "seriesCountByMetricName", "seriesCountByFocusLabelValue",
    ])
  })
})

describe("addMatcher", () => {
  it("wraps a matcher when there is no selector", () => {
    assert.strictEqual(addMatcher("", "a=\"1\""), "{a=\"1\"}")
  })

  it("appends to an existing selector", () => {
    assert.strictEqual(addMatcher("{a=\"1\"}", "b=\"2\""), "{a=\"1\", b=\"2\"}")
    assert.strictEqual(addMatcher("cpu{}", "b=\"2\""), "cpu{b=\"2\"}")
  })

  it("adds braces to a bare metric name", () => {
    assert.strictEqual(addMatcher("cpu", "b=\"2\""), "cpu{b=\"2\"}")
  })
})

describe("drillDownCardinality", () => {
  it("filters by metric name", () => {
    assert.deepStrictEqual(
      drillDownCardinality("seriesCountByMetricName", "cpu", query({ topN: 5 })),
      query({ match: "{__name__=\"cpu\"}", topN: 5 }),
    )
  })

  it("focuses a label and keeps the existing selector", () => {
    assert.deepStrictEqual(
      drillDownCardinality("seriesCountByLabelName", "host", query({ match: "{__name__=\"cpu\"}" })),
      query({ match: "{__name__=\"cpu\", host=~\".+\"}", focusLabel: "host" }),
    )
  })

  it("splits label=value pairs on the first equals sign", () => {
    assert.deepStrictEqual(
      drillDownCardinality("seriesCountByLabelValuePair", "query=a=b", query()),
      query({ match: "{query=\"a=b\"}" }),
    )
  })

  it("replaces the focus label's any-value matcher with the chosen value", () => {
    assert.deepStrictEqual(
      drillDownCardinality("seriesCountByFocusLabelValue", "node-1", query({ match: "{host=~\".+\"}", focusLabel: "host" })),
      query({ match: "{host=\"node-1\"}" }),
    )
  })

  it("escapes quotes in values", () => {
    assert.strictEqual(
      drillDownCardinality("seriesCountByMetricName", "a\"b", query()).match,
      "{__name__=\"a\\\"b\"}",
    )
  })
})

describe("isPairInSelector", () => {
  it("detects pairs pinned by the selector", () => {
    assert.strictEqual(isPairInSelector("__name__=cpu", "{__name__=\"cpu\"}"), true)
    assert.strictEqual(isPairInSelector("host=a", "{__name__=\"cpu\"}"), false)
  })
})
