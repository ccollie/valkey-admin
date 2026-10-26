import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { buildLabelRows, type LabelRow, type LabelSort, type LabelStatsFetcher } from "./explorer-data"
import { formatSelector, hasPositiveMatcher, removeLabelMatchers, type ExplorerSelector } from "./explorer-selector"
import type { CardinalityStat, CardinalityStats } from "@common/src/timeseries-cardinality"
import { LabelStatsError } from "@/state/valkey-features/cardinality/cardinalityRequests"

interface LabelsExplorerResult {
  main: CardinalityStats
  ownValues: Record<string, CardinalityStat[] | null>
}

export interface LabelsExplorerError {
  message: string
  // The server has no valkey-timeseries module.
  unsupported: boolean
}

export const toError = (error: unknown): LabelsExplorerError => ({
  message: error instanceof Error ? error.message : String(error),
  unsupported: error instanceof LabelStatsError && error.unsupported,
})

// Each labelled matcher's values are counted without that label's matchers, so its row keeps
// listing the values to switch to; null when nothing positive is left to send or the request
// fails, as the main request reports any failure that matters.
async function fetchOwnValues(
  selector: ExplorerSelector,
  labelStats: LabelStatsFetcher,
): Promise<Record<string, CardinalityStat[] | null>> {
  const labels = [...new Set(selector.matchers.map((m) => m.label))].filter((label) => label !== "__name__")
  const entries = await Promise.all(labels.map(async (label) => {
    const rest = removeLabelMatchers(selector, label)
    if (!hasPositiveMatcher(rest)) return [label, null] as const
    const values = await labelStats({ filter: formatSelector(rest), label })
      .then((stats) => stats.seriesCountByFocusLabelValue ?? [], () => null)
    return [label, values] as const
  }))
  return Object.fromEntries(entries)
}

// The labels explorer's statistics for `selector`, refetched whenever it changes. The previous
// result stays shown until the new one arrives, and replies to older selectors are dropped.
// Callers keep `selector` and `labelStats` referentially stable: a new object refetches.
export function useLabelsExplorerData(selector: ExplorerSelector, labelStats: LabelStatsFetcher, sort: LabelSort) {
  const [result, setResult] = useState<LabelsExplorerResult | null>(null)
  const [pending, setPending] = useState(() => hasPositiveMatcher(selector))
  const [error, setError] = useState<LabelsExplorerError | null>(null)
  const [expanded, setExpanded] = useState<Record<string, CardinalityStat[]>>({})
  const generation = useRef(0)
  const expanding = useRef(new Set<string>())

  useEffect(() => {
    const current = ++generation.current
    expanding.current = new Set()
    setExpanded({})
    setError(null)
    if (!hasPositiveMatcher(selector)) {
      setResult(null)
      setPending(false)
      return
    }
    setPending(true)
    Promise.all([labelStats({ filter: formatSelector(selector) }), fetchOwnValues(selector, labelStats)])
      .then(([main, ownValues]) => {
        if (current !== generation.current) return
        setResult({ main, ownValues })
        setPending(false)
      })
      .catch((e: unknown) => {
        if (current !== generation.current) return
        setResult(null)
        setPending(false)
        setError(toError(e))
      })
  }, [selector, labelStats])

  // Fetches the label's full value list once. A label with its own request already has it.
  const expand = useCallback((label: string) => {
    if (expanding.current.has(label) || result?.ownValues[label]) return
    expanding.current.add(label)
    const current = generation.current
    labelStats({ filter: formatSelector(selector), label })
      .then((stats) => {
        if (current !== generation.current) return
        setExpanded((prev) => ({ ...prev, [label]: stats.seriesCountByFocusLabelValue ?? [] }))
      })
      .catch((e: unknown) => {
        if (current !== generation.current) return
        expanding.current.delete(label)
        setError(toError(e))
      })
  }, [selector, labelStats, result])

  const rows = useMemo<LabelRow[]>(
    () => (result ? buildLabelRows({ selector, main: result.main, ownValues: result.ownValues, expanded, sort }) : []),
    [selector, result, expanded, sort],
  )

  return {
    status: error ? "error" as const : result || !pending ? "ready" as const : "loading" as const,
    refreshing: pending && result !== null,
    totalSeries: result?.main.totalSeries ?? null,
    rows,
    error,
    expand,
  }
}
