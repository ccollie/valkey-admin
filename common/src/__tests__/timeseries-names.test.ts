import { describe, it } from "node:test"
import assert from "node:assert"
import { buildNameLookupArgs, escapeLabelValue, maybeQuoteLabelName, parseNameLookupReply } from "../timeseries-names"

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
})

describe("parseNameLookupReply", () => {
  it("reads names from a results map, plain or with metadata", () => {
    assert.deepStrictEqual(parseNameLookupReply(["results", ["a", "b"], "has_more", 0]), ["a", "b"])
    assert.deepStrictEqual(
      parseNameLookupReply([
        { key: "results", value: [[{ key: "name", value: "a" }, { key: "score", value: 1 }]] },
        { key: "has_more", value: false },
      ]),
      ["a"],
    )
  })

  it("accepts a bare list of names", () => {
    assert.deepStrictEqual(parseNameLookupReply(["node", "prometheus"]), ["node", "prometheus"])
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
