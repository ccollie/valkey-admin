import { Fragment } from "react"
import { formatTimeSeriesDuration, type TimeSeriesRule } from "@common/src/timeseries"
import { Typography } from "../../../ui/typography"
import { TsSection } from "../../../timeseries-dashboard/ts-section"

interface TimeSeriesRulesProps {
  rules: TimeSeriesRule[]
  className?: string
}

const COLUMNS = ["Destination key", "Aggregator", "Bucket", "Alignment"] as const

// A key such as "cpu:host1:avg:1m" may break after any colon, so a narrow column wraps it at its
// segments. A segment too long for the column on its own still breaks inside, rather than overflowing.
function WrappableKey({ name }: { name: string }) {
  const segments = name.split(":")
  return (
    <Typography className="[overflow-wrap:anywhere]" variant="code">
      {segments.map((segment, i) => (
        <Fragment key={i}>
          {segment}
          {i < segments.length - 1 && <>:<wbr /></>}
        </Fragment>
      ))}
    </Typography>
  )
}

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
                  <th className="py-2 px-3 text-left whitespace-nowrap" key={header} scope="col">
                    <Typography variant="label">{header}</Typography>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr className="border-b border-border hover:bg-muted/40" key={rule.destKey}>
                  <td className="py-2 px-3">
                    <WrappableKey name={rule.destKey} />
                  </td>
                  {/* The other columns keep to their content, leaving the rest of the width to the key; only the
                      bucket's milliseconds may wrap, before "ms", when the pane is narrow. */}
                  <td className="py-2 px-3 whitespace-nowrap">
                    <Typography variant="code">{rule.aggregator.toUpperCase()}</Typography>
                  </td>
                  {/* The duration, with the milliseconds TS.CREATERULE takes under it. */}
                  <td className="py-2 px-3">
                    <Typography variant="bodySm">{formatTimeSeriesDuration(rule.bucketDuration)}</Typography>
                    <Typography className="text-muted-foreground" variant="code">{rule.bucketDuration} ms</Typography>
                  </td>
                  {/* Where the buckets start, in milliseconds since the epoch; 0 aligns them to it. */}
                  <td className="py-2 px-3 whitespace-nowrap">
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
