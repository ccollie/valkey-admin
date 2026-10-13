import { formatBytes } from "@common/src/bytes-conversion"
import { StatCard } from "../ui/stat-card"
import { TooltipIcon } from "../ui/tooltip-icon"
import { formatCount, formatRate, moduleHeapBytes } from "./ts-dashboard-utils"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"
import type { TsDashboardRates } from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

interface TsKpisProps {
  totals: TsModuleStats
  rates: TsDashboardRates | null
  nodeCount: number
}

export function TsKpis({ totals, rates, nodeCount }: TsKpisProps) {
  const acrossNodes = nodeCount > 1 ? ` Summed over ${nodeCount} primaries.` : ""
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <StatCard
        label="Series"
        tooltip={<TooltipIcon description={`Series in the label index.${acrossNodes}`} size={14} />}
        value={formatCount(totals.index.series)}
      />
      <StatCard
        label="Label terms"
        tooltip={
          <TooltipIcon
            description={`Unique label names and label=value pairs in the index.${acrossNodes}`}
            size={14}
          />
        }
        value={formatCount(totals.index.terms)}
      />
      <StatCard
        label="Module heap"
        tooltip={
          <TooltipIcon
            description={
              "Label index plus string pool: memory the module holds outside any key, which MEMORY USAGE " +
              `and TS.INFO cannot show. A floor, since some node overhead is not counted.${acrossNodes}`
            }
            size={14}
          />
        }
        value={formatBytes(moduleHeapBytes(totals))}
      />
      <StatCard
        label="Interned strings"
        tooltip={
          <TooltipIcon
            description={`${formatBytes(totals.internedStringsBytes)} of label names and values, each stored once.`}
            size={14}
          />
        }
        value={formatCount(totals.internedStrings)}
      />
      <StatCard
        label="Ingest calls"
        tooltip={
          <TooltipIcon
            description={
              "TS.ADD, TS.MADD, TS.INCRBY, TS.DECRBY and TS.ADDBULK calls per second over the last interval. " +
              "Counts calls, not samples: one TS.MADD can carry many."
            }
            size={14}
          />
        }
        value={formatRate(rates?.ingestCallsPerSec)}
      />
      <StatCard
        label="PromQL queued"
        tooltip={
          <TooltipIcon
            description={totals.promql.available
              ? `${formatCount(totals.promql.running)} running. Queries waiting for a worker.`
              : "This build of valkey-timeseries does not include PromQL."}
            size={14}
          />
        }
        value={totals.promql.available ? formatCount(totals.promql.queued) : "—"}
      />
    </div>
  )
}
