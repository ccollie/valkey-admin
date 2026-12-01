import { seriesStats, type GraphSeries } from "../timeseries-chart/chart-data"
import type { ChartOverlay } from "../timeseries-chart/chart-overlay"
import type { AnomaliesRun } from "@/state/valkey-features/anomalies/anomaliesSlice"

export interface AnomaliesChart {
  chart: { series: GraphSeries[]; totalSeries: number }
  overlay: ChartOverlay | null
}

const NOTHING: AnomaliesChart = { chart: { series: [], totalSeries: 0 }, overlay: null }

// The run's key as one line, with a marker on each anomaly (▲ above, ▼ below) and, for a fence
// method with Fences on, the normal band behind it. A pending re-run keeps the previous result
// until the new one arrives; a failed run (a missing key, too few samples) draws nothing.
//
// The series is named and keyed by the key the run was made with, so editing the query does not
// relabel the line already drawn, and a hidden line stays hidden across runs of the same key.
export function buildAnomaliesChart(run: AnomaliesRun | null, showFences: boolean, color: string): AnomaliesChart {
  const result = run?.result
  if (!run || !result) return NOTHING

  const { key, method } = run.command
  const points = result.points.map(([t, v]) => ({ t, v }))
  const series: GraphSeries = {
    key,
    name: key,
    labels: { key },
    color,
    stats: seriesStats(points.map(({ v }) => v ?? NaN)),
    points,
    group: `${key} · ${method}`,
    legendName: key,
  }

  return {
    chart: { series: [series], totalSeries: 1 },
    overlay: {
      markers: result.anomalies.map(({ t, value, signal }) => ({ t, v: value, direction: signal })),
      band: showFences ? result.fences : null,
    },
  }
}
