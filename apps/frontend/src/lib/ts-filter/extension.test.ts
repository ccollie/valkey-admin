import { describe, expect, it } from "vitest"
import { EditorState } from "@codemirror/state"
import { seriesFilter, filterArgs } from "./extension"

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

describe("seriesFilter", () => {
  it("registers completion only when given a name source", () => {
    const sources = (state: EditorState) => state.languageDataAt("autocomplete", 0)
    expect(sources(stateOf(""))).toEqual([])
    const names = { metricNames: async () => [], labelNames: async () => [], labelValues: async () => [] }
    expect(sources(EditorState.create({ extensions: seriesFilter({ names }) }))).toHaveLength(1)
  })
})
