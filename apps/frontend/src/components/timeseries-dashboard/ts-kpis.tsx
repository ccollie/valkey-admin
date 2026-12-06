import { Database } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { dbIndexCounts, type TsModuleStats } from "@common/src/timeseries-dashboard"
import { StatCard } from "../ui/stat-card"
import { TooltipIcon } from "../ui/tooltip-icon"
import { DB_LINES_UNAVAILABLE, formatCount, moduleHeapBytes } from "./ts-dashboard-utils"

interface TsKpisProps {
  totals: TsModuleStats
  // The connection's database.
  db: number
  cluster: boolean
  nodeCount: number
}

export function TsKpis({ totals, db, cluster, nodeCount }: TsKpisProps) {
  const counts = dbIndexCounts(totals, db)
  const acrossNodes = nodeCount > 1 ? ` Summed over ${nodeCount} primaries.` : ""
  const seriesHelp = counts
    ? `Series in database ${db}, as TS.CARD counts them, from INFO ts_index.` +
      (cluster ? ` Summed over ${nodeCount} primaries: each series lives on one.` : "")
    : DB_LINES_UNAVAILABLE
  // Each shard keeps its own dictionary, so a pair stored on several shards counts once on each.
  const termsHelp = !counts
    ? DB_LINES_UNAVAILABLE
    : cluster
      ? `label=value pairs in database ${db}, summed over ${nodeCount} primaries. A pair stored on several ` +
        "shards counts once on each, so this is an upper bound. The Cardinality Explorer counts distinct pairs."
      : `Distinct label=value pairs in database ${db}, from INFO ts_index.`
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <StatCard
        label={`Series in db ${db}`}
        tooltip={<TooltipIcon description={seriesHelp} size={14} />}
        value={counts ? formatCount(counts.series) : "—"}
      />
      <StatCard
        label={`Label=value pairs in db ${db}`}
        tooltip={<TooltipIcon description={termsHelp} size={14} />}
        value={counts ? `${cluster ? "≤ " : ""}${formatCount(counts.terms)}` : "—"}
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
