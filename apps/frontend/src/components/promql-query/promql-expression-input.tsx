import { useEffect, useMemo, useRef, useState } from "react"
import CodeMirror, { EditorState, EditorView, Prec, highlightSpecialChars, keymap, placeholder } from "@uiw/react-codemirror"
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands"
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language"
import { lintKeymap } from "@codemirror/lint"
import { highlightSelectionMatches } from "@codemirror/search"
import { PromQLExtension, newCompleteStrategy } from "@prometheus-io/codemirror-promql"
import { AlignLeft, BookOpen, Copy, Ellipsis, FolderTree, LoaderCircle, Play, Terminal, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "../ui/button"
import { MetricsExplorerDialog } from "../metrics-explorer/metrics-explorer-dialog"
import { applyExplorerResult, type ExplorerTarget } from "../series-filter/explorer-target"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu"
import {
  HistoryCompleteStrategy,
  ValkeyPrometheusClient,
  promqlEditorTheme,
  promqlHighlightStyle,
  unsupportedSyntaxLinter
} from "./promql-codemirror"
import { PromqlFavoriteButton } from "./promql-favorite-button"
import { PromqlQueryHistory } from "./promql-query-history"
import { promqlExplorerTarget } from "./promql-explorer-target"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import { cn } from "@/lib/utils"
import { errorPosition, parsePromql, PromqlParseError } from "@/lib/promql/parse"
import { formatExpression } from "@/lib/promql/serialize"

interface PromqlExpressionInputProps {
  connectionId: string
  // The last executed expression; the editor keeps its own draft until Execute.
  initialExpr: string
  // Resets the draft on every run, even of an unchanged expression, such as one from the history.
  runCount: number
  metricNames: string[]
  queryHistory: string[]
  pending: boolean
  lookupNames: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>
  // Fetches TS.LABELSTATS for a selector; passing it shows the metrics explorer icon.
  labelStats?: LabelStatsFetcher
  executeQuery: (expr: string) => void
  treeShown: boolean
  toggleTree: () => void
  duplicatePanel: (expr: string) => void
  removePanel: () => void
}

export function PromqlExpressionInput({
  connectionId,
  initialExpr,
  runCount,
  metricNames,
  queryHistory,
  pending,
  lookupNames,
  labelStats,
  executeQuery,
  treeShown,
  toggleTree,
  duplicatePanel,
  removePanel,
}: PromqlExpressionInputProps) {
  const [expr, setExpr] = useState(initialExpr)
  useEffect(() => setExpr(initialExpr), [initialExpr, runCount])

  const viewRef = useRef<EditorView | null>(null)
  // The text the explorer opened on, and the part of it an accepted selector replaces.
  const [explorer, setExplorer] = useState<{ doc: string; target: ExplorerTarget } | null>(null)
  const explorerOpen = explorer !== null
  const explorerOpened = useRef(false)

  // Focus goes back to the editor once the dialog has unmounted; until then its focus trap takes it away.
  useEffect(() => {
    if (explorerOpen) explorerOpened.current = true
    else if (explorerOpened.current) viewRef.current?.focus()
  }, [explorerOpen])

  // The selector under the cursor, or the selection; without an editor, the cursor is at the end.
  const currentTarget = () => {
    const view = viewRef.current
    const doc = view ? view.state.doc.toString() : expr
    const { from, to } = view ? view.state.selection.main : { from: doc.length, to: doc.length }
    return { doc, target: promqlExplorerTarget(doc, from, to) }
  }

  const acceptExplorer = (text: string) => {
    if (!explorer) return
    const current = currentTarget()
    // The text changed under the dialog, so the range found on opening may no longer be the selector.
    const target = current.doc === explorer.doc ? explorer.target : current.target
    if (viewRef.current) applyExplorerResult(viewRef.current, target, text)
    else setExpr(current.doc.slice(0, target.from) + text + current.doc.slice(target.to))
    setExplorer(null)
  }

  // Rewrites the draft in canonical form, broken over lines where it is long.
  const formatDraft = () => {
    try {
      setExpr(formatExpression(parsePromql(expr)))
    } catch (e) {
      const where = e instanceof PromqlParseError ? ` at ${errorPosition(expr, e.from)}` : ""
      toast.error(`Unable to format the expression${where}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // The key bindings are built once, so they read the latest values through refs.
  const exprRef = useRef(expr)
  exprRef.current = expr
  const executeRef = useRef(executeQuery)
  executeRef.current = executeQuery
  const metricNamesRef = useRef(metricNames)
  metricNamesRef.current = metricNames
  const lookupRef = useRef(lookupNames)
  lookupRef.current = lookupNames

  const promqlExtension = useMemo(() => new PromQLExtension().activateCompletion(true).activateLinter(true), [])
  const client = useMemo(
    () => new ValkeyPrometheusClient((lookup) => lookupRef.current(lookup), () => metricNamesRef.current),
    [],
  )

  // Completion reads the strategy when it runs, so swapping it needs no editor reconfiguration.
  useEffect(() => {
    promqlExtension.setComplete({
      completeStrategy: new HistoryCompleteStrategy(newCompleteStrategy({ remote: client }), queryHistory),
    })
  }, [promqlExtension, client, queryHistory])

  const extensions = useMemo(
    () => [
      promqlEditorTheme,
      highlightSpecialChars(),
      history(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap]),
      placeholder("Enter a PromQL expression (Shift+Enter for newlines)"),
      syntaxHighlighting(promqlHighlightStyle),
      promqlExtension.asExtension(),
      unsupportedSyntaxLinter,
      keymap.of([
        {
          key: "Escape",
          run: (view: EditorView): boolean => {
            view.contentDOM.blur()
            return false
          },
        },
      ]),
      Prec.highest(
        keymap.of([
          {
            key: "Enter",
            run: (): boolean => {
              executeRef.current(exprRef.current)
              return true
            },
          },
          { key: "Shift-Enter", run: insertNewlineAndIndent },
        ]),
      ),
    ],
    [promqlExtension],
  )

  // The expression's own actions sit inside the field, at the top, so they stay put as it wraps.
  const fieldAction = "size-7 text-muted-foreground hover:text-primary [&_svg]:size-3.5"

  return (
    <div className="flex items-start gap-2">
      <div
        className={cn(
          "flex min-w-0 flex-1 items-start gap-2 rounded-md border border-input bg-white px-3 shadow-xs dark:bg-input/30",
          "transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        )}
      >
        <Terminal className="mt-2.5 shrink-0 text-muted-foreground" size={16} />
        <CodeMirror
          aria-label="PromQL expression"
          autoFocus
          basicSetup={false}
          className="min-w-0 flex-1 text-sm"
          extensions={extensions}
          onChange={setExpr}
          onCreateEditor={(view) => (viewRef.current = view)}
          theme="none"
          value={expr}
        />
        <div className="-mr-2 flex shrink-0 items-center gap-0.5 self-start border-l border-input py-1 pl-1">
          {labelStats && (
            <Button
              aria-label="Open metrics explorer"
              className={fieldAction}
              onClick={() => setExplorer(currentTarget())}
              size="icon"
              title="Open metrics explorer"
              type="button"
              variant="ghost"
            >
              <BookOpen />
            </Button>
          )}
          <PromqlQueryHistory className={fieldAction} connectionId={connectionId} onRun={executeQuery} />
          <PromqlFavoriteButton className={fieldAction} connectionId={connectionId} expr={expr} />
          <Button
            aria-label="Format expression"
            className={fieldAction}
            disabled={expr.trim() === ""}
            onClick={formatDraft}
            size="icon"
            title="Format expression"
            variant="ghost"
          >
            <AlignLeft />
          </Button>
        </div>
      </div>
      {labelStats && (
        <MetricsExplorerDialog
          initialText={explorer?.target.text ?? ""}
          labelStats={labelStats}
          onAccept={acceptExplorer}
          onClose={() => setExplorer(null)}
          open={explorerOpen}
        />
      )}
      <Button
        aria-label={treeShown ? "Hide tree view" : "Show tree view"}
        aria-pressed={treeShown}
        className={cn("text-muted-foreground hover:text-primary", treeShown && "text-primary")}
        onClick={toggleTree}
        size="icon"
        title={treeShown ? "Hide tree view" : "Show tree view"}
        variant="ghost"
      >
        <FolderTree size={16} />
      </Button>
      <Button className="shrink-0" onClick={() => executeQuery(expr)}>
        {pending ? <LoaderCircle className="animate-spin" size={15} /> : <Play size={15} />}
        Execute
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="More query actions"
            className="w-7 text-muted-foreground hover:text-primary"
            size="icon"
            title="More query actions"
            variant="ghost"
          >
            <Ellipsis size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => duplicatePanel(expr)}>
            <Copy size={14} />
            Duplicate query
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={removePanel} variant="destructive">
            <Trash2 size={14} />
            Remove query
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
