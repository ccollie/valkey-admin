import { configureStore } from "@reduxjs/toolkit"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { Provider } from "react-redux"
import { describe, expect, it } from "vitest"
import { VALKEY } from "@common/src/constants"
import { TsMetrics } from "./ts-metrics"
import type { TsMetric, TsMetricsSource } from "@common/src/timeseries-dashboard"
import timeSeriesDashboardReducer from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

const metric = (section: string, name: string): TsMetric =>
  ({ name, section, description: "", kind: "gauge", value: 1 })

const counter = (section: string, name: string, value: number): TsMetric =>
  ({ name, section, description: "", kind: "counter", value })

const metrics: TsMetric[] = [
  metric("asm", "asm_drain_running"),
  metric("clustermap", "clustermap_age_seconds"),
  metric("task", "task_retention_trim_running"),
  metric("exec", "exec_analysis_running"),
  metric("exec", "exec_fanout_queued"),
  metric("exec", "exec_mrange_queued"),
  metric("fanout", "fanout_operations_total"),
]

const store = () => configureStore({ reducer: { [VALKEY.TIMESERIES_DASHBOARD.name]: timeSeriesDashboardReducer } })

function renderMetrics(
  cluster: boolean,
  source: TsMetricsSource = "debug",
  error: string | null = null,
  listed: TsMetric[] = metrics,
) {
  const props = { cluster, connectionId: "localhost-6379", error, rates: null, source }
  const view = render(<Provider store={store()}><TsMetrics {...props} metrics={listed} /></Provider>)
  // Re-renders with new metrics, as a refresh does.
  return (next: TsMetric[]) => view.rerender(<Provider store={store()}><TsMetrics {...props} metrics={next} /></Provider>)
}

// A group's toggle is named by its section, then its count.
const groupToggle = (section: string) => screen.getByRole("button", { name: new RegExp(`^${section}\\s*\\d`) })
const queryGroupToggle = (section: string) => screen.queryByRole("button", { name: new RegExp(`^${section}\\s*\\d`) })
const search = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Search metrics" }), { target: { value } })

describe("TsMetrics", () => {
  it("leaves out the cluster map, fan-out and slot migration metrics on a standalone server, but lists the TS.MRANGE lane", () => {
    renderMetrics(false)

    for (const section of ["asm", "clustermap", "Cluster Fan-out"]) {
      expect(queryGroupToggle(section)).not.toBeInTheDocument()
    }
    fireEvent.click(groupToggle("Queued Commands"))
    expect(screen.getByText("exec_analysis_running")).toBeInTheDocument()
    expect(screen.queryByText("exec_fanout_queued")).not.toBeInTheDocument()
    expect(screen.getByText("exec_mrange_queued")).toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toBeInTheDocument()
  })

  it("lists the cluster map, fan-out and slot migration metrics in a cluster, but not the TS.MRANGE lane", () => {
    renderMetrics(true)

    for (const section of ["asm", "clustermap", "Cluster Fan-out"]) {
      expect(groupToggle(section)).toBeInTheDocument()
    }
    fireEvent.click(groupToggle("Queued Commands"))
    expect(screen.getByText("exec_fanout_queued")).toBeInTheDocument()
    expect(screen.queryByText("exec_mrange_queued")).not.toBeInTheDocument()
  })

  it("shows one closed group per section, with its metric count, in the module's order", () => {
    renderMetrics(true)

    const toggles = ["asm", "clustermap", "Background Tasks", "Queued Commands", "Cluster Fan-out"].map(groupToggle)
    expect(screen.getAllByRole("button", { expanded: false }).slice(-toggles.length)).toEqual(toggles)
    expect(groupToggle("Queued Commands")).toHaveTextContent("2 metrics")
    expect(groupToggle("Background Tasks")).toHaveTextContent("1 metric")
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
  })

  it("lists a metric's name and value without its kind or rate", () => {
    renderMetrics(false)

    fireEvent.click(groupToggle("Queued Commands"))
    expect(screen.getByRole("row", { name: /exec_analysis_running/ })).toBeInTheDocument()
    expect(screen.queryByRole("columnheader", { name: "Kind" })).not.toBeInTheDocument()
    expect(screen.queryByRole("columnheader", { name: "Per second" })).not.toBeInTheDocument()
    // The value is the last cell, so values line up at the right edge.
    expect(within(screen.getByRole("row", { name: /exec_analysis_running/ })).getAllByRole("cell").at(-1)).toHaveTextContent(/^1$/)
    expect(screen.queryByText("gauge")).not.toBeInTheDocument()
  })

  it("shows a histogram's distribution with its compact observation count in parentheses", () => {
    const histogram: TsMetric = {
      name: "task_optimize_index_duration_seconds",
      section: "task",
      description: "",
      kind: "histogram",
      value: { count: 11_833, sum: 100, buckets: [{ le: 1, count: 11_833 }] },
    }
    renderMetrics(false, "debug", null, [histogram])

    fireEvent.click(groupToggle("Background Tasks"))
    const cells = within(screen.getByRole("row", { name: /task_optimize_index_duration_seconds/ })).getAllByRole("cell")
    expect(cells).toHaveLength(2)
    expect(cells[1]).toHaveTextContent(/^avg .+ · p50 .+ · p99 .+ \(11\.8K obs\)$/)
  })

  it("opens and closes a group from its header", () => {
    renderMetrics(false)

    fireEvent.click(groupToggle("Background Tasks"))
    expect(groupToggle("Background Tasks")).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("task_retention_trim_running")).toBeInTheDocument()

    fireEvent.click(groupToggle("Background Tasks"))
    expect(groupToggle("Background Tasks")).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("task_retention_trim_running")).not.toBeInTheDocument()
  })

  it("keeps the matching groups, opened, while searching, and closes them when the search is cleared", () => {
    renderMetrics(true)

    search("FANOUT")
    expect(queryGroupToggle("Background Tasks")).not.toBeInTheDocument()
    expect(groupToggle("Queued Commands")).toHaveAttribute("aria-expanded", "true")
    expect(groupToggle("Queued Commands")).toHaveTextContent("1 of 2 metrics")
    expect(screen.getByText("exec_fanout_queued")).toBeInTheDocument()
    expect(screen.queryByText("exec_analysis_running")).not.toBeInTheDocument()
    expect(groupToggle("Cluster Fan-out")).toHaveAttribute("aria-expanded", "true")

    search("")
    expect(groupToggle("Background Tasks")).toHaveAttribute("aria-expanded", "false")
    expect(groupToggle("Queued Commands")).toHaveAttribute("aria-expanded", "false")
    expect(groupToggle("Queued Commands")).toHaveTextContent("2 metrics")
  })

  it("says so when no metric matches the search", () => {
    renderMetrics(false)

    search("nothing_like_this")
    expect(screen.getByText("No metrics match \"nothing_like_this\"")).toBeInTheDocument()
  })

  it("hides a group whose metrics are all idle, and counts only the metrics shown", () => {
    renderMetrics(false, "debug", null, [
      counter("rdb", "rdb_save_series_total", 0),
      counter("task", "task_runs_total", 4),
      counter("task", "task_skipped_total", 0),
    ])

    expect(queryGroupToggle("Replication & Persistence Metrics")).not.toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toHaveTextContent("1 metric")
    expect(screen.getByText("2 idle metrics hidden")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch"))
    expect(groupToggle("Replication & Persistence Metrics")).toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toHaveTextContent("2 metrics")
  })

  it("keeps an opened group open across a refresh", () => {
    const refresh = renderMetrics(false)

    fireEvent.click(groupToggle("Background Tasks"))
    refresh([...metrics, metric("task", "task_tombstone_cleanup_running")])

    expect(groupToggle("Background Tasks")).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("task_tombstone_cleanup_running")).toBeInTheDocument()
  })

  it("offers Reset for TS._DEBUG METRICS", () => {
    renderMetrics(false)

    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument()
    expect(screen.queryByText("Reduced metrics from INFO")).not.toBeInTheDocument()
  })

  it("explains the INFO fallback and has no Reset", () => {
    renderMetrics(false, "info", "TSDB: TS._DEBUG is disabled")

    expect(screen.getByText("Reduced metrics from INFO")).toBeInTheDocument()
    expect(screen.getByText(/CONFIG SET ts.debug-mode yes/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Reset" })).not.toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toBeInTheDocument()
  })
})
