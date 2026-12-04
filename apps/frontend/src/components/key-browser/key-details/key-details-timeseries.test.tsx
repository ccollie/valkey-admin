import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import KeyDetailsTimeSeries from "./key-details-timeseries"
import type { TimeSeriesElements } from "@common/src/timeseries"
import { renderWithProviders, setupTestStore } from "@/test/utils/test-utils"

const HOUR = 3_600_000
const NOW = new Date(2026, 10, 24, 12, 0, 0).getTime()
const CONNECTION = "conn-1"
const KEY = "cpu:1"

const elements: TimeSeriesElements = {
  info: {
    totalSamples: 2,
    memoryUsage: 1123,
    firstTimestamp: NOW - 2 * HOUR,
    lastTimestamp: NOW - HOUR,
    retentionTime: 0,
    chunkCount: 1,
    chunkSize: 4096,
    chunkType: "compressed",
    encoding: "chimp",
    duplicatePolicy: "block",
    labels: {},
    sourceKey: null,
    rules: [],
  },
  samples: [[NOW - 2 * HOUR, 1], [NOW - HOUR, 2]],
}

const renderPanel = () => {
  const store = setupTestStore()
  renderWithProviders(
    <KeyDetailsTimeSeries
      connectionId={CONNECTION}
      readOnly={false}
      selectedKey={KEY}
      selectedKeyInfo={{ name: KEY, type: "TSDB-TYPE", ttl: -1, size: 100, elements }}
    />,
    { store },
  )
  return { store, user: userEvent.setup() }
}

type Store = ReturnType<typeof setupTestStore>
const rangeOf = (store: Store) =>
  (store.getState()[VALKEY.KEYS.name] as Record<string, { timeSeriesRanges?: Record<string, unknown> }>)[CONNECTION]
    ?.timeSeriesRanges?.[KEY] as { view: unknown; query: unknown } | undefined

const chartSection = () => screen.getByRole("heading", { name: "Chart" }).closest("section") as HTMLElement
const timeRange = () => screen.getByRole("button", { name: /^Time range:/ })

describe("KeyDetailsTimeSeries chart controls", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("sits above the Chart card, not in it, and stays when the card collapses", async () => {
    const { user } = renderPanel()
    expect(within(chartSection()).queryByRole("button", { name: /^Time range:/ })).toBeNull()
    expect(within(chartSection()).queryByRole("combobox", { name: "Aggregation" })).toBeNull()
    expect(timeRange().compareDocumentPosition(chartSection()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // In a box of their own, which the Chart card's collapse leaves alone.
    const controls = screen.getByRole("group", { name: "Time range and aggregation" })
    expect(within(controls).getByRole("button", { name: /^Time range:/ })).toBeInTheDocument()
    expect(within(controls).getByRole("combobox", { name: "Aggregation" })).toBeInTheDocument()

    await user.click(within(chartSection()).getByRole("button", { name: "Collapse section" }))
    expect(timeRange()).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Aggregation" })).toBeInTheDocument()
    expect(screen.getByRole("combobox", { name: "Bucket duration" })).toBeDisabled()
  })

  it("heads the raw samples' value column Value", () => {
    renderPanel()
    const samples = screen.getByRole("heading", { name: "Samples" }).closest("section") as HTMLElement
    expect(within(samples).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(
      expect.arrayContaining(["Timestamp", "Value"]),
    )
  })

  it("opens on Latest samples, with no window menu", () => {
    const { store } = renderPanel()
    expect(timeRange()).toHaveAccessibleName("Time range: Latest samples")
    expect(screen.queryByRole("combobox", { name: "Time window" })).toBeNull()
    expect(rangeOf(store)).toBeUndefined()
  })

  it("queries a picked range ending now, then goes back to the fetched samples", async () => {
    const { store, user } = renderPanel()
    await user.click(timeRange())
    await user.click(screen.getByRole("button", { name: "Last 1 hour" }))
    expect(rangeOf(store)).toMatchObject({
      view: { range: { kind: "relative", durationMs: HOUR }, aggregator: "raw" },
      query: { from: NOW - HOUR, to: NOW },
    })
    expect(timeRange()).toHaveAccessibleName("Time range: Last 1 hour")

    await user.click(timeRange())
    await user.click(screen.getByRole("button", { name: "Latest samples" }))
    expect(rangeOf(store)).toBeUndefined()
  })

  it("keeps the range when the aggregation changes", async () => {
    const { store, user } = renderPanel()
    await user.click(timeRange())
    await user.click(screen.getByRole("button", { name: "All data" }))
    await user.selectOptions(screen.getByRole("combobox", { name: "Aggregation" }), "avg")
    expect(rangeOf(store)).toMatchObject({ view: { range: { kind: "all" }, aggregator: "avg" } })
    expect(screen.getByRole("combobox", { name: "Bucket duration" })).toBeEnabled()
  })
})
