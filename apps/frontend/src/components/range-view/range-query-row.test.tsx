import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RangeQueryRow } from "./range-query-row"
import type { MrangeSample } from "@common/src/timeseries-mrange"
import { newRangeQuery, rangeCommandKey, toRangeCommand, type RangeQuery, type RangeRun } from "@/state/valkey-features/range/rangeSlice"

// The picker itself is covered by key-picker-dialog.test.tsx; this stand-in shows the page's
// selector, sets one, picks k:2, and closes.
vi.mock("./key-picker-dialog", () => ({
  KeyPickerDialog: ({ open, source, onPick, onClose }: {
    open: boolean
    source: { selector: string; onSelectorChange: (s: string) => void }
    onPick: (key: string) => void
    onClose: () => void
  }) => open ? (
    <div role="dialog">
      <span data-testid="picker-selector">{source.selector}</span>
      <button onClick={() => source.onSelectorChange("cpu")}>Set selector</button>
      <button onClick={() => onPick("k:2")}>Pick k:2</button>
      <button onClick={onClose}>Close picker</button>
    </div>
  ) : null,
}))

const query = (changes: Partial<RangeQuery> = {}): RangeQuery => ({ ...newRangeQuery("q1", "A"), key: "cpu:1", ...changes })

const fulfilled = (q: RangeQuery, changes: Partial<RangeRun> = {}): RangeRun => ({
  command: toRangeCommand(q),
  requestId: "r1",
  status: "fulfilled",
  commandKey: rangeCommandKey(q),
  samples: Array.from({ length: 1440 }, (_, i): MrangeSample => [i, i]),
  truncated: false,
  elapsedMs: 12,
  error: null,
  ...changes,
})

const renderProps = (q: RangeQuery, run?: RangeRun) => ({
  query: q,
  run,
  range: { kind: "relative" as const, durationMs: 3_600_000 },
  onChange: vi.fn(),
  onRun: vi.fn(),
  onDuplicate: vi.fn(),
  onRemove: vi.fn(),
  onFindAnomalies: vi.fn(),
  suggestKeys: vi.fn(async () => [] as string[]),
  keyPicker: {
    findSeries: vi.fn(),
    lookupNames: vi.fn(async () => ({ names: [] as string[], hasMore: false })),
    labelStats: vi.fn(),
    selector: "",
    onSelectorChange: vi.fn(),
  },
})

const renderRow = (q: RangeQuery, run?: RangeRun, changes: Partial<ReturnType<typeof renderProps>> = {}) => {
  const props = { ...renderProps(q, run), ...changes }
  const view = render(<RangeQueryRow {...props} />)
  return { ...props, view, user: userEvent.setup() }
}

describe("RangeQueryRow", () => {
  it("offers Find anomalies once the query has a key", async () => {
    const { user, onFindAnomalies } = renderRow(query())
    await user.click(screen.getByRole("button", { name: "More actions for query A" }))
    await user.click(screen.getByRole("menuitem", { name: "Find anomalies" }))
    expect(onFindAnomalies).toHaveBeenCalledOnce()
  })

  it("disables Find anomalies without a key", async () => {
    const { user } = renderRow(query({ key: "" }))
    await user.click(screen.getByRole("button", { name: "More actions for query A" }))
    expect(screen.getByRole("menuitem", { name: "Find anomalies" })).toHaveAttribute("aria-disabled", "true")
  })

  it("disables Run until a key is entered", () => {
    renderRow(query({ key: "" }))
    expect(screen.getByRole("button", { name: "Run query A" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Copy query A as a TS.RANGE command" })).toBeDisabled()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("picks a key from the key picker without running the query", async () => {
    const { user, onChange, onRun } = renderRow(query({ key: "" }))
    const button = screen.getByRole("button", { name: "Pick a key by labels for query A" })
    expect(button).toHaveAttribute("title", "Pick a key by labels")
    await user.click(button)
    await user.click(screen.getByRole("button", { name: "Pick k:2" }))
    expect(onChange).toHaveBeenCalledWith({ key: "k:2" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Key for query A" })).toHaveFocus())
    expect(onRun).not.toHaveBeenCalled()
  })

  it("runs a valid query", async () => {
    const { user, onRun } = renderRow(query())
    await user.click(screen.getByRole("button", { name: "Run query A" }))
    expect(onRun).toHaveBeenCalled()
  })

  it("shows a field error and disables Run", () => {
    renderRow(query({ aggregation: { aggregator: "avg", condition: null, bucket: "" } }))
    expect(screen.getByRole("button", { name: "Run query A" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a bucket such as 1m, 30s, or 60000")
  })

  it("shows samples and time after a run, left of the copy button", () => {
    const q = query()
    renderRow(q, fulfilled(q))
    const summary = screen.getByText("1,440 samples · 12 ms")
    const copy = screen.getByRole("button", { name: "Copy query A as a TS.RANGE command" })
    expect(summary.closest("header")).toBe(copy.closest("header"))
    expect(summary.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Nothing is left to say under the query.
    expect(screen.getByRole("region", { name: "Query A" }).querySelector("footer")).toBeNull()
  })

  it("shows no summary or samples table before a run", () => {
    renderRow(query())
    expect(screen.getByText("Not run yet")).toBeInTheDocument()
    expect(screen.queryByText(/samples ·/)).toBeNull()
    expect(screen.queryByText("Samples")).toBeNull()
  })

  it("puts the samples table below Advanced after a run, but not after a failed one", () => {
    const q = query()
    const { view } = renderRow(q, fulfilled(q))
    const samples = screen.getByText("Samples")
    expect(screen.getByText("Advanced").compareDocumentPosition(samples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    view.rerender(<RangeQueryRow {...renderProps(q, fulfilled(q, { status: "failed", samples: [], error: "boom" }))} />)
    expect(screen.queryByText("Samples")).toBeNull()
  })

  it("shows the truncation note", () => {
    const q = query()
    renderRow(q, fulfilled(q, { truncated: true }))
    expect(screen.getByText(/First 100,000 samples: aggregate or shorten the range to see the rest\./)).toBeInTheDocument()
  })

  it("marks a run edited since", () => {
    const q = query()
    renderRow({ ...q, key: "cpu:2" }, fulfilled(q))
    expect(screen.getByText("Edited since the last run")).toBeInTheDocument()
  })

  it("shows a run error", () => {
    const q = query()
    renderRow(q, fulfilled(q, { status: "failed", samples: [], error: "TSDB: the key does not exist" }))
    expect(screen.getByText("TSDB: the key does not exist")).toBeInTheDocument()
  })

  it("shows a running state", () => {
    const q = query()
    renderRow(q, fulfilled(q, { status: "pending" }))
    expect(screen.getByText("Running…")).toBeInTheDocument()
  })

  it("copies a quoted command for a key with a space", async () => {
    const props = renderProps(query({ key: "my key" }))
    render(<RangeQueryRow {...props} range={{ kind: "all" }} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Copy query A as a TS.RANGE command" }))
    await expect(navigator.clipboard.readText()).resolves.toBe("TS.RANGE \"my key\" - +")
  })

  it("lists key suggestions", async () => {
    const suggestKeys = vi.fn(async () => ["cpu:1", "cpu:2"])
    const { user, view } = renderRow(query({ key: "cpu" }), undefined, { suggestKeys })
    await user.click(screen.getByRole("combobox", { name: "Key for query A" }))
    await waitFor(() => expect(view.container.querySelector("option[value=\"cpu:2\"]")).not.toBeNull())
    expect(suggestKeys).toHaveBeenCalledWith("cpu")
  })

  it("looks up no keys until three characters are typed", async () => {
    const suggestKeys = vi.fn(async () => ["cpu:1"])
    const { user, view } = renderRow(query({ key: "cp" }), undefined, { suggestKeys })
    const input = screen.getByRole("combobox", { name: "Key for query A" })
    await user.click(input)
    fireEvent.change(input, { target: { value: "ab" } })
    // Past the delay a lookup would wait for.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(suggestKeys).not.toHaveBeenCalled()
    expect(view.container.querySelector("datalist option")).toBeNull()
  })

  it("runs on Mod-Enter in the key field but not on Enter", () => {
    const { onRun } = renderRow(query())
    const input = screen.getByRole("combobox", { name: "Key for query A" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onRun).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true })
    expect(onRun).toHaveBeenCalledTimes(1)
  })

  it("hides the body when collapsed and toggles visibility on the chart", async () => {
    const { user, onChange } = renderRow(query({ collapsed: true }))
    expect(screen.queryByRole("combobox", { name: "Key for query A" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Hide query A" }))
    expect(onChange).toHaveBeenCalledWith({ enabled: false })
  })
})
