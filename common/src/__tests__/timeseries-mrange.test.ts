import { describe, it } from "node:test"
import assert from "node:assert"
import {
  DEFAULT_MRANGE_ADVANCED,
  MRANGE,
  MRANGE_REDUCERS,
  buildMrangeArgs,
  parseSampleValue,
  toSample,
  validateAlign,
  validateBucket,
  validateCondition,
  validateCount,
  validateValueRange,
  conditionRule,
  parseBucket,
  parseMrangeReply,
  resolveRange,
  validateMrangeCommand,
  type MrangeCommand
} from "../timeseries-mrange"

const T = 1_791_345_510_651
const WINDOW = { from: "1000", to: "2000" }

const command = (changes: Partial<MrangeCommand> = {}): MrangeCommand => ({
  filters: ["__name__=cpu"],
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
  ...changes,
})

const advanced = (changes: Partial<MrangeCommand["advanced"]>) => ({ ...DEFAULT_MRANGE_ADVANCED, ...changes })

describe("resolveRange", () => {
  it("turns a relative range into milliseconds ending now", () => {
    assert.deepStrictEqual(resolveRange({ kind: "relative", durationMs: 3_600_000 }, T + 0.7), {
      from: String(T - 3_600_000),
      to: String(T),
      domain: [T - 3_600_000, T],
    })
  })

  it("passes an absolute range through", () => {
    assert.deepStrictEqual(resolveRange({ kind: "absolute", start: 1000, end: 2000 }, T), {
      from: "1000",
      to: "2000",
      domain: [1000, 2000],
    })
  })

  it("asks for every sample and leaves the axis to the data for all", () => {
    assert.deepStrictEqual(resolveRange({ kind: "all" }, T), { from: "-", to: "+", domain: null })
  })
})

describe("parseBucket", () => {
  it("reads durations and plain milliseconds", () => {
    assert.strictEqual(parseBucket("1m"), 60_000)
    assert.strictEqual(parseBucket(" 1h30m "), 5_400_000)
    assert.strictEqual(parseBucket("60000"), 60_000)
    assert.strictEqual(parseBucket("soon"), null)
    assert.strictEqual(parseBucket(""), null)
  })
})

describe("conditionRule", () => {
  it("says which aggregators need, accept, or refuse a condition", () => {
    assert.deepStrictEqual(["countif", "share", "count", "sum", "avg", "rate"].map(conditionRule), [
      "required", "required", "optional", "optional", "none", "none",
    ])
  })
})

describe("buildMrangeArgs", () => {
  it("builds the minimal query: window, WITHLABELS, FILTER", () => {
    assert.deepStrictEqual(buildMrangeArgs(command(), WINDOW, { cluster: false }), [
      "TS.MRANGE", "1000", "2000", "WITHLABELS", "FILTER", "__name__=cpu",
    ])
  })

  it("sends each selector as its own FILTER argument", () => {
    const args = buildMrangeArgs(command({ filters: ["region=us", "{env=\"prod\"}"] }), WINDOW, { cluster: false })
    assert.deepStrictEqual(args.slice(-3), ["FILTER", "region=us", "{env=\"prod\"}"])
  })

  it("puts every option in the documented order", () => {
    const args = buildMrangeArgs(command({
      aggregation: { aggregator: "countif", condition: { op: ">", value: " 5 " }, bucket: "1m" },
      empty: true,
      groupBy: { label: "host", reducer: "sum", condition: { op: "<=", value: "2" } },
      advanced: advanced({
        filterByValue: { min: "0", max: " 10" },
        count: "50",
        latest: true,
        align: "start",
        bucketTimestamp: "mid",
        hashtag: "a, b",
      }),
    }), WINDOW, { cluster: true })
    assert.deepStrictEqual(args, [
      "TS.MRANGE", "1000", "2000",
      "LATEST",
      "FILTER_BY_VALUE", "0", "10",
      "WITHLABELS",
      "COUNT", "50",
      "HASHTAG", "a,b",
      "ALIGN", "start", "AGGREGATION", "countif>5", "60000", "BUCKETTIMESTAMP", "mid", "EMPTY",
      "FILTER", "__name__=cpu",
      "GROUPBY", "host", "REDUCE", "sum<=2",
    ])
  })

  it("drops aggregation-only options without an aggregation", () => {
    const args = buildMrangeArgs(command({ empty: true, advanced: advanced({ align: "start", bucketTimestamp: "end" }) }), WINDOW, {
      cluster: false,
    })
    assert.deepStrictEqual(args, ["TS.MRANGE", "1000", "2000", "WITHLABELS", "FILTER", "__name__=cpu"])
  })

  it("sends EXCLUDEEMPTY only without GROUPBY", () => {
    const exclude = advanced({ excludeEmpty: true })
    assert.deepStrictEqual(buildMrangeArgs(command({ advanced: exclude }), WINDOW, { cluster: false }).slice(-1), ["EXCLUDEEMPTY"])
    const grouped = buildMrangeArgs(command({ advanced: exclude, groupBy: { label: "job", reducer: "max", condition: null } }), WINDOW, {
      cluster: false,
    })
    assert.deepStrictEqual(grouped.slice(-4), ["GROUPBY", "job", "REDUCE", "max"])
  })

  it("sends HASHTAG only to a cluster", () => {
    const args = buildMrangeArgs(command({ advanced: advanced({ hashtag: "t1" }) }), WINDOW, { cluster: false })
    assert.ok(!args.includes("HASHTAG"))
  })

  it("refuses an invalid bucket rather than sending it", () => {
    assert.throws(
      () => buildMrangeArgs(command({ aggregation: { aggregator: "avg", condition: null, bucket: "x" } }), WINDOW, { cluster: false }),
      /Invalid bucket/,
    )
  })
})

describe("validateMrangeCommand", () => {
  const relative = { kind: "relative", durationMs: 3_600_000 } as const

  it("accepts a complete query", () => {
    assert.deepStrictEqual(validateMrangeCommand(command({
      aggregation: { aggregator: "avg", condition: null, bucket: "1m" },
      groupBy: { label: "host", reducer: "sum", condition: null },
      advanced: advanced({ filterByValue: { min: "1", max: "2" }, count: "3", align: "end" }),
    }), relative), {})
  })

  it("needs a selector", () => {
    assert.deepStrictEqual(validateMrangeCommand(command({ filters: [] }), relative), { filter: "Add at least one selector" })
  })

  it("needs a positive bucket", () => {
    for (const bucket of ["", "0", "soon"]) {
      const errors = validateMrangeCommand(command({ aggregation: { aggregator: "avg", condition: null, bucket } }), relative)
      assert.match(errors.bucket ?? "", /bucket/)
    }
  })

  it("requires, allows, or forbids a condition by aggregator", () => {
    const check = (aggregator: "countif" | "count" | "avg", condition: { op: ">"; value: string } | null) =>
      validateMrangeCommand(command({ aggregation: { aggregator, condition, bucket: "1m" } }), relative).aggregationCondition
    assert.strictEqual(check("countif", null), "countif needs a condition, e.g. countif>5")
    assert.strictEqual(check("count", null), undefined)
    assert.strictEqual(check("count", { op: ">", value: "2" }), undefined)
    assert.strictEqual(check("avg", { op: ">", value: "2" }), "avg takes no condition")
    assert.strictEqual(check("countif", { op: ">", value: "x" }), "The condition needs a number")
  })

  it("checks the group by label and reducer condition", () => {
    const errors = validateMrangeCommand(command({ groupBy: { label: " ", reducer: "share", condition: null } }), relative)
    assert.deepStrictEqual(errors, { groupByLabel: "Enter a label to group by", reducerCondition: "share needs a condition, e.g. share>5" })
  })

  it("checks the advanced fields", () => {
    const errors = validateMrangeCommand(command({
      aggregation: { aggregator: "avg", condition: null, bucket: "1m" },
      advanced: advanced({
        filterByValue: { min: "5", max: "1" },
        count: "0",
        align: "later",
      }),
    }), relative)
    assert.deepStrictEqual(Object.keys(errors).sort(), ["align", "count", "filterByValue"])
  })

  it("ignores align without an aggregation, as the command leaves it out", () => {
    assert.deepStrictEqual(validateMrangeCommand(command({ advanced: advanced({ align: "start" }) }), { kind: "all" }), {})
    assert.deepStrictEqual(validateMrangeCommand(command({ advanced: advanced({ align: "foo" }) }), relative), {})
  })

  it("rejects align start or end with all data, which has no fixed ends", () => {
    const avg = { aggregator: "avg" as const, condition: null, bucket: "1m" }
    const errors = validateMrangeCommand(command({ aggregation: avg, advanced: advanced({ align: "start" }) }), { kind: "all" })
    assert.match(errors.align ?? "", /fixed start time/)
    assert.deepStrictEqual(validateMrangeCommand(command({ aggregation: avg, advanced: advanced({ align: "1h" }) }), { kind: "all" }), {})
  })
})

describe("parseMrangeReply", () => {
  it("reads Glide's RESP3 records, skipping the aggregators metadata", () => {
    const reply = [{
      key: "k8s:go_goroutines:ts:10055",
      value: [
        [{ key: "__name__", value: "go_goroutines" }, { key: "instance", value: "10.122.29.128:8080" }],
        [{ key: "aggregators", value: ["avg"] }],
        [[T, 110], [T + 15_000, 100.25]],
      ],
    }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{
      name: "k8s:go_goroutines:ts:10055",
      labels: { __name__: "go_goroutines", instance: "10.122.29.128:8080" },
      samples: [[T, 110], [T + 15_000, 100.25]],
    }])
  })

  it("reads GROUPBY groups, skipping reducers and sources", () => {
    const reply = [{
      key: "job=aws-node",
      value: [
        [{ key: "job", value: "aws-node" }],
        [{ key: "reducers", value: ["sum"] }],
        [{ key: "sources", value: ["k8s:a", "k8s:b"] }],
        [[T, 27]],
      ],
    }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "job=aws-node", labels: { job: "aws-node" }, samples: [[T, 27]] }])
  })

  it("reads RESP2 arrays with string values", () => {
    const reply = [["temperature:1", [["sensor", "1"]], [[T, "23.5"], [T + 1, "nan"], [T + 2, "+inf"]]]]
    assert.deepStrictEqual(parseMrangeReply(reply), [{
      name: "temperature:1",
      labels: { sensor: "1" },
      samples: [[T, 23.5], [T + 1, null], [T + 2, null]],
    }])
  })

  it("reads a RESP3 map", () => {
    const reply = new Map([["a", [{ host: "h1" }, [[1, 2]]]]])
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "a", labels: { host: "h1" }, samples: [[1, 2]] }])
  })

  it("keeps series without samples and returns nothing for an empty reply", () => {
    const reply = [{ key: "a", value: [[], [{ key: "aggregators", value: [] }], []] }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "a", labels: {}, samples: [] }])
    assert.deepStrictEqual(parseMrangeReply([]), [])
    assert.deepStrictEqual(parseMrangeReply(null), [])
  })
})

describe("aggregator lists", () => {
  it("lists increase and irate as aggregators but not reducers", () => {
    assert.ok(MRANGE.AGGREGATORS.includes("increase"))
    assert.ok(MRANGE.AGGREGATORS.includes("irate"))
    assert.ok(!MRANGE_REDUCERS.includes("increase"))
    assert.ok(!MRANGE_REDUCERS.includes("irate"))
    assert.ok(!MRANGE_REDUCERS.includes("rate"))
  })
})

describe("field validators", () => {
  it("exports the field validators", () => {
    assert.strictEqual(validateBucket("0"), "Enter a bucket such as 1m, 30s, or 60000")
    assert.strictEqual(validateBucket("1m"), null)
    assert.strictEqual(validateCount("-1"), "Enter a whole number above 0")
    assert.strictEqual(validateCount(""), null)
    assert.match(validateAlign("start", true, { kind: "all" }) ?? "", /All data/)
    assert.strictEqual(validateAlign("start", false, { kind: "all" }), null)
    assert.strictEqual(validateValueRange({ min: "5", max: "1" }), "Enter numbers with min ≤ max")
    assert.strictEqual(validateValueRange(null), null)
    assert.strictEqual(validateCondition("avg", { op: ">", value: "1" }), "avg takes no condition")
  })

  it("parses a sample row", () => {
    assert.deepStrictEqual(toSample([1, "nan"]), [1, null])
    assert.strictEqual(toSample(["x", 1]), null)
  })

  it("parses RESP2 value strings", () => {
    assert.strictEqual(parseSampleValue("+Inf"), Infinity)
    assert.strictEqual(parseSampleValue("-inf"), -Infinity)
    assert.ok(Number.isNaN(parseSampleValue("NaN")))
    assert.strictEqual(parseSampleValue("42"), 42)
  })
})
