import { describe, expect, it } from "vitest"
import {
  formatSelector,
  hasPositiveMatcher,
  matcherSelects,
  readSelector,
  removeLabelMatchers,
  removeMatcher,
  setLabelMatcher,
  type ExplorerSelector,
  type MatchOp
} from "./explorer-selector"

describe("readSelector", () => {
  it.each([
    ["cpu", { metric: "cpu", matchers: [] }],
    ["cpu{host=\"a\", env!=\"dev\"}", {
      metric: "cpu",
      matchers: [{ label: "host", op: "=", value: "a" }, { label: "env", op: "!=", value: "dev" }],
    }],
    ["{__name__=\"cpu\", host=~\"a.*\"}", { metric: "cpu", matchers: [{ label: "host", op: "=~", value: "a.*" }] }],
    ["{\"my.metric\", host=\"a\"}", { metric: "my.metric", matchers: [{ label: "host", op: "=", value: "a" }] }],
    ["\"my metric\"{host!~\"a|b\"}", { metric: "my metric", matchers: [{ label: "host", op: "!~", value: "a|b" }] }],
    ["cpu{__name__!=\"mem\"}", { metric: "cpu", matchers: [{ label: "__name__", op: "!=", value: "mem" }] }],
    ["cpu{__name__=\"mem\"}", { metric: "cpu", matchers: [{ label: "__name__", op: "=", value: "mem" }] }],
    ["region=us-east-1", { metric: null, matchers: [{ label: "region", op: "=", value: "us-east-1" }] }],
    ["__name__=cpu", { metric: "cpu", matchers: [] }],
    ["cpu{\n  host=\"a\"\n}", { metric: "cpu", matchers: [{ label: "host", op: "=", value: "a" }] }],
  ])("reads %j", (text, expected) => expect(readSelector(text)).toEqual(expected))

  it.each([
    "", "  ", "cpu{", "cpu or mem", "cpu{a=\"1\" or b=\"2\"}", "cpu{a=\"1\"}{b=\"2\"}", "host=(a,b)",
    "cpu{host=(a,b)}", "host=", "host!=", "{host!=\"a\"}", "{host=~\".*\"}", "cpu\nmem", "cpu{\"other\"}", "{\"a\", \"b\"}",
  ])("returns null for %j", (text) => expect(readSelector(text)).toBeNull())
})

describe("formatSelector", () => {
  it("writes Prometheus style", () => {
    expect(formatSelector({ metric: "cpu", matchers: [] })).toBe("cpu")
    expect(formatSelector({ metric: null, matchers: [{ label: "host", op: "=", value: "a" }] })).toBe("{host=\"a\"}")
    expect(formatSelector({ metric: "cpu", matchers: [{ label: "host", op: "!~", value: "a|b" }] })).toBe("cpu{host!~\"a|b\"}")
    expect(formatSelector({
      metric: "cpu",
      matchers: [{ label: "host", op: "=", value: "a" }, { label: "env", op: "!=", value: "dev" }],
    })).toBe("cpu{host=\"a\", env!=\"dev\"}")
  })

  it("quotes names that are not bare words", () => {
    expect(formatSelector({ metric: "my metric", matchers: [{ label: "odd label", op: "=", value: "x" }] }))
      .toBe("\"my metric\"{\"odd label\"=\"x\"}")
  })

  it.each([
    { metric: "my metric", matchers: [] },
    { metric: "cpu", matchers: [{ label: "odd label", op: "=", value: "say \"hi\" \\ back=slash" }] },
    { metric: "cpu.usage", matchers: [{ label: "région", op: "=~", value: "eu-.*" }] },
    { metric: "or", matchers: [] },
    { metric: "OR", matchers: [] },
    { metric: "cpu", matchers: [{ label: "or", op: "=", value: "a" }, { label: "Or", op: "!=", value: "b" }] },
    { metric: null, matchers: [{ label: "a", op: "=", value: "line\nbreak" }, { label: "a", op: "!=", value: "" }] },
  ] as ExplorerSelector[])("round-trips %j", (sel) => expect(readSelector(formatSelector(sel))).toEqual(sel))
})

describe("hasPositiveMatcher", () => {
  it.each([
    [{ metric: "cpu", matchers: [] }, true],
    [{ metric: null, matchers: [{ label: "h", op: "=", value: "a" }] }, true],
    [{ metric: null, matchers: [{ label: "h", op: "=~", value: "a.*" }] }, true],
    // The server decides about a regex JavaScript cannot compile.
    [{ metric: null, matchers: [{ label: "h", op: "=~", value: "(" }] }, true],
    [{ metric: null, matchers: [{ label: "h", op: "=~", value: "" }] }, false],
    [{ metric: null, matchers: [{ label: "h", op: "=~", value: ".*" }] }, false],
    [{ metric: null, matchers: [{ label: "h", op: "=~", value: "a|" }] }, false],
    [{ metric: null, matchers: [{ label: "h", op: "=", value: "" }] }, false],
    [{ metric: null, matchers: [{ label: "h", op: "!=", value: "a" }, { label: "h", op: "!~", value: "b" }] }, false],
    [{ metric: null, matchers: [] }, false],
  ] as [ExplorerSelector, boolean][])("for %j is %s", (sel, expected) => expect(hasPositiveMatcher(sel)).toBe(expected))
})

describe("editing", () => {
  const selector: ExplorerSelector = {
    metric: "cpu",
    matchers: [
      { label: "host", op: "!=", value: "a" },
      { label: "host", op: "!=", value: "b" },
      { label: "env", op: "=", value: "p" },
    ],
  }

  it("replaces all matchers on a label", () => {
    expect(setLabelMatcher(selector, { label: "host", op: "=", value: "c" })).toEqual({
      metric: "cpu",
      matchers: [{ label: "env", op: "=", value: "p" }, { label: "host", op: "=", value: "c" }],
    })
  })

  it("appends a matcher for a new label", () => {
    expect(setLabelMatcher({ metric: null, matchers: [] }, { label: "env", op: "=", value: "p" }).matchers)
      .toEqual([{ label: "env", op: "=", value: "p" }])
  })

  it("removes all matchers on a label", () => {
    expect(removeLabelMatchers(selector, "host")).toEqual({ metric: "cpu", matchers: [{ label: "env", op: "=", value: "p" }] })
  })

  it("removes one matcher by position", () => {
    expect(removeMatcher(selector, 1).matchers).toEqual([
      { label: "host", op: "!=", value: "a" },
      { label: "env", op: "=", value: "p" },
    ])
  })

  it("leaves the selector it was given untouched", () => {
    const before = structuredClone(selector)
    setLabelMatcher(selector, { label: "host", op: "=", value: "c" })
    removeLabelMatchers(selector, "host")
    removeMatcher(selector, 0)
    expect(selector).toEqual(before)
  })
})

describe("matcherSelects", () => {
  const matcher = (op: MatchOp, value: string) => ({ label: "h", op, value })

  it("compares literally for = and !=", () => {
    expect(matcherSelects(matcher("=", "a"), "a")).toBe(true)
    expect(matcherSelects(matcher("=", "a"), "ab")).toBe(false)
    expect(matcherSelects(matcher("!=", "a"), "ab")).toBe(true)
    expect(matcherSelects(matcher("!=", "a"), "a")).toBe(false)
  })

  it("anchors regex matchers", () => {
    expect(matcherSelects(matcher("=~", "a"), "ab")).toBe(false)
    expect(matcherSelects(matcher("=~", "a|b"), "b")).toBe(true)
    expect(matcherSelects(matcher("=~", "a|b"), "bc")).toBe(false)
    expect(matcherSelects(matcher("!~", "a|b"), "bc")).toBe(true)
    expect(matcherSelects(matcher("!~", "a|b"), "a")).toBe(false)
  })

  it("never throws on a bad regex", () => {
    expect(matcherSelects(matcher("=~", "("), "x")).toBe(false)
    expect(matcherSelects(matcher("!~", "("), "x")).toBe(false)
  })
})
