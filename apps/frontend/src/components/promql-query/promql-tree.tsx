import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from "react"
import { Dot, LoaderCircle, X } from "lucide-react"
import { escapePromqlString, type PromqlResult } from "@common/src/timeseries-promql"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip"
import { Typography } from "../ui/typography"
import { PromqlCode } from "./promql-code"
import { nodeType, type ASTNode } from "@/lib/promql/ast"
import { functionSignatures } from "@/lib/promql/functionSignatures"
import { errorPosition, parsePromql, PromqlParseError } from "@/lib/promql/parse"
import serializeNode from "@/lib/promql/serialize"
import { getNodeChildren } from "@/lib/promql/utils"
import { requestPromqlQuery } from "@/state/valkey-features/promql/promqlRequests"
import { useAppDispatch } from "@/hooks/hooks"
import { cn } from "@/lib/utils"

// The syntax tree of an expression, ported from the Prometheus UI: each node runs its own
// subexpression once its children have succeeded, and shows how many series it returns and
// which labels they carry. Selecting a node shows its subexpression in the panel's tabs.

const NODE_INDENT = 20
const MAX_LABEL_NAMES = 10
const MAX_LABEL_VALUES = 10

type NodeState = "waiting" | "running" | "error" | "success"

const mergeChildStates = (states: NodeState[]): NodeState =>
  states.includes("error") ? "error"
    : states.includes("waiting") ? "waiting"
      : states.includes("running") ? "running" : "success"

const PLACEHOLDER: ASTNode = { type: nodeType.placeholder, children: [] }

// The node itself, with its children shown as "…".
function shallowLabel(node: ASTNode): string {
  switch (node.type) {
    case nodeType.aggregation:
      return serializeNode({ ...node, expr: PLACEHOLDER, param: node.param && PLACEHOLDER })
    case nodeType.binaryExpr:
      return serializeNode({ ...node, lhs: PLACEHOLDER, rhs: PLACEHOLDER })
    case nodeType.call:
      return serializeNode({ ...node, args: node.args.map(() => PLACEHOLDER) })
    case nodeType.parenExpr:
    case nodeType.subquery:
    case nodeType.unaryExpr:
      return serializeNode({ ...node, expr: PLACEHOLDER })
    default:
      return serializeNode(node)
  }
}

interface ResultStats {
  numSeries: number
  labelExamples: Record<string, { value: string; count: number }[]>
  sortedLabelCards: [string, number][]
}

function resultStats(result: PromqlResult): ResultStats {
  if (result.resultType === "scalar" || result.resultType === "string") {
    return { numSeries: 1, labelExamples: {}, sortedLabelCards: [] }
  }
  const valuesByLabel: Record<string, Record<string, number>> = {}
  for (const { metric } of result.result) {
    for (const [name, value] of Object.entries(metric)) {
      // __name__ is left out: the last_over_time() wrapping below drops it anyway.
      if (name === "__name__") continue
      valuesByLabel[name] ??= {}
      valuesByLabel[name][value] = (valuesByLabel[name][value] ?? 0) + 1
    }
  }
  const labelExamples = Object.fromEntries(Object.entries(valuesByLabel).map(([name, values]) => [
    name,
    Object.entries(values)
      .sort(([, a], [, b]) => b - a)
      .slice(0, MAX_LABEL_VALUES)
      .map(([value, count]) => ({ value, count })),
  ]))
  const sortedLabelCards = Object.entries(valuesByLabel)
    .map(([name, values]): [string, number] => [name, Object.keys(values).length])
    .sort((a, b) => b[1] - a[1])
  return { numSeries: result.result.length, labelExamples, sortedLabelCards }
}

// Runs one subexpression when enabled.
function useSubexpressionQuery(connectionId: string, expr: string, time: number | null, enabled: boolean) {
  const dispatch = useAppDispatch()
  const [state, setState] = useState<{
    stats: ResultStats | null
    error: string | null
    isFetching: boolean
    elapsedMs: number
  }>({ stats: null, error: null, isFetching: false, elapsedMs: 0 })

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    setState((prev) => ({ ...prev, isFetching: true, error: null }))
    requestPromqlQuery(dispatch, connectionId, { kind: "instant", expr, time }).then(
      ({ result, elapsedMs }) => {
        if (!cancelled) setState({ stats: resultStats(result), error: null, isFetching: false, elapsedMs })
      },
      (err: unknown) => {
        if (!cancelled) setState({ stats: null, error: err instanceof Error ? err.message : String(err), isFetching: false, elapsedMs: 0 })
      },
    )
    return () => {
      cancelled = true
    }
  }, [connectionId, dispatch, enabled, expr, time])

  return state
}

function LabelCardinalities({ stats }: { stats: ResultStats }) {
  return (
    <div className="flex flex-nowrap items-center gap-2">
      {stats.sortedLabelCards.slice(0, MAX_LABEL_NAMES).map(([name, count]) => (
        <Tooltip key={name}>
          <TooltipTrigger asChild>
            <span className="cursor-pointer whitespace-nowrap text-xs">
              <span className="font-mono text-[var(--promql-label)]">{name}</span>
              <span className="text-muted-foreground">: {count}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <ul className="flex flex-col gap-0.5 py-1">
              {stats.labelExamples[name].map(({ value, count: n }) => (
                <li key={value}>
                  <code className="font-mono">"{escapePromqlString(value)}"</code> ({n}x)
                </li>
              ))}
              {count > MAX_LABEL_VALUES && <li>...</li>}
            </ul>
          </TooltipContent>
        </Tooltip>
      ))}
      {stats.sortedLabelCards.length > MAX_LABEL_NAMES && (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          ...{stats.sortedLabelCards.length - MAX_LABEL_NAMES} more...
        </span>
      )}
    </div>
  )
}

interface TreeNodeProps {
  connectionId: string
  node: ASTNode
  // Position in the tree, e.g. "0.1"; identifies the node for selection.
  path: string
  time: number | null
  selectedPath: string | null
  onSelect: (selection: { path: string; node: ASTNode } | null) => void
  // Undefined for the root.
  parentEl?: HTMLDivElement | null
  // Draws the connector upwards: the left-hand side of a binary expression sits above it.
  reverse: boolean
  childIdx: number
  reportNodeState?: (childIdx: number, state: NodeState) => void
}

function TreeNode({
  connectionId, node, path, time, selectedPath, onSelect, parentEl, reverse, childIdx, reportNodeState,
}: TreeNodeProps) {
  const isRoot = parentEl === undefined
  // A callback ref, so the children re-render once this node's element exists.
  const [nodeEl, setNodeEl] = useState<HTMLDivElement | null>(null)
  const nodeRef = useCallback((el: HTMLDivElement | null) => setNodeEl(el), [])
  const [connectorStyle, setConnectorStyle] = useState<CSSProperties>({
    borderColor: "var(--border)",
    borderLeftStyle: "solid",
    borderLeftWidth: 2,
    width: NODE_INDENT - 7,
    left: -NODE_INDENT + 7,
  })

  const children = getNodeChildren(node)
  const [childStates, setChildStates] = useState<NodeState[]>(() => children.map(() => "waiting"))
  const mergedChildState = mergeChildStates(childStates)

  // A range selector is queried as last_over_time() of itself: the same series and labels,
  // without fetching every sample in the range. anchored/smoothed do not apply there.
  const queryExpr = useMemo(() => {
    if (node.type !== nodeType.matrixSelector) return serializeNode(node)
    return serializeNode({
      type: nodeType.call,
      func: functionSignatures.last_over_time,
      args: [{ ...node, anchored: false, smoothed: false }],
    })
  }, [node])

  const { stats, error, isFetching, elapsedMs } = useSubexpressionQuery(connectionId, queryExpr, time, mergedChildState === "success")

  useEffect(() => {
    if (!reportNodeState) return
    if (mergedChildState === "error" || error) reportNodeState(childIdx, "error")
    else if (isFetching) reportNodeState(childIdx, "running")
    else if (stats) reportNodeState(childIdx, "success")
  }, [childIdx, error, isFetching, mergedChildState, reportNodeState, stats])

  const reportChildState = useCallback((idx: number, state: NodeState) => {
    setChildStates((prev) => (prev[idx] === state ? prev : prev.map((s, i) => (i === idx ? state : s))))
  }, [])

  // Sizes the connector line between this node and its parent.
  useLayoutEffect(() => {
    if (!parentEl || !nodeEl) return
    const parentRect = parentEl.getBoundingClientRect()
    const nodeRect = nodeEl.getBoundingClientRect()
    setConnectorStyle((prev) => reverse
      ? {
        ...prev,
        top: "calc(50% - 1px)",
        bottom: nodeRect.bottom - parentRect.top,
        borderTopLeftRadius: 3,
        borderTopStyle: "solid",
        borderBottomLeftRadius: undefined,
      }
      : {
        ...prev,
        top: parentRect.bottom - nodeRect.top,
        bottom: "calc(50% - 1px)",
        borderBottomLeftRadius: 3,
        borderBottomStyle: "solid",
        borderTopLeftRadius: undefined,
      })
  }, [parentEl, nodeEl, reverse])

  // With nothing selected, the whole expression (the root) is what the tabs show.
  const selected = selectedPath === path || (selectedPath === null && isRoot)

  const status = mergedChildState === "waiting" ? (
    <Dot className="text-muted-foreground" size={18} />
  ) : mergedChildState === "running" ? (
    <LoaderCircle className="animate-spin text-muted-foreground" size={14} />
  ) : mergedChildState === "error" ? (
    <span className="whitespace-nowrap text-xs text-orange-600 dark:text-orange-400">Blocked on child query error</span>
  ) : isFetching ? (
    <LoaderCircle className="animate-spin text-muted-foreground" size={14} />
  ) : error ? (
    <span className="text-xs text-destructive">
      <strong>Error executing query:</strong> {error}
    </span>
  ) : stats ? (
    <div className="flex flex-nowrap items-center gap-2">
      <span className="whitespace-nowrap text-xs text-muted-foreground">
        {stats.numSeries} result{stats.numSeries !== 1 && "s"} – {elapsedMs}ms
        {stats.sortedLabelCards.length > 0 && " –"}
      </span>
      <LabelCardinalities stats={stats} />
    </div>
  ) : null

  const innerNode = (
    <div className="relative my-2 flex w-fit flex-nowrap items-center gap-4">
      {!isRoot && <div aria-hidden className="absolute inline-block" style={connectorStyle} />}
      <div
        className={cn(
          "w-fit shrink-0 cursor-pointer rounded border-2 border-transparent bg-muted px-2.5 py-1 text-sm hover:bg-accent",
          error && "bg-destructive/15 hover:bg-destructive/25",
          selected && "border-primary bg-primary/15 hover:bg-primary/15",
        )}
        onClick={() => onSelect(isRoot || selectedPath === path ? null : { path, node })}
        ref={nodeRef}
        title={selected ? "Shown in the tabs below" : "Show this subexpression in the tabs below"}
      >
        <PromqlCode code={shallowLabel(node)} />
      </div>
      {status}
    </div>
  )

  const renderChild = (child: ASTNode, idx: number, childReverse: boolean) => (
    <div key={idx} style={{ marginLeft: NODE_INDENT }}>
      <TreeNode
        childIdx={idx}
        connectionId={connectionId}
        node={child}
        onSelect={onSelect}
        parentEl={nodeEl}
        path={`${path}.${idx}`}
        reportNodeState={reportChildState}
        reverse={childReverse}
        selectedPath={selectedPath}
        time={time}
      />
    </div>
  )

  if (node.type === nodeType.binaryExpr) {
    return (
      <div>
        {renderChild(children[0], 0, true)}
        {innerNode}
        {renderChild(children[1], 1, false)}
      </div>
    )
  }
  return (
    <div>
      {innerNode}
      {children.map((child, idx) => renderChild(child, idx, false))}
    </div>
  )
}

interface PromqlTreeProps {
  connectionId: string
  expr: string
  // Evaluation time in ms; null means now.
  time: number | null
  selectedPath: string | null
  onSelect: (selection: { path: string; node: ASTNode } | null) => void
  onClose: () => void
}

export function PromqlTree({ connectionId, expr, time, selectedPath, onSelect, onClose }: PromqlTreeProps) {
  const parsed = useMemo(() => {
    try {
      return { ast: parsePromql(expr), error: null }
    } catch (e) {
      const message = e instanceof PromqlParseError ? `${errorPosition(expr, e.from)}: parse error: ${e.message}` : String(e)
      return { ast: null, error: message }
    }
  }, [expr])

  return (
    <div className="relative overflow-x-auto rounded-md border border-input px-3 py-1">
      <Button
        aria-label="Close tree view"
        className="absolute right-1 top-1 size-7 text-muted-foreground"
        onClick={onClose}
        size="icon"
        title="Close tree view"
        variant="ghost"
      >
        <X size={14} />
      </Button>
      {parsed.ast ? (
        <TreeNode
          childIdx={0}
          connectionId={connectionId}
          node={parsed.ast}
          onSelect={onSelect}
          path="0"
          reverse={false}
          selectedPath={selectedPath}
          time={time}
        />
      ) : (
        <Alert className="my-2 mr-8" variant="destructive">
          <AlertTitle>Unable to show the tree</AlertTitle>
          <AlertDescription className="break-all">{parsed.error}</AlertDescription>
        </Alert>
      )}
      {parsed.ast && (
        <Typography className="pb-1 text-xs text-muted-foreground" variant="bodyXs">
          Click a node to show its subexpression in the tabs below.
        </Typography>
      )}
    </div>
  )
}
