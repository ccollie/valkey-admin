import { afterEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { CARDINALITY, type CardinalityStat, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { MetricList } from "./metric-list"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import type { LabelStatsRequest } from "./explorer-data"
import { LabelStatsError } from "@/state/valkey-features/cardinality/cardinalityRequests"

vi.mock("../timeseries-chart/copy-matcher", () => ({ copyToClipboard: vi.fn() }))

const metricStats = (metrics: CardinalityStat[]): CardinalityStats => ({
  totalSeries: metrics.reduce((sum, m) => sum + m.count, 0),
  totalLabels: 0,
  totalLabelValuePairs: 0,
  seriesCountByMetricName: metrics,
  seriesCountByLabelName: [],
  seriesCountByLabelValuePair: [],
})

const METRICS: CardinalityStat[] = [
  { name: "http_requests_total", count: 3200 },
  { name: "process_cpu_seconds_total", count: 12 },
  { name: "cpu_usage", count: 5 },
  { name: "memory_used", count: 1 },
]

const numbered = (count: number): CardinalityStat[] =>
  Array.from({ length: count }, (_, i) => ({ name: `metric_${String(i).padStart(4, "0")}`, count: count - i }))

function renderList(labelStats: (request: LabelStatsRequest) => Promise<CardinalityStats>) {
  const props = { onExplore: vi.fn(), onUse: vi.fn() }
  const fetcher = vi.fn(labelStats)
  render(<MetricList labelStats={fetcher} {...props} />)
  return { ...props, labelStats: fetcher, user: userEvent.setup({ delay: null }) }
}

const listing = (metrics: CardinalityStat[]) => renderList(async () => metricStats(metrics))

const metricRow = (name: string) => screen.getByRole("row", { name })
const metricNames = () => screen.getAllByRole("row").slice(1).map((row) => row.getAttribute("aria-label"))

const filterInput = () => screen.getByPlaceholderText("Filter metric names…")

// Testing Library's async helpers wait on timers, so the fake ones start once the list has loaded
// and the filter is typed with fireEvent.
const typeFilter = (value: string) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  fireEvent.change(filterInput(), { target: { value } })
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("MetricList", () => {
  it("lists metrics with series counts, most series first", async () => {
    const { labelStats } = listing(METRICS)
    expect(await screen.findByRole("row", { name: "http_requests_total" })).toBeInTheDocument()
    expect(labelStats).toHaveBeenCalledExactlyOnceWith({ filter: "" })
    expect(screen.getByRole("columnheader", { name: "Metric" })).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Series" })).toBeInTheDocument()
    expect(metricNames()).toEqual(["http_requests_total", "process_cpu_seconds_total", "cpu_usage", "memory_used"])
    expect(within(metricRow("http_requests_total")).getByText("3,200")).toBeInTheDocument()
    expect(within(metricRow("memory_used")).getByText("1")).toBeInTheDocument()
  })

  it("focuses the filter box while the metrics load", () => {
    renderList(() => new Promise(() => {}))
    expect(filterInput()).toHaveFocus()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("filters fuzzily once typing has paused for 250 ms", async () => {
    listing(METRICS)
    await screen.findByRole("row", { name: "http_requests_total" })

    typeFilter("used")
    wait(249)
    expect(metricNames()).toHaveLength(4)

    wait(1)
    // The better match comes first, whatever its series count.
    expect(metricNames()).toEqual(["memory_used", "process_cpu_seconds_total"])
  })

  it("bolds the characters the filter matched", async () => {
    listing(METRICS)
    await screen.findByRole("row", { name: "http_requests_total" })

    typeFilter("cpus")
    wait(250)

    const boldIn = (name: string) => [...metricRow(name).querySelectorAll("b")].map((b) => b.textContent)
    expect(boldIn("cpu_usage")).toEqual(["cpu", "s"])
    // The "cpu" run wins over the "c" of "process".
    expect(boldIn("process_cpu_seconds_total")).toEqual(["cpu", "s"])
  })

  it("says so when no metric matches", async () => {
    listing(METRICS)
    await screen.findByRole("row", { name: "http_requests_total" })

    typeFilter("zzz")
    wait(250)

    expect(screen.getByText("No metrics match")).toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("says so when the server has no metrics", async () => {
    listing([])
    expect(await screen.findByText("No metrics found")).toBeInTheDocument()
    expect(screen.queryByText("No metrics match")).not.toBeInTheDocument()
  })

  it("calls onExplore on row click and onUse from the row action", async () => {
    const { onExplore, onUse, user } = listing(METRICS)
    const row = await screen.findByRole("row", { name: "cpu_usage" })

    await user.click(within(row).getByText("cpu_usage"))
    expect(onExplore).toHaveBeenCalledExactlyOnceWith("cpu_usage")

    await user.click(within(row).getByRole("button", { name: "Use metric" }))
    expect(onUse).toHaveBeenCalledExactlyOnceWith("cpu_usage")
    expect(onExplore).toHaveBeenCalledOnce()

    await user.click(within(row).getByRole("button", { name: "Explore metric" }))
    expect(onExplore).toHaveBeenCalledTimes(2)
    expect(onExplore).toHaveBeenLastCalledWith("cpu_usage")
  })

  it("copies the metric name without opening it", async () => {
    const { onExplore, user } = listing(METRICS)
    const row = await screen.findByRole("row", { name: "memory_used" })
    await user.click(within(row).getByRole("button", { name: "Copy metric name" }))
    expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith("memory_used", "metric name")
    expect(onExplore).not.toHaveBeenCalled()
  })

  it("pages by 100 with Show more", async () => {
    const { user } = listing(numbered(250))
    await screen.findByRole("row", { name: "metric_0000" })
    expect(metricNames()).toHaveLength(100)
    expect(screen.queryByRole("row", { name: "metric_0100" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Show more" }))
    expect(metricNames()).toHaveLength(200)
    expect(metricNames()[100]).toBe("metric_0100")

    await user.click(screen.getByRole("button", { name: "Show more" }))
    expect(metricNames()).toHaveLength(250)
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument()
  })

  it("starts over at 100 rows when the filter changes", async () => {
    const { user } = listing(numbered(250))
    await screen.findByRole("row", { name: "metric_0000" })
    await user.click(screen.getByRole("button", { name: "Show more" }))
    expect(metricNames()).toHaveLength(200)

    typeFilter("metric")
    wait(250)

    expect(metricNames()).toHaveLength(100)
  })

  it("notes when the list is cut at 1000", async () => {
    listing(numbered(CARDINALITY.MAX_TOP_N))
    await screen.findByRole("row", { name: "metric_0000" })
    expect(screen.getByText("Showing the 1,000 metrics with the most series")).toBeInTheDocument()
  })

  it("has no cut-off note below 1000 metrics", async () => {
    listing(numbered(CARDINALITY.MAX_TOP_N - 1))
    await screen.findByRole("row", { name: "metric_0000" })
    expect(screen.queryByText(/metrics with the most series/)).not.toBeInTheDocument()
  })

  it("shows the unsupported message", async () => {
    renderList(async () => {
      throw new LabelStatsError("ERR unknown command 'TS.LABELSTATS'", true)
    })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The metrics explorer needs TS.LABELSTATS from the valkey-timeseries module.",
    )
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("shows the message of any other failure", async () => {
    renderList(async () => {
      throw new Error("Timeout has occurred")
    })
    expect(await screen.findByRole("alert")).toHaveTextContent("Timeout has occurred")
  })
})
