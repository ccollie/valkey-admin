import { describe, expect, it, vi } from "vitest"
import { EditorState } from "@codemirror/state"
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import { seriesFilterLanguage, filterParser } from "./language"
import { analyzeCompletion, filterCompletionSource, type FilterNameSource } from "./complete"

// `|` marks the cursor.
const at = (input: string) => {
  const pos = input.indexOf("|")
  const doc = input.slice(0, pos) + input.slice(pos + 1)
  return { doc, pos }
}

const analyze = (input: string) => {
  const { doc, pos } = at(input)
  return analyzeCompletion(filterParser.parse(doc), doc, pos)
}

describe("analyzeCompletion", () => {
  it.each([
    ["|", { kind: "selector", from: 0, to: 0 }],
    ["tem|", { kind: "selector", from: 0, to: 3 }],
    ["{a=\"b\"} or cp|", { kind: "selector", from: 11, to: 13 }],
    ["a=1\n|", { kind: "selector", from: 4, to: 4 }],
    ["foo{a=\"b\"}\n  ba|", { kind: "selector", from: 13, to: 15 }],
    ["foo|{}", { kind: "selector", from: 0, to: 3 }],
  ])("offers selector starts in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  it.each([
    ["foo{|", { kind: "labelName", from: 4, to: 4, metric: "foo" }],
    ["foo{|}", { kind: "labelName", from: 4, to: 4, metric: "foo" }],
    ["foo{ci|}", { kind: "labelName", from: 4, to: 6, metric: "foo" }],
    ["{a=\"x\", |}", { kind: "labelName", from: 8, to: 8, metric: undefined }],
    ["{__name__=\"cpu\", |}", { kind: "labelName", from: 17, to: 17, metric: "cpu" }],
    ["{a=\"x\" or |}", { kind: "labelName", from: 10, to: 10, metric: undefined }],
    ["{a=\"x\",\n  |}", { kind: "labelName", from: 10, to: 10, metric: undefined }],
  ])("offers label names in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  const value = { kind: "labelValue", quote: null, closeQuote: false, regex: false }

  it.each([
    ["region=|", { ...value, from: 7, to: 7, label: "region", metric: undefined, inBraces: false }],
    ["region!=us-|", { ...value, from: 8, to: 11, label: "region", metric: undefined, inBraces: false }],
    ["region=(a, |", { ...value, from: 11, to: 11, label: "region", metric: undefined, inBraces: false }],
    ["foo{a=|}", { ...value, from: 6, to: 6, label: "a", metric: "foo", inBraces: true }],
    ["foo{a=~|}", { ...value, from: 7, to: 7, label: "a", metric: "foo", inBraces: true, regex: true }],
    ["foo{a=\"x|\"}", { ...value, from: 7, to: 8, label: "a", metric: "foo", inBraces: true, quote: "\"" }],
    ["foo{a=\"|", { ...value, from: 7, to: 7, label: "a", metric: "foo", inBraces: true, quote: "\"", closeQuote: true }],
    ["foo{a='us|", { ...value, from: 7, to: 9, label: "a", metric: "foo", inBraces: true, quote: "'", closeQuote: true }],
    ["{\"my.metric\", a=|}", { ...value, from: 16, to: 16, label: "a", metric: "my.metric", inBraces: true }],
    ["{__name__=|}", { ...value, from: 10, to: 10, label: "__name__", metric: undefined, inBraces: true }],
  ])("offers label values in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  it.each(["foo{a!|", "{a=\"b\" |}", "\"unclosed|"])("offers nothing in %j", (input) => {
    expect(analyze(input)).toBeNull()
  })
})

describe("filterCompletionSource", () => {
  const names: FilterNameSource = {
    metricNames: vi.fn(async () => ({ names: ["cpu", "my metric"], hasMore: false })),
    labelNames: vi.fn(async () => ({ names: ["env", "host.name"], hasMore: false })),
    labelValues: vi.fn(async () => ({ names: ["prod", "us east", "a.b", "say \"hi\""], hasMore: false })),
  }

  const complete = async (input: string, explicit = false) => {
    const { doc, pos } = at(input)
    const state = EditorState.create({ doc, extensions: seriesFilterLanguage })
    const result = await filterCompletionSource(names)(new CompletionContext(state, pos, explicit))
    return result as CompletionResult | null
  }

  const applied = (result: CompletionResult | null) => result?.options.map((o) => o.apply ?? o.label)

  it("offers metrics and labels at a selector start, quoting names that need it", async () => {
    const result = await complete("c|")
    expect(applied(result)).toEqual(["cpu", "\"my metric\"", "env", "host.name"])
    expect(result?.options.map((o) => o.detail)).toEqual(["metric", "metric", "label", "label"])
  })

  it("waits for a keystroke or Ctrl-Space on an empty line", async () => {
    expect(await complete("a=1\n|")).toBeNull()
    expect(await complete("a=1\n|", true)).not.toBeNull()
  })

  it("asks for the labels of the metric being filtered", async () => {
    await complete("cpu{|}")
    expect(names.labelNames).toHaveBeenLastCalledWith("cpu", undefined)
  })

  it("asks for the values of the label being matched", async () => {
    await complete("cpu{env=|}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", "cpu", undefined)
  })

  it("passes the text typed so far as the search", async () => {
    await complete("cpu{env=\"pr|\"}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", "cpu", "pr")
    await complete("cpu{ho|}")
    expect(names.labelNames).toHaveBeenLastCalledWith("cpu", "ho")
    await complete("c|")
    expect(names.metricNames).toHaveBeenLastCalledWith("c")
    expect(names.labelNames).toHaveBeenLastCalledWith(undefined, "c")
  })

  it("does not search for an escape or a regex", async () => {
    await complete("{env=\"a\\\"b|\"}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", undefined, undefined)
    await complete("{env=~\"pr.*|\"}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", undefined, undefined)
    await complete("{env=~\"pr|\"}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", undefined, "pr")
  })

  it("narrows a full list as you type, and asks again for each keystroke when the server cut it short", async () => {
    expect((await complete("{env=|}"))?.validFor).toBeDefined()
    vi.mocked(names.labelValues).mockResolvedValueOnce({ names: ["prod"], hasMore: true })
    expect((await complete("{env=|}"))?.validFor).toBeUndefined()
  })

  it("quotes values in braces and escapes them for regex operators", async () => {
    expect(applied(await complete("{env=|}"))).toEqual(["\"prod\"", "\"us east\"", "\"a.b\"", "\"say \\\"hi\\\"\""])
    expect(applied(await complete("{env=~|}"))).toEqual(["\"prod\"", "\"us east\"", "\"a\\\\.b\"", "\"say \\\"hi\\\"\""])
  })

  it("leaves basic-syntax values bare where the lexer allows", async () => {
    expect(applied(await complete("env=|"))).toEqual(["prod", "\"us east\"", "a.b", "\"say \\\"hi\\\"\""])
  })

  it("offers nothing when a lookup fails", async () => {
    const failing: FilterNameSource = { ...names, labelValues: async () => { throw new Error("unknown command") } }
    const state = EditorState.create({ doc: "{env=}", extensions: seriesFilterLanguage })
    expect(await filterCompletionSource(failing)(new CompletionContext(state, 5, false))).toBeNull()
  })

  it("fills an opened quote and closes it when needed", async () => {
    expect(applied(await complete("{env=\"|\"}"))).toEqual(["prod", "us east", "a.b", "say \\\"hi\\\""])
    expect(applied(await complete("{env='|"))).toEqual(["prod'", "us east'", "a.b'", "say \"hi\"'"])
  })
})
