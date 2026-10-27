import { useState } from "react"
import { useSelector } from "react-redux"
import { Link } from "react-router"
import { Database, ScanSearch } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { ERROR, PENDING } from "@common/src/constants"
import {
  STRING_POOL_CLUSTER_TARGET,
  type StringPoolEntry,
  type StringPoolStats
} from "@common/src/timeseries-dashboard"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Select } from "../ui/select"
import { StatCard } from "../ui/stat-card"
import { TabGroup, type TabOption } from "../ui/tab-group"
import { TooltipIcon } from "../ui/tooltip-icon"
import { Typography } from "../ui/typography"
import { ShareBar, TsSection, TsTable, type TsColumn } from "./ts-section"
import {
  DEBUG_MODE_HINT,
  bucketPowersOfTwo,
  describePoolError,
  formatCount,
  type HistogramRow
} from "./ts-dashboard-utils"
import { useCardinalityPath } from "./use-cardinality-path"
import { useAppDispatch } from "@/hooks/hooks"
import {
  selectTsStringPoolError,
  selectTsStringPoolNodes,
  selectTsStringPoolStatus,
  selectTsStringPoolTopK,
  stringPoolRequested
} from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"
import { cn } from "@/lib/utils"

const TOP_K_OPTIONS = [10, 20, 50, 100]

type Histogram = "byRefCount" | "bySize"
type TopList = "topByRefCount" | "topBySize"

const HISTOGRAM_TABS: TabOption<Histogram>[] = [
  { id: "byRefCount", label: "By references" },
  { id: "bySize", label: "By size" },
]

const TOP_TABS: TabOption<TopList>[] = [
  { id: "topByRefCount", label: "Most referenced" },
  { id: "topBySize", label: "Largest" },
]

const histogramColumns = (rangeLabel: string): TsColumn<HistogramRow>[] => [
  { id: "range", header: rangeLabel, cell: (row) => row.label },
  { id: "count", header: "Strings", align: "right", className: "w-24", cell: (row) => formatCount(row.count) },
  { id: "bytes", header: "Bytes", align: "right", className: "w-24", cell: (row) => formatBytes(row.bytes) },
  { id: "share", header: "Share of strings", className: "w-[35%]", cell: (row) => <ShareBar share={row.share} /> },
]

const topColumns: TsColumn<StringPoolEntry>[] = [
  {
    id: "value",
    header: "String",
    className: "max-w-0",
    cell: (row) => (
      <span className="block truncate" title={row.value}>
        <Typography variant="code">{row.value}</Typography>
      </span>
    ),
  },
  { id: "refs", header: "References", align: "right", className: "w-28", cell: (row) => formatCount(row.refCount) },
  { id: "bytes", header: "Bytes", align: "right", className: "w-24", cell: (row) => formatBytes(row.bytes) },
]

interface PoolStatsProps {
  stats: StringPoolStats
  clusterTotal: boolean
  internedStrings: number
  internedStringsBytes: number
}

function PoolStats({ stats, clusterTotal, internedStrings, internedStringsBytes }: PoolStatsProps) {
  const [histogram, setHistogram] = useState<Histogram>("byRefCount")
  const [topList, setTopList] = useState<TopList>("topByRefCount")
  const rows = bucketPowersOfTwo(stats[histogram])
  const singles = stats.byRefCount.find((b) => b.key === 1)?.bucket.count ?? 0
  const singleShare = stats.total.count > 0 ? (singles / stats.total.count) * 100 : 0
  const cardinalityPath = useCardinalityPath()

  return (
    <div className="flex flex-col gap-4 p-4">
      {clusterTotal && (
        <Typography className="text-muted-foreground" variant="bodySm">
          Summed over every primary, so a string interned on three primaries counts three times. Reference counts
          are per node, and the most referenced list is approximate: a string just below the cut on every primary
          can be missing.
        </Typography>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Interned strings"
          tooltip={
            <TooltipIcon
              description={`${formatBytes(internedStringsBytes)} of label names and values, each stored once.`}
              size={14}
            />
          }
          value={formatCount(internedStrings)}
        />
        <StatCard
          label="Storage saved"
          tooltip={
            <TooltipIcon
              description={
                "Share of total label string storage that interning avoids, counting each holder's slot. " +
                `The pool-only figure (${stats.savings.memorySavedPct.toFixed(1)}%) ignores slots and always reads high.`
              }
              size={14}
            />
          }
          value={`${stats.savings.storageSavedPct.toFixed(1)}%`}
        />
        <StatCard
          icon={<Database className="text-primary" size={24} />}
          label="Bytes saved"
          value={formatBytes(stats.savings.memorySavedBytes)}
        />
        <StatCard
          icon={<Database className="text-primary" size={24} />}
          label="Total string storage"
          tooltip={
            <TooltipIcon
              description={
                `${formatBytes(stats.total.allocated)} of pooled strings plus ` +
                `${formatBytes(stats.savings.holderSlotBytes)} of holder slots.`
              }
              size={14}
            />
          }
          value={formatBytes(stats.savings.totalStorageBytes)}
        />
        <StatCard
          label="Label occurrences"
          tooltip={
            <TooltipIcon
              description={`References to ${formatCount(stats.total.count)} unique strings.`}
              size={14}
            />
          }
          value={formatCount(stats.savings.holders)}
        />
      </div>

      {singleShare >= 50 && (
        <Typography className="text-muted-foreground" variant="bodySm">
          {singleShare.toFixed(0)}% of strings have a single reference. These are usually label values unique to one
          series (IDs, timestamps, paths), which interning cannot share. The{" "}
          <Link className="text-primary hover:underline" to={cardinalityPath}>Cardinality Explorer</Link> shows which
          labels carry them.
        </Typography>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-md border border-input">
          <div className="flex items-center justify-between px-4 pt-1">
            <Typography variant="label">Distribution</Typography>
            <TabGroup activeTab={histogram} className="border-b-0" onChange={setHistogram} tabs={HISTOGRAM_TABS} />
          </div>
          <TsTable
            caption="String pool distribution"
            columns={histogramColumns(histogram === "byRefCount" ? "References" : "Size (bytes)")}
            rowKey={(row) => String(row.from)}
            rows={rows}
          />
        </div>
        <div className="rounded-md border border-input">
          <div className="flex items-center justify-between px-4 pt-1">
            <Typography variant="label">Top strings</Typography>
            <TabGroup activeTab={topList} className="border-b-0" onChange={setTopList} tabs={TOP_TABS} />
          </div>
          <TsTable
            caption="Top interned strings"
            columns={topColumns}
            rowKey={(row) => row.value}
            rows={stats[topList]}
          />
        </div>
      </div>
    </div>
  )
}

interface TsStringPoolProps {
  connectionId: string
  // From ts.debug-mode; null when CONFIG was unavailable.
  debugMode: boolean | null
  cluster: boolean
  // Node addresses, to analyze one primary's pool on its own.
  primaries: string[]
  // From INFO, summed over the primaries in a cluster whichever pool is analyzed. Shown with the analysis.
  internedStrings: number
  internedStringsBytes: number
}

export function TsStringPool({
  connectionId,
  debugMode,
  cluster,
  primaries,
  internedStrings,
  internedStringsBytes,
}: TsStringPoolProps) {
  const dispatch = useAppDispatch()
  const status = useSelector(selectTsStringPoolStatus(connectionId))
  const nodes = useSelector(selectTsStringPoolNodes(connectionId))
  const error = useSelector(selectTsStringPoolError(connectionId))
  const storedTopK = useSelector(selectTsStringPoolTopK(connectionId))
  const [topK, setTopK] = useState(storedTopK)
  // Each request walks only the chosen target: every primary summed by the module, or one primary.
  const [target, setTarget] = useState(STRING_POOL_CLUSTER_TARGET)
  const pending = status === PENDING
  const selected = cluster ? nodes.find((node) => node.nodeId === target) : nodes[0]

  const analyze = () => dispatch(stringPoolRequested({ connectionId, topK, target: cluster ? target : null }))

  return (
    <TsSection
      actions={
        <div className="flex items-center gap-2">
          {cluster && (
            <Select
              aria-label="Pool to analyze"
              className="h-8 text-xs"
              onChange={(e) => setTarget(e.target.value)}
              value={target}
            >
              <option value={STRING_POOL_CLUSTER_TARGET}>All primaries</option>
              {primaries.map((address) => <option key={address} value={address}>{address}</option>)}
            </Select>
          )}
          <Select
            aria-label="Top strings to list"
            className="h-8 text-xs"
            onChange={(e) => setTopK(Number(e.target.value))}
            value={topK}
          >
            {TOP_K_OPTIONS.map((k) => <option key={k} value={k}>Top {k}</option>)}
          </Select>
          <Button disabled={pending} onClick={analyze} size="sm" variant="outline">
            <ScanSearch className={cn(pending && "animate-pulse")} size={15} />
            {selected ? "Re-analyze" : "Analyze"}
          </Button>
        </div>
      }
      description={
        "Label names and values are stored once and shared by every series that uses them. Analyzing walks the " +
        "whole pool (TS._DEBUG STRINGPOOLSTATS), so it runs only on request. In a cluster, analyze every primary " +
        "summed together, or pick one: each primary interns only its own series."
      }
      title="String interning"
    >
      {!selected && status !== PENDING && status !== ERROR && debugMode === false && (
        <div className="p-4">
          <Alert>
            <AlertTitle>TS._DEBUG is disabled</AlertTitle>
            <AlertDescription>{DEBUG_MODE_HINT}</AlertDescription>
          </Alert>
        </div>
      )}
      {!selected && status !== PENDING && status !== ERROR && debugMode !== false && (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          Analyze the pool to see how well labels are shared, which strings are referenced most, and how many are
          unique to one series.
        </Typography>
      )}
      {status === ERROR && error && (
        <div className="p-4">
          <Alert variant="destructive">
            <AlertTitle>Unable to analyze the string pool</AlertTitle>
            <AlertDescription>{describePoolError(error)}</AlertDescription>
          </Alert>
        </div>
      )}
      {selected && status !== ERROR && (
        <div className={cn(pending && "opacity-50 pointer-events-none")}>
          <PoolStats
            clusterTotal={selected.nodeId === STRING_POOL_CLUSTER_TARGET}
            internedStrings={internedStrings}
            internedStringsBytes={internedStringsBytes}
            stats={selected.stats}
          />
        </div>
      )}
      {pending && !selected && (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          Analyzing…
        </Typography>
      )}
    </TsSection>
  )
}
