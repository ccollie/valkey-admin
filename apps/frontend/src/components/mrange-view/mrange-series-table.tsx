import { formatSampleValue } from "../key-browser/key-details/timeseries/format"
import type { MrangeSeries } from "@common/src/timeseries-mrange"

// The latest value that is a number.
const lastValue = (s: MrangeSeries): number | null => {
  for (let i = s.samples.length - 1; i >= 0; i--) {
    const v = s.samples[i][1]
    if (v !== null) return v
  }
  return null
}

const formatLabels = (labels: Record<string, string>) =>
  Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(", ")

interface MrangeSeriesTableProps {
  // The query's letter; series keys on the chart are "<ref>:<series name>".
  queryRef: string
  series: MrangeSeries[]
  onIsolate: (key: string) => void
}

export function MrangeSeriesTable({ queryRef, series, onIsolate }: MrangeSeriesTableProps) {
  const headerClass = "sticky top-0 bg-background px-2 py-1 text-left font-semibold whitespace-nowrap"
  return (
    <div className="max-h-64 overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            <th className={headerClass}>Series</th>
            <th className={headerClass}>Labels</th>
            <th className={`${headerClass} text-right`}>Samples</th>
            <th className={`${headerClass} text-right`}>Last value</th>
          </tr>
        </thead>
        <tbody>
          {series.map((s, idx) => {
            const last = lastValue(s)
            return (
              <tr
                className="cursor-pointer hover:bg-muted"
                key={`${s.name}-${idx}`}
                onClick={() => onIsolate(`${queryRef}:${s.name}`)}
                title="Click to show only this series on the chart"
              >
                <td className="px-2 py-1 font-mono whitespace-nowrap">{s.name}</td>
                <td className="px-2 py-1 font-mono">
                  <span className="block max-w-xl truncate" title={formatLabels(s.labels)}>{formatLabels(s.labels)}</span>
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{s.samples.length.toLocaleString()}</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{last === null ? "—" : formatSampleValue(last)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
