import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TsMetrics } from "./ts-metrics"
import type { TsMetric, TsMetricsSource } from "@common/src/timeseries-dashboard"
import type { TsMetricRate } from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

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

function renderMetrics(
  cluster: boolean,
  source: TsMetricsSource = "debug",
  error: string | null = null,
  listed: TsMetric[] = metrics,
  extra: { rates?: Record<string, TsMetricRate>; primaries?: string[] } = {},
) {
  const props = { cluster, error, rates: extra.rates ?? null, source, primaries: extra.primaries }
  const view = render(<TsMetrics {...props} metrics={listed} />)
  // Re-renders with new metrics, as a refresh does.
  return (next: TsMetric[]) => view.rerender(<TsMetrics {...props} metrics={next} />)
}

// A group's toggle is named by its section, then its count.
const groupToggle = (section: string) => screen.getByRole("button", { name: new RegExp(`^${section}\\s*\\d`) })
const queryGroupToggle = (section: string) => screen.queryByRole("button", { name: new RegExp(`^${section}\\s*\\d`) })
const search = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Search metrics" }), { target: { value } })

describe("TsMetrics", () => {
  it("leaves out the cluster map, fan-out and slot migration metrics on a standalone server, but lists the TS.MRANGE lane", () => {
    renderMetrics(false)

    for (const section of ["asm", "Cluster Map", "Cluster Fan-out"]) {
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

    for (const section of ["asm", "Cluster Map", "Cluster Fan-out"]) {
      expect(groupToggle(section)).toBeInTheDocument()
    }
    fireEvent.click(groupToggle("Queued Commands"))
    expect(screen.getByText("exec_fanout_queued")).toBeInTheDocument()
    expect(screen.queryByText("exec_mrange_queued")).not.toBeInTheDocument()
  })

  it("shows one closed group per section, with its metric count, in the module's order", () => {
    renderMetrics(true)

    const toggles = ["asm", "Cluster Map", "Background Tasks", "Queued Commands", "Cluster Fan-out"].map(groupToggle)
    expect(screen.getAllByRole("button", { expanded: false }).slice(-toggles.length)).toEqual(toggles)
    expect(groupToggle("Queued Commands")).toHaveTextContent("2 metrics")
    expect(groupToggle("Background Tasks")).toHaveTextContent("1 metric")
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.queryByRole("tab")).not.toBeInTheDocument()
  })

  it("lists a metric's name and value in two cells, with no kind or rate column", () => {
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

  it("hides a group whose metrics are all unused, and counts only the metrics shown", () => {
    renderMetrics(false, "debug", null, [
      counter("rdb", "rdb_save_series_total", 0),
      counter("task", "task_runs_total", 4),
      counter("task", "task_skipped_total", 0),
    ])

    expect(queryGroupToggle("Replication & Persistence Metrics")).not.toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toHaveTextContent("1 metric")
    expect(screen.getByText("2 unused metrics hidden")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("switch"))
    expect(groupToggle("Replication & Persistence Metrics")).toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toHaveTextContent("2 metrics")
  })

  it("follows a counter's total with its rate over the last refresh interval, in the counter's unit", () => {
    renderMetrics(false, "debug", null, [
      counter("task", "task_runs_total", 1200),
      counter("task", "task_skipped_total", 4),
      counter("fanout", "fanout_request_sent_bytes_total", 4096),
    ], { rates: { task_runs_total: { perSec: 2.5, interval: null } } })

    fireEvent.click(groupToggle("Background Tasks"))
    const value = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) })).getAllByRole("cell").at(-1)
    expect(value("task_runs_total")).toHaveTextContent(/^1,200 · 2\.5\/s$/)
    // No rate until a second refresh.
    expect(value("task_skipped_total")).toHaveTextContent(/^4$/)
  })

  it("keeps a counter that has moved listed while it is still", () => {
    renderMetrics(false, "debug", null, [counter("task", "task_runs_total", 3)], {
      rates: { task_runs_total: { perSec: 0, interval: null } },
    })

    fireEvent.click(groupToggle("Background Tasks"))
    expect(screen.getByRole("row", { name: /task_runs_total/ })).toHaveTextContent("3 · 0/s")
  })

  describe("a gauge in a cluster", () => {
    const gauge = (value: Record<string, number>): TsMetric =>
      ({ name: "exec_fanout_queued", section: "exec", description: "", kind: "gauge", value })
    const valueCell = () => within(screen.getByRole("row", { name: /exec_fanout_queued/ })).getAllByRole("cell").at(-1)!

    it("leads with the value every node shares", () => {
      renderMetrics(true, "debug", null, [gauge({ "10.0.0.1:6379": 0, "10.0.0.2:6379": 0 })])

      fireEvent.click(groupToggle("Queued Commands"))
      expect(valueCell()).toHaveTextContent(/^all 2 nodes0Show 2 nodes$/)
    })

    it("leads with the highest node, and lists every node, replicas marked, on request", () => {
      renderMetrics(true, "debug", null, [gauge({ "10.0.0.1:6379": 1, "10.0.0.2:6379": 7, "10.0.0.9:6379": 0 })], {
        primaries: ["10.0.0.1:6379", "10.0.0.2:6379"],
      })

      fireEvent.click(groupToggle("Queued Commands"))
      expect(valueCell()).toHaveTextContent(/^highest, 10\.0\.0\.2:63797/)
      expect(screen.queryByText("10.0.0.9:6379 (replica)")).not.toBeInTheDocument()

      fireEvent.click(within(valueCell()).getByRole("button", { name: "Show 3 nodes" }))
      expect(screen.getByText("10.0.0.9:6379 (replica)")).toBeInTheDocument()
      expect(screen.getByText("10.0.0.1:6379")).toBeInTheDocument()
      expect(within(valueCell()).getByRole("button", { name: "Hide nodes" })).toHaveAttribute("aria-expanded", "true")
    })

    it("marks no replicas when no node address matches a primary's", () => {
      renderMetrics(true, "debug", null, [gauge({ "node-a:6379": 1, "node-b:6379": 2 })], {
        primaries: ["10.0.0.1:6379"],
      })

      fireEvent.click(groupToggle("Queued Commands"))
      fireEvent.click(within(valueCell()).getByRole("button", { name: "Show 2 nodes" }))
      expect(screen.queryByText(/\(replica\)/)).not.toBeInTheDocument()
    })

    it("calls the latest of a timestamp gauge the latest", () => {
      const now = Math.floor(Date.now() / 1000)
      renderMetrics(true, "debug", null, [{
        name: "task_retention_trim_last_completed_timestamp_seconds",
        section: "task",
        description: "",
        kind: "gauge",
        value: { "10.0.0.1:6379": now - 60, "10.0.0.2:6379": 0 },
      }])

      fireEvent.click(groupToggle("Background Tasks"))
      expect(screen.getByText("latest, 10.0.0.1:6379")).toBeInTheDocument()
    })
  })

  it("keeps an opened group open across a refresh", () => {
    const refresh = renderMetrics(false)

    fireEvent.click(groupToggle("Background Tasks"))
    refresh([...metrics, metric("task", "task_tombstone_cleanup_running")])

    expect(groupToggle("Background Tasks")).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("task_tombstone_cleanup_running")).toBeInTheDocument()
  })

  it("has no INFO note for TS._DEBUG METRICS", () => {
    renderMetrics(false)

    expect(screen.queryByText("Reduced metrics from INFO")).not.toBeInTheDocument()
  })

  it("explains the INFO fallback", () => {
    renderMetrics(false, "info", "TSDB: TS._DEBUG is disabled")

    expect(screen.getByText("Reduced metrics from INFO")).toBeInTheDocument()
    expect(screen.getByText(/CONFIG SET ts.debug-mode yes/)).toBeInTheDocument()
    expect(groupToggle("Background Tasks")).toBeInTheDocument()
  })
})
