import { describe, expect, it } from "vitest"
import { EditorState } from "@codemirror/state"
import { syntaxTree } from "@codemirror/language"
import { seriesFilter, filterArgs, filterTextArgs } from "./extension"

const stateOf = (doc: string, multiline = false) => EditorState.create({ doc, extensions: seriesFilter({ multiline }) })

describe("filterArgs", () => {
  it("sends a single-selector editor's text as one argument", () => {
    expect(filterArgs(stateOf("  foo{a=\"b\"}\n"))).toEqual(["foo{a=\"b\"}"])
    expect(filterArgs(stateOf("   "))).toEqual([])
  })

  it("sends each selector of a multiline editor as its own argument", () => {
    const doc = "\nregion=us-east-1\n\nfoo{a=\"b\",\n  c=\"d\"}\n"
    expect(filterArgs(stateOf(doc, true), true)).toEqual(["region=us-east-1", "foo{a=\"b\",\n  c=\"d\"}"])
  })
})

describe("filterTextArgs", () => {
  it("splits filter text into FILTER arguments without an editor", () => {
    expect(filterTextArgs("region=us\n\nfoo{a=\"b\",\n c=\"d\"}\n", true)).toEqual(["region=us", "foo{a=\"b\",\n c=\"d\"}"])
    expect(filterTextArgs("  cpu{} or\nmem{} ")).toEqual(["cpu{} or\nmem{}"])
    expect(filterTextArgs("\n", true)).toEqual([])
  })
})

describe("seriesFilter", () => {
  it("keeps text it cannot parse as its own argument, so the server reports it", () => {
    expect(filterTextArgs("!!!\nregion=us", true)).toEqual(["!!!", "region=us"])
    expect(filterTextArgs("region=us\n  ## \n", true)).toEqual(["region=us", "##"])
  })

  it("parses newlines as whitespace in a single-selector editor and as separators when multiline", () => {
    const selectors = (state: EditorState) => syntaxTree(state).topNode.getChildren("Selector").length
    expect(selectors(stateOf("cpu{} or\nmem{}"))).toBe(1)
    expect(selectors(stateOf("a=1\nb=2", true))).toBe(2)
  })

  it("registers completion only when given a name source", () => {
    const sources = (state: EditorState) => state.languageDataAt("autocomplete", 0)
    expect(sources(stateOf(""))).toEqual([])
    const none = async () => ({ names: [], hasMore: false })
    const names = { metricNames: none, labelNames: none, labelValues: none }
    expect(sources(EditorState.create({ extensions: seriesFilter({ names }) }))).toHaveLength(1)
    expect(sources(EditorState.create({ extensions: seriesFilter({ names, multiline: true }) }))).toHaveLength(1)
  })
})
