import { StatCard } from "../ui/stat-card"
import { TooltipIcon } from "../ui/tooltip-icon"
import type { CardinalityTotals as Totals } from "@/state/valkey-features/cardinality/cardinalitySlice"
import { cn } from "@/lib/utils"

interface CardinalityTotalsProps {
  totals: Totals
  // Whether a series selector narrows the totals.
  isFiltered: boolean
}

export function CardinalityTotals({ totals, isFiltered }: CardinalityTotalsProps) {
  const share = totals.totalSeriesAll > 0 ? (totals.totalSeries / totals.totalSeriesAll) * 100 : 0

  return (
    // One column per card, so the cards span the row whether or not "Share of all series" is shown.
    <div className={cn("grid grid-cols-2 gap-3", isFiltered ? "md:grid-cols-4" : "md:grid-cols-3")}>
      <StatCard
        label={isFiltered ? "Matching series" : "Total series"}
        tooltip={
          <TooltipIcon
            description={
              "A series is identified by its metric name plus its full set of labels, so " +
              "cpu{host=\"a\"} and cpu{host=\"b\"} are two series."
            }
            size={14}
          />
        }
        value={totals.totalSeries.toLocaleString()}
      />
      {isFiltered && (
        <StatCard
          label="Share of all series"
          tooltip={
            <TooltipIcon
              description={`${totals.totalSeriesAll.toLocaleString()} series in this database.`}
              size={14}
            />
          }
          value={`${share.toFixed(2)}%`}
        />
      )}
      <StatCard label="Label names" value={totals.totalLabels.toLocaleString()} />
      <StatCard label="Label=value pairs" value={totals.totalLabelValuePairs.toLocaleString()} />
    </div>
  )
}
