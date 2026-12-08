import { Database } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { dbIndexCounts, type TsModuleStats } from "@common/src/timeseries-dashboard"
import { Button } from "../ui/button"
import { StatCard } from "../ui/stat-card"
import { TooltipIcon } from "../ui/tooltip-icon"
import { Typography } from "../ui/typography"
import { DB_LINES_UNAVAILABLE, formatCount, moduleHeapBytes } from "./ts-dashboard-utils"
import type { DistinctLabelsControl } from "./use-distinct-labels"

interface TsKpisProps {
  totals: TsModuleStats
  // The connection's database.
  db: number
  cluster: boolean
  nodeCount: number
  // Cluster only: the on-request distinct count that replaces the label pairs' upper bound.
  distinct?: DistinctLabelsControl
}

const formatClock = (t: number) => new Date(t).toLocaleTimeString()

// The distinct count's state under the label-pairs card: an action, progress, the result's context,
// or why it failed. `bound` is the live upper bound from INFO, which keeps updating.
function DistinctFooter({ distinct, bound }: { distinct: DistinctLabelsControl; bound: number }) {
  const { state, count } = distinct
  const action = (label: string, disabled = false) => (
    <Button className="h-auto p-0 text-xs" disabled={disabled} onClick={count} size="sm" variant="link">
      {label}
    </Button>
  )
  switch (state.status) {
    case "idle":
      return action("Count distinct")
    case "pending":
      return action("Counting…", true)
    case "done":
      return (
        <div className="flex flex-wrap items-center justify-center gap-x-2">
          <Typography className="text-muted-foreground tabular-nums" variant="bodyXs">
            {formatCount(state.labels)} label names · {state.approximate ? "estimated" : "counted"} at{" "}
            {formatClock(state.at)} · ≤ {formatCount(bound)} now
          </Typography>
          {action("Recount")}
        </div>
      )
    case "error":
      return (
        <div className="flex flex-wrap items-center justify-center gap-x-2">
          <Typography className="text-destructive" variant="bodyXs">{state.message}</Typography>
          {action("Retry")}
        </div>
      )
  }
}

export function TsKpis({ totals, db, cluster, nodeCount, distinct }: TsKpisProps) {
  const counts = dbIndexCounts(totals, db)
  const acrossNodes = nodeCount > 1 ? ` Summed over ${nodeCount} primaries.` : ""
  const seriesHelp = counts
    ? `Series in database ${db}, as TS.CARD counts them, from INFO ts_index.` +
      (cluster ? ` Summed over ${nodeCount} primaries: each series lives on one.` : "")
    : DB_LINES_UNAVAILABLE
  // Each shard keeps its own dictionary, so a pair stored on several shards counts once on each.
  const counted = cluster && distinct?.state.status === "done" ? distinct.state : null
  const termsHelp = !counts
    ? DB_LINES_UNAVAILABLE
    : counted
      ? `Distinct label=value pairs in database ${db} across the cluster, from TS.LABELSTATS TOTALS at ` +
        `${formatClock(counted.at)}` +
        (counted.approximate
          ? ", estimated from each shard's sketch of its pairs: typically within 1%, and never below the largest " +
            "shard's count or above the upper bound. The Cardinality Explorer counts them exactly."
          : ": exact, since no pair could be on more than one shard.") +
        " It does not refresh; the upper bound below it does."
      : cluster
        ? `label=value pairs in database ${db}, summed over ${nodeCount} primaries. A pair stored on several ` +
          "shards counts once on each, so this is an upper bound. Count distinct runs TS.LABELSTATS TOTALS, " +
          "which merges the shards: each scans its own index and sends a small sketch of its pairs."
        : `Distinct label=value pairs in database ${db}, from INFO ts_index.`
  const termsValue = !counts
    ? "—"
    : counted
      ? `${counted.approximate ? "≈ " : ""}${formatCount(counted.pairs)}`
      : `${cluster ? "≤ " : ""}${formatCount(counts.terms)}`
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <StatCard
        label={`Series in db ${db}`}
        tooltip={<TooltipIcon description={seriesHelp} size={14} />}
        value={counts ? formatCount(counts.series) : "—"}
      />
      <StatCard
        footer={cluster && counts && distinct ? <DistinctFooter bound={counts.terms} distinct={distinct} /> : undefined}
        label={`Label=value pairs in db ${db}`}
        tooltip={<TooltipIcon description={termsHelp} size={14} />}
        value={termsValue}
      />
      <StatCard
        icon={<Database className="text-primary" size={24} />}
        label="Module heap, all databases"
        tooltip={
          <TooltipIcon
            description={
              "Label index, string pool and PromQL query cache: memory the module holds outside any key, which MEMORY " +
              "USAGE and TS.INFO cannot show. One heap serves every database, so it cannot be split by database. " +
              `An estimate.${acrossNodes}`
            }
            size={14}
          />
        }
        value={formatBytes(moduleHeapBytes(totals))}
      />
    </div>
  )
}
