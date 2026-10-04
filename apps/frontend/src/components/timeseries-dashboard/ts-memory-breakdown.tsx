import { formatBytes } from "@common/src/bytes-conversion"
import { Typography } from "../ui/typography"
import { TooltipIcon } from "../ui/tooltip-icon"
import { ShareBar, TsSection, TsTable, type TsColumn } from "./ts-section"
import { buildMemoryRows, formatCount, moduleHeapBytes, type MemoryRow } from "./ts-dashboard-utils"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"

const columns: TsColumn<MemoryRow>[] = [
  {
    id: "label",
    header: "Component",
    cell: (row) => (
      <span className="flex items-center gap-2">
        {row.label}
        <TooltipIcon description={row.description} size={12} />
      </span>
    ),
  },
  { id: "bytes", header: "Size", align: "right", className: "w-28", cell: (row) => formatBytes(row.bytes) },
  { id: "share", header: "Share of heap", className: "w-[35%]", cell: (row) => <ShareBar share={row.share} /> },
]

export function TsMemoryBreakdown({ totals }: { totals: TsModuleStats }) {
  const { series, terms } = totals.index
  const perSeries = series > 0 ? moduleHeapBytes(totals) / series : 0
  return (
    <TsSection
      description={
        "Memory held by the module itself rather than by keys. Everything here is in addition to the keys' " +
        "own MEMORY USAGE, except the string pool."
      }
      title="Module memory"
    >
      <TsTable caption="Module memory by component" columns={columns} rowKey={(row) => row.id} rows={buildMemoryRows(totals)} />
      <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3">
        <Typography variant="bodyXs">
          Heap per series: <span className="tabular-nums">{formatBytes(Math.round(perSeries))}</span>
        </Typography>
        <Typography variant="bodyXs">
          Unique terms per series: <span className="tabular-nums">{series > 0 ? (terms / series).toFixed(1) : "—"}</span>
        </Typography>
        <Typography variant="bodyXs">
          Databases indexed: <span className="tabular-nums">{formatCount(totals.index.databases)}</span>
        </Typography>
      </div>
    </TsSection>
  )
}
