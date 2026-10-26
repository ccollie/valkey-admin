import { afterEach, describe, expect, it } from "vitest"
import { EditorState } from "@codemirror/state"
import { history, undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { applyExplorerResult, explorerTarget } from "./explorer-target"

const doc = "cpu{env=\"a\"}\nmem{\n  host=\"b\"\n}\n\nregion=x"

let view: EditorView | undefined
afterEach(() => view?.destroy())

describe("explorerTarget", () => {
  it("takes the whole doc when single line", () => {
    expect(explorerTarget("cpu", 1, false)).toEqual({ from: 0, to: 3, text: "cpu" })
  })

  it("takes the cursor's line", () => {
    expect(explorerTarget(doc, 2, true).text).toBe("cpu{env=\"a\"}")
  })

  it("takes every line of a selector spanning lines", () => {
    expect(explorerTarget(doc, doc.indexOf("host"), true).text).toBe("mem{\n  host=\"b\"\n}")
  })

  it("takes an empty line as an empty target", () => {
    const pos = doc.indexOf("\n\n") + 1
    expect(explorerTarget(doc, pos, true)).toEqual({ from: pos, to: pos, text: "" })
  })

  it("takes the last line at end of doc", () => {
    expect(explorerTarget(doc, doc.length, true).text).toBe("region=x")
  })

  it("takes a trailing empty line", () => {
    const d = "cpu\n"
    expect(explorerTarget(d, 4, true)).toEqual({ from: 4, to: 4, text: "" })
  })

  it("takes an unparseable line as it is", () => {
    expect(explorerTarget("cpu\nfoo{\nmem", 5, true).text).toBe("foo{")
  })
})

describe("applyExplorerResult", () => {
  it("replaces only the target and is undoable", () => {
    view = new EditorView({ state: EditorState.create({ doc, extensions: [history()] }) })
    applyExplorerResult(view, explorerTarget(doc, 2, true), "cpu{env=\"b\"}")
    expect(view.state.doc.toString()).toBe(doc.replace("env=\"a\"", "env=\"b\""))
    undo(view)
    expect(view.state.doc.toString()).toBe(doc)
  })
})
