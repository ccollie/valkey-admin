import { describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MetricsExplorerDialog } from "./metrics-explorer-dialog"
import type { CardinalityStat, CardinalityStats } from "@common/src/timeseries-cardinality"
import type { LabelStatsRequest } from "./explorer-data"

const stat = ([name, count]: [string, number]): CardinalityStat => ({ name, count })

const makeStats = (
  metrics: [string, number][],
  pairs: [string, number][] = [],
  focus?: [string, number][],
): CardinalityStats => ({
  totalSeries: metrics.reduce((sum, [, count]) => sum + count, 0),
  totalLabels: 0,
  totalLabelValuePairs: pairs.length,
  seriesCountByMetricName: metrics.map(stat),
  seriesCountByLabelName: [...new Set(pairs.map(([pair]) => pair.slice(0, pair.indexOf("="))))].map((name) => ({ name, count: 0 })),
  seriesCountByLabelValuePair: pairs.map(stat),
  ...(focus && { seriesCountByFocusLabelValue: focus.map(stat) }),
})

const HOSTS: [string, number][] = [["a", 8], ["b", 4]]

// A server with two metrics, cpu and mem, and cpu split over two hosts.
async function fakeStats({ filter, label }: LabelStatsRequest): Promise<CardinalityStats> {
  if (filter === "") return makeStats([["cpu", 12], ["mem", 5]])
  if (filter === "cpu") {
    return label === "host"
      ? makeStats([["cpu", 12]], [], HOSTS)
      : makeStats([["cpu", 12]], [["__name__=cpu", 12], ["host=a", 8], ["host=b", 4]])
  }
  if (filter === "cpu{host=\"a\"}") return makeStats([["cpu", 8]], [["__name__=cpu", 8], ["host=a", 8]])
  if (filter === "{host=\"a\"}") return makeStats([["cpu", 8]], [["host=a", 8]])
  return makeStats([])
}

function renderDialog(initialText: string, labelStats = vi.fn(fakeStats)) {
  const props = { onAccept: vi.fn(), onClose: vi.fn() }
  const view = render(<MetricsExplorerDialog initialText={initialText} labelStats={labelStats} open {...props} />)
  const reopen = (text: string, open: boolean) =>
    view.rerender(<MetricsExplorerDialog initialText={text} labelStats={labelStats} open={open} {...props} />)
  return { ...props, labelStats, reopen, user: userEvent.setup() }
}

const title = (name: string) => screen.getByRole("heading", { name })
const filters = () => screen.getByRole("group", { name: "Filters" })

describe("MetricsExplorerDialog", () => {
  it("opens on the metric list for empty text", async () => {
    const { labelStats } = renderDialog("")
    expect(title("Metrics explorer")).toBeInTheDocument()
    expect(await screen.findByRole("row", { name: "cpu" })).toBeInTheDocument()
    expect(screen.getByRole("row", { name: "mem" })).toBeInTheDocument()
    expect(labelStats).toHaveBeenCalledExactlyOnceWith({ filter: "" })
  })

  it("opens on the label step with pills for cpu{host=\"a\"}", async () => {
    const { labelStats } = renderDialog("cpu{host=\"a\"}")
    expect(title("cpu")).toBeInTheDocument()
    expect(within(filters()).getByText("host=\"a\"")).toBeInTheDocument()
    expect(await screen.findByText("8 series")).toBeInTheDocument()
    expect(screen.queryByPlaceholderText("Filter metric names…")).not.toBeInTheDocument()
    expect(labelStats).toHaveBeenCalledWith({ filter: "cpu{host=\"a\"}" })
  })

  it("titles a selector without a metric Labels", async () => {
    renderDialog("{host=\"a\"}")
    expect(title("Labels")).toBeInTheDocument()
    expect(within(filters()).getByText("host=\"a\"")).toBeInTheDocument()
    expect(await screen.findByText("8 series")).toBeInTheDocument()
  })

  it("opens on the metric list for text it cannot represent", async () => {
    renderDialog("cpu or mem")
    expect(title("Metrics explorer")).toBeInTheDocument()
    expect(await screen.findByRole("row", { name: "cpu" })).toBeInTheDocument()
  })

  it("goes metric → labels → back to metrics", async () => {
    const { labelStats, user } = renderDialog("")
    await user.click(await screen.findByRole("row", { name: "cpu" }))

    expect(title("cpu")).toBeInTheDocument()
    expect(await screen.findByText("12 series")).toBeInTheDocument()
    expect(within(filters()).getByText("No label filters")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Back to all metrics" }))
    expect(title("Metrics explorer")).toBeInTheDocument()
    expect(await screen.findByRole("row", { name: "mem" })).toBeInTheDocument()
    // One request per step: staying put never refetches.
    expect(labelStats.mock.calls.map(([request]) => request)).toEqual([
      { filter: "" },
      { filter: "cpu" },
      { filter: "" },
    ])
  })

  it("accepts the formatted selector", async () => {
    const { onAccept, onClose, user } = renderDialog("cpu")
    await user.click(await screen.findByRole("button", { name: "host" }))
    await user.click(screen.getByRole("button", { name: "\"a\" (8 series)" }))
    expect(await screen.findByText("8 series")).toBeInTheDocument()
    expect(within(filters()).getByText("host=\"a\"")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Use selector" }))
    expect(onAccept).toHaveBeenCalledExactlyOnceWith("cpu{host=\"a\"}")
    // The caller closes the dialog.
    expect(onClose).not.toHaveBeenCalled()
  })

  it("accepts a metric straight from the list", async () => {
    const { onAccept, user } = renderDialog("")
    await user.click(within(await screen.findByRole("row", { name: "mem" })).getByRole("button", { name: "Use metric" }))
    expect(onAccept).toHaveBeenCalledExactlyOnceWith("mem")
  })

  it("closes without accepting on Escape", async () => {
    const { onAccept, onClose, user } = renderDialog("cpu{host=\"a\"}")
    await screen.findByText("8 series")
    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledOnce()
    expect(onAccept).not.toHaveBeenCalled()
  })

  it("closes from the labelled ✕ button", async () => {
    const { onClose, user } = renderDialog("")
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("cancels the Filter… editor on Escape without closing the dialog", async () => {
    const { onClose, user } = renderDialog("cpu")
    const host = within(await screen.findByRole("row", { name: "host" }))
    await user.click(host.getByRole("button", { name: "Filter…" }))
    expect(host.getByRole("combobox", { name: "Value" })).toHaveFocus()

    await user.keyboard("{Escape}")
    expect(host.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument()
    expect(host.getByRole("button", { name: "Filter…" })).toBeInTheDocument()
    expect(title("cpu")).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("starts over from the new text each time it opens", async () => {
    const { reopen, user } = renderDialog("")
    await user.click(await screen.findByRole("row", { name: "cpu" }))
    expect(title("cpu")).toBeInTheDocument()

    reopen("", false)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()

    reopen("", true)
    expect(title("Metrics explorer")).toBeInTheDocument()
    expect(await screen.findByRole("row", { name: "mem" })).toBeInTheDocument()

    reopen("", false)
    reopen("cpu{host=\"a\"}", true)
    expect(title("cpu")).toBeInTheDocument()
    expect(within(filters()).getByText("host=\"a\"")).toBeInTheDocument()
    expect(await screen.findByText("8 series")).toBeInTheDocument()
  })
})
