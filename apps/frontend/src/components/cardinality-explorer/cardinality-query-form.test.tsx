import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEFAULT_CARDINALITY_QUERY, type CardinalityQuery } from "@common/src/timeseries-cardinality"
import { CardinalityQueryForm } from "./cardinality-query-form"

// The editor is covered by series-filter-extensions.test.ts; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

const renderForm = (onRun: (query: CardinalityQuery) => void) =>
  render(
    <CardinalityQueryForm
      labelStats={vi.fn()}
      lookupNames={async () => []}
      onRun={onRun}
      pending={false}
      query={DEFAULT_CARDINALITY_QUERY}
    />,
  )

describe("CardinalityQueryForm", () => {
  it("runs the query with the trimmed selector from the editor", async () => {
    const onRun = vi.fn()
    renderForm(onRun)
    const editor = screen.getByRole("textbox", { name: "Series selector" })
    // The selector is the editor (here its textarea stand-in), not a plain input.
    expect(editor.tagName).toBe("TEXTAREA")
    fireEvent.change(editor, { target: { value: "  cpu{env=\"prod\"}  " } })
    await userEvent.setup().click(screen.getByRole("button", { name: "Run" }))
    expect(onRun).toHaveBeenCalledWith({ ...DEFAULT_CARDINALITY_QUERY, match: "cpu{env=\"prod\"}" })
  })

  it("passes labelStats to the filter editor", () => {
    renderForm(vi.fn())
    expect(screen.getByRole("button", { name: "Open metrics explorer" })).toBeInTheDocument()
  })
})
