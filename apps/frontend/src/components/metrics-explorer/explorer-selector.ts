import type { Tree } from "@lezer/common"
import { filterParserFor } from "@/lib/ts-filter/language"
import { nameLiteral, quote } from "@/lib/ts-filter/strings"
import { errorsOf, nameOf, readMatcher, selectorsOf, type MatchOpName } from "@/lib/ts-filter/syntax"

// The part of a series selector the metrics explorer can show and edit: one metric and a list of
// ANDed label matchers. Anything else in the filter box (alternatives, value lists) stays text.

export type MatchOp = "=" | "!=" | "=~" | "!~"

export interface ExplorerMatcher {
  label: string
  op: MatchOp
  value: string
}

export interface ExplorerSelector {
  metric: string | null
  matchers: ExplorerMatcher[]
}

const OPS: Record<MatchOpName, MatchOp> = { Eq: "=", Neq: "!=", EqRegex: "=~", NeqRegex: "!~" }

function hasOr(tree: Tree): boolean {
  let found = false
  tree.iterate({
    enter: (node) => {
      if (node.name === "Or") found = true
    },
  })
  return found
}

// The selector the text spells, or null when the explorer cannot represent it.
export function readSelector(text: string): ExplorerSelector | null {
  const tree = filterParserFor(false).parse(text)
  const selectors = selectorsOf(tree)
  if (selectors.length !== 1 || errorsOf(tree).length > 0 || hasOr(tree)) return null
  const part = selectors[0].getChild("Alternative")?.firstChild
  if (!part) return null

  const name = part.getChild("MetricName")
  let metric: string | null = name ? nameOf(text, name) : null
  const nodes = part.name === "BasicMatcher"
    ? [part]
    : part.getChild("LabelMatchers")?.getChild("MatcherGroup")?.getChildren("LabelMatcher") ?? []
  const matchers: ExplorerMatcher[] = []
  for (const node of nodes) {
    const { label, op, value } = readMatcher(text, node)
    if (value.kind === "list") return null
    if (op === null) {
      // {"my.metric"} names the metric, once.
      if (metric !== null) return null
      metric = label
    } else if (value.kind === "none") {
      return null
    } else if (label === "__name__" && op === "Eq" && metric === null) {
      metric = value.values[0]
    } else {
      matchers.push({ label, op: OPS[op], value: value.values[0] })
    }
  }

  const selector = { metric, matchers }
  return hasPositiveMatcher(selector) ? selector : null
}

export function formatSelector({ metric, matchers }: ExplorerSelector): string {
  const name = metric === null ? "" : nameLiteral(metric)
  if (matchers.length === 0) return name
  const body = matchers.map((m) => `${nameLiteral(m.label)}${m.op}${quote(m.value)}`).join(", ")
  return `${name}{${body}}`
}

// The server needs something that selects series: a metric, or a label that equals a value or
// matches a regex, either of which must not also select an empty value.
export const hasPositiveMatcher = ({ metric, matchers }: ExplorerSelector): boolean =>
  !!metric || matchers.some((m) => (m.op === "=" || m.op === "=~") && !matcherSelects(m, ""))

export const setLabelMatcher = (selector: ExplorerSelector, matcher: ExplorerMatcher): ExplorerSelector => ({
  ...selector,
  matchers: [...selector.matchers.filter((m) => m.label !== matcher.label), matcher],
})

export const removeLabelMatchers = (selector: ExplorerSelector, label: string): ExplorerSelector => ({
  ...selector,
  matchers: selector.matchers.filter((m) => m.label !== label),
})

export const removeMatcher = (selector: ExplorerSelector, index: number): ExplorerSelector => ({
  ...selector,
  matchers: selector.matchers.filter((_, i) => i !== index),
})

// Whether a series whose label holds `value` passes the matcher. Regexes are anchored, as the
// server's are; one JavaScript cannot compile selects nothing.
export function matcherSelects({ op, value: expected }: ExplorerMatcher, value: string): boolean {
  if (op === "=") return value === expected
  if (op === "!=") return value !== expected
  try {
    return new RegExp(`^(?:${expected})$`).test(value) === (op === "=~")
  } catch {
    return false
  }
}
