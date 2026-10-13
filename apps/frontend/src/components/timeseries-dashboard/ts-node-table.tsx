import { formatBytes } from "@common/src/bytes-conversion"
import { Typography } from "../ui/typography"
import { ShareBar, TsSection, TsTable, type TsColumn } from "./ts-section"
import { formatCount } from "./ts-dashboard-utils"
import type { TsNodeStats } from "@common/src/timeseries-dashboard"

interface NodeRow extends TsNodeStats {
  seriesShare: number
}

const columns: TsColumn<NodeRow>[] = [
  { id: "node", header: "Primary", cell: (row) => <Typography variant="code">{row.nodeId}</Typography> },
  { id: "series", header: "Series", align: "right", className: "w-24", cell: (row) => formatCount(row.index.series) },
  { id: "share", header: "Share of series", className: "w-[22%]", cell: (row) => <ShareBar share={row.seriesShare} /> },
  { id: "index", header: "Index", align: "right", className: "w-24", cell: (row) => formatBytes(row.index.totalBytes) },
  { id: "pool", header: "String pool", align: "right", className: "w-28", cell: (row) => formatBytes(row.internedStringsBytes) },
  {
    id: "promql",
    header: "PromQL running / queued",
    align: "right",
    className: "w-44",
    cell: (row) => row.promql.available
      ? `${formatCount(row.promql.running)} / ${formatCount(row.promql.queued)}`
      : "—",
  },
]

// Cluster only: uneven series counts point at hot slots or skewed key naming.
export function TsNodeTable({ nodes }: { nodes: TsNodeStats[] }) {
  const total = nodes.reduce((sum, node) => sum + node.index.series, 0)
  const rows = nodes
    .map((node) => ({ ...node, seriesShare: total > 0 ? (node.index.series / total) * 100 : 0 }))
    .sort((a, b) => b.index.series - a.index.series)

  return (
    <TsSection
      description="Each primary indexes and interns only the series in its own slots."
      title="Primaries"
    >
      <TsTable caption="Timeseries statistics per primary" columns={columns} rowKey={(row) => row.nodeId} rows={rows} />
    </TsSection>
  )
}
