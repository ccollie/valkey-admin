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
export function usePanelQuery(connectionId: string, panel: PromqlPanel, kind: QueryKind) {
  const dispatch = useAppDispatch()
  const result = useSelector(selectPromqlResult(connectionId, panel.id, kind))
  const key = promqlQueryKey(panel, kind)
  const hasExpr = panel.expr.trim() !== ""

  useEffect(() => {
    if (!hasExpr || result?.key === key) return
    dispatch(queryRequested({ connectionId, panelId: panel.id, key, query: buildPanelQuery(panel, kind, Date.now()) }))
  }, [connectionId, dispatch, hasExpr, key, kind, panel, result?.key])

  return hasExpr ? result : undefined
}
