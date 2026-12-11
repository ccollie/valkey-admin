import { describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { KeyPickerDialog, type KeyPickerSource } from "./key-picker-dialog"
import type { RangeSeriesResult } from "@/state/valkey-features/range/rangeRequests"
import type { RangeSeriesRow } from "@common/src/timeseries-range"

// The selector editor is covered by its own tests. This stand-in is a textarea where Enter submits,
// plus a button that accepts a selector from the metrics explorer the way the editor reports one.
vi.mock("../series-filter/series-filter-input", () => ({
  SeriesFilterInput: ({ value, onChange, onSubmit, onExplorerAccept, "aria-label": label }: {
    value: string
    onChange: (v: string) => void
    onSubmit: () => void
    onExplorerAccept?: (v: string) => void
    "aria-label": string
  }) => (
    <>
      <textarea
        aria-label={label}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            onSubmit()
          }
        }}
        value={value}
      />
      <button
        onClick={() => {
          onChange("cpu{env=\"prod\"}")
          onExplorerAccept?.("cpu{env=\"prod\"}")
        }}
        type="button"
      >
        Explorer accept
      </button>
    </>
  ),
}))

const ROWS: RangeSeriesRow[] = [
  { key: "k:1", labels: { __name__: "cpu", env: "prod", pod: "a" } },
  { key: "k:2", labels: { __name__: "cpu", env: "prod", pod: "b" } },
]
const result = (rows: RangeSeriesRow[] = ROWS, total = rows.length): RangeSeriesResult => ({ rows, total })

interface HarnessProps {
  findSeries: KeyPickerSource["findSeries"]
  initial?: string
  onPick?: (key: string) => void
  onSelectorChange?: (selector: string) => void
}

// Keeps the selector, as the RANGE view does.
function Harness({ findSeries, initial = "", onPick = () => {}, onSelectorChange }: HarnessProps) {
  const [selector, setSelector] = useState(initial)
  const source: KeyPickerSource = {
    findSeries,
    lookupNames: async () => ({ names: [], hasMore: false }),
    labelStats: vi.fn(),
    selector,
    onSelectorChange: (next) => {
      setSelector(next)
      onSelectorChange?.(next)
    },
  }
  return <KeyPickerDialog onClose={() => {}} onPick={onPick} open source={source} />
}

const renderPicker = (props: Partial<HarnessProps> = {}) => {
  const findSeries = props.findSeries ?? vi.fn(async () => result())
  const onPick = vi.fn()
  const onSelectorChange = vi.fn()
  const view = render(<Harness findSeries={findSeries} onPick={onPick} onSelectorChange={onSelectorChange} {...props} />)
  return { findSeries, onPick, onSelectorChange, view, user: userEvent.setup() }
}

const selectorBox = () => screen.getByRole("textbox", { name: "Series selector" })
const searchBox = () => screen.getByRole("combobox", { name: "Search keys and labels" })

describe("KeyPickerDialog", () => {
  it("is titled and focuses the selector on open", () => {
    renderPicker()
    expect(screen.getByRole("dialog", { name: "Pick a key" })).toBeInTheDocument()
    expect(screen.getByText("Write a series selector, then pick a series.")).toBeInTheDocument()
    expect(selectorBox()).toHaveFocus()
  })

  it("shows the empty state for an empty selector and does not search", () => {
    const { findSeries } = renderPicker()
    expect(screen.getByText("Write a series selector to find keys, e.g. go_threads{pod=\"…\"}.")).toBeInTheDocument()
    expect(findSeries).not.toHaveBeenCalled()
  })

  it("searches 400 ms after typing and lists rows with their distinct labels", async () => {
    const { findSeries, onSelectorChange, user } = renderPicker()
    await user.type(selectorBox(), "cpu")
    expect(onSelectorChange).toHaveBeenLastCalledWith("cpu")
    expect(findSeries).not.toHaveBeenCalled()
    await waitFor(() => expect(findSeries).toHaveBeenCalledWith("cpu"))
    expect(findSeries).toHaveBeenCalledTimes(1)
    expect(await screen.findByText("2 series")).toBeInTheDocument()
    expect(screen.getByText("All share:")).toBeInTheDocument()
    expect(screen.getByText("env=prod")).toBeInTheDocument()
    expect(screen.getByRole("option", { name: /k:1/ })).toHaveTextContent("pod=a")
    expect(screen.getByRole("option", { name: /k:2/ })).toHaveTextContent("pod=b")
    expect(screen.getByRole("option", { name: /k:2/ })).not.toHaveTextContent("env=prod")
  })

  it("searches at once on Enter", async () => {
    const { findSeries, user } = renderPicker()
    await user.type(selectorBox(), "cpu{enter}")
    expect(findSeries).toHaveBeenCalledWith("cpu")
  })

  it("searches a carried-over selector on open", async () => {
    const { findSeries } = renderPicker({ initial: "cpu" })
    expect(findSeries).toHaveBeenCalledWith("cpu")
    expect(await screen.findByText("2 series")).toBeInTheDocument()
  })

  it("searches at once when the metrics explorer gives a selector", async () => {
    const { findSeries, user } = renderPicker()
    await user.click(screen.getByRole("button", { name: "Explorer accept" }))
    expect(findSeries).toHaveBeenCalledWith("cpu{env=\"prod\"}")
    expect(findSeries).toHaveBeenCalledTimes(1)
  })

  it("shows the capped count", async () => {
    const rows = Array.from({ length: 1000 }, (_, i): RangeSeriesRow => ({ key: `k:${i}`, labels: { pod: String(i) } }))
    renderPicker({ initial: "cpu", findSeries: async () => result(rows, 4210) })
    expect(await screen.findByText("Showing the first 1,000 of 4,210 series")).toBeInTheDocument()
  })

  it("says the search covers only the listed series when the list is capped", async () => {
    const rows = Array.from({ length: 1000 }, (_, i): RangeSeriesRow => ({ key: `k:${i}`, labels: { pod: String(i) } }))
    const { user } = renderPicker({ initial: "cpu", findSeries: async () => result(rows, 4210) })
    await screen.findByText("Showing the first 1,000 of 4,210 series")
    await user.type(searchBox(), "nothing")
    expect(screen.getByText("None of the first 1,000 series match the search. Narrow the selector to search the rest.")).toBeInTheDocument()
  })

  it("narrows rows with the search box", async () => {
    const { user } = renderPicker({ initial: "cpu" })
    await screen.findByText("2 series")
    await user.type(searchBox(), "B")
    expect(screen.queryByRole("option", { name: /k:1/ })).not.toBeInTheDocument()
    expect(screen.getByRole("option", { name: /k:2/ })).toBeInTheDocument()
    await user.clear(searchBox())
    await user.type(searchBox(), "nothing")
    expect(screen.getByText("No series match the search.")).toBeInTheDocument()
  })

  it("says when no series match the selector", async () => {
    renderPicker({ initial: "cpu", findSeries: async () => result([], 0) })
    expect(await screen.findByText("No series match this selector.")).toBeInTheDocument()
  })

  it("shows the error under the selector", async () => {
    renderPicker({ initial: "cpu", findSeries: async () => { throw new Error("TSDB: please provide at least one matcher") } })
    expect(await screen.findByRole("alert")).toHaveTextContent("TSDB: please provide at least one matcher")
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
  })

  it("keeps the newest answer when an older one arrives late", async () => {
    let resolveFirst: (r: RangeSeriesResult) => void = () => {}
    const findSeries = vi.fn((selector: string) => selector === "a"
      ? new Promise<RangeSeriesResult>((resolve) => { resolveFirst = resolve })
      : Promise.resolve(result([ROWS[1]])))
    const { user } = renderPicker({ findSeries })
    await user.type(selectorBox(), "a{enter}")
    await user.type(selectorBox(), "b{enter}")
    expect(await screen.findByText("1 series")).toBeInTheDocument()
    resolveFirst(result(ROWS))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByText("1 series")).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /k:1/ })).not.toBeInTheDocument()
  })

  it("keeps the list and says it is searching while a new search runs", async () => {
    let resolveSecond: (r: RangeSeriesResult) => void = () => {}
    const findSeries = vi.fn((selector: string) => selector === "cpu"
      ? Promise.resolve(result())
      : new Promise<RangeSeriesResult>((resolve) => { resolveSecond = resolve }))
    const { user } = renderPicker({ initial: "cpu", findSeries })
    await screen.findByText("2 series")
    await user.type(selectorBox(), "x{enter}")
    expect(screen.getByText("Searching…")).toBeInTheDocument()
    expect(screen.getByRole("option", { name: /k:1/ })).toBeInTheDocument()
    resolveSecond(result([ROWS[1]]))
    expect(await screen.findByText("1 series")).toBeInTheDocument()
    expect(screen.queryByText("Searching…")).not.toBeInTheDocument()
  })

  it("picks a row by click", async () => {
    const { onPick, user } = renderPicker({ initial: "cpu" })
    await user.click(await screen.findByRole("option", { name: /k:2/ }))
    expect(onPick).toHaveBeenCalledWith("k:2")
  })

  it("picks a row with Down and Enter", async () => {
    const { onPick, user } = renderPicker({ initial: "cpu" })
    await screen.findByText("2 series")
    await user.click(searchBox())
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(screen.getByRole("option", { name: /k:2/ })).toHaveAttribute("aria-selected", "true")
    await user.keyboard("{Enter}")
    expect(onPick).toHaveBeenCalledWith("k:2")
  })

  it("keeps Enter from submitting an enclosing form", async () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const findSeries = vi.fn(async () => result())
    render(<form onSubmit={submit}><Harness findSeries={findSeries} initial="cpu" /></form>)
    const user = userEvent.setup()
    await screen.findByText("2 series")
    await user.type(selectorBox(), "{enter}")
    await user.type(searchBox(), "x{enter}")
    expect(submit).not.toHaveBeenCalled()
  })

  it("closing while a search is pending is harmless", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    let resolve: (r: RangeSeriesResult) => void = () => {}
    const { view } = renderPicker({ initial: "cpu", findSeries: () => new Promise((r) => { resolve = r }) })
    view.unmount()
    resolve(result())
    await new Promise((r) => setTimeout(r, 0))
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
