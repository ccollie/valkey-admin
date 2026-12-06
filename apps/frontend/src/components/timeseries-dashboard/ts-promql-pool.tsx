import { TriangleAlert } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { TS_CONFIG, type TsPromqlPool } from "@common/src/timeseries-dashboard"
import { Typography } from "../ui/typography"
import { Badge } from "../ui/badge"
import { TsSection } from "./ts-section"
import { configNumber, describeFailureReasons, formatCount, formatRate } from "./ts-dashboard-utils"
import type { ReactNode } from "react"

interface MeterProps {
  label: string
  value: number
  // Null when the limit is unknown (CONFIG unavailable).
  max: number | null
}

function Meter({ label, value, max }: MeterProps) {
  const share = max ? Math.min((value / max) * 100, 100) : 0
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <Typography variant="label">{label}</Typography>
        <Typography className="tabular-nums" variant="bodySm">
          {formatCount(value)}
          {max != null && ` of ${formatCount(max)}`}
        </Typography>
      </div>
      {max != null && (
        <div
          aria-label={`${label}: ${value} of ${max}`}
          aria-valuemax={max}
          aria-valuemin={0}
          aria-valuenow={value}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="meter"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
        </div>
      )}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Typography variant="label">{label}</Typography>
      <Typography className="tabular-nums" variant="bodySm">{children}</Typography>
    </div>
  )
}

interface TsPromqlPoolProps {
  // Summed over the primaries.
  pool: TsPromqlPool
  // Each primary's own pool: the limits apply per node.
  nodes: TsPromqlPool[]
  rejectedPerSec: number | null
  cancelledPerSec: number | null
  config: Record<string, string>
}

export function TsPromqlPool({ pool, nodes, rejectedPerSec, cancelledPerSec, config }: TsPromqlPoolProps) {
  // Every limit is per node and every node runs its own pool, so a sum against the limit times the
  // primaries would hide one saturated shard. A cluster shows its busiest primary against one
  // node's limit, read from one node's CONFIG. Some limits read 0 for unlimited, which has no meter.
  const cluster = nodes.length > 1
  const busiest = (pick: (node: TsPromqlPool) => number) => Math.max(0, ...nodes.map(pick))
  const perNode = (label: string) => (cluster ? `${label}, busiest primary` : label)
  const limit = (name: string, zeroIsUnlimited = false) => {
    const n = configNumber(config, name)
    return n == null || (zeroIsUnlimited && n === 0) ? null : n
  }
  const failureReasons = describeFailureReasons(pool.outcomes)
  const overrun = (rejectedPerSec ?? 0) > 0
  const { cache } = pool
  const lookups = cache.hits + cache.misses
  const cacheDisabled = configNumber(config, TS_CONFIG.PROMQL_QUERY_CACHE_MAX_ENTRIES) === 0

  if (!pool.available) {
    return (
      <TsSection
        description="Worker pool for TS.QUERY and TS.QUERYRANGE, from INFO ts_promql."
        title="PromQL query pool"
      >
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          This build of valkey-timeseries does not include PromQL (TS.QUERY and TS.QUERYRANGE), so it reports no
          query pool.
        </Typography>
      </TsSection>
    )
  }

  return (
    <TsSection
      description={
        "Worker pool for TS.QUERY and TS.QUERYRANGE, from INFO ts_promql, for every database. A growing queue " +
        "with rejections climbing means queries are too slow or there are too few workers " +
        "(ts.ts-promql-max-concurrent-queries). Limits apply to each node."
      }
      title="PromQL query pool"
    >
      <div className="flex flex-col gap-4 p-4">
        <Meter label={perNode("Running")} max={limit(TS_CONFIG.PROMQL_MAX_CONCURRENT)} value={busiest((n) => n.running)} />
        <Meter label={perNode("Queued")} max={limit(TS_CONFIG.PROMQL_MAX_QUEUED)} value={busiest((n) => n.queued)} />
        <Row label="Rejected">{formatRate(rejectedPerSec)} · {formatCount(pool.rejected)} since startup</Row>
        <Meter
          label={perNode("Samples in flight")}
          max={limit(TS_CONFIG.PROMQL_MAX_SAMPLES_IN_FLIGHT, true)}
          value={busiest((n) => n.samplesInFlight)}
        />
        <Row label="Cancelled by disconnect">
          {formatRate(cancelledPerSec)} · {formatCount(pool.cancelled)} since startup
        </Row>
        <div className="flex flex-col gap-0.5">
          <Row label="Finished">
            {formatCount(pool.outcomes.succeeded)} succeeded · {formatCount(pool.outcomes.failed)} failed since startup
          </Row>
          {failureReasons && (
            <Typography className="self-end text-muted-foreground tabular-nums" variant="bodyXs">
              {failureReasons}
            </Typography>
          )}
        </div>
        {overrun && (
          <Badge className="self-start" icon={<TriangleAlert size={14} />} variant="warning">
            Queries are being rejected: the queue is full
          </Badge>
        )}
      </div>
      <div className="flex flex-col gap-4 border-t p-4">
        <Typography variant="label">Query Cache</Typography>
        {cacheDisabled ? (
          <Typography className="text-muted-foreground" variant="bodySm">
            Disabled (ts.ts-promql-query-cache-max-entries is 0), so every query is parsed again.
          </Typography>
        ) : (
          <>
            <Meter
              label={perNode("Entries")}
              max={limit(TS_CONFIG.PROMQL_QUERY_CACHE_MAX_ENTRIES)}
              value={busiest((n) => n.cache.entries)}
            />
            <Row label="Hit ratio">
              {lookups > 0 ? `${((cache.hits / lookups) * 100).toFixed(1)}%` : "—"} · {formatCount(lookups)} lookups
              since startup
            </Row>
            <Row label="Evictions">{formatCount(cache.evictions)} since startup</Row>
            <Row label="Memory">{formatBytes(cache.bytes)}</Row>
          </>
        )}
      </div>
    </TsSection>
  )
}
