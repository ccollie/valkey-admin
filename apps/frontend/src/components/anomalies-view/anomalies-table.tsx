import { Typography } from "../ui/typography"
import { formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import type { Anomaly } from "@common/src/timeseries-outliers"
import { cn } from "@/lib/utils"

// The table stays quick to render however many anomalies the run found.
export const MAX_TABLE_ROWS = 500

const COLUMNS = [
  { header: "Time", align: "text-left" },
  // The raw timestamp, unformatted, so it can be pasted into a command such as TS.RANGE.
  { header: "Epoch (ms)", align: "text-left" },
  { header: "Value", align: "text-right" },
  { header: "Direction", align: "text-left" },
  { header: "Score", align: "text-right" },
] as const

// The run's anomalies in time order, the first MAX_TABLE_ROWS of them.
export function AnomaliesTable({ anomalies }: { anomalies: Anomaly[] }) {
  if (anomalies.length === 0) {
    return <Typography className="text-muted-foreground" variant="bodySm">No anomalies found.</Typography>
  }

  const rows = [...anomalies].sort((a, b) => a.t - b.t).slice(0, MAX_TABLE_ROWS)
  return (
    <div className="flex flex-col gap-2">
      <div className="max-h-96 overflow-auto rounded-md border border-border">
        <table aria-label="Anomalies" className="w-full text-sm">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b-2 dark:border-tw-dark-border">
              {COLUMNS.map(({ header, align }) => (
                <th className={cn("px-4 py-2 text-xs font-bold", align)} key={header} scope="col">{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr className="border-b transition-colors hover:bg-muted/50 dark:border-tw-dark-border" key={a.t}>
                <td className="px-4 py-2 font-mono text-xs tabular-nums">{formatSampleTime(a.t)}</td>
                <td className="px-4 py-2 font-mono text-xs tabular-nums text-muted-foreground">{a.t}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{formatSampleValue(a.value)}</td>
                <td className="px-4 py-2">{a.signal > 0 ? "▲ above" : "▼ below"}</td>
                <td className="px-4 py-2 text-right font-mono tabular-nums">{a.score.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {anomalies.length > MAX_TABLE_ROWS && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          Showing the first {MAX_TABLE_ROWS.toLocaleString()} of {anomalies.length.toLocaleString()} anomalies.
        </Typography>
      )}
    </div>
  )
}
