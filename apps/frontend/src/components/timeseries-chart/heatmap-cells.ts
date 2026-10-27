// The cells of a heatmap chart and how they are colored and found, apart from the canvas.
import { formatSampleValue } from "../key-browser/key-details/timeseries/format"

// Short like the line chart's axis values, but by significant digits, since neighbouring bounds such
// as 0.005, 0.01 and 0.025 differ only past the second decimal.
const compactBound = new Intl.NumberFormat(undefined, { notation: "compact", maximumSignificantDigits: 4 })

// A bucket holds the observations above lower and up to upper.
export interface HeatmapBucket {
  lower: number
  upper: number
}

export interface HeatmapCells {
  // Ascending; each is the end of its column.
  times: number[]
  // A column's width in ms: the column of time t covers (t - step, t].
  step: number
  // The rows, bottom to top.
  buckets: HeatmapBucket[]
  // [row][column]; null where there is no count.
  counts: (number | null)[][]
  // Each column's observations in all buckets; null where no bucket has a count.
  totals: (number | null)[]
}

// A cell's count, or its share of its column's observations in percent.
export type HeatmapScale = "percent" | "count"

// One hue, light to dark: the sequential ramp the dataviz palette uses for magnitude.
const RAMP = [
  "#cde2fb", "#b7d3f6", "#9ec5f4", "#86b6ef", "#6da7ec", "#5598e7", "#3987e5",
  "#2a78d6", "#256abf", "#1c5cab", "#184f95", "#104281", "#0d366b",
]

// Fewest to most observations. On a dark page the ramp turns around, so the least is the step
// nearest the background there too.
export const heatmapRamp = (dark: boolean): string[] => (dark ? [...RAMP].reverse() : RAMP)

export function cellValue(cells: HeatmapCells, scale: HeatmapScale, row: number, col: number): number | null {
  const count = cells.counts[row]?.[col] ?? null
  if (count === null || scale === "count") return count
  const total = cells.totals[col]
  return total ? (count / total) * 100 : 0
}

// The least and most values above 0; null when no cell has one.
export function valueRange(cells: HeatmapCells, scale: HeatmapScale): [number, number] | null {
  let min = Infinity
  let max = -Infinity
  cells.counts.forEach((row, r) =>
    row.forEach((_, c) => {
      const v = cellValue(cells, scale, r, c)
      if (v !== null && v > 0) {
        min = Math.min(min, v)
        max = Math.max(max, v)
      }
    }),
  )
  return Number.isFinite(min) ? [min, max] : null
}

// The ramp step of a value: the range split into `levels` equal parts. -1 for no value or 0, which
// are not drawn. When every value is the same they take the middle step.
export function rampIndex(value: number | null, range: [number, number] | null, levels: number): number {
  if (value === null || value <= 0 || range === null) return -1
  const [min, max] = range
  if (max === min) return Math.floor(levels / 2)
  return Math.max(0, Math.min(levels - 1, Math.floor((levels * (value - min)) / (max - min))))
}

// The cell under a time and a row position (rows are 1 apart from 0 at the bottom); null off the cells.
export function cellAt(cells: HeatmapCells, t: number, rowPos: number): { row: number; col: number } | null {
  const row = Math.floor(rowPos)
  if (!(row >= 0 && row < cells.buckets.length)) return null
  // The first column that ends at or after t.
  let lo = 0
  let hi = cells.times.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cells.times[mid] < t) lo = mid + 1
    else hi = mid
  }
  if (lo === cells.times.length || cells.times[lo] - cells.step >= t) return null
  return { row, col: lo }
}

// Least room between bound labels on the row axis, in CSS pixels.
export const ROW_LABEL_SPACE = 20

// The row boundaries the axis labels: every one that fits, else every second, fifth, and so on.
export function boundSplits(rows: number, heightPx: number): number[] {
  const fit = Math.max(1, Math.floor(heightPx / ROW_LABEL_SPACE))
  const stride = [1, 2, 5, 10, 20, 50, 100].find((s) => Math.ceil(rows / s) <= fit) ?? Math.ceil(rows / fit)
  const splits: number[] = []
  for (let k = 0; k <= rows; k += stride) splits.push(k)
  return splits
}

const formatBound = (n: number, format: (n: number) => string) =>
  n === Infinity ? "+Inf" : n === -Infinity ? "-Inf" : format(n)

// Boundary k: the bottom of the first row for 0, else the top of row k - 1.
export function boundLabel(buckets: HeatmapBucket[], k: number): string {
  const bound = k === 0 ? buckets[0]?.lower : buckets[k - 1]?.upper
  return bound === undefined ? "" : formatBound(bound, (n) => compactBound.format(n))
}

export const bucketRangeText = ({ lower, upper }: HeatmapBucket): string =>
  `(${formatBound(lower, formatSampleValue)}, ${formatBound(upper, formatSampleValue)}]`

// By significant digits, so a share far below 1% does not read as 0%.
const percent = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 })

export const formatCellValue = (value: number, scale: HeatmapScale): string =>
  scale === "percent" ? `${percent.format(value)}%` : formatSampleValue(value)
