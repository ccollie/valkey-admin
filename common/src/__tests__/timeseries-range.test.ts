import { describe, it } from "node:test"
import assert from "node:assert"
import {
  DEFAULT_RANGE_ADVANCED,
  RANGE,
  buildRangeArgs,
  buildSeriesPickerArgs,
  parseRangeReply,
  parseSeriesPickerReply,
  splitTimestamps,
  validateRangeCommand,
  type RangeAdvanced,
  type RangeCommand
} from "../timeseries-range"
import { VALKEY } from "../constants"

const WINDOW = { from: "1000", to: "2000" }
const HOUR: { kind: "relative"; durationMs: number } = { kind: "relative", durationMs: 3_600_000 }

const cmd = (changes: Partial<RangeCommand> = {}): RangeCommand => ({
  key: "cpu:1",
  aggregation: null,
  empty: false,
  advanced: DEFAULT_RANGE_ADVANCED,
  ...changes,
})
const advanced = (changes: Partial<RangeAdvanced>): RangeAdvanced => ({ ...DEFAULT_RANGE_ADVANCED, ...changes })
const CAP = String(RANGE.MAX_SAMPLES_PER_QUERY + 1)

describe("RANGE constants", () => {
  it("pins the limits from the spec", () => {
    assert.strictEqual(RANGE.MAX_SAMPLES_PER_QUERY, 100_000)
    assert.strictEqual(RANGE.KEY_SUGGESTIONS, 50)
    assert.strictEqual(RANGE.KEY_SCAN_LIMIT, 20_000)
    assert.strictEqual(RANGE.MAX_FILTER_BY_TS, 128)
    assert.strictEqual(RANGE.SERIES_PICKER_LIMIT, 1000)
  })

  it("names the websocket actions", () => {
    assert.strictEqual(VALKEY.RANGE.queryRequested, "range/queryRequested")
    assert.strictEqual(VALKEY.RANGE.keysFulfilled, "range/keysFulfilled")
    assert.strictEqual(VALKEY.RANGE.seriesRequested, "range/seriesRequested")
    assert.strictEqual(VALKEY.RANGE.seriesFulfilled, "range/seriesFulfilled")
    assert.strictEqual(VALKEY.RANGE.seriesFailed, "range/seriesFailed")
  })
})

describe("buildRangeArgs", () => {
  it("builds the minimal command with the sample cap", () => {
    assert.deepStrictEqual(buildRangeArgs(cmd(), WINDOW), ["TS.RANGE", "cpu:1", "1000", "2000", "COUNT", CAP])
  })

  it("keeps a key with spaces verbatim", () => {
    assert.strictEqual(buildRangeArgs(cmd({ key: " my key " }), WINDOW)[1], " my key ")
  })

  it("sends the user's COUNT when below the cap and the cap otherwise", () => {
    assert.deepStrictEqual(buildRangeArgs(cmd({ advanced: advanced({ count: "10" }) }), WINDOW).slice(-2), ["COUNT", "10"])
    assert.deepStrictEqual(buildRangeArgs(cmd({ advanced: advanced({ count: "500000" }) }), WINDOW).slice(-2), ["COUNT", CAP])
  })

  it("omits the cap when cap is false", () => {
    assert.deepStrictEqual(buildRangeArgs(cmd(), WINDOW, { cap: false }), ["TS.RANGE", "cpu:1", "1000", "2000"])
    assert.deepStrictEqual(buildRangeArgs(cmd({ advanced: advanced({ count: "10" }) }), WINDOW, { cap: false }).slice(-2), ["COUNT", "10"])
  })

  it("orders every option as documented", () => {
    const command = cmd({
      aggregation: { aggregator: "countif", condition: { op: ">", value: "5" }, bucket: "1m" },
      empty: true,
      advanced: {
        latest: true,
        filterByTs: "1, 2 3",
        filterByValue: { min: "0", max: "10" },
        count: "5",
        align: "start",
        bucketTimestamp: "mid",
      },
    })
    assert.deepStrictEqual(buildRangeArgs(command, WINDOW), [
      "TS.RANGE", "cpu:1", "1000", "2000",
      "LATEST",
      "FILTER_BY_TS", "1", "2", "3",
      "FILTER_BY_VALUE", "0", "10",
      "COUNT", "5",
      "ALIGN", "start",
      "AGGREGATION", "countif>5", "60000",
      "BUCKETTIMESTAMP", "mid",
      "EMPTY",
    ])
  })

  it("drops ALIGN, BUCKETTIMESTAMP and EMPTY without aggregation", () => {
    const args = buildRangeArgs(cmd({ empty: true, advanced: advanced({ align: "start", bucketTimestamp: "end" }) }), WINDOW)
    assert.deepStrictEqual(args, ["TS.RANGE", "cpu:1", "1000", "2000", "COUNT", CAP])
  })
})

describe("splitTimestamps", () => {
  it("splits on commas and whitespace", () => {
    assert.deepStrictEqual(splitTimestamps(" 1,2  3,\n4 "), ["1", "2", "3", "4"])
    assert.deepStrictEqual(splitTimestamps(""), [])
  })
})

describe("validateRangeCommand", () => {
  it("requires a non-blank key", () => {
    assert.deepStrictEqual(validateRangeCommand(cmd({ key: "" }), HOUR), { key: "Enter a key" })
    assert.deepStrictEqual(validateRangeCommand(cmd({ key: "  " }), HOUR), { key: "Enter a key" })
  })

  it("limits FILTER_BY_TS to 128 integers", () => {
    const message = "Enter up to 128 timestamps in ms"
    assert.strictEqual(validateRangeCommand(cmd({ advanced: advanced({ filterByTs: "1,x" }) }), HOUR).filterByTs, message)
    const many = Array.from({ length: 129 }, (_, i) => String(i)).join(",")
    assert.strictEqual(validateRangeCommand(cmd({ advanced: advanced({ filterByTs: many }) }), HOUR).filterByTs, message)
    assert.strictEqual(validateRangeCommand(cmd({ advanced: advanced({ filterByTs: "1 2" }) }), HOUR).filterByTs, undefined)
  })

  it("shares MRANGE's bucket, condition, value, count and align rules", () => {
    const errors = validateRangeCommand(cmd({
      aggregation: { aggregator: "countif", condition: null, bucket: "0" },
      advanced: advanced({ filterByValue: { min: "2", max: "1" }, count: "0", align: "start" }),
    }), { kind: "all" })
    assert.deepStrictEqual(Object.keys(errors).sort(), ["aggregationCondition", "align", "bucket", "count", "filterByValue"])
    assert.match(errors.aggregationCondition ?? "", /countif needs a condition/)
  })

  it("accepts a fully valid command", () => {
    const command = cmd({
      aggregation: { aggregator: "avg", condition: null, bucket: "5m" },
      advanced: advanced({ filterByTs: "1,2", filterByValue: { min: "0", max: "1" }, count: "3", align: "end" }),
    })
    assert.deepStrictEqual(validateRangeCommand(command, HOUR), {})
  })
})

describe("parseRangeReply", () => {
  it("parses RESP2 strings, RESP3 numbers, nan and inf", () => {
    assert.deepStrictEqual(
      parseRangeReply([[1, "1.5"], [2, 3], [3, "nan"], [4, "inf"], ["x", 1], [5]]),
      [[1, 1.5], [2, 3], [3, null], [4, null]],
    )
  })

  it("returns no samples for a non-array reply", () => {
    assert.deepStrictEqual(parseRangeReply(null), [])
    assert.deepStrictEqual(parseRangeReply({}), [])
  })
})

describe("buildSeriesPickerArgs", () => {
  it("sends the trimmed selector as one FILTER argument", () => {
    assert.deepStrictEqual(
      buildSeriesPickerArgs("  go_threads{pod=\"a\"} "),
      ["TS.MGET", "WITHLABELS", "FILTER", "go_threads{pod=\"a\"}"],
    )
  })
})

describe("parseSeriesPickerReply", () => {
  const rows = [
    { key: "k:9", labels: { __name__: "cpu", pod: "a" } },
    { key: "k:10", labels: { __name__: "cpu", pod: "b" } },
  ]

  it("parses RESP2 rows and sorts keys in natural order", () => {
    const reply = [
      ["k:10", [["__name__", "cpu"], ["pod", "b"]], [1, "2"]],
      ["k:9", [["__name__", "cpu"], ["pod", "a"]], []],
    ]
    assert.deepStrictEqual(parseSeriesPickerReply(reply), rows)
  })

  it("parses a RESP3 map", () => {
    const reply = { "k:10": [{ __name__: "cpu", pod: "b" }, [1, 2]], "k:9": [{ __name__: "cpu", pod: "a" }, []] }
    assert.deepStrictEqual(parseSeriesPickerReply(reply), rows)
  })

  it("parses Glide map records", () => {
    const reply = [{ key: "k:10", value: [[{ key: "__name__", value: "cpu" }, { key: "pod", value: "b" }], [1, 2]] }]
    assert.deepStrictEqual(parseSeriesPickerReply(reply), [rows[1]])
  })

  it("sorts a large reply quickly, so a broad selector does not stall the server", () => {
    const reply = Array.from({ length: 100_000 }, (_, i) => [`k8s:go_threads:ts:${(i * 7919) % 100_000}`, [], []])
    const started = performance.now()
    const parsed = parseSeriesPickerReply(reply)
    const elapsed = performance.now() - started
    assert.strictEqual(parsed[0].key, "k8s:go_threads:ts:0")
    assert.strictEqual(parsed[99_999].key, "k8s:go_threads:ts:99999")
    assert.ok(elapsed < 1500, `took ${Math.round(elapsed)} ms`)
  })

  it("returns no rows for an empty reply", () => {
    assert.deepStrictEqual(parseSeriesPickerReply([]), [])
    assert.deepStrictEqual(parseSeriesPickerReply({}), [])
    assert.deepStrictEqual(parseSeriesPickerReply(null), [])
  })
})
