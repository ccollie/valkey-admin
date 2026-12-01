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
// The series is named and keyed by the key that produced the result, not the key of a re-run still
// pending, so the line is never labelled with a key it was not scored under, and a hidden line
// stays hidden across runs of the same key.
export function buildAnomaliesChart(run: AnomaliesRun | null, showFences: boolean, color: string): AnomaliesChart {
  const result = run?.result
  const command = run?.resultCommand
  if (!result || !command) return NOTHING

  const { key, method } = command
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
