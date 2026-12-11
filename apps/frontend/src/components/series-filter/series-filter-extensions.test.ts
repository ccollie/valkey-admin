import { afterEach, describe, expect, it, vi } from "vitest"
import { EditorState } from "@codemirror/state"
import { EditorView, runScopeHandlers } from "@codemirror/view"
import { completionStatus, startCompletion } from "@codemirror/autocomplete"
import { filterEditorExtensions } from "./series-filter-extensions"
import type { FilterNameSource } from "@/lib/ts-filter"

const names: FilterNameSource = {
  metricNames: async () => ({ names: [], hasMore: false }),
  labelNames: async () => ({ names: [], hasMore: false }),
  labelValues: async () => ({ names: ["prod"], hasMore: false }),
}

let view: EditorView | undefined
afterEach(() => view?.destroy())

const open = (doc: string, multiline = false) => {
  const submit = vi.fn()
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: doc.indexOf("|") },
      extensions: filterEditorExtensions({ ariaLabel: "Series selector", multiline, names, submit }),
    }),
    parent: document.body,
  })
  view.dispatch({ changes: { from: doc.indexOf("|"), to: doc.indexOf("|") + 1 } })
  return { view, submit }
}

const press = (v: EditorView, key: string, mods: KeyboardEventInit = {}) =>
  runScopeHandlers(v, new KeyboardEvent("keydown", { key, ...mods }), "editor")

describe("filterEditorExtensions", () => {
  it("labels the editable element", () => {
    const { view } = open("|")
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Series selector")
  })

  it("submits on Enter", () => {
    const { view, submit } = open("env=prod|")
    expect(press(view, "Enter")).toBe(true)
    expect(submit).toHaveBeenCalledOnce()
    expect(view.state.doc.toString()).toBe("env=prod")
  })

  it("accepts an open completion on Enter instead of submitting", async () => {
    const { view, submit } = open("{env=|}")
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"))
    // CodeMirror ignores Enter for a moment after the list opens (interactionDelay, 75ms).
    await new Promise((resolve) => setTimeout(resolve, 100))
    press(view, "Enter")
    expect(view.state.doc.toString()).toBe("{env=\"prod\"}")
    expect(submit).not.toHaveBeenCalled()
  })

  it("starts a new line on Enter and submits on Mod-Enter when multiline", () => {
    const { view, submit } = open("env=prod|", true)
    press(view, "Enter")
    expect(view.state.doc.lines).toBe(2)
    expect(submit).not.toHaveBeenCalled()
    press(view, "Enter", /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true })
    expect(submit).toHaveBeenCalledOnce()
  })
})
