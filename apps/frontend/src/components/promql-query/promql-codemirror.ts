import { HighlightStyle, syntaxTree } from "@codemirror/language"
import { linter } from "@codemirror/lint"
import { EditorView } from "@codemirror/view"
import { tags } from "@lezer/highlight"
import { PROMQL, type PromqlNameLookup, type PromqlNamePage } from "@common/src/timeseries-promql"
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete"
import type { CompleteStrategy, PrometheusClient } from "@prometheus-io/codemirror-promql"
import { unsupportedSyntax } from "@/lib/promql/unsupported"
import { SeriesNameClient } from "@/components/series-filter/series-name-client"

// Tailwind's @theme inline may not emit the font variables, hence the fallbacks.
const MONO = "var(--font-mono, ui-monospace, monospace)"
const SANS = "var(--font-sans, system-ui, sans-serif)"

// Editor chrome drawn from the app's theme variables, so light and dark mode follow the app.
export const promqlEditorTheme = EditorView.theme({
  "&.cm-editor": {
    backgroundColor: "transparent",
    "&.cm-focused": { outline: "none" },
  },
  ".cm-content": {
    caretColor: "var(--foreground)",
    fontFamily: MONO,
    padding: "7px 0",
  },
  ".cm-scroller": { overflow: "hidden", fontFamily: MONO },
  ".cm-placeholder": { color: "var(--muted-foreground)", fontFamily: SANS },
  ".cm-line": {
    "&::selection, & > span::selection": { backgroundColor: "color-mix(in oklch, var(--primary) 30%, transparent)" },
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in oklch, var(--primary) 15%, transparent)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    fontWeight: "bold",
    backgroundColor: "var(--muted)",
  },
  ".cm-nonmatchingBracket": { color: "var(--destructive)" },

  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "calc(var(--radius) - 2px)",
    boxShadow: "0 4px 12px rgb(0 0 0 / 0.12)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete": {
    minWidth: "30%",
    "& > ul": { maxHeight: "350px", maxWidth: "unset", fontFamily: MONO },
    "& > ul > li": { padding: "2px 1em 2px 6px" },
    "& > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" },
  },
  ".cm-completionDetail": { float: "right", color: "var(--muted-foreground)" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "bold", color: "var(--primary)" },
  ".cm-tooltip.cm-completionInfo": {
    padding: "10px",
    minWidth: "250px",
    maxWidth: "min-content",
    fontFamily: SANS,
  },

  ".cm-diagnostic-error": { borderLeft: "3px solid var(--destructive)" },

  // Glyphs rather than an icon font, which the app does not ship.
  ".cm-completionIcon": {
    boxSizing: "content-box",
    width: "1em",
    marginRight: "8px",
    opacity: "1",
    color: "var(--primary)",
    textAlign: "center",
    "&:after": { content: "'•'" },
  },
  ".cm-completionIcon-function, .cm-completionIcon-method": { "&:after": { content: "'ƒ'" } },
  ".cm-completionIcon-keyword": { color: "var(--muted-foreground)", "&:after": { content: "'k'" } },
  ".cm-completionIcon-constant": { "&:after": { content: "'c'" } },
  ".cm-completionIcon-variable": { "&:after": { content: "'𝑥'" } },
  ".cm-completionIcon-type": { "&:after": { content: "'𝑡'" } },
  ".cm-completionIcon-text": { color: "var(--chart-2)", "&:after": { content: "'↺'" } },
})

export const promqlHighlightStyle = HighlightStyle.define([
  { tag: tags.number, color: "var(--promql-number)" },
  { tag: tags.string, color: "var(--promql-string)" },
  { tag: tags.keyword, color: "var(--promql-keyword)" },
  { tag: tags.function(tags.variableName), color: "var(--promql-keyword)" },
  { tag: tags.labelName, color: "var(--promql-label)" },
  { tag: tags.modifier, color: "var(--promql-keyword)" },
  { tag: tags.invalid, color: "var(--destructive)" },
  { tag: tags.comment, color: "var(--promql-comment)", fontStyle: "italic" },
])

// Feeds codemirror-promql's completion from the connected server, over the WebSocket, in place
// of the Prometheus HTTP API it would otherwise call. Lookups are cached for the editor's life, by
// the series filter editor's SeriesNameClient.
//
// codemirror-promql passes the metric name typed so far, but not the label name or value, and
// narrows its first answer itself as typing goes on. So when the server has more metric names than
// it sends, the typed prefix is searched once, as completion opens; label lists stay the first page.
export class ValkeyPrometheusClient implements PrometheusClient {
  private readonly names: SeriesNameClient
  private readonly knownMetricNames: () => string[]

  constructor(lookup: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>, knownMetricNames: () => string[]) {
    this.names = new SeriesNameClient(lookup)
    this.knownMetricNames = knownMetricNames
  }

  async metricNames(prefix?: string): Promise<string[]> {
    // The page's list, fetched without a search, is whole when it is shorter than the limit.
    const known = this.knownMetricNames()
    if (known.length > 0 && (!prefix || known.length < PROMQL.MAX_NAMES)) return known
    return (await this.names.metricNames(prefix)).names
  }

  async labelNames(metricName?: string): Promise<string[]> {
    return (await this.names.labelNames(metricName)).names
  }

  async labelValues(labelName: string, metricName?: string): Promise<string[]> {
    return (await this.names.labelValues(labelName, metricName)).names
  }

  // valkey-timeseries keeps no metric metadata (type, help).
  metricMetadata() {
    return Promise.resolve({})
  }

  series(): Promise<Map<string, string>[]> {
    return Promise.resolve([])
  }

  flags(): Promise<Record<string, string>> {
    return Promise.resolve({})
  }
}

// Wraps a completion strategy and offers past queries when the cursor is at the start of the
// expression.
export class HistoryCompleteStrategy implements CompleteStrategy {
  private readonly complete: CompleteStrategy
  private readonly queryHistory: string[]

  constructor(complete: CompleteStrategy, queryHistory: string[]) {
    this.complete = complete
    this.queryHistory = queryHistory
  }

  async promQL(context: CompletionContext): Promise<CompletionResult | null> {
    const res = await this.complete.promQL(context)
    const { state, pos } = context
    const start = res != null ? res.from : syntaxTree(state).resolve(pos, -1).from
    if (start !== 0) return res

    const history: CompletionResult = {
      from: start,
      to: pos,
      options: this.queryHistory.map((q) => ({
        label: q.length < 80 ? q : `${q.slice(0, 76)}...`,
        detail: "past query",
        apply: q,
        info: q.length < 80 ? undefined : q,
        type: "text",
      })),
      validFor: /^[a-zA-Z0-9_:]+$/,
    }
    if (res !== null) history.options = history.options.concat(res.options)
    return history
  }
}

// Flags what the grammar accepts but valkey-timeseries does not, next to codemirror-promql's own linter.
export const unsupportedSyntaxLinter = linter((view) =>
  unsupportedSyntax(syntaxTree(view.state), view.state.doc.toString()).map((u) => ({ ...u, severity: "error" as const })),
)
