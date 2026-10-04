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
const precise = new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 })

export const formatAxisValue = (value: number): string => compact.format(value)
export const formatSampleValue = (value: number): string => (Number.isNaN(value) ? "NaN" : precise.format(value))
