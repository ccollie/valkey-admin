import { formatBytes } from "@common/src/bytes-conversion"
import { dbIndexCounts, type TsNodeStats } from "@common/src/timeseries-dashboard"
import { Typography } from "../ui/typography"
import { ShareBar, TsSection, TsTable, type TsColumn } from "./ts-section"
import { formatCount } from "./ts-dashboard-utils"

interface NodeRow extends TsNodeStats {
  series: number
  seriesShare: number
}

const columnsFor = (seriesHeader: string): TsColumn<NodeRow>[] => [
  { id: "node", header: "Primary", cell: (row) => <Typography variant="code">{row.nodeId}</Typography> },
  { id: "series", header: seriesHeader, align: "right", className: "w-32", cell: (row) => formatCount(row.series) },
  { id: "share", header: "Share of series", className: "w-[22%]", cell: (row) => <ShareBar share={row.seriesShare} /> },
  { id: "index", header: "Index, all dbs", align: "right", className: "w-28", cell: (row) => formatBytes(row.index.totalBytes) },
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

interface TsNodeTableProps {
  nodes: TsNodeStats[]
  // The connection's database.
  db: number
}

// Cluster only: uneven series counts point at hot slots or skewed key naming. Series are the
// database's own where every primary reports them, otherwise every database's.
export function TsNodeTable({ nodes, db }: TsNodeTableProps) {
  const perDb = nodes.every((node) => node.dbIndex != null)
  const seriesOf = (node: TsNodeStats) => (perDb ? dbIndexCounts(node, db)!.series : node.index.series)
  const total = nodes.reduce((sum, node) => sum + seriesOf(node), 0)
  const rows = nodes
    .map((node) => {
      const series = seriesOf(node)
      return { ...node, series, seriesShare: total > 0 ? (series / total) * 100 : 0 }
    })
    .sort((a, b) => b.series - a.series)

  return (
    <TsSection
      description={
        "Each primary indexes and interns only the series in its own slots. Index size, string pool and PromQL " +
        "cover every database on the node."
      }
      title="Primaries"
    >
      <TsTable
        caption="Timeseries statistics per primary"
        columns={columnsFor(perDb ? `Series in db ${db}` : "Series, all dbs")}
        rowKey={(row) => row.nodeId}
        rows={rows}
      />
    </TsSection>
  )
}
