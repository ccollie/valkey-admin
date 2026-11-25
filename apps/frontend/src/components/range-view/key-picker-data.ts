import type { RangeSeriesRow } from "@common/src/timeseries-range"

// The metric name first, then the rest by name.
const byLabelName = (a: string, b: string) =>
  a === "__name__" ? -1 : b === "__name__" ? 1 : a.localeCompare(b)

// Splits the labels of the picker's rows into those every row shares with one value, shown once
// above the list, and the names of the rest, which tell the rows apart.
export function splitLabels(rows: RangeSeriesRow[]): { common: [string, string][]; distinct: string[] } {
  if (rows.length === 0) return { common: [], distinct: [] }
  const names = new Set(rows.flatMap((row) => Object.keys(row.labels)))
  const common: [string, string][] = []
  const distinct: string[] = []
  for (const name of [...names].sort(byLabelName)) {
    const value = rows[0].labels[name]
    if (value !== undefined && rows.every((row) => row.labels[name] === value)) common.push([name, value])
    else distinct.push(name)
  }
  return { common, distinct }
}

// The search box: the text, ignoring case, in the key or in any label value.
export function matchesSearch(row: RangeSeriesRow, text: string): boolean {
  const needle = text.trim().toLowerCase()
  if (!needle) return true
  return row.key.toLowerCase().includes(needle) || Object.values(row.labels).some((v) => v.toLowerCase().includes(needle))
}
