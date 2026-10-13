import { describe, expect, it } from "vitest"
import { filterParser, filterParserFor } from "./language"
import { errorsOf, metricOf, readMatcher, selectorsOf } from "./syntax"

const matchersIn = (doc: string) => {
  const tree = filterParser.parse(doc)
  const nodes: ReturnType<typeof readMatcher>[] = []
  tree.iterate({
    enter: (n) => {
      if (n.name === "LabelMatcher" || n.name === "BasicMatcher") nodes.push(readMatcher(doc, n.node))
    },
  })
  return nodes.map(({ label, op, value }) => ({ label, op, value }))
}

describe("readMatcher", () => {
  it("reads quoted, bare, list and missing values", () => {
    expect(matchersIn("{a=\"x\\\"y\", b!=bare, c=(p, 'q',, 3)}")).toEqual([
      { label: "a", op: "Eq", value: { kind: "string", values: ["x\"y"] } },
      { label: "b", op: "Neq", value: { kind: "bare", values: ["bare"] } },
      { label: "c", op: "Eq", value: { kind: "list", values: ["p", "q", "3"] } },
    ])
    expect(matchersIn("region=")).toEqual([{ label: "region", op: "Eq", value: { kind: "none", values: [] } }])
  })

  it("reads the metric name shorthand as a matcher without an operator", () => {
    expect(matchersIn("{\"my.metric\"}")).toEqual([{ label: "my.metric", op: null, value: { kind: "none", values: [] } }])
  })
})

describe("metricOf", () => {
  const metric = (doc: string) => {
    const tree = filterParser.parse(doc)
    let braces = tree.topNode
    tree.iterate({ enter: (n) => { if (n.name === "LabelMatchers") braces = n.node } })
    return metricOf(doc, braces)
  }

  it("finds the metric before the braces or inside them", () => {
    expect(metric("cpu{a=\"b\"}")).toBe("cpu")
    expect(metric("\"my.metric\"{}")).toBe("my.metric")
    expect(metric("{a=\"b\", __name__=\"mem\"}")).toBe("mem")
    expect(metric("{\"disk\", a=\"b\"}")).toBe("disk")
    expect(metric("{a=\"b\"}")).toBeUndefined()
    expect(metric("{__name__=~\"m.*\"}")).toBeUndefined()
  })
})

describe("selectorsOf and errorsOf", () => {
  it("lists one selector per line and the error nodes", () => {
    const doc = "a=1\nb=2 c=3"
    const tree = filterParserFor(true).parse(doc)
    expect(selectorsOf(tree).map((n) => doc.slice(n.from, n.to))).toEqual(["a=1", "b=2 c=3"])
    expect(errorsOf(tree).map((n) => n.from)).toEqual([8])
  })
})
