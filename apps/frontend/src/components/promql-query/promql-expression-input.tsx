import { useEffect, useMemo, useRef, useState } from "react"
import CodeMirror, { EditorState, EditorView, Prec, highlightSpecialChars, keymap, placeholder } from "@uiw/react-codemirror"
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands"
import { bracketMatching, indentOnInput, syntaxHighlighting } from "@codemirror/language"
import { lintKeymap } from "@codemirror/lint"
import { highlightSelectionMatches } from "@codemirror/search"
import { PromQLExtension, newCompleteStrategy } from "@prometheus-io/codemirror-promql"
import { AlignLeft, Copy, ListTree, LoaderCircle, Play, Terminal, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "../ui/button"
import { HistoryCompleteStrategy, ValkeyPrometheusClient, promqlEditorTheme, promqlHighlightStyle } from "./promql-codemirror"
import { PromqlFavoriteButton } from "./promql-favorite-button"
import { PromqlQueryHistory } from "./promql-query-history"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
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
  lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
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
  executeQuery,
  treeShown,
  toggleTree,
  duplicatePanel,
  removePanel,
}: PromqlExpressionInputProps) {
  const [expr, setExpr] = useState(initialExpr)
  useEffect(() => setExpr(initialExpr), [initialExpr, runCount])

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
          theme="none"
          value={expr}
        />
      </div>
      <PromqlQueryHistory connectionId={connectionId} onRun={executeQuery} />
      <PromqlFavoriteButton connectionId={connectionId} expr={expr} />
      <Button
        aria-label="Format expression"
        className="text-muted-foreground hover:text-primary"
        disabled={expr.trim() === ""}
        onClick={formatDraft}
        size="icon"
        title="Format expression"
        variant="ghost"
      >
        <AlignLeft size={16} />
      </Button>
      <Button
        aria-label={treeShown ? "Hide tree view" : "Show tree view"}
        aria-pressed={treeShown}
        className={cn("text-muted-foreground hover:text-primary", treeShown && "text-primary")}
        onClick={toggleTree}
        size="icon"
        title={treeShown ? "Hide tree view" : "Show tree view"}
        variant="ghost"
      >
        <ListTree size={16} />
      </Button>
      <Button
        aria-label="Duplicate query"
        className="text-muted-foreground hover:text-primary"
        onClick={() => duplicatePanel(expr)}
        size="icon"
        title="Duplicate query"
        variant="ghost"
      >
        <Copy size={16} />
      </Button>
      <Button
        aria-label="Remove query"
        onClick={removePanel}
        size="icon"
        title="Remove query"
        variant="destructiveGhost"
      >
        <Trash2 size={16} />
      </Button>
      <Button className="shrink-0" onClick={() => executeQuery(expr)}>
        {pending ? <LoaderCircle className="animate-spin" size={15} /> : <Play size={15} />}
        Execute
      </Button>
    </div>
  )
}
