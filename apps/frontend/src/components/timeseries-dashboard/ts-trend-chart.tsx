import { useId } from "react"
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Typography } from "../ui/typography"
import type { TsDashboardPoint } from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

type NumericKey = {
  [K in keyof TsDashboardPoint]: TsDashboardPoint[K] extends number | null ? K : never
}[keyof TsDashboardPoint]

const CHART_HEIGHT = 140
const tickStyle = { fill: "var(--muted-foreground)", fontSize: 11 }
const formatTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })

interface TrendTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{ value?: number | null; payload?: TsDashboardPoint }>
  format: (value: number) => string
  title: string
}

function TrendTooltip({ active, payload, format, title }: TrendTooltipProps) {
  const entry = payload?.[0]
  if (!active || !entry?.payload) return null
  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatTime(entry.payload.t)}</Typography>
      <Typography variant="bodySm">
        {title}: {entry.value == null ? "—" : format(entry.value)}
      </Typography>
    </div>
  )
}

interface TsTrendChartProps {
  title: string
  // The figure for the latest point, shown beside the title.
  current: string
  history: TsDashboardPoint[]
  dataKey: NumericKey
  format: (value: number) => string
}

// One measure per chart: different units never share an axis.
export function TsTrendChart({ title, current, history, dataKey, format }: TsTrendChartProps) {
  const gradientId = useId()
  const points = history.filter((p) => p[dataKey] != null).length

  return (
    <figure className="flex flex-col gap-1 rounded-md border border-input p-3 shadow-xs">
      <figcaption className="flex items-baseline justify-between gap-2 px-1">
        <Typography variant="label">{title}</Typography>
        <Typography variant="bodySm">{current}</Typography>
      </figcaption>
      {points < 2 ? (
        <div className="flex items-center justify-center" style={{ height: CHART_HEIGHT }}>
          <Typography className="text-muted-foreground" variant="bodyXs">Collecting samples…</Typography>
        </div>
      ) : (
        <ResponsiveContainer height={CHART_HEIGHT} width="100%">
          <AreaChart data={history} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.2} />
                <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="t"
              domain={["dataMin", "dataMax"]}
              minTickGap={48}
              scale="time"
              stroke="var(--border)"
              tick={tickStyle}
              tickFormatter={formatTime}
              type="number"
            />
            <YAxis
              allowDecimals={false}
              stroke="var(--border)"
              tick={tickStyle}
              tickFormatter={format}
              width={64}
            />
            <Tooltip
              content={({ active, payload }) => (
                <TrendTooltip
                  active={active}
                  format={format}
                  payload={payload as TrendTooltipProps["payload"]}
                  title={title}
                />
              )}
              cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
              isAnimationActive={false}
            />
            <Area
              activeDot={{ r: 4, stroke: "var(--background)", strokeWidth: 2 }}
              connectNulls={false}
              dataKey={dataKey}
              dot={false}
              fill={`url(#${gradientId})`}
              isAnimationActive={false}
              stroke="var(--chart-1)"
              strokeWidth={2}
              type="monotone"
            />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </figure>
  )
}
