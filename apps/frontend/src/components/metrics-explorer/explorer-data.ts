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
  // Higher is better; see fuzzyMatch.
  score: number
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true })

// The query's characters must appear in order in the text, case and query spaces aside. Like
// Prometheus's @nexucis/fuzzy, each place the first character occurs is tried as a start, the rest
// taken at their earliest positions from there, and the best start kept. A match scores the sum of
// its squared run lengths, less the characters skipped inside it over the text length, which is
// under 1 and so only breaks ties between matches with the same runs.
export function fuzzyMatch(query: string, text: string): { indices: number[]; score: number } | null {
  // Lowercased a character at a time, so positions stay those of `text`.
  const chars: { char: string; at: number }[] = []
  let at = 0
  for (const char of text) {
    chars.push({ char: char.toLowerCase(), at })
    at += char.length
  }
  const pattern = [...query.replace(/\s+/g, "")].map((char) => char.toLowerCase())
  if (pattern.length === 0) return { indices: [], score: 0 }

  let best: { indices: number[]; score: number } | null = null
  for (let start = 0; start < chars.length; start++) {
    if (chars[start].char !== pattern[0]) continue
    const positions = [start]
    for (let i = start + 1; i < chars.length && positions.length < pattern.length; i++) {
      if (chars[i].char === pattern[positions.length]) positions.push(i)
    }
    // A later start can only get less far.
    if (positions.length < pattern.length) break

    // The rth character of a run adds 2r - 1, so a run of n adds n².
    let runs = 0
    let run = 0
    positions.forEach((position, i) => {
      run = i > 0 && position === positions[i - 1] + 1 ? run + 1 : 1
      runs += 2 * run - 1
    })
    const skipped = positions[positions.length - 1] - start + 1 - positions.length
    const score = runs - skipped / chars.length
    if (!best || score > best.score) best = { indices: positions.map((i) => chars[i].at), score }
  }
  return best
}

export function filterMetrics(query: string, metrics: CardinalityStat[]): FuzzyMatch[] {
  const matches: FuzzyMatch[] = []
  for (const { name, count } of metrics) {
    const match = fuzzyMatch(query, name)
    if (match) matches.push({ name, count, ...match })
  }
  // Without a query the list keeps the order it arrived in.
  return /\S/.test(query) ? matches.sort((a, b) => b.score - a.score || b.count - a.count) : matches
}

export interface LabelRow {
  name: string
  // By series count, then name, as parseLabelStats sorts them; kept in the order they are given.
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
  // listed; null when no positive matcher is left to send or the request failed, and `main` is
  // used instead. Lists keep parseLabelStats's order.
  ownValues: Record<string, CardinalityStat[] | null>
  // Full lists fetched by "show more", in the same order.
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
