import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { resolveRange, type MrangeSample } from "@common/src/timeseries-mrange"
import { QueryChartPanel } from "./query-chart-panel"
import { buildMrangeChart } from "../mrange-view/mrange-chart-data"
import { DEFAULT_LEGEND_SETTINGS } from "./legend-settings"
import type { ComponentProps } from "react"
import type { SeriesChart } from "./series-chart"
import { commandKey, newQuery, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"

type ChartProps = ComponentProps<typeof SeriesChart>

const mocked = vi.hoisted(() => ({ chartProps: [] as ChartProps[] }))

// jsdom has no canvas: the chart is a stand-in that records what it was given.
vi.mock("./series-chart", () => ({
  SeriesChart: (props: ChartProps) => {
    mocked.chartProps.push(props)
    return <div data-testid="series-chart" />
  },
}))

const T = Date.UTC(2026, 9, 20, 1, 10)
const WINDOW = resolveRange({ kind: "absolute", start: T, end: T + 60_000 }, T)

// One query's chart, with one series holding the given samples.
function chartWith(samples: MrangeSample[]) {
  const query = { ...newQuery("q1", "A"), filter: "region=us" }
  const run: MrangeRun = {
    requestId: "r1",
    status: "fulfilled",
    commandKey: commandKey(query),
    series: [{ name: "s1", labels: {}, samples }],
    totalSeries: 1,
    elapsedMs: 3,
    error: null,
  }
  return buildMrangeChart([query], { [query.id]: run })
}

function renderPanel(props: Partial<ComponentProps<typeof QueryChartPanel>> = {}) {
  const handlers = { onZoom: vi.fn(), onShowAllData: vi.fn(), onResetZoom: vi.fn() }
  render(
    <QueryChartPanel
      chart={chartWith([[T, 1], [T + 15_000, 2]])}
      hasRuns
      hidden={new Set()}
      legend={DEFAULT_LEGEND_SETTINGS}
      onChangeLegend={vi.fn()}
      onHiddenChange={vi.fn()}
      window={WINDOW}
      {...handlers}
      {...props}
    />,
  )
  return { ...handlers, ...props, user: userEvent.setup() }
}

beforeEach(() => {
  mocked.chartProps = []
})

describe("QueryChartPanel", () => {
  it("passes onZoom to the chart", () => {
    const { onZoom } = renderPanel()
    expect(mocked.chartProps.at(-1)?.onZoom).toBe(onZoom)
  })

  it("passes the overlay to the chart", () => {
    const overlay = { markers: [{ t: T, v: 1, direction: 1 as const }], band: { lower: 0, upper: 2, center: 1 } }
    renderPanel({ overlay })
    expect(mocked.chartProps.at(-1)?.overlay).toBe(overlay)
  })

  it("the no-samples state offers Show all data and Reset zoom", async () => {
    const { onShowAllData, onResetZoom, user } = renderPanel({ chart: chartWith([]) })
    expect(screen.getByText(/^No samples between/)).toBeInTheDocument()
    expect(screen.queryByTestId("series-chart")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Reset zoom" }))
    expect(onResetZoom).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole("button", { name: "Show all data" }))
    expect(onShowAllData).toHaveBeenCalledTimes(1)
  })

  it("offers no Reset zoom in the no-samples state when not zoomed", () => {
    renderPanel({ chart: chartWith([]), onResetZoom: undefined })
    expect(screen.getByRole("button", { name: "Show all data" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull()
  })

  it("offers Reset zoom when no series matched", () => {
    renderPanel({ chart: buildMrangeChart([], {}) })
    expect(screen.getByText("No series matched.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reset zoom" })).toBeInTheDocument()
  })

  it("keeps Reset zoom out of the chart's own view", () => {
    renderPanel()
    expect(screen.getByTestId("series-chart")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reset zoom" })).toBeNull()
  })

  it("uses the given empty-state wording", () => {
    const { unmount } = render(
      <QueryChartPanel
        chart={buildMrangeChart([], {})}
        hasRuns={false}
        hidden={new Set()}
        legend={DEFAULT_LEGEND_SETTINGS}
        notRunText="Run a query to draw its key here."
        onChangeLegend={vi.fn()}
        onHiddenChange={vi.fn()}
        onShowAllData={vi.fn()}
        onZoom={vi.fn()}
        window={WINDOW}
      />,
    )
    expect(screen.getByText("Run a query to draw its key here.")).toBeInTheDocument()
    unmount()
    renderPanel({ chart: buildMrangeChart([], {}), noSeriesText: "No key returned samples" })
    expect(screen.getByText("No key returned samples.")).toBeInTheDocument()
  })
})
