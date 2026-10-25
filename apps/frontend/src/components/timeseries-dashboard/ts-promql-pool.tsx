import { TriangleAlert } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { TS_CONFIG, type TsPromqlPool } from "@common/src/timeseries-dashboard"
import { Typography } from "../ui/typography"
import { Badge } from "../ui/badge"
import { TsSection } from "./ts-section"
import { configNumber, formatCount, formatRate } from "./ts-dashboard-utils"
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
  pool: TsPromqlPool
  rejectedPerSec: number | null
  cancelledPerSec: number | null
  config: Record<string, string>
  nodeCount: number
}

export function TsPromqlPool({ pool, rejectedPerSec, cancelledPerSec, config, nodeCount }: TsPromqlPoolProps) {
  // The limits are per node, so a cluster's capacity is the limit times its primaries. Some limits
  // read 0 for unlimited, which has no meter to fill.
  const limit = (name: string, zeroIsUnlimited = false) => {
    const n = configNumber(config, name)
    return n == null || (zeroIsUnlimited && n === 0) ? null : n * Math.max(nodeCount, 1)
  }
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
        "Worker pool for TS.QUERY and TS.QUERYRANGE, from INFO ts_promql. A growing queue with rejections " +
        "climbing means queries are too slow or there are too few workers (ts.ts-promql-max-concurrent-queries)."
      }
      title="PromQL query pool"
    >
      <div className="flex flex-col gap-4 p-4">
        <Meter label="Running" max={limit(TS_CONFIG.PROMQL_MAX_CONCURRENT)} value={pool.running} />
        <Meter label="Queued" max={limit(TS_CONFIG.PROMQL_MAX_QUEUED)} value={pool.queued} />
        <Meter
          label="Samples in flight"
          max={limit(TS_CONFIG.PROMQL_MAX_SAMPLES_IN_FLIGHT, true)}
          value={pool.samplesInFlight}
        />
        <Row label="Rejected">{formatRate(rejectedPerSec)} · {formatCount(pool.rejected)} since startup</Row>
        <Row label="Cancelled by disconnect">
          {formatRate(cancelledPerSec)} · {formatCount(pool.cancelled)} since startup
        </Row>
        {overrun && (
          <Badge className="self-start" icon={<TriangleAlert size={14} />} variant="warning">
            Queries are being rejected: the queue is full
          </Badge>
        )}
      </div>
      <div className="flex flex-col gap-4 border-t p-4">
        <Typography variant="label">Parsed-query cache</Typography>
        {cacheDisabled ? (
          <Typography className="text-muted-foreground" variant="bodySm">
            Disabled (ts.ts-promql-query-cache-max-entries is 0), so every query is parsed again.
          </Typography>
        ) : (
          <>
            <Meter label="Entries" max={limit(TS_CONFIG.PROMQL_QUERY_CACHE_MAX_ENTRIES)} value={cache.entries} />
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
