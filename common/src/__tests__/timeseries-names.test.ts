import { describe, it } from "node:test"
import assert from "node:assert"
import { buildNameLookupArgs, escapeLabelValue, maybeQuoteLabelName, parseNameLookupReply, searchTerm } from "../timeseries-names"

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

describe("label matchers", () => {
  it("escapes quotes and backslashes in label values", () => {
    assert.strictEqual(escapeLabelValue("a\"b\\c"), "a\\\"b\\\\c")
  })

  it("quotes only label names outside the classic charset", () => {
    assert.strictEqual(maybeQuoteLabelName("job"), "job")
    assert.strictEqual(maybeQuoteLabelName("a.b"), "\"a.b\"")
  })
})
