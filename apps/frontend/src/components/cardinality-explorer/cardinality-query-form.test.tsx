import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DEFAULT_CARDINALITY_QUERY, type CardinalityQuery, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { CardinalityQueryForm } from "./cardinality-query-form"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"

// The editor is covered by series-filter-extensions.test.ts; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

const renderForm = (onRun: (query: CardinalityQuery) => void, labelStats: LabelStatsFetcher = vi.fn()) =>
  render(
    <CardinalityQueryForm
      labelStats={labelStats}
      lookupNames={async () => ({ names: [], hasMore: false })}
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

  it("does not run the query when the explorer's Filter… editor is applied", async () => {
    const onRun = vi.fn()
    // One metric, cpu, on two hosts.
    const labelStats = async (): Promise<CardinalityStats> => ({
      totalSeries: 12,
      totalLabels: 1,
      totalLabelValuePairs: 2,
      seriesCountByMetricName: [{ name: "cpu", count: 12 }],
      seriesCountByLabelName: [{ name: "host", count: 12 }],
      seriesCountByLabelValuePair: [{ name: "host=a", count: 8 }, { name: "host=b", count: 4 }],
    })
    renderForm(onRun, labelStats)
    const user = userEvent.setup()
    fireEvent.change(screen.getByRole("textbox", { name: "Series selector" }), { target: { value: "cpu" } })
    await user.click(screen.getByRole("button", { name: "Open metrics explorer" }))
    const host = within(await screen.findByRole("row", { name: "host" }))
    await user.click(host.getByRole("button", { name: "Filter…" }))
    await user.type(host.getByRole("combobox", { name: "Value" }), "a")
    await user.click(host.getByRole("button", { name: "Apply" }))
    // The explorer's form is its own: the page's form neither runs nor remounts the open dialog.
    expect(within(screen.getByRole("group", { name: "Filters" })).getByText("host=\"a\"")).toBeInTheDocument()
    expect(onRun).not.toHaveBeenCalled()
  })
})
