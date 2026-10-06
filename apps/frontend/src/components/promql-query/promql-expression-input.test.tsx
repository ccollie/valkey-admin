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

const renderInput = () => {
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
    lookupNames: async () => [],
    executeQuery: vi.fn(),
    treeShown: false,
    toggleTree: vi.fn(),
    duplicatePanel: vi.fn(),
    removePanel: vi.fn(),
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
