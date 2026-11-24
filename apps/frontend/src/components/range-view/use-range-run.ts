import { useSelector } from "react-redux"
import { resolveRange, type MrangeRange } from "@common/src/timeseries-mrange"
import { validateRangeCommand } from "@common/src/timeseries-range"
import { useAppDispatch } from "@/hooks/hooks"
import {
  queryRequested,
  rangeCommandKey,
  selectRangeEntry,
  toRangeCommand,
  type RangeQuery
} from "@/state/valkey-features/range/rangeSlice"

// Runs queries over the shared range, resolved once per run so they all cover the same window.
// Queries that fail validation are skipped; their rows already say why.
export function useRangeRun(connectionId: string) {
  const dispatch = useAppDispatch()
  const entry = useSelector(selectRangeEntry(connectionId))

  const run = (queries: RangeQuery[], range: MrangeRange | undefined = entry?.range) => {
    if (!range) return
    const window = resolveRange(range, Date.now())
    for (const query of queries) {
      const command = toRangeCommand(query)
      if (Object.keys(validateRangeCommand(command, range)).length > 0) continue
      dispatch(queryRequested({ connectionId, queryId: query.id, command, window, commandKey: rangeCommandKey(query) }))
    }
  }

  return {
    runQuery: (query: RangeQuery) => run([query]),
    runAll: () => run(entry?.queries.filter((q) => q.enabled) ?? []),
    // After the range changes, re-runs the queries that already have results.
    rerun: (range: MrangeRange) => run(entry?.queries.filter((q) => q.enabled && entry.runs[q.id]) ?? [], range),
  }
}
