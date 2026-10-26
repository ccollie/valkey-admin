import { CARDINALITY, type CardinalityStat, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { matcherSelects, type ExplorerMatcher, type ExplorerSelector } from "./explorer-selector"

// Pure helpers behind the metrics explorer's metric list and labels explorer.

export interface LabelStatsRequest {
  // Series selector the statistics are narrowed to; it needs a positive matcher.
  filter: string
  // Label whose values are broken down by series count.
  label?: string
}

export type LabelStatsFetcher = (request: LabelStatsRequest) => Promise<CardinalityStats>

export interface FuzzyMatch {
  name: string
  count: number
  // Positions in `name` of the characters the query matched.
  indices: number[]
  // Lower is better.
  score: number
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true })

// The query's characters must appear in order in the text, case and query spaces aside. Each is
// taken at its earliest position; a match scores its start plus the breaks between its characters.
export function fuzzyMatch(query: string, text: string): { indices: number[]; score: number } | null {
  const haystack = text.toLowerCase()
  const indices: number[] = []
  let from = 0
  for (const char of query.replace(/\s+/g, "").toLowerCase()) {
    const at = haystack.indexOf(char, from)
    if (at < 0) return null
    indices.push(at)
    from = at + char.length
  }
  const gaps = indices.filter((at, i) => i > 0 && at !== indices[i - 1] + 1).length
  return { indices, score: (indices[0] ?? 0) + gaps }
}

export function filterMetrics(query: string, metrics: CardinalityStat[]): FuzzyMatch[] {
  const matches: FuzzyMatch[] = []
  for (const { name, count } of metrics) {
    const match = fuzzyMatch(query, name)
    if (match) matches.push({ name, count, ...match })
  }
  // Without a query the list keeps the order it arrived in.
  return /\S/.test(query) ? matches.sort((a, b) => a.score - b.score || b.count - a.count) : matches
}

export interface LabelRow {
  name: string
  // Sorted by series count, then name.
  values: CardinalityStat[]
  // The value list may be incomplete, so its length is shown as "N+".
  truncated: boolean
  // This label's matchers in the selector.
  matchers: ExplorerMatcher[]
  // The values every one of `matchers` selects; empty when the label has none.
  selected: Set<string>
}

export type LabelSort = "cardinality" | "alphabetic"

// Splits "label=value" pairs at the first "=" into each label's values.
export function groupPairs(pairs: CardinalityStat[]): Map<string, CardinalityStat[]> {
  const groups = new Map<string, CardinalityStat[]>()
  for (const { name, count } of pairs) {
    const at = name.indexOf("=")
    if (at < 0) continue
    const label = name.slice(0, at)
    const values = groups.get(label) ?? []
    values.push({ name: name.slice(at + 1), count })
    groups.set(label, values)
  }
  return groups
}

export function buildLabelRows({ selector, main, ownValues, expanded, sort }: {
  selector: ExplorerSelector
  // Stats for the full selector.
  main: CardinalityStats
  // Each label's own request, which leaves out that label's matchers so its other values stay
  // listed; null when no positive matcher is left to send, and `main` is used instead.
  ownValues: Record<string, CardinalityStat[] | null>
  // Full lists fetched by "show more".
  expanded: Record<string, CardinalityStat[]>
  sort: LabelSort
}): LabelRow[] {
  const names = new Set([...main.seriesCountByLabelName.map((l) => l.name), ...selector.matchers.map((m) => m.label)])
  names.delete("__name__")
  const pairs = groupPairs(main.seriesCountByLabelValuePair)
  const pairsCut = main.seriesCountByLabelValuePair.length >= CARDINALITY.MAX_TOP_N

  const rows = [...names].map((name): LabelRow => {
    const own = expanded[name] ?? ownValues[name]
    const values = own ?? pairs.get(name) ?? []
    const matchers = selector.matchers.filter((m) => m.label === name)
    const selected = matchers.length === 0
      ? []
      : values.filter((v) => matchers.every((m) => matcherSelects(m, v.name))).map((v) => v.name)
    return {
      name,
      values,
      truncated: values.length >= CARDINALITY.MAX_TOP_N || (!own && pairsCut),
      matchers,
      selected: new Set(selected),
    }
  })
  return rows.sort(sort === "alphabetic" ? byName : (a, b) => b.values.length - a.values.length || byName(a, b))
}
