import { describe, it, expect, vi } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { PromqlExpressionInput } from "./promql-expression-input"
import promqlReducer from "@/state/valkey-features/promql/promqlSlice"

// The editor itself is not under test; a textarea stands in for it, and the helpers the
// component builds its extensions with come straight from CodeMirror.
vi.mock("@uiw/react-codemirror", async () => {
  const { EditorState, Prec } = await import("@codemirror/state")
  const { EditorView, highlightSpecialChars, keymap, placeholder } = await import("@codemirror/view")
  return {
    default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
      <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
    EditorState,
    EditorView,
    Prec,
    highlightSpecialChars,
    keymap,
    placeholder,
  }
})

interface DialogProps {
  open: boolean
  initialText: string
  onAccept: (text: string) => void
  onClose: () => void
}

// The explorer is covered by its own tests; this stand-in shows what it opened on and accepts one selector.
vi.mock("../metrics-explorer/metrics-explorer-dialog", () => ({
  MetricsExplorerDialog: ({ open, initialText, onAccept, onClose }: DialogProps) =>
    open ? (
      <div role="dialog">
        <span data-testid="initial-text">{initialText}</span>
        <button onClick={() => onAccept("cpu{host=\"a\"}")}>Accept</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    ) : null,
}))

const renderInput = (overrides: { initialExpr?: string; labelStats?: () => Promise<never> } = {}) => {
  const store = configureStore({
    reducer: { [VALKEY.PROMQL.name]: promqlReducer },
    preloadedState: { [VALKEY.PROMQL.name]: { connections: {}, queryLists: {} } },
  })
  const props = {
    connectionId: "c1",
    initialExpr: "up",
    runCount: 0,
    metricNames: [],
    queryHistory: [],
    pending: false,
    lookupNames: async () => ({ names: [], hasMore: false }),
    executeQuery: vi.fn(),
    treeShown: false,
    toggleTree: vi.fn(),
    duplicatePanel: vi.fn(),
    removePanel: vi.fn(),
    ...overrides,
  }
  render(<Provider store={store}><PromqlExpressionInput {...props} /></Provider>)
  return { ...props, user: userEvent.setup() }
}

describe("PromqlExpressionInput", () => {
  it("keeps the expression's own actions inside the editor field", () => {
    renderInput()
    const field = screen.getByRole("textbox", { name: "PromQL expression" }).closest(".rounded-md")
    for (const name of ["Show query history", "Add to favorites", "Format expression"]) {
      expect(field).toContainElement(screen.getByRole("button", { name }))
    }
    expect(field).not.toContainElement(screen.getByRole("button", { name: "Show tree view" }))
  })

  it("hides the metrics explorer icon without labelStats", () => {
    renderInput()
    expect(screen.queryByRole("button", { name: "Open metrics explorer" })).not.toBeInTheDocument()
  })

  it("puts the metrics explorer icon left of the history icon and inserts the accepted selector", async () => {
    const { user, executeQuery } = renderInput({ initialExpr: "rate(foo[5m])", labelStats: vi.fn() })
    const explorer = screen.getByRole("button", { name: "Open metrics explorer" })
    const history = screen.getByRole("button", { name: "Show query history" })
    expect(explorer.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Without an editor the cursor is at the end, on no selector, so the selector is appended.
    await user.click(explorer)
    expect(screen.getByTestId("initial-text")).toHaveTextContent("")
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "PromQL expression" })).toHaveValue("rate(foo[5m])cpu{host=\"a\"}")
    expect(executeQuery).not.toHaveBeenCalled()
  })

  it("leaves the expression alone when the explorer is cancelled", async () => {
    const { user } = renderInput({ initialExpr: "sum(up{job=\"a\"})", labelStats: vi.fn() })
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    expect(screen.getByTestId("initial-text")).toHaveTextContent("")

    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "PromQL expression" })).toHaveValue("sum(up{job=\"a\"})")
  })

  it("replaces the whole expression when it is a selector", async () => {
    const { user } = renderInput({ initialExpr: "up{job=\"a\"}", labelStats: vi.fn() })
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    expect(screen.getByTestId("initial-text")).toHaveTextContent("up{job=\"a\"}")
    await user.click(screen.getByRole("button", { name: "Accept" }))
    expect(screen.getByRole("textbox", { name: "PromQL expression" })).toHaveValue("cpu{host=\"a\"}")
  })

  it("duplicates and removes the query from the overflow menu", async () => {
    const { user, duplicatePanel, removePanel } = renderInput()
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "More query actions" }))
    await user.click(screen.getByRole("menuitem", { name: "Duplicate query" }))
    expect(duplicatePanel).toHaveBeenCalledWith("up")
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "More query actions" }))
    await user.click(screen.getByRole("menuitem", { name: "Remove query" }))
    expect(removePanel).toHaveBeenCalled()
  })
})
