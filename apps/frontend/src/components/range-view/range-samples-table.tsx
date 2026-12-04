import { useState } from "react"
import { ChevronRight } from "lucide-react"
import { Typography } from "../ui/typography"
import { formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import type { RangeRun } from "@/state/valkey-features/range/rangeSlice"

// Rendering thousands of rows adds nothing the chart doesn't already show, as in the key browser.
export const MAX_SAMPLE_ROWS = 1000

interface RangeSamplesTableProps {
  queryRef: string
  run: RangeRun
}

// The samples, or buckets, a query's latest run returned, newest first, folded away like Advanced.
// The rows are rendered only while the section is open, since a run may return 100,000 samples.
export function RangeSamplesTable({ queryRef, run }: RangeSamplesTableProps) {
  const [open, setOpen] = useState(false)
  const { samples } = run
  const aggregation = run.command.aggregation
  const shown = samples.length > MAX_SAMPLE_ROWS
    ? `newest ${MAX_SAMPLE_ROWS.toLocaleString()} of ${samples.length.toLocaleString()}`
    : samples.length.toLocaleString()

  return (
    <details className="group" onToggle={(e) => setOpen(e.currentTarget.open)} open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="transition-transform group-open:rotate-90" size={14} />
        Samples <span className="tabular-nums">({shown})</span>
      </summary>
      {open && (
        samples.length === 0 ? (
          <Typography className="mt-2 text-muted-foreground" variant="bodySm">No samples in the range.</Typography>
        ) : (
          <div className="mt-2 max-h-96 overflow-y-auto rounded-md border border-border">
            <table aria-label={`Samples for query ${queryRef}`} className="w-full table-fixed">
              <thead className="sticky top-0 bg-background">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 text-left" scope="col">
                    <Typography variant="label">{aggregation ? "Bucket start" : "Time"}</Typography>
                  </th>
                  <th className="px-3 py-2 text-left" scope="col">
                    <Typography variant="label">Timestamp</Typography>
                  </th>
                  <th className="px-3 py-2 text-left" scope="col">
                    <Typography variant="label">{aggregation ? aggregation.aggregator : "Value"}</Typography>
                  </th>
                </tr>
              </thead>
              <tbody>
                {samples.slice(-MAX_SAMPLE_ROWS).reverse().map(([timestamp, value]) => (
                  <tr className="border-b border-border last:border-b-0 hover:bg-muted/40" key={timestamp}>
                    <td className="px-3 py-2">
                      <Typography variant="bodySm">{formatSampleTime(timestamp)}</Typography>
                    </td>
                    {/* Milliseconds since the epoch, as TS.RANGE returns and takes them. The color is on the cell:
                        on the code itself it would replace the code variant's text size. */}
                    <td className="px-3 py-2 text-muted-foreground">
                      <Typography className="tabular-nums" variant="code">{timestamp}</Typography>
                    </td>
                    <td className="px-3 py-2">
                      {/* An empty bucket, reported with Fill missing. */}
                      {value === null
                        ? <Typography className="text-muted-foreground" variant="bodySm">empty</Typography>
                        : <Typography variant="code">{formatSampleValue(value)}</Typography>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </details>
  )
}
