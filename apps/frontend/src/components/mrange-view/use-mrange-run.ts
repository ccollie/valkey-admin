import { useSelector } from "react-redux"
import { resolveRange, validateMrangeCommand, type MrangeRange } from "@common/src/timeseries-mrange"
import { toMrangeCommand } from "./mrange-chart-data"
import { useAppDispatch } from "@/hooks/hooks"
import { commandKey, queryRequested, selectMrangeEntry, type MrangeQuery } from "@/state/valkey-features/mrange/mrangeSlice"

// Runs queries over the shared range, resolved once per run so they all cover the same window.
// Queries that fail validation are skipped; their rows already say why.
export function useMrangeRun(connectionId: string) {
  const dispatch = useAppDispatch()
  const entry = useSelector(selectMrangeEntry(connectionId))

  const run = (queries: MrangeQuery[], range: MrangeRange | undefined = entry?.range) => {
    if (!range) return
    const window = resolveRange(range, Date.now())
    for (const query of queries) {
      const command = toMrangeCommand(query)
      if (Object.keys(validateMrangeCommand(command, range)).length > 0) continue
      dispatch(queryRequested({ connectionId, queryId: query.id, command, window, commandKey: commandKey(query) }))
    }
  }

  return {
    runQuery: (query: MrangeQuery) => run([query]),
    runAll: () => run(entry?.queries.filter((q) => q.enabled) ?? []),
    // After the range changes, re-runs the queries that already have results.
    rerun: (range: MrangeRange) => run(entry?.queries.filter((q) => q.enabled && entry.runs[q.id]) ?? [], range),
  }
}
