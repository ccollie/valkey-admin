import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { escapeFor, escapeRegex, isBareValue, isQuote, nameLiteral, quote, type Quote } from "./strings"
import { MATCH_OPS, metricOf, nameOf } from "./syntax"
import type { Completion, CompletionSource } from "@codemirror/autocomplete"
import type { SyntaxNode, Tree } from "@lezer/common"

// Where the cursor is, in terms of what can be typed there.
export type FilterCompletionContext =
  // The start of a selector: a metric name, or a label for the basic syntax.
  | { kind: "selector"; from: number; to: number }
  | { kind: "labelName"; from: number; to: number; metric?: string }
  | {
    kind: "labelValue"
    from: number
    to: number
    label: string
    metric?: string
    // The quote the user opened, if the value is being typed inside one.
    quote: Quote | null
    // True when that quote has no closing partner yet.
    closeQuote: boolean
    inBraces: boolean
    regex: boolean
  }

// Characters an unquoted name or value can hold, so the word being typed.
const WORD = /[_a-zA-Z0-9:.-]*$/

// "{", "(", "}" and ")" opened and not yet closed before `pos`, ignoring those inside strings.
function nestingAt(tree: Tree, pos: number): number {
  let depth = 0
  tree.iterate({
    to: pos,
    enter: (node) => {
      if (node.to > pos) return
      if (node.name === "{" || node.name === "(") depth++
      if (node.name === "}" || node.name === ")") depth--
    },
  })
  return depth
}

type LabelValueContext = Extract<FilterCompletionContext, { kind: "labelValue" }>

function valueContext(
  doc: string,
  matcher: SyntaxNode | null,
  base: Pick<LabelValueContext, "from" | "to" | "quote" | "closeQuote">,
): FilterCompletionContext | null {
  if (!matcher || (matcher.name !== "LabelMatcher" && matcher.name !== "BasicMatcher")) return null
  const op = matcher.getChild("MatchOp")?.firstChild?.name
  const inBraces = matcher.name === "LabelMatcher"
  const braces = inBraces ? matcher.parent?.parent : null
  return {
    kind: "labelValue",
    ...base,
    label: nameOf(doc, matcher.getChild("LabelName")),
    metric: braces?.name === "LabelMatchers" ? metricOf(doc, braces) : undefined,
    inBraces,
    regex: op === "EqRegex" || op === "NeqRegex",
  }
}

export function analyzeCompletion(tree: Tree, doc: string, pos: number): FilterCompletionContext | null {
  const leaf = tree.resolveInner(pos, -1)

  let from: number
  let to = pos
  let open: Quote | null = null
  let closeQuote = false
  // Where the token before the one being typed ends (before any opening quote).
  let anchor: number

  if (leaf.name === "String" && pos > leaf.from && pos < leaf.to) {
    open = doc[leaf.from] as Quote
    from = leaf.from + 1
    to = leaf.to - 1
    anchor = leaf.from
  } else {
    from = pos - WORD.exec(doc.slice(0, pos))![0].length
    anchor = from
    // An unclosed quote lexes as an error node just before the word.
    const before = tree.resolveInner(from, -1)
    if (isQuote(doc[from - 1]) && before.type.isError && before.to === from) {
      open = doc[from - 1] as Quote
      closeQuote = true
      anchor = from - 1
    }
  }

  let end = anchor
  while (end > 0 && /\s/.test(doc[end - 1])) end--
  if (end === 0) return open ? null : { kind: "selector", from, to }

  const prev = tree.resolveInner(end, -1)
  const parent = prev.parent
  const base = { from, to, quote: open, closeQuote }

  if (MATCH_OPS.has(prev.name)) return valueContext(doc, parent?.parent ?? null, base)
  if ((prev.name === "(" || prev.name === ",") && parent?.name === "ValueList") {
    return valueContext(doc, parent.parent?.parent ?? null, base)
  }
  if (open) return null

  const braces =
    prev.name === "{" ? parent
      : prev.name === "," && parent?.name === "MatcherGroup" ? parent.parent
        : prev.name === "Or" && parent?.name === "LabelMatchers" ? parent
          : null
  if (braces?.name === "LabelMatchers") return { kind: "labelName", from, to, metric: metricOf(doc, braces) }

  if (prev.name === "Or" && parent?.name === "Selector") return { kind: "selector", from, to }
  // A new line outside braces starts the next selector.
  if (doc.slice(end, anchor).includes("\n") && nestingAt(tree, end) === 0) return { kind: "selector", from, to }
  return null
}

// What completion asks the server for. The PromQL editor's ValkeyPrometheusClient fits.
export interface FilterNameSource {
  metricNames(): Promise<string[]>
  labelNames(metric?: string): Promise<string[]>
  labelValues(label: string, metric?: string): Promise<string[]>
}

function valueLiteral(value: string, ctx: LabelValueContext): string {
  const raw = ctx.regex ? escapeRegex(value) : value
  if (ctx.quote) return escapeFor(raw, ctx.quote) + (ctx.closeQuote ? ctx.quote : "")
  // Values in braces are quoted, Prometheus style; basic-syntax values only when they must be.
  if (!ctx.inBraces && !ctx.regex && isBareValue(raw)) return raw
  return quote(raw)
}

const nameOptions = (names: string[], type: string, detail: string): Completion[] =>
  names.map((name) => ({ label: name, apply: nameLiteral(name), type, detail }))

async function optionsFor(ctx: FilterCompletionContext, names: FilterNameSource): Promise<Completion[]> {
  switch (ctx.kind) {
    case "selector": {
      const [metrics, labels] = await Promise.all([names.metricNames(), names.labelNames()])
      return [...nameOptions(metrics, "constant", "metric"), ...nameOptions(labels, "property", "label")]
    }
    case "labelName":
      return nameOptions(await names.labelNames(ctx.metric), "property", "label")
    case "labelValue": {
      const values = await names.labelValues(ctx.label, ctx.metric)
      return values
        .filter((v) => ctx.quote !== "`" || !v.includes("`"))
        .map((v) => ({ label: v, apply: valueLiteral(v, ctx), type: "text" }))
    }
  }
}

export function filterCompletionSource(names: FilterNameSource): CompletionSource {
  return async (context) => {
    const { state, pos, explicit } = context
    const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)
    const ctx = analyzeCompletion(tree, state.doc.toString(), pos)
    if (!ctx) return null
    // A fresh line or `or` only offers names when asked (Ctrl-Space) or once a word is started.
    if (ctx.kind === "selector" && ctx.from === ctx.to && !explicit) return null

    let options: Completion[]
    try {
      options = await optionsFor(ctx, names)
    } catch {
      // A failed lookup (no connection, an older module) just offers nothing.
      return null
    }
    return {
      from: ctx.from,
      to: ctx.to,
      options,
      validFor: ctx.kind === "labelValue" && ctx.quote ? /^[^"'`\\]*$/ : /^[_a-zA-Z0-9:.-]*$/,
    }
  }
}
