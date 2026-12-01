import { useSelector } from "react-redux"
import { resolveRange, type MrangeRange } from "@common/src/timeseries-mrange"
import { validateOutliersCommand } from "@common/src/timeseries-outliers"
import { useAppDispatch } from "@/hooks/hooks"
import {
  anomaliesCommandKey,
  queryRequested,
  selectAnomaliesEntry,
  toOutliersCommand
} from "@/state/valkey-features/anomalies/anomaliesSlice"

// Runs the page's query over its range, resolved at the moment of the run. An invalid query is
// skipped; its form already says why.
export function useAnomaliesRun(connectionId: string) {
  const dispatch = useAppDispatch()
  const entry = useSelector(selectAnomaliesEntry(connectionId))

  const run = (range: MrangeRange | undefined = entry?.range) => {
    if (!entry || !range) return
    const command = toOutliersCommand(entry.query)
    if (Object.keys(validateOutliersCommand(command)).length > 0) return
    dispatch(queryRequested({
      connectionId,
      command,
      window: resolveRange(range, Date.now()),
      commandKey: anomaliesCommandKey(entry.query),
    }))
  }

  return {
    run: () => run(),
    // After the range changes, re-runs the query once it has a result to keep current.
    rerun: (range: MrangeRange) => {
      if (entry?.run) run(range)
    },
  }
}
