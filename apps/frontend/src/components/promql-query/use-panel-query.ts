import { useEffect } from "react"
import { useSelector } from "react-redux"
import { useAppDispatch } from "@/hooks/hooks"
import {
  buildPanelQuery,
  promqlQueryKey,
  queryRequested,
  selectPromqlResult,
  type PromqlPanel,
  type QueryKind
} from "@/state/valkey-features/promql/promqlSlice"

// Runs the panel's expression as the given kind of query whenever what the tab shows changes —
// a new expression, time, range, resolution, or an Execute — and returns the stored result.
// A result already fetched for the same settings (e.g. on returning to the page) is reused.
// With `enabled` false nothing is sent and there is no result, as for an empty expression.
export function usePanelQuery(connectionId: string, panel: PromqlPanel, kind: QueryKind, enabled = true) {
  const dispatch = useAppDispatch()
  const result = useSelector(selectPromqlResult(connectionId, panel.id, kind))
  const key = promqlQueryKey(panel, kind)
  const runs = enabled && panel.expr.trim() !== ""

  useEffect(() => {
    if (!runs || result?.key === key) return
    dispatch(queryRequested({ connectionId, panelId: panel.id, key, query: buildPanelQuery(panel, kind, Date.now()) }))
  }, [connectionId, dispatch, runs, key, kind, panel, result?.key])

  return runs ? result : undefined
}
