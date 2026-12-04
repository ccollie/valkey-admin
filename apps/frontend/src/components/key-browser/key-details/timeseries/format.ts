const dateTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
})

const summaryDateTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

const timeOnly = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
const dayAndTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" })
const dayOnly = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "2-digit" })

const DAY = 86_400_000

export const formatSampleTime = (ts: number): string => dateTime.format(ts)
export const formatSummaryTime = (ts: number): string => summaryDateTime.format(ts)

// Axis ticks get coarser as the visible span grows.
export const axisTimeFormatter = (span: number) => (ts: number): string =>
  span <= DAY ? timeOnly.format(ts) : span <= 30 * DAY ? dayAndTime.format(ts) : dayOnly.format(ts)

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 2 })
// Compact notation shortens only large numbers; with two decimals it would print anything below 0.005,
// such as a GC pause of 0.00012 s, as 0. A fraction keeps three significant digits instead.
const fraction = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 })
const precise = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 })

// 1.25M, 340, 0.5, 0.000135.
export const formatAxisValue = (value: number): string =>
  value !== 0 && Math.abs(value) < 1 ? fraction.format(value) : compact.format(value)

// The fewest decimals that write `step` exactly: 0.25 needs 2, 0.000015 needs 6. The gap between two
// large ticks carries floating-point noise (1000000.1 - 1000000 is 0.0999999999767), so it is first
// rounded to 6 significant digits, more than any tick gap uPlot picks (1, 2, 2.5 or 5 × 10ⁿ) needs.
function decimalsFor(gap: number): number {
  const step = Number(gap.toPrecision(6))
  let decimals = Math.max(0, -Math.floor(Math.log10(step)))
  while (decimals < 20 && Math.abs(Number(step.toFixed(decimals)) - step) > step * 1e-6) decimals++
  return decimals
}

// An axis's tick labels. Each is formatted on its own, unless that makes two neighbours read the same,
// as when ticks 0.1 apart sit near a million (1M, 1M, …): then all are written in full, with as many
// decimals as the gap between ticks needs.
export function formatAxisTicks(ticks: number[]): string[] {
  const labels = ticks.map(formatAxisValue)
  if (labels.every((label, i) => i === 0 || label !== labels[i - 1])) return labels

  const gaps = ticks.slice(1).map((t, i) => Math.abs(t - ticks[i])).filter((gap) => gap > 0)
  if (gaps.length === 0) return labels
  const decimals = decimalsFor(Math.min(...gaps))
  const full = new Intl.NumberFormat(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return ticks.map((t) => full.format(t))
}
export const formatSampleValue = (value: number): string => (Number.isNaN(value) ? "NaN" : precise.format(value))
