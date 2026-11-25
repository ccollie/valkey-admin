import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { EditorView } from "@codemirror/view"
import { undo } from "@codemirror/commands"
import { SeriesFilterInput } from "./series-filter-input"

// A textarea stands in for the editor, as in the forms' tests, unless a test asks for the real one.
const editor = vi.hoisted(() => ({ real: false }))
vi.mock("@uiw/react-codemirror", async (importOriginal) => {
  const { default: RealCodeMirror } = await importOriginal<typeof import("@uiw/react-codemirror")>()
  return {
    default: (props: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
      editor.real
        ? <RealCodeMirror {...props} />
        : <textarea aria-label={props["aria-label"]} onChange={(e) => props.onChange(e.currentTarget.value)} value={props.value} />,
  }
})

interface DialogProps {
  initialText: string
  onAccept: (text: string) => void
  onClose: () => void
}

// The explorer itself is covered by its own tests; this stand-in shows what it opened on, accepts
// one selector, and holds focus until it unmounts, as Radix's focus trap does.
vi.mock("../metrics-explorer/metrics-explorer-dialog", async () => {
  const { useEffect, useRef } = await import("react")
  function DialogStub({ initialText, onAccept, onClose }: DialogProps) {
    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
      const trap = (e: FocusEvent) => {
        if (!ref.current?.contains(e.target as Node)) ref.current?.querySelector("button")?.focus()
      }
      document.addEventListener("focusin", trap)
      return () => document.removeEventListener("focusin", trap)
    }, [])
    return (
      <div ref={ref} role="dialog">
        <span data-testid="initial-text">{initialText}</span>
        <button onClick={() => onAccept("cpu{host=\"a\"}")}>Accept</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    )
  }
  return {
    MetricsExplorerDialog: ({ open, ...props }: DialogProps & { open: boolean }) => (open ? <DialogStub {...props} /> : null),
  }
})

// The real editor measures text on a later animation frame with Range rects, which jsdom lacks; a
// frame landing while one is mounted would throw outside any test.
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})

afterEach(() => {
  editor.real = false
})

const labelStats = vi.fn()

const renderInput = (value: string, multiline = false) => {
  const onChange = vi.fn()
  render(
    <SeriesFilterInput
      aria-label="Filter"
      labelStats={labelStats}
      multiline={multiline}
      onChange={onChange}
      onSubmit={() => {}}
      value={value}
    />,
  )
  return { onChange, user: userEvent.setup() }
}

// Keeps the value, as the pages do, so the real editor's changes stick.
function Controlled({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial)
  return <SeriesFilterInput aria-label="Filter" labelStats={labelStats} multiline onChange={setValue} onSubmit={() => {}} value={value} />
}

const realView = () => EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement)!

describe("SeriesFilterInput", () => {
  it("shows no explorer icon without labelStats", () => {
    render(<SeriesFilterInput aria-label="Filter" onChange={() => {}} onSubmit={() => {}} value="mem" />)
    expect(screen.queryByRole("button", { name: "Open metrics explorer" })).not.toBeInTheDocument()
  })

  it("shows the icon with labelStats and opens the explorer on the box's text", async () => {
    const { user } = renderInput("mem")
    const icon = screen.getByRole("button", { name: "Open metrics explorer" })
    expect(icon).toHaveAttribute("title", "Open metrics explorer")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await user.click(icon)
    expect(screen.getByTestId("initial-text")).toHaveTextContent("mem")
  })

  it("replaces the whole value on accept (single line)", async () => {
    const { user, onChange } = renderInput("mem")
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(onChange).toHaveBeenCalledWith("cpu{host=\"a\"}")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("replaces only the target line on accept (multi-line, no view → last line)", async () => {
    const { user, onChange } = renderInput("a=1\nmem", true)
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    expect(screen.getByTestId("initial-text")).toHaveTextContent("mem")
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(onChange).toHaveBeenCalledWith("a=1\ncpu{host=\"a\"}")
  })

  it("reports the new value after an explorer accept", async () => {
    const onExplorerAccept = vi.fn()
    render(
      <SeriesFilterInput
        aria-label="Filter"
        labelStats={labelStats}
        onChange={() => {}}
        onExplorerAccept={onExplorerAccept}
        onSubmit={() => {}}
        value="mem"
      />,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(onExplorerAccept).toHaveBeenCalledWith("cpu{host=\"a\"}")
  })

  it("reports the editor's whole new text after an explorer accept", async () => {
    editor.real = true
    const onExplorerAccept = vi.fn()
    render(
      <SeriesFilterInput
        aria-label="Filter"
        labelStats={labelStats}
        multiline
        onChange={() => {}}
        onExplorerAccept={onExplorerAccept}
        onSubmit={() => {}}
        value={"a=1\nmem"}
      />,
    )
    act(() => realView().dispatch({ selection: { anchor: 5 } }))
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(onExplorerAccept).toHaveBeenCalledWith("a=1\ncpu{host=\"a\"}")
  })

  it("leaves the value alone on cancel", async () => {
    const { user, onChange } = renderInput("mem")
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("replaces the cursor's selector in the editor as one undoable change, and focuses the editor", async () => {
    editor.real = true
    render(<Controlled initial={"a=1\nmem\nb=2"} />)
    const view = realView()
    act(() => view.dispatch({ selection: { anchor: 5 } }))
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    expect(screen.getByTestId("initial-text")).toHaveTextContent("mem")
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(view.state.doc.toString()).toBe("a=1\ncpu{host=\"a\"}\nb=2")
    expect(view.hasFocus).toBe(true)
    act(() => void undo(view))
    expect(view.state.doc.toString()).toBe("a=1\nmem\nb=2")
  })

  it("finds the selector again when the text changed while the explorer was open", async () => {
    editor.real = true
    render(<Controlled initial={"a=1\nmem"} />)
    const view = realView()
    act(() => view.dispatch({ selection: { anchor: 7 } }))
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    act(() => view.dispatch({ changes: { from: 0, insert: "x=2\n" } }))
    fireEvent.click(screen.getByRole("button", { name: "Accept" }))
    expect(view.state.doc.toString()).toBe("x=2\na=1\ncpu{host=\"a\"}")
  })

  it("focuses the editor again on cancel", async () => {
    editor.real = true
    render(<Controlled initial="mem" />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(realView().hasFocus).toBe(true)
    expect(realView().state.doc.toString()).toBe("mem")
  })
})
