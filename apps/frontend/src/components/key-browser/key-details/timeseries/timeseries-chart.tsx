import { useId } from "react"
import {
  Area,
  AreaChart,
  Brush,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts"
import { Typography } from "../../../ui/typography"
import { axisTimeFormatter, formatAxisValue, formatSampleTime, formatSampleValue } from "./format"
import type { TimeSeriesSample } from "@common/src/timeseries"

interface TimeSeriesChartProps {
  samples: TimeSeriesSample[]
  // e.g. "value" or "avg" — names the plotted measure in the tooltip
  valueLabel: string
}

// Dots only while individual samples are still distinguishable.
const MAX_POINTS_WITH_DOTS = 60
// The brush is only worth its space once there is enough data to zoom into.
const MIN_POINTS_FOR_BRUSH = 100

const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }

interface SampleTooltipProps {
  active?: boolean
  label?: string | number
  payload?: ReadonlyArray<{ value?: unknown }>
  valueLabel: string
}

function SampleTooltip({ active, payload, label, valueLabel }: SampleTooltipProps) {
  if (!active || !payload?.length) return null
  const value = payload[0].value
  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatSampleTime(Number(label))}</Typography>
      <Typography variant="code">
        {valueLabel}: {value == null ? "NaN" : formatSampleValue(Number(value))}
      </Typography>
    </div>
  )
}

export function TimeSeriesChart({ samples, valueLabel }: TimeSeriesChartProps) {
  const gradientId = useId()

  if (samples.length === 0) {
    return (
      <div className="flex h-72 items-center justify-center rounded-md border border-dashed border-border">
        <Typography variant="bodySm">No samples in this range</Typography>
      </div>
    )
  }

  // NaN samples are legal in a series; render them as gaps
  const data = samples.map(([timestamp, value]) => ({ timestamp, value: Number.isNaN(value) ? null : value }))
  const span = samples[samples.length - 1][0] - samples[0][0]
  const formatTick = axisTimeFormatter(span)

  return (
    <figure aria-label={`Area chart of ${samples.length} samples`} className="h-72 w-full">
      <ResponsiveContainer height="100%" width="100%">
        <AreaChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="5%" stopColor="var(--chart-1)" stopOpacity={0.3} />
              <stop offset="95%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="timestamp"
            domain={["dataMin", "dataMax"]}
            minTickGap={48}
            scale="time"
            stroke="var(--border)"
            tick={tickStyle}
            tickFormatter={formatTick}
            type="number"
          />
          <YAxis
            domain={["auto", "auto"]}
            stroke="var(--border)"
            tick={tickStyle}
            tickFormatter={formatAxisValue}
            width={56}
          />
          <Tooltip
            content={({ active, payload, label }) => (
              <SampleTooltip active={active} label={label} payload={payload} valueLabel={valueLabel} />
            )}
            cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
            isAnimationActive={false}
          />
          <Area
            activeDot={{ r: 5, stroke: "var(--background)", strokeWidth: 2 }}
            dataKey="value"
            dot={samples.length <= MAX_POINTS_WITH_DOTS ? { r: 3, strokeWidth: 0, fill: "var(--chart-1)" } : false}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
            name={valueLabel}
            stroke="var(--chart-1)"
            strokeWidth={2}
            type="linear"
          />
          {samples.length >= MIN_POINTS_FOR_BRUSH && (
            <Brush
              dataKey="timestamp"
              fill="var(--background)"
              height={24}
              stroke="var(--primary)"
              tickFormatter={formatTick}
              travellerWidth={8}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </figure>
  )
}
