import { formatTimeSeriesDuration, type TimeSeriesRule } from "@common/src/timeseries"
import { Typography } from "../../../ui/typography"
import { TsSection } from "../../../timeseries-dashboard/ts-section"

interface TimeSeriesRulesProps {
  rules: TimeSeriesRule[]
  className?: string
}

const COLUMNS = ["Destination key", "Aggregator", "Bucket", "Alignment"] as const

// The series' compaction rules (TS.CREATERULE), one row per destination key, as TS.INFO reports them.
export function TimeSeriesRules({ rules, className }: TimeSeriesRulesProps) {
  return (
    <TsSection
      actions={<Typography variant="bodyXs">{rules.length.toLocaleString()} {rules.length === 1 ? "rule" : "rules"}</Typography>}
      className={className}
      title="Rules"
    >
      {rules.length === 0 ? (
        <Typography className="p-4 text-muted-foreground" variant="bodySm">
          No compaction rules. Create one with <Typography as="span" variant="code">TS.CREATERULE</Typography>.
        </Typography>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <table aria-label="Compaction rules" className="w-full">
            <thead className="sticky top-0 bg-background">
              <tr className="border-b border-border">
                {COLUMNS.map((header) => (
                  <th className="py-2 px-4 text-left" key={header} scope="col">
                    <Typography variant="label">{header}</Typography>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr className="border-b border-border hover:bg-muted/40" key={rule.destKey}>
                  <td className="py-2 px-4 break-all">
                    <Typography variant="code">{rule.destKey}</Typography>
                  </td>
                  <td className="py-2 px-4">
                    <Typography variant="code">{rule.aggregator.toUpperCase()}</Typography>
                  </td>
                  {/* The duration, with the milliseconds TS.CREATERULE takes under it. */}
                  <td className="py-2 px-4">
                    <Typography variant="bodySm">{formatTimeSeriesDuration(rule.bucketDuration)}</Typography>
                    <Typography className="text-muted-foreground" variant="code">{rule.bucketDuration} ms</Typography>
                  </td>
                  {/* Where the buckets start, in milliseconds since the epoch; 0 aligns them to it. */}
                  <td className="py-2 px-4">
                    <Typography className="tabular-nums" variant="code">{rule.alignTimestamp}</Typography>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TsSection>
  )
}
