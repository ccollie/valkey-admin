import { typicalStep, type ChartPoint, type GraphSeries } from "./chart-data"
import type uPlot from "uplot"

// The most cells (timestamps x series) the table may hold before samples are snapped to a grid.
export const MAX_TABLE_CELLS = 4_000_000

// Where snapping starts when no series has two samples to take a step from.
const DEFAULT_SNAP_STEP = 1000

// Doubling stops here, so a budget no table can meet still ends.
const MAX_SNAP_STEP = Number.MAX_SAFE_INTEGER

export interface UplotTable {
  // [xs in ms, ...one y array per input series, in order]; undefined = no sample, null = a gap.
  data: uPlot.AlignedData
  // The series as drawn: sorted, one sample per time, and snapped to snapStep when that is not null.
  series: GraphSeries[]
  // ms; null when samples keep their own times.
  snapStep: number | null
}

// Ascending by time with one sample per time (the last of equal times wins), as uPlot needs its x
// values. Samples without a finite time are dropped. A series that already is so is returned as is.
function orderedSeries(s: GraphSeries): GraphSeries {
  let prev = -Infinity
  let ordered = true
  for (const { t } of s.points) {
    if (!(Number.isFinite(t) && t > prev)) {
      ordered = false
      break
    }
    prev = t
  }
  if (ordered) return s

  // Array.prototype.sort is stable, so equal times keep their input order and the last one wins below.
  const sorted = s.points.filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t)
  const points: ChartPoint[] = []
  for (const p of sorted) {
    if (points.length > 0 && points[points.length - 1].t === p.t) points[points.length - 1] = p
    else points.push(p)
  }
  return { ...s, points }
}

// Every distinct time any series has a sample at, ascending.
function distinctTimes(series: GraphSeries[]): number[] {
  const seen = new Set<number>()
  for (const s of series) for (const p of s.points) seen.add(p.t)
  // A typed array sorts numerically without a comparator, which is much faster on a large table.
  return Array.from(Float64Array.from(seen).sort())
}

const bucketOf = (t: number, step: number): number => Math.floor(t / step) * step

// The distinct grid times that ascending times fall on.
function snapTimes(times: number[], step: number): number[] {
  const buckets: number[] = []
  for (const t of times) {
    const bucket = bucketOf(t, step)
    if (buckets.length === 0 || buckets[buckets.length - 1] !== bucket) buckets.push(bucket)
  }
  return buckets
}

// The middle of the series' non-zero typical steps (like typicalStep, the upper middle), so the grid
// starts near how often samples really come.
function startingStep(series: GraphSeries[]): number {
  const steps = series.map((s) => typicalStep(s.points)).filter((step) => step > 0).sort((a, b) => a - b)
  return steps.length > 0 ? steps[Math.floor(steps.length / 2)] : DEFAULT_SNAP_STEP
}

// Ascending points moved onto the grid; the last sample in a bucket wins, a gap included. Returns the
// same array when nothing moved.
function snapPoints(points: ChartPoint[], step: number): ChartPoint[] {
  const snapped: ChartPoint[] = []
  let moved = false
  for (const p of points) {
    const t = bucketOf(p.t, step)
    const last = snapped[snapped.length - 1]
    if (last !== undefined && last.t === t) {
      snapped[snapped.length - 1] = { t, v: p.v }
      moved = true
    } else if (t === p.t) {
      snapped.push(p)
    } else {
      snapped.push({ t, v: p.v })
      moved = true
    }
  }
  return moved ? snapped : points
}

// One y value per column. Both the points and the columns ascend, and every point's time is a column.
function yColumn(points: ChartPoint[], columns: number[]): (number | null | undefined)[] {
  const ys = new Array<number | null | undefined>(columns.length).fill(undefined)
  let col = 0
  for (const { t, v } of points) {
    while (columns[col] < t) col++
    ys[col] = v
  }
  return ys
}

// The series joined on their timestamps: one column per distinct time, and undefined, which uPlot
// bridges, where a series has no sample. A series' own gaps stay null, which breaks its line. When
// timestamps x series would pass maxCells, samples are snapped to a grid of the typical step, doubled
// until the table fits, so a large set of series keeps a table that can be drawn.
export function buildUplotData(series: GraphSeries[], maxCells: number = MAX_TABLE_CELLS): UplotTable {
  if (series.length === 0) return { data: [[]], series: [], snapStep: null }

  const ordered = series.map(orderedSeries)
  const times = distinctTimes(ordered)
  if (times.length * ordered.length <= maxCells) {
    return { data: [times, ...ordered.map((s) => yColumn(s.points, times))], series: ordered, snapStep: null }
  }

  let step = startingStep(ordered)
  let columns = snapTimes(times, step)
  while (columns.length * ordered.length > maxCells && columns.length > 1 && step < MAX_SNAP_STEP) {
    step *= 2
    columns = snapTimes(times, step)
  }
  const drawn = ordered.map((s) => {
    const points = snapPoints(s.points, step)
    return points === s.points ? s : { ...s, points }
  })
  return { data: [columns, ...drawn.map((s) => yColumn(s.points, columns))], series: drawn, snapStep: step }
}

// Cumulative sum down the series in order; undefined and null count as 0. The first series is the bottom.
export function stackData(data: uPlot.AlignedData): uPlot.AlignedData {
  if (data.length < 2) return data
  const [xs, ...ys] = data
  const sums = new Array<number>(xs.length).fill(0)
  const stacked = ys.map((col) => {
    for (let i = 0; i < sums.length; i++) sums[i] += col[i] ?? 0
    return sums.slice()
  })
  return [xs, ...stacked]
}
