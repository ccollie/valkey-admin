import { useCallback, useEffect, useRef, useState } from "react"
import type { CardinalityStats } from "@common/src/timeseries-cardinality"
import { LabelStatsError } from "@/state/valkey-features/cardinality/cardinalityRequests"

// A count of a database's distinct labels, taken on request. In a cluster the INFO lines sum each
// shard's dictionary, so a pair stored on several shards counts once on each; TS.LABELSTATS TOTALS
// merges the shards first. Each shard sends its label names and a fixed-size sketch of its pairs,
// so the label names are exact and the pairs an estimate (`approximate`) whenever shards could
// share them. Every shard still scans its whole index, so the count never runs on the poll.
export type DistinctLabels =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "done"; pairs: number; labels: number; approximate: boolean; at: number }
  | { status: "error"; message: string }

export interface DistinctLabelsControl {
  state: DistinctLabels
  count: () => void
}

const NEEDS_READ_ALL = "Counting needs read permission on every key."

// Why the count failed, in terms of what to do about it.
export function describeDistinctError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof LabelStatsError && error.unsupported) {
    return "This version of valkey-timeseries has no TS.LABELSTATS."
  }
  if (/permission|NOPERM/i.test(message)) return NEEDS_READ_ALL
  return message
}

// `fetchStats` runs TS.LABELSTATS TOTALS on the connection's database. A new `resetKey` (the connection)
// forgets the count, and a reply for an earlier key or an earlier click is dropped.
export function useDistinctLabels(
  resetKey: string,
  fetchStats: () => Promise<CardinalityStats>,
  now: () => number = Date.now,
): DistinctLabelsControl {
  const [state, setState] = useState<DistinctLabels>({ status: "idle" })
  const generation = useRef(0)

  useEffect(() => {
    generation.current++
    setState({ status: "idle" })
  }, [resetKey])

  const count = useCallback(() => {
    const current = ++generation.current
    setState({ status: "pending" })
    fetchStats().then(
      (stats) => {
        if (current !== generation.current) return
        // Without read access to every key the module answers with the series count alone.
        if (stats.labelTotalsWithheld) {
          setState({ status: "error", message: NEEDS_READ_ALL })
          return
        }
        setState({
          status: "done",
          pairs: stats.totalLabelValuePairs,
          labels: stats.totalLabels,
          approximate: stats.approximate ?? false,
          at: now(),
        })
      },
      (error: unknown) => {
        if (current !== generation.current) return
        setState({ status: "error", message: describeDistinctError(error) })
      },
    )
  }, [fetchStats, now])

  return { state, count }
}
