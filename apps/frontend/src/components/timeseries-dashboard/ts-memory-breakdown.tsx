import { formatBytes } from "@common/src/bytes-conversion"
import { dbIndexCounts, type TsModuleStats } from "@common/src/timeseries-dashboard"
import { Typography } from "../ui/typography"
import { TooltipIcon } from "../ui/tooltip-icon"
import { ShareBar, TsSection, TsTable, type TsColumn } from "./ts-section"
import {
  buildMemoryRows,
  describeDbIndexBytes,
  describeMeasuredAt,
  formatCount,
  moduleHeapBytes,
  type MemoryRow
} from "./ts-dashboard-utils"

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

interface TsMemoryBreakdownProps {
  totals: TsModuleStats
  // The connection's database.
  db: number
  cluster: boolean
}

export function TsMemoryBreakdown({ totals, db, cluster }: TsMemoryBreakdownProps) {
  const { series, terms, roaringBytes, measuredAt } = totals.index
  const perSeries = series > 0 ? moduleHeapBytes(totals) / series : 0
  const measured = describeMeasuredAt(measuredAt)
  const dbBytes = describeDbIndexBytes(dbIndexCounts(totals, db), totals.index.totalBytes)
  return (
    <TsSection
      description={
        "Memory held by the module itself rather than by keys, for every database together: one heap serves them " +
        "all. Everything here is in addition to the keys' own MEMORY USAGE, except the string pool. The index " +
        "figures are estimates, measured in the background."
      }
      title="Module memory, all databases"
    >
      <TsTable caption="Module memory by component" columns={columns} rowKey={(row) => row.id} rows={buildMemoryRows(totals)} />
      <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-3">
        {measured && <Typography variant="bodyXs">{measured}</Typography>}
        {dbBytes && (
          <Typography className="flex items-center gap-1" variant="bodyXs">
            Database {db} index: <span className="tabular-nums">{dbBytes}</span>
            <TooltipIcon
              description={
                `Database ${db}'s part of the index rows above, from the same background measurement, so it is as ` +
                "old as they are." +
                (cluster ? " Summed over the primaries: each shard measures its own index." : "") +
                " The string pool and query cache are shared by every database and are not split."
              }
              size={12}
            />
          </Typography>
        )}
        {roaringBytes > 0 && (
          <Typography className="flex items-center gap-1" variant="bodyXs">
            Bitmap allocator heap: <span className="tabular-nums">{formatBytes(roaringBytes)}</span>
            <TooltipIcon
              description={
                "CRoaring's whole heap, counted by its allocator: exact, process-wide, and including bitmaps that " +
                "running queries hold. Compare it with Postings, which is estimated from each bitmap's shape."
              }
              size={12}
            />
          </Typography>
        )}
        <Typography variant="bodyXs">
          Heap per series: <span className="tabular-nums">{formatBytes(Math.round(perSeries))}</span>
        </Typography>
        {/* In a cluster a term stored on several shards counts once on each, which would inflate this. */}
        {!cluster && (
          <Typography variant="bodyXs">
            Unique terms per series: <span className="tabular-nums">{series > 0 ? (terms / series).toFixed(1) : "—"}</span>
          </Typography>
        )}
        <Typography variant="bodyXs">
          Databases indexed: <span className="tabular-nums">{formatCount(totals.index.databases)}</span>
        </Typography>
      </div>
    </TsSection>
  )
}
