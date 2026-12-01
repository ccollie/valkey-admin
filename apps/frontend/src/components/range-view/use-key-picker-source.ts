import { useCallback, useMemo, useState } from "react"
import { CARDINALITY } from "@common/src/timeseries-cardinality"
import type { SeriesNameLookup } from "@common/src/timeseries-names"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import type { KeyPickerSource } from "./key-picker-dialog"
import { useAppDispatch } from "@/hooks/hooks"
import { requestRangeKeys, requestRangeSeries } from "@/state/valkey-features/range/rangeRequests"
import { requestSeriesNames } from "@/state/valkey-features/series-names/seriesNames"
import { requestLabelStats } from "@/state/valkey-features/cardinality/cardinalityRequests"

// What a page's key fields search with (RANGE, ANOMALIES): suggestions for the typed text, and the
// key picker's searches. The picker's last selector belongs to the page, so every key field on it
// opens the picker where the last one left off.
export function useKeyPickerSource(connectionId: string): {
  suggestKeys: (prefix: string) => Promise<string[]>
  keyPicker: KeyPickerSource
} {
  const dispatch = useAppDispatch()

  // Suggestions for the key fields, answered by SCAN … TYPE TSDB-TYPE.
  const suggestKeys = useCallback(
    (prefix: string) => requestRangeKeys(dispatch, connectionId, prefix),
    [dispatch, connectionId],
  )

  // The key picker: TS.MGET WITHLABELS for its selector, with the selector's completion and metrics
  // explorer built as the MRANGE view builds them.
  const [pickerSelector, setPickerSelector] = useState("")
  const findSeries = useCallback(
    (selector: string) => requestRangeSeries(dispatch, connectionId, selector),
    [dispatch, connectionId],
  )
  const lookupNames = useCallback(
    (lookup: SeriesNameLookup) => requestSeriesNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )
  const labelStats = useCallback<LabelStatsFetcher>(
    ({ filter, label }) => requestLabelStats(dispatch, connectionId, { match: filter, focusLabel: label ?? "", topN: CARDINALITY.MAX_TOP_N }),
    [dispatch, connectionId],
  )
  const keyPicker = useMemo<KeyPickerSource>(
    () => ({ findSeries, lookupNames, labelStats, selector: pickerSelector, onSelectorChange: setPickerSelector }),
    [findSeries, lookupNames, labelStats, pickerSelector],
  )

  return { suggestKeys, keyPicker }
}
