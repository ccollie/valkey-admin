import { useCallback, useMemo, useState } from "react"
import { useSelector } from "react-redux"
import { BookOpenText, Braces, ChartSpline, Table, X } from "lucide-react"
import { PENDING } from "@common/src/constants"
import { CARDINALITY } from "@common/src/timeseries-cardinality"
import { TabGroup } from "../ui/tab-group"
import { Button } from "../ui/button"
import { Typography } from "../ui/typography"
import { PromqlExpressionInput } from "./promql-expression-input"
import { PromqlTableTab } from "./promql-table-tab"
import { PromqlGraphTab } from "./promql-graph-tab"
import { PromqlJsonTab } from "./promql-json-tab"
import { PromqlExplainTab } from "./promql-explain-tab"
import { PromqlTree } from "./promql-tree"
import { PromqlCode } from "./promql-code"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import type { ASTNode } from "@/lib/promql/ast"
import { useAppDispatch } from "@/hooks/hooks"
import { parsePromql } from "@/lib/promql/parse"
import serializeNode from "@/lib/promql/serialize"
import { requestPromqlNames } from "@/state/valkey-features/promql/promqlRequests"
import { requestLabelStats } from "@/state/valkey-features/cardinality/cardinalityRequests"
import {
  panelDuplicated,
  panelRemoved,
  panelUpdated,
  queryExecuted,
  selectPromqlResult,
  type PromqlPanel as Panel,
  type PromqlTab
} from "@/state/valkey-features/promql/promqlSlice"

const TABS = [
  { id: "table" as const, label: <span className="flex items-center gap-1.5"><Table size={14} />Table</span> },
  { id: "graph" as const, label: <span className="flex items-center gap-1.5"><ChartSpline size={14} />Graph</span> },
  { id: "json" as const, label: <span className="flex items-center gap-1.5"><Braces size={14} />JSON</span> },
  { id: "explain" as const, label: <span className="flex items-center gap-1.5"><BookOpenText size={14} />Explain</span> },
]

interface TreeSelection {
  path: string
  node: ASTNode
  // The run it was made in; a new Execute starts with nothing selected.
  expr: string
  runCount: number
}

interface PromqlPanelProps {
  connectionId: string
  panel: Panel
  metricNames: string[]
  queryHistory: string[]
}

export function PromqlPanel({ connectionId, panel, metricNames, queryHistory }: PromqlPanelProps) {
  const dispatch = useAppDispatch()
  const panelId = panel.id
  const activeKind = panel.tab === "graph" ? "range" : "instant"
  const activeQuery = useSelector(selectPromqlResult(connectionId, panelId, activeKind))
  const [selection, setSelection] = useState<TreeSelection | null>(null)

  const selected = panel.showTree && selection?.expr === panel.expr && selection.runCount === panel.runCount ? selection : null
  const selectedExpr = selected ? serializeNode(selected.node) : null
  // With a tree node selected, the tabs show its subexpression instead of the whole query.
  const shownPanel = selectedExpr === null ? panel : { ...panel, expr: selectedExpr }

  const update = useCallback(
    (changes: Partial<Omit<Panel, "id" | "runCount">>) => dispatch(panelUpdated({ connectionId, panelId, changes })),
    [connectionId, dispatch, panelId],
  )

  const lookupNames = useCallback(
    (lookup: PromqlNameLookup) => requestPromqlNames(dispatch, connectionId, lookup),
    [connectionId, dispatch],
  )

  const labelStats = useCallback<LabelStatsFetcher>(
    ({ filter, label }) => requestLabelStats(dispatch, connectionId, { match: filter, focusLabel: label ?? "", topN: CARDINALITY.MAX_TOP_N }),
    [connectionId, dispatch],
  )

  const select = useCallback(
    (next: { path: string; node: ASTNode } | null) =>
      setSelection(next && { ...next, expr: panel.expr, runCount: panel.runCount }),
    [panel.expr, panel.runCount],
  )

  // The Explain tab explains the selected node, or the whole expression, as the tree shows it.
  const explained = useMemo(() => {
    if (!panel.showTree || panel.expr.trim() === "") return null
    if (selected) return selected.node
    try {
      return parsePromql(panel.expr)
    } catch {
      return null
    }
  }, [panel.expr, panel.showTree, selected])

  const renderTab = () => {
    switch (panel.tab) {
      case "table":
        return <PromqlTableTab connectionId={connectionId} onChangeTime={(endTime) => update({ endTime })} panel={shownPanel} />
      case "graph":
        return <PromqlGraphTab connectionId={connectionId} onChange={update} panel={shownPanel} />
      case "json":
        return <PromqlJsonTab connectionId={connectionId} onChangeTime={(endTime) => update({ endTime })} panel={shownPanel} />
      case "explain":
        return <PromqlExplainTab node={explained} showTree={() => update({ showTree: true })} treeShown={panel.showTree} />
    }
  }

  return (
    <section aria-label="PromQL query" className="flex flex-col gap-3 rounded-md border border-input p-4 shadow-xs">
      <PromqlExpressionInput
        connectionId={connectionId}
        duplicatePanel={(expr) => dispatch(panelDuplicated({ connectionId, panelId, expr }))}
        executeQuery={(expr) => dispatch(queryExecuted({ connectionId, panelId, expr }))}
        initialExpr={panel.expr}
        labelStats={labelStats}
        lookupNames={lookupNames}
        metricNames={metricNames}
        pending={activeQuery?.status === PENDING}
        queryHistory={queryHistory}
        removePanel={() => dispatch(panelRemoved({ connectionId, panelId }))}
        runCount={panel.runCount}
        toggleTree={() => update({ showTree: !panel.showTree })}
        treeShown={panel.showTree}
      />
      {panel.showTree && panel.expr.trim() !== "" && (
        <PromqlTree
          connectionId={connectionId}
          expr={panel.expr}
          // Remounts on Execute so every node runs again.
          key={`${panel.expr}#${panel.runCount}`}
          onClose={() => update({ showTree: false })}
          onSelect={select}
          selectedPath={selected?.path ?? null}
          time={panel.endTime}
        />
      )}
      <TabGroup<PromqlTab> activeTab={panel.tab} onChange={(tab) => update({ tab })} tabs={TABS} />
      {selectedExpr !== null && (
        <div className="flex items-start gap-2 rounded-md bg-primary/10 px-3 py-2">
          <Typography className="shrink-0" variant="bodySm">Showing the selected subexpression:</Typography>
          <PromqlCode className="min-w-0 flex-1 text-sm" code={selectedExpr} />
          <Button
            aria-label="Show the whole expression"
            className="size-6 shrink-0"
            onClick={() => setSelection(null)}
            size="icon"
            title="Show the whole expression"
            variant="ghost"
          >
            <X size={14} />
          </Button>
        </div>
      )}
      {renderTab()}
    </section>
  )
}
