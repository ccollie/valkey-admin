import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { truncateText } from "@common/src/truncate-text"
import { Typography } from "../ui/typography"
import type { CardinalityRow } from "@/state/valkey-features/cardinality/cardinalitySlice"

const BAR_HEIGHT = 28
const AXIS_HEIGHT = 32
const NAME_AXIS_WIDTH = 200
const NAME_MAX_CHARS = 28

const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })

interface CountTooltipProps {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: CardinalityRow }>
  countLabel: string
}

function CountTooltip({ active, payload, countLabel }: CountTooltipProps) {
  const row = payload?.[0]?.payload
  if (!active || !row) return null
  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="code">{row.name}</Typography>
      <Typography variant="bodyXs">
        {countLabel}: {row.count.toLocaleString()}
      </Typography>
    </div>
  )
}

interface CardinalityBarChartProps {
  rows: CardinalityRow[]
  countLabel: string
  onSelect: (name: string) => void
}

export function CardinalityBarChart({ rows, countLabel, onSelect }: CardinalityBarChartProps) {
  return (
    <figure
      aria-label={`Bar chart of ${rows.length} entries by ${countLabel.toLowerCase()}`}
      className="w-full px-2 py-3"
      style={{ height: rows.length * BAR_HEIGHT + AXIS_HEIGHT }}
    >
      <ResponsiveContainer height="100%" width="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis
            allowDecimals={false}
            dataKey="count"
            stroke="var(--border)"
            tick={tickStyle}
            tickFormatter={(value: number) => compact.format(value)}
            type="number"
          />
          <YAxis
            dataKey="name"
            interval={0}
            stroke="var(--border)"
            tick={tickStyle}
            tickFormatter={(name: string) => truncateText(name, NAME_MAX_CHARS)}
            type="category"
            width={NAME_AXIS_WIDTH}
          />
          <Tooltip
            content={({ active, payload }) => (
              <CountTooltip
                active={active}
                countLabel={countLabel}
                payload={payload as CountTooltipProps["payload"]}
              />
            )}
            cursor={{ fill: "var(--muted)", opacity: 0.4 }}
            isAnimationActive={false}
          />
          <Bar
            className="cursor-pointer"
            dataKey="count"
            fill="var(--chart-1)"
            isAnimationActive={false}
            maxBarSize={20}
            onClick={(entry: { payload?: CardinalityRow }) => entry.payload && onSelect(entry.payload.name)}
            radius={[0, 4, 4, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  )
}
