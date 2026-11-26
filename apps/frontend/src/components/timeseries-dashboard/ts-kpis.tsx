import { Database } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { StatCard } from "../ui/stat-card"
import { TooltipIcon } from "../ui/tooltip-icon"
import { formatCount, moduleHeapBytes } from "./ts-dashboard-utils"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"

interface TsKpisProps {
  totals: TsModuleStats
  nodeCount: number
}

export function TsKpis({ totals, nodeCount }: TsKpisProps) {
  const acrossNodes = nodeCount > 1 ? ` Summed over ${nodeCount} primaries.` : ""
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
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
        icon={<Database className="text-primary" size={24} />}
        label="Module heap"
        tooltip={
          <TooltipIcon
            description={
              "Label index, string pool and PromQL query cache: memory the module holds outside any key, which MEMORY USAGE " +
              `and TS.INFO cannot show. A floor, since some node overhead is not counted.${acrossNodes}`
            }
            size={14}
          />
        }
        value={formatBytes(moduleHeapBytes(totals))}
      />
    </div>
  )
}
