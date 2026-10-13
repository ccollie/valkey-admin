import { invalidEscape, quote } from "./strings"
import { errorsOf, nameOf, readMatcher, selectorsOf, textOf, type Matcher } from "./syntax"
import type { SyntaxNode, Tree } from "@lezer/common"
import type { Diagnostic } from "@codemirror/lint"

// Reports what the module's parser would reject, so the user sees it before running the query.

export interface FilterLintOptions {
  // One selector per line, each sent as its own FILTER argument. Without it the editor holds one.
  multiline: boolean
}

const isRegexOp = (m: Matcher) => m.op === "EqRegex" || m.op === "NeqRegex"

// The shorthand {"name"} and __name__="name" both set the metric name.
const namesMetric = (m: Matcher) => m.op === null || (m.label === "__name__" && m.op === "Eq")

// Rust's regex dialect differs from JavaScript's, so this is a best-effort check. Leading inline
// flags such as (?i) and Python-style (?P<name>) groups are Rust syntax JavaScript lacks.
function compileRegex(pattern: string): RegExp | Error {
  const portable = pattern.replace(/^\(\?[a-zA-Z]+\)/, "").replace(/\(\?P</g, "(?<")
  try {
    return new RegExp(`^(?:${portable})$`)
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e))
  }
}

// Where an unquoted value the lexer cannot read starts: at the error itself (path=/api) or at
// the value it directly continues (ver=1.2.3 lexes as 1.2 then .3).
function brokenValueStart(error: SyntaxNode): number | null {
  if (error.prevSibling?.name === "MatchOp") return error.from
  let node = error.prevSibling
  while (node && node.name !== "MatchValue") node = node.lastChild
  return node && node.to === error.from ? node.from : null
}

// redis-cli style `type=temperature room=study` means AND; within one selector that is spelled
// with braces. Null unless every alternative is a basic matcher with a value.
function bracesFor(doc: string, selector: SyntaxNode): string | null {
  const parts: string[] = []
  for (const alternative of selector.getChildren("Alternative")) {
    const matcher = alternative.firstChild
    const value = matcher?.getChild("MatchValue")
    if (matcher?.name !== "BasicMatcher" || !value) return null
    const literal = value.firstChild?.name === "ValueList" || value.firstChild?.name === "String"
      ? textOf(doc, value)
      : quote(textOf(doc, value))
    parts.push(`${textOf(doc, matcher.getChild("LabelName")!)}${textOf(doc, matcher.getChild("MatchOp")!)}${literal}`)
  }
  return `{${parts.join(", ")}}`
}

function syntaxMessage(doc: string, error: SyntaxNode, multiline: boolean): string {
  const text = textOf(doc, error)
  if (/^["'`]/.test(text)) return "Unterminated string: add the closing quote"
  // A stray operator character ({a=="b"}) is not a value.
  const start = text && !/^[=!~]/.test(text) ? brokenValueStart(error) : null
  if (start !== null) {
    const end = doc.slice(start).search(/[\s,(){}]|$/) + start
    return `Quote this value: "${doc.slice(start, end)}"`
  }
  if (text) return `Unexpected '${text.trim()}'`
  const before = error.prevSibling?.name
  const parent = error.parent?.name
  if (before === "MatchOp") return "Expected a value"
  if (before === "Or") return parent === "LabelMatchers" ? "Expected a label matcher after 'or'" : "Expected a selector after 'or'"
  if (before === ",") return "Expected a label matcher after ','"
  if (parent === "Selector") {
    if (multiline) return "Put each filter on its own line to AND them, or join them with 'or'"
    const braces = bracesFor(doc, error.parent!)
    return braces
      ? `To AND these filters in one selector, write ${braces}; to OR them, join with 'or'`
      : "Join alternatives with 'or', or put the filters in one pair of braces"
  }
  if (error.from >= doc.trimEnd().length) {
    if (parent === "LabelMatchers") return "Missing closing '}'"
    if (parent === "ValueList") return "Missing closing ')'"
    return "Incomplete filter"
  }
  return "Syntax error"
}

const diagnostic = (node: SyntaxNode, severity: Diagnostic["severity"], message: string): Diagnostic => ({
  from: node.from,
  to: node.to,
  severity,
  message,
})

function lintMatcher(m: Matcher, out: Diagnostic[]) {
  if (!isRegexOp(m)) return
  if (m.value.kind !== "string") {
    out.push(diagnostic(m.node, "error", "A regex matcher needs a quoted pattern, e.g. =~\"api.*\""))
    return
  }
  const compiled = compileRegex(m.value.values[0])
  if (compiled instanceof Error) {
    out.push(diagnostic(m.node.getChild("MatchValue") ?? m.node, "warning", `Invalid regular expression: ${compiled.message}`))
  }
}

// The matchers of each ANDed group a selector expands to; the server ORs the groups. A metric
// name before the braces joins every group that does not name its own.
function groupsOf(doc: string, selector: SyntaxNode): Matcher[][] {
  const groups: Matcher[][] = []
  for (const alternative of selector.getChildren("Alternative")) {
    const inner = alternative.firstChild!
    if (inner.name === "BasicMatcher") {
      groups.push([readMatcher(doc, inner)])
      continue
    }
    const metric = inner.getChild("MetricName")
    const outer: Matcher[] = metric
      ? [{ node: metric, label: "__name__", op: "Eq", value: { kind: "string", values: [nameOf(doc, metric)] } }]
      : []
    const matcherGroups = inner.getChild("LabelMatchers")?.getChildren("MatcherGroup") ?? []
    if (matcherGroups.length === 0) groups.push(outer)
    for (const group of matcherGroups) {
      const matchers = group.getChildren("LabelMatcher").map((n) => readMatcher(doc, n))
      groups.push(matchers.some(namesMetric) ? matchers : [...outer, ...matchers])
    }
  }
  return groups
}

// A matcher bounds the search when it cannot match a series that lacks the label.
function isBounding(m: Matcher): boolean {
  switch (m.op) {
    case null:
      return m.label !== ""
    case "Eq":
      return m.value.values.length > 0 && !m.value.values.includes("")
    case "EqRegex": {
      const compiled = compileRegex(m.value.values[0] ?? "")
      return compiled instanceof Error || !compiled.test("")
    }
    default:
      return false
  }
}

const isBounded = (groups: Matcher[][]) => groups.length > 0 && groups.every((g) => g.some(isBounding))

export function lintFilter(tree: Tree, doc: string, { multiline }: FilterLintOptions): Diagnostic[] {
  const out: Diagnostic[] = []
  const errors = errorsOf(tree)
  const selectors = selectorsOf(tree)
  const reported = new Set<SyntaxNode>()

  // One syntax error per selector: the rest are usually knock-on effects of the first.
  for (const error of errors) {
    const owner = selectors.find((s) => s.from <= error.from && error.to <= s.to)
    if (owner && reported.has(owner)) continue
    if (owner) reported.add(owner)
    out.push({
      from: error.from,
      to: Math.min(Math.max(error.to, error.from + 1), doc.length),
      severity: "error",
      message: syntaxMessage(doc, error, multiline),
    })
  }

  const valid = selectors.filter((s) => !reported.has(s))
  for (const selector of valid) {
    tree.iterate({
      from: selector.from,
      to: selector.to,
      enter: (node) => {
        const escape = node.name === "String" ? invalidEscape(textOf(doc, node.node)) : null
        if (escape) {
          out.push(diagnostic(node.node, "error", `Unknown escape '${escape}': write '\\${escape}' or use a backtick-quoted raw string`))
        }
      },
    })

    const alternatives = selector.getChildren("Alternative")
    alternatives.forEach((alternative, i) => {
      const last = i === alternatives.length - 1
      const inner = alternative.firstChild!
      if (inner.name === "BasicMatcher") {
        const m = readMatcher(doc, inner)
        lintMatcher(m, out)
        if (m.value.kind === "none" && !last && !isRegexOp(m)) {
          out.push(diagnostic(inner, "error", `An empty value is only allowed at the end; write ${textOf(doc, inner)}"" before 'or'`))
        }
        return
      }
      const metric = inner.getChild("MetricName")
      const braces = inner.getChild("LabelMatchers")
      if (metric && !braces && !last) {
        out.push(diagnostic(metric, "error", `Write ${textOf(doc, metric)}{} to join a bare metric name with 'or'`))
      }
      if (braces && !metric && !braces.getChild("MatcherGroup")) {
        out.push(diagnostic(braces, "error", "Empty selector: add a metric name or a label matcher"))
      }
      for (const group of braces?.getChildren("MatcherGroup") ?? []) {
        let metricNames = 0
        for (const node of group.getChildren("LabelMatcher")) {
          const m = readMatcher(doc, node)
          lintMatcher(m, out)
          if (namesMetric(m) && ++metricNames > 1) {
            out.push(diagnostic(node, "error", "Only one metric name is allowed in each group"))
          }
        }
      }
    })
  }

  // The server rejects a filter list unless some selector is bounded (MISSING_FILTER). Checked
  // last, and only on an otherwise clean filter, since it judges the list as a whole.
  const clean = !out.some((d) => d.severity === "error")
  if (clean && selectors.length > 0 && !selectors.some((s) => isBounded(groupsOf(doc, s)))) {
    out.push({
      from: selectors[0].from,
      to: selectors[selectors.length - 1].to,
      severity: "error",
      message:
        "Add a matcher that selects a non-empty value, e.g. env=\"prod\" or a metric name; " +
        "the server rejects filters made only of negative or empty-matching matchers",
    })
  }

  return out
}
