import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MrangeQueryRow } from "./mrange-query-row"
import { commandKey, newQuery, type MrangeQuery, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"

// The filter editor is covered by its own tests; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

const query = (changes: Partial<MrangeQuery> = {}): MrangeQuery => ({ ...newQuery("q1", "A"), filter: "a=1", ...changes })

const fulfilled = (q: MrangeQuery): MrangeRun => ({
  requestId: "r1",
  status: "fulfilled",
  commandKey: commandKey(q),
  series: [
    { name: "cpu:1", labels: { host: "a" }, samples: [[1000, 1], [2000, 2]] },
    { name: "cpu:2", labels: { host: "b" }, samples: [[1000, 3]] },
  ],
  totalSeries: 2,
  elapsedMs: 12,
  error: null,
})

const renderProps = (q: MrangeQuery, run?: MrangeRun) => ({
  query: q,
  run,
  range: { kind: "relative" as const, durationMs: 3_600_000 },
  cluster: false,
  onChange: vi.fn(),
  onRun: vi.fn(),
  onDuplicate: vi.fn(),
  onRemove: vi.fn(),
  onIsolate: vi.fn(),
  lookupNames: async () => ({ names: [], hasMore: false }),
  labelStats: vi.fn(),
  colors: new Map([["A:cpu:1", "red"]]),
})

const renderRow = (q: MrangeQuery, run?: MrangeRun) => {
  const props = renderProps(q, run)
  const view = render(<MrangeQueryRow {...props} />)
  return { ...props, view, user: userEvent.setup() }
}

describe("MrangeQueryRow", () => {
  it("disables Run and explains what is missing", () => {
    renderRow(query({ aggregation: { aggregator: "avg", condition: null, bucket: "" } }))
    expect(screen.getByRole("button", { name: "Run query A" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Copy query A as a TS.MRANGE command" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a bucket such as 1m, 30s, or 60000")
  })

  it("runs a valid query", async () => {
    const { user, onRun } = renderRow(query())
    await user.click(screen.getByRole("button", { name: "Run query A" }))
    expect(onRun).toHaveBeenCalled()
  })

  it("shows the run's series count and time, and flags edits made since", () => {
    const q = query()
    const { view } = renderRow(q, fulfilled(q))
    expect(screen.getByText(/2 series · 12 ms/)).toBeInTheDocument()
    expect(screen.queryByText("Edited since the last run")).not.toBeInTheDocument()
    view.rerender(<MrangeQueryRow {...renderProps(query({ filter: "a=2" }), fulfilled(q))} />)
    expect(screen.getByText("Edited since the last run")).toBeInTheDocument()
  })

  it("shows the server's error", () => {
    const q = query()
    renderRow(q, { ...fulfilled(q), status: "failed", series: [], error: "ERR 1:15: parse error" })
    expect(screen.getByText("ERR 1:15: parse error")).toBeInTheDocument()
  })

  it("isolates a series on the chart from the series table", async () => {
    const q = query()
    const { user, onIsolate } = renderRow(q, fulfilled(q))
    await user.click(screen.getByRole("button", { name: "Show series" }))
    await user.click(screen.getByText("cpu:2"))
    expect(onIsolate).toHaveBeenCalledWith("A:cpu:2")
  })

  it("marks each series with its chart color, or as not on the chart", async () => {
    const q = query()
    const { user } = renderRow(q, fulfilled(q))
    await user.click(screen.getByRole("button", { name: "Show series" }))
    const swatch = (name: string) => screen.getByText(name).closest("tr")?.querySelector<HTMLElement>("[data-slot=series-color]")
    expect(swatch("cpu:1")?.style.backgroundColor).toBe("red")
    expect(swatch("cpu:2")).toHaveAttribute("title", "Not on the chart")
  })

  it("copies the query as one TS.MRANGE command line for Send Command", async () => {
    const props = renderProps(query({ filter: "region=us\n{env=\"prod\",\n  zone=\"a\"}" }))
    render(<MrangeQueryRow {...props} range={{ kind: "all" }} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Copy query A as a TS.MRANGE command" }))
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "TS.MRANGE - + WITHLABELS FILTER region=us \"{env=\\\"prod\\\", zone=\\\"a\\\"}\"",
    )
  })

  it("passes labelStats to the filter editor", () => {
    renderRow(query())
    expect(screen.getByRole("button", { name: "Open metrics explorer" })).toBeInTheDocument()
  })

  it("hides the body when collapsed and toggles visibility on the chart", async () => {
    const { user, onChange } = renderRow(query({ collapsed: true }))
    expect(screen.queryByRole("textbox", { name: "Filter for query A" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Hide query A" }))
    expect(onChange).toHaveBeenCalledWith({ enabled: false })
  })
})

