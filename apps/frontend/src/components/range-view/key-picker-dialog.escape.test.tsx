import { beforeAll, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { EditorView } from "@codemirror/view"
import { completionStatus, startCompletion } from "@codemirror/autocomplete"
import { KeyPickerDialog, type KeyPickerSource } from "./key-picker-dialog"

// The real selector editor, so Escape meets CodeMirror's completion keymap as it does in the app.

// The editor measures with Range rects, which jsdom lacks.
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

function Harness({ onClose }: { onClose: () => void }) {
  const [selector, setSelector] = useState("")
  const source: KeyPickerSource = {
    findSeries: vi.fn(async () => ({ rows: [], total: 0 })),
    lookupNames: async () => ({ names: ["cpu_usage", "cpu_seconds"], hasMore: false }),
    labelStats: vi.fn(),
    selector,
    onSelectorChange: setSelector,
  }
  return <KeyPickerDialog onClose={onClose} onPick={() => {}} open source={source} />
}

const view = () => EditorView.findFromDOM(document.querySelector("[role=dialog] .cm-editor") as HTMLElement)!

describe("KeyPickerDialog with the real editor", () => {
  it("Escape closes open completions and keeps the picker open, then closes it", async () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    act(() => {
      view().dispatch({ changes: { from: 0, insert: "cpu" }, selection: { anchor: 3 } })
      startCompletion(view())
    })
    await waitFor(() => expect(completionStatus(view().state)).toBe("active"))

    fireEvent.keyDown(view().contentDOM, { key: "Escape" })
    expect(completionStatus(view().state)).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog", { name: "Pick a key" })).toBeInTheDocument()

    fireEvent.keyDown(view().contentDOM, { key: "Escape" })
    expect(onClose).toHaveBeenCalled()
  })
})
