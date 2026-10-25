import { configureStore } from "@reduxjs/toolkit"
import { render, screen } from "@testing-library/react"
import { Provider } from "react-redux"
import { describe, expect, it } from "vitest"
import { VALKEY } from "@common/src/constants"
import { TsMetrics } from "./ts-metrics"
import type { TsMetric, TsMetricsSource } from "@common/src/timeseries-dashboard"
import timeSeriesDashboardReducer from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

const metric = (section: string, name: string): TsMetric =>
  ({ name, section, description: "", kind: "gauge", value: 1 })

const metrics: TsMetric[] = [
  metric("asm", "asm_drain_running"),
  metric("clustermap", "clustermap_age_seconds"),
  metric("task", "task_retention_trim_running"),
  metric("exec", "exec_analysis_running"),
  metric("exec", "exec_fanout_queued"),
  metric("fanout", "fanout_operations_total"),
]

function renderMetrics(cluster: boolean, source: TsMetricsSource = "debug", error: string | null = null) {
  const store = configureStore({ reducer: { [VALKEY.TIMESERIES_DASHBOARD.name]: timeSeriesDashboardReducer } })
  render(
    <Provider store={store}>
      <TsMetrics
        cluster={cluster}
        connectionId="localhost-6379"
        error={error}
        metrics={metrics}
        rates={null}
        source={source}
      />
    </Provider>,
  )
}

describe("TsMetrics", () => {
  it("leaves out the cluster map, fan-out and slot migration metrics and their tabs on a standalone server", () => {
    renderMetrics(false)

    for (const name of ["asm_drain_running", "clustermap_age_seconds", "exec_fanout_queued", "fanout_operations_total"]) {
      expect(screen.queryByText(name)).not.toBeInTheDocument()
    }
    for (const tab of ["asm", "clustermap", "fanout"]) {
      expect(screen.queryByRole("button", { name: tab })).not.toBeInTheDocument()
    }
    for (const name of ["task_retention_trim_running", "exec_analysis_running"]) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    expect(screen.getByRole("button", { name: "exec" })).toBeInTheDocument()
  })

  it("lists the cluster map, fan-out and slot migration metrics in a cluster", () => {
    renderMetrics(true)

    for (const name of ["asm_drain_running", "clustermap_age_seconds", "exec_fanout_queued", "fanout_operations_total"]) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    for (const tab of ["asm", "clustermap", "fanout"]) {
      expect(screen.getByRole("button", { name: tab })).toBeInTheDocument()
    }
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
    expect(screen.getByText("task_retention_trim_running")).toBeInTheDocument()
  })
})
