import { describe, it } from "node:test"
import assert from "node:assert"
import {
  PROMQL,
  buildNameLookupArgs,
  buildPromqlQueryArgs,
  formatPrometheusDuration,
  formatSeries,
  parseNameLookupReply,
  parsePrometheusDuration,
  parsePromqlReply,
  parsePromqlValue,
  searchTerm,
  toPromqlValue
} from "../timeseries-promql"

const T = 1_786_072_988_000
const TIMEOUT = ["TIMEOUT", String(PROMQL.QUERY_TIMEOUT_MS)]

describe("buildPromqlQueryArgs", () => {
  it("omits TIME for an instant query evaluated now", () => {
    assert.deepStrictEqual(buildPromqlQueryArgs({ kind: "instant", expr: "up", time: null }), ["TS.QUERY", "up", ...TIMEOUT])
  })

  it("passes the evaluation time in milliseconds", () => {
    assert.deepStrictEqual(
      buildPromqlQueryArgs({ kind: "instant", expr: "up", time: T + 0.4 }),
      ["TS.QUERY", "up", "TIME", String(T), ...TIMEOUT],
    )
  })

  it("builds a range query with START, END, and STEP in milliseconds", () => {
    assert.deepStrictEqual(
      buildPromqlQueryArgs({ kind: "range", expr: "rate(x[5m])", start: T - 3_600_000, end: T, step: 15_000 }),
      ["TS.QUERYRANGE", "rate(x[5m])", "START", String(T - 3_600_000), "END", String(T), "STEP", "15000", ...TIMEOUT],
    )
  })

  it("rejects a non-positive step, a reversed range, and too many points", () => {
    assert.throws(() => buildPromqlQueryArgs({ kind: "range", expr: "up", start: 0, end: 1000, step: 0 }), /Step/)
    assert.throws(() => buildPromqlQueryArgs({ kind: "range", expr: "up", start: 2000, end: 1000, step: 1 }), /End time/)
    assert.throws(
      () => buildPromqlQueryArgs({ kind: "range", expr: "up", start: 0, end: PROMQL.MAX_POINTS_PER_SERIES * 1000, step: 1000 }),
      /maximum resolution/,
    )
  })
})

describe("buildNameLookupArgs", () => {
  it("looks up metric names and label names", () => {
    assert.deepStrictEqual(buildNameLookupArgs({ kind: "metricNames" }, 10), ["TS.METRICNAMES", "LIMIT", "10"])
    assert.deepStrictEqual(
      buildNameLookupArgs({ kind: "labelNames", metric: "up" }, 10),
      ["TS.LABELNAMES", "LIMIT", "10", "FILTER", "{__name__=\"up\"}"],
    )
  })

  it("uses TS.METRICNAMES for __name__ values and TS.LABELVALUES otherwise", () => {
    assert.deepStrictEqual(
      buildNameLookupArgs({ kind: "labelValues", label: "__name__" }, 10),
      ["TS.METRICNAMES", "LIMIT", "10"],
    )
    assert.deepStrictEqual(
      buildNameLookupArgs({ kind: "labelValues", label: "job", metric: "a\"b" }, 10),
      ["TS.LABELVALUES", "job", "LIMIT", "10", "FILTER", "{__name__=\"a\\\"b\"}"],
    )
  })

  it("searches for the typed text, best matches first, before LIMIT and FILTER", () => {
    const search = ["SEARCH", "cpu", "IGNORE_CASE", "SORTBY", "score", "DESC"]
    assert.deepStrictEqual(
      buildNameLookupArgs({ kind: "metricNames", search: "cpu" }, 10),
      ["TS.METRICNAMES", ...search, "LIMIT", "10"],
    )
    assert.deepStrictEqual(
      buildNameLookupArgs({ kind: "labelValues", label: "job", metric: "up", search: "cpu" }, 10),
      ["TS.LABELVALUES", "job", ...search, "LIMIT", "10", "FILTER", "{__name__=\"up\"}"],
    )
    assert.deepStrictEqual(buildNameLookupArgs({ kind: "labelNames", search: "" }, 10), ["TS.LABELNAMES", "LIMIT", "10"])
  })
})

describe("searchTerm", () => {
  it("leaves a name bare", () => {
    assert.strictEqual(searchTerm("node_cpu:rate.5m-x"), "node_cpu:rate.5m-x")
  })

  it("quotes operator words and text the expression would split, escaping quotes and backslashes", () => {
    assert.strictEqual(searchTerm("or"), "\"or\"")
    assert.strictEqual(searchTerm("Not"), "\"Not\"")
    assert.strictEqual(searchTerm("web server"), "\"web server\"")
    assert.strictEqual(searchTerm("a(b"), "\"a(b\"")
    assert.strictEqual(searchTerm("a\"b\\c"), "\"a\\\"b\\\\c\"")
  })
})

describe("promql values", () => {
  it("normalizes RESP3 numbers and RESP2 strings to Prometheus value strings", () => {
    assert.strictEqual(toPromqlValue(1.5), "1.5")
    assert.strictEqual(toPromqlValue("1.5"), "1.5")
    assert.strictEqual(toPromqlValue(Infinity), "+Inf")
    assert.strictEqual(toPromqlValue("-inf"), "-Inf")
    assert.strictEqual(toPromqlValue("nan"), "NaN")
    assert.strictEqual(toPromqlValue(NaN), "NaN")
  })

  it("parses Prometheus value strings", () => {
    assert.strictEqual(parsePromqlValue("+Inf"), Infinity)
    assert.strictEqual(parsePromqlValue("-Inf"), -Infinity)
    assert.ok(Number.isNaN(parsePromqlValue("NaN")))
    assert.strictEqual(parsePromqlValue("42"), 42)
  })
})

describe("parsePromqlReply", () => {
  it("parses a RESP3 vector reply from Glide records", () => {
    const reply = [
      { key: "resultType", value: "vector" },
      {
        key: "result",
        value: [[
          { key: "metric", value: [{ key: "__name__", value: "up" }, { key: "job", value: "api" }] },
          { key: "value", value: [T, 1] },
        ]],
      },
    ]
    assert.deepStrictEqual(parsePromqlReply(reply), {
      resultType: "vector",
      result: [{ metric: { __name__: "up", job: "api" }, value: [T, "1"] }],
    })
  })

  it("parses a RESP2 matrix reply with one sample array per series", () => {
    const reply = [
      "resultType", "matrix",
      "result", [
        ["metric", ["__name__", "cpu"], "value", [[T, "0.5"], [T + 1000, "inf"]]],
      ],
    ]
    assert.deepStrictEqual(parsePromqlReply(reply), {
      resultType: "matrix",
      result: [{ metric: { __name__: "cpu" }, values: [[T, "0.5"], [T + 1000, "+Inf"]] }],
    })
  })

  it("parses a RESP2 matrix reply that repeats value per sample", () => {
    const reply = {
      resultType: "matrix",
      result: [["metric", [], "value", [T, 250], "value", [T + 10_000, 1916]]],
    }
    assert.deepStrictEqual(parsePromqlReply(reply), {
      resultType: "matrix",
      result: [{ metric: {}, values: [[T, "250"], [T + 10_000, "1916"]] }],
    })
  })

  it("parses scalar and string replies", () => {
    assert.deepStrictEqual(parsePromqlReply({ resultType: "scalar", result: [T, 3] }), {
      resultType: "scalar",
      result: [T, "3"],
    })
    assert.deepStrictEqual(parsePromqlReply({ resultType: "string", result: [T, "hello"] }), {
      resultType: "string",
      result: [T, "hello"],
    })
  })

  it("rejects replies without a known resultType", () => {
    assert.throws(() => parsePromqlReply({ result: [] }), /resultType/)
    assert.throws(() => parsePromqlReply({ resultType: "table", result: [] }), /Unexpected/)
  })
})

describe("parseNameLookupReply", () => {
  it("reads names from a results map, plain or with metadata", () => {
    assert.deepStrictEqual(
      parseNameLookupReply(["results", ["a", "b"], "has_more", 0]),
      { names: ["a", "b"], hasMore: false },
    )
    assert.deepStrictEqual(
      parseNameLookupReply([
        { key: "results", value: [[{ key: "name", value: "a" }, { key: "score", value: 1 }]] },
        { key: "has_more", value: false },
      ]),
      { names: ["a"], hasMore: false },
    )
  })

  it("reads has_more, as RESP2's integer or RESP3's boolean, and ignores next_cursor", () => {
    assert.deepStrictEqual(
      parseNameLookupReply(["results", ["a"], "has_more", 1, "next_cursor", "eyJ2IjoxfQ"]),
      { names: ["a"], hasMore: true },
    )
    assert.deepStrictEqual(
      parseNameLookupReply([{ key: "results", value: ["a"] }, { key: "has_more", value: true }]),
      { names: ["a"], hasMore: true },
    )
  })

  it("accepts a bare list of names", () => {
    assert.deepStrictEqual(parseNameLookupReply(["node", "prometheus"]), { names: ["node", "prometheus"], hasMore: false })
  })
})

describe("formatSeries", () => {
  it("formats the metric name and quoted label values", () => {
    assert.strictEqual(formatSeries({ __name__: "up", job: "a\"b" }), "up{job=\"a\\\"b\"}")
    assert.strictEqual(formatSeries({}), "{}")
  })

  it("moves an extended-charset metric name into the braces", () => {
    assert.strictEqual(formatSeries({ __name__: "my.metric", "a.b": "c" }), "{\"my.metric\", \"a.b\"=\"c\"}")
  })
})

describe("Prometheus durations", () => {
  it("parses and formats durations", () => {
    assert.strictEqual(parsePrometheusDuration("1h30m"), 5_400_000)
    assert.strictEqual(parsePrometheusDuration("0"), 0)
    assert.strictEqual(parsePrometheusDuration("1x"), null)
    assert.strictEqual(formatPrometheusDuration(5_400_000), "1h30m")
    assert.strictEqual(formatPrometheusDuration(90 * 86_400_000), "90d")
    assert.strictEqual(formatPrometheusDuration(14 * 86_400_000), "2w")
  })
})
