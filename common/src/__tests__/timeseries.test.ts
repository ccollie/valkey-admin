import { describe, it } from "node:test"
import assert from "node:assert"
import {
  DEFAULT_TIMESERIES_VIEW,
  buildTimeSeriesAlterArgs,
  buildTimeSeriesCreateArgs,
  buildTimeSeriesQuery,
  formatTimeSeriesDuration,
  isDefaultTimeSeriesView,
  buildTimeSeriesRangeArgs,
  isTimeSeriesType,
  parseTimeSeriesInfo,
  parseTimeSeriesLabels,
  parseTimeSeriesSamples,
  toReplyEntries
} from "../timeseries"

describe("toReplyEntries", () => {
  it("reads Glide { key, value } records", () => {
    assert.deepStrictEqual(toReplyEntries([{ key: "a", value: 1 }, { key: "b", value: 2 }]), [["a", 1], ["b", 2]])
  })

  it("reads flat RESP2 arrays", () => {
    assert.deepStrictEqual(toReplyEntries(["a", 1, "b", 2]), [["a", 1], ["b", 2]])
  })

  it("reads plain objects", () => {
    assert.deepStrictEqual(toReplyEntries({ a: 1 }), [["a", 1]])
  })

  it("returns [] for null and undefined", () => {
    assert.deepStrictEqual(toReplyEntries(null), [])
    assert.deepStrictEqual(toReplyEntries(undefined), [])
  })
})

describe("parseTimeSeriesInfo", () => {
  it("parses a RESP3-style reply surfaced as Glide records", () => {
    const info = parseTimeSeriesInfo([
      { key: "totalSamples", value: 3 },
      { key: "memoryUsage", value: 4184 },
      { key: "firstTimestamp", value: 1000 },
      { key: "lastTimestamp", value: 3000 },
      { key: "retentionTime", value: 86400000 },
      { key: "chunkCount", value: 1 },
      { key: "chunkSize", value: 4096 },
      { key: "chunkType", value: "compressed" },
      { key: "encoding", value: "gorilla" },
      { key: "duplicatePolicy", value: null },
      { key: "labels", value: [{ key: "host", value: "a" }, { key: "region", value: "eu" }] },
      { key: "sourceKey", value: null },
      { key: "rules", value: [{ key: "cpu:1m", value: [60000, "AVG", 0] }] },
    ])

    assert.strictEqual(info.totalSamples, 3)
    assert.strictEqual(info.retentionTime, 86400000)
    assert.strictEqual(info.encoding, "gorilla")
    assert.strictEqual(info.duplicatePolicy, null)
    assert.strictEqual(info.sourceKey, null)
    assert.deepStrictEqual(info.labels, { host: "a", region: "eu" })
    assert.deepStrictEqual(info.rules, [{ destKey: "cpu:1m", bucketDuration: 60000, aggregator: "avg", alignTimestamp: 0 }])
  })

  it("parses a RESP2 flat reply with pair labels and tuple rules", () => {
    const info = parseTimeSeriesInfo([
      "totalSamples", 10,
      "duplicatePolicy", "last",
      "labels", [["host", "a"]],
      "sourceKey", "cpu:raw",
      "rules", [["cpu:1h", 3600000, "MAX", 0]],
    ])

    assert.strictEqual(info.totalSamples, 10)
    assert.strictEqual(info.encoding, null)
    assert.strictEqual(info.duplicatePolicy, "last")
    assert.strictEqual(info.sourceKey, "cpu:raw")
    assert.deepStrictEqual(info.labels, { host: "a" })
    assert.deepStrictEqual(info.rules, [{ destKey: "cpu:1h", bucketDuration: 3600000, aggregator: "max", alignTimestamp: 0 }])
  })

  it("defaults missing fields", () => {
    const info = parseTimeSeriesInfo(null)
    assert.strictEqual(info.totalSamples, 0)
    assert.deepStrictEqual(info.labels, {})
    assert.deepStrictEqual(info.rules, [])
  })
})

describe("parseTimeSeriesSamples", () => {
  it("coerces RESP2 string values to numbers", () => {
    assert.deepStrictEqual(parseTimeSeriesSamples([[1000, "1.5"], [2000, 2]]), [[1000, 1.5], [2000, 2]])
  })

  it("keeps only the first value of multi-aggregator rows", () => {
    assert.deepStrictEqual(parseTimeSeriesSamples([[1000, 1, 9, 3]]), [[1000, 1]])
  })

  it("returns [] for a non-array reply", () => {
    assert.deepStrictEqual(parseTimeSeriesSamples(null), [])
  })
})

describe("buildTimeSeriesRangeArgs", () => {
  it("uses series boundaries when from/to are omitted", () => {
    assert.deepStrictEqual(buildTimeSeriesRangeArgs("k", {}, 100), ["TS.RANGE", "k", "-", "+", "COUNT", "100"])
  })

  it("appends aggregation", () => {
    assert.deepStrictEqual(
      buildTimeSeriesRangeArgs("k", { from: 1, to: 2, aggregation: { type: "avg", bucketDuration: 60000 } }, 10),
      ["TS.RANGE", "k", "1", "2", "COUNT", "10", "AGGREGATION", "avg", "60000"],
    )
  })
})

describe("buildTimeSeriesAlterArgs", () => {
  it("returns null when nothing changes", () => {
    assert.strictEqual(buildTimeSeriesAlterArgs("k", {}), null)
  })

  it("passes LABELS with no pairs to clear labels", () => {
    assert.deepStrictEqual(buildTimeSeriesAlterArgs("k", { labels: {} }), ["TS.ALTER", "k", "LABELS"])
  })

  it("builds retention, policy and labels", () => {
    assert.deepStrictEqual(
      buildTimeSeriesAlterArgs("k", { retention: 0, duplicatePolicy: "LAST", labels: { a: "1" } }),
      ["TS.ALTER", "k", "RETENTION", "0", "DUPLICATE_POLICY", "LAST", "LABELS", "a", "1"],
    )
  })
})

describe("buildTimeSeriesCreateArgs", () => {
  it("leaves every option to the module's defaults when none is given", () => {
    assert.deepStrictEqual(buildTimeSeriesCreateArgs("k", {}), ["TS.CREATE", "k"])
  })

  it("builds retention, policy and labels, with LABELS last", () => {
    assert.deepStrictEqual(
      buildTimeSeriesCreateArgs("k", { labels: { a: "1", b: "2" }, duplicatePolicy: "SUM", retention: 3600000.9 }),
      ["TS.CREATE", "k", "RETENTION", "3600000", "DUPLICATE_POLICY", "SUM", "LABELS", "a", "1", "b", "2"],
    )
  })
})

describe("parseTimeSeriesLabels", () => {
  it("reads one name=value per line, skipping blank lines", () => {
    assert.deepStrictEqual(parseTimeSeriesLabels(" job = api \n\nregion=us=east\n"), {
      labels: { job: "api", region: "us=east" },
    })
  })

  it("names the first malformed line", () => {
    assert.deepStrictEqual(parseTimeSeriesLabels("job=api\nregion"), { error: "Line 2: expected name=value" })
    assert.deepStrictEqual(parseTimeSeriesLabels("=api"), { error: "Line 1: expected name=value" })
  })
})

describe("isTimeSeriesType", () => {
  it("matches TSDB-TYPE case-insensitively", () => {
    assert.strictEqual(isTimeSeriesType("TSDB-TYPE"), true)
    assert.strictEqual(isTimeSeriesType("tsdb-type"), true)
    assert.strictEqual(isTimeSeriesType("hash"), false)
    assert.strictEqual(isTimeSeriesType(undefined), false)
  })
})

describe("buildTimeSeriesQuery", () => {
  const elements = {
    info: parseTimeSeriesInfo({ firstTimestamp: 0, lastTimestamp: 10 * 86_400_000 }),
    samples: [[9 * 86_400_000, 1], [10 * 86_400_000, 2]] as [number, number][],
  }

  const now = 20 * 86_400_000

  it("starts the latest samples at the oldest fetched sample", () => {
    const query = buildTimeSeriesQuery({ range: { kind: "latest" }, aggregator: "avg", bucketDuration: 60_000 }, elements, now)
    assert.deepStrictEqual(query, { from: 9 * 86_400_000, aggregation: { type: "avg", bucketDuration: 60_000 } })
  })

  it("ends a relative range now, as the RANGE page does", () => {
    const query = buildTimeSeriesQuery(
      { range: { kind: "relative", durationMs: 86_400_000 }, aggregator: "raw", bucketDuration: "auto" }, elements, now,
    )
    assert.deepStrictEqual(query, { from: 19 * 86_400_000, to: now })
  })

  it("uses an absolute range's bounds and picks an auto bucket from its span", () => {
    const query = buildTimeSeriesQuery(
      { range: { kind: "absolute", start: 86_400_000, end: 2 * 86_400_000 }, aggregator: "min", bucketDuration: "auto" },
      elements,
      now,
    )
    // 1 day / 500 points = 172.8 s → next bucket is 5m
    assert.deepStrictEqual(query, { from: 86_400_000, to: 2 * 86_400_000, aggregation: { type: "min", bucketDuration: 300_000 } })
  })

  it("leaves all data unbounded and picks an auto bucket from the full span", () => {
    const query = buildTimeSeriesQuery({ range: { kind: "all" }, aggregator: "max", bucketDuration: "auto" }, elements, now)
    assert.strictEqual(query.from, undefined)
    assert.strictEqual(query.to, undefined)
    // 10 days / 500 points = 28.8 min → next bucket is 1h
    assert.deepStrictEqual(query.aggregation, { type: "max", bucketDuration: 3_600_000 })
  })
})

describe("formatTimeSeriesDuration", () => {
  it("formats compound durations", () => {
    assert.strictEqual(formatTimeSeriesDuration(90_061_000), "1d 1h 1m 1s")
    assert.strictEqual(formatTimeSeriesDuration(250), "250ms")
    assert.strictEqual(formatTimeSeriesDuration(0), "0")
  })
})

describe("isDefaultTimeSeriesView", () => {
  it("is true only for raw latest samples", () => {
    assert.strictEqual(isDefaultTimeSeriesView(DEFAULT_TIMESERIES_VIEW), true)
    assert.strictEqual(isDefaultTimeSeriesView({ ...DEFAULT_TIMESERIES_VIEW, aggregator: "avg" }), false)
    assert.strictEqual(isDefaultTimeSeriesView({ ...DEFAULT_TIMESERIES_VIEW, range: { kind: "all" } }), false)
  })
})
