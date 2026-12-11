import { parser } from "@prometheus-io/lezer-promql"
import { parsePrometheusDuration } from "@common/src/timeseries-promql"
import {
  aggregationType,
  type ASTNode,
  binaryOperatorType,
  matchType,
  nodeType,
  valueType,
  vectorMatchCardinality,
  type BinaryExpr,
  type LabelMatcher,
  type MatrixSelector,
  type StartOrEnd,
  type Subquery,
  type VectorMatching,
  type VectorSelector
} from "./ast"
import { functionSignatures } from "./functionSignatures"
import { durationLiteral, unsupportedSyntax } from "./unsupported"
import { aggregatorsWithParam, humanizedValueType, isComparisonOperator, isSetOperator, nodeValueType } from "./utils"
import type { SyntaxNode } from "@lezer/common"

// Parses PromQL into the AST Prometheus' /api/v1/parse_query returns, using the official
// lezer grammar (@prometheus-io/lezer-promql) for the syntax and applying the checks the
// Prometheus parser makes on top of it: function and aggregation arguments and their types,
// operator and modifier rules, and where offset and @ may appear.

export class PromqlParseError extends Error {
  // Character offsets of the offending text in the expression.
  readonly from: number
  readonly to: number

  constructor(message: string, from: number, to: number) {
    super(message)
    this.name = "PromqlParseError"
    this.from = from
    this.to = to
  }
}

const BINARY_OPERATORS: Record<string, binaryOperatorType> = {
  Pow: binaryOperatorType.pow,
  Mul: binaryOperatorType.mul,
  Div: binaryOperatorType.div,
  Mod: binaryOperatorType.mod,
  Atan2: binaryOperatorType.atan2,
  Add: binaryOperatorType.add,
  Sub: binaryOperatorType.sub,
  Eql: binaryOperatorType.eql,
  Neq: binaryOperatorType.neq,
  Gte: binaryOperatorType.gte,
  Gtr: binaryOperatorType.gtr,
  Lte: binaryOperatorType.lte,
  Lss: binaryOperatorType.lss,
  TrimUpper: binaryOperatorType.trimUpper,
  TrimLower: binaryOperatorType.trimLower,
  And: binaryOperatorType.and,
  Or: binaryOperatorType.or,
  Unless: binaryOperatorType.unless,
}

const MATCH_OPERATORS: Record<string, matchType> = {
  EqlSingle: matchType.equal,
  Neq: matchType.notEqual,
  EqlRegex: matchType.matchRegexp,
  NeqRegex: matchType.matchNotRegexp,
}

const AGGREGATION_OPS = new Set<string>(Object.values(aggregationType))

// ---------- Literals ----------

// Prometheus' NumberLiteral JSON form: NaN and ±Inf spelled as Go formats them.
export function formatNumber(n: number): string {
  if (Number.isNaN(n)) return "NaN"
  if (n === Infinity) return "+Inf"
  if (n === -Infinity) return "-Inf"
  return String(n)
}

const parseNumberVal = (val: string): number =>
  val === "+Inf" ? Infinity : val === "-Inf" ? -Infinity : Number(val)

// A number literal: decimal, hex, Inf/NaN, or a duration meaning its length in seconds.
function parseNumber(text: string): number | null {
  const sign = text.startsWith("-") ? -1 : 1
  const body = text.replace(/^[+-]/, "").replace(/_/g, "")
  const lower = body.toLowerCase()
  if (lower === "inf") return sign * Infinity
  if (lower === "nan") return NaN
  if (/^0x[0-9a-f]+$/.test(lower)) return sign * parseInt(lower.slice(2), 16)
  const duration = /^[0-9]+[a-z]/.test(lower) ? parsePrometheusDuration(body) : null
  if (duration !== null) return (sign * duration) / 1000
  const n = Number(body)
  return Number.isNaN(n) ? null : sign * n
}

const GO_ESCAPES: Record<string, string> = {
  a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\",
}

// ---------- Converter ----------

class Converter {
  private readonly src: string

  constructor(src: string) {
    this.src = src
  }

  private text(node: SyntaxNode): string {
    return this.src.slice(node.from, node.to)
  }

  private fail(node: SyntaxNode, message: string): never {
    throw new PromqlParseError(message, node.from, node.to)
  }

  private children(node: SyntaxNode): SyntaxNode[] {
    const out: SyntaxNode[] = []
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== "LineComment") out.push(child)
    }
    return out
  }

  private child(node: SyntaxNode, name: string): SyntaxNode | undefined {
    return this.children(node).find((c) => c.name === name)
  }

  private exprChildren(node: SyntaxNode): SyntaxNode[] {
    return this.children(node).filter((c) => c.type.is("Expr"))
  }

  // Go's strconv.Unquote: "..." and '...' with escapes, `...` raw.
  unquote(node: SyntaxNode): string {
    const raw = this.text(node)
    const quote = raw[0]
    if (quote === "`") {
      if (raw.length < 2 || !raw.endsWith("`")) this.fail(node, "unterminated raw string")
      return raw.slice(1, -1)
    }

    let out = ""
    for (let i = 1; i < raw.length;) {
      const c = raw[i]
      if (c === quote) {
        if (i !== raw.length - 1) this.fail(node, "unexpected text after quoted string")
        return out
      }
      if (c !== "\\") {
        out += c
        i += 1
        continue
      }
      const e = raw[i + 1]
      if (e in GO_ESCAPES) {
        out += GO_ESCAPES[e]
        i += 2
      } else if (e === quote) {
        out += quote
        i += 2
      } else if (e === "x" || e === "u" || e === "U") {
        const digits = e === "x" ? 2 : e === "u" ? 4 : 8
        const hex = raw.slice(i + 2, i + 2 + digits)
        if (!new RegExp(`^[0-9a-fA-F]{${digits}}$`).test(hex)) this.fail(node, `invalid escape sequence \\${e}${hex}`)
        out += String.fromCodePoint(parseInt(hex, 16))
        i += 2 + digits
      } else if (e !== undefined && /[0-7]/.test(e)) {
        const oct = raw.slice(i + 1, i + 4)
        if (!/^[0-7]{3}$/.test(oct)) this.fail(node, `invalid escape sequence \\${oct}`)
        out += String.fromCharCode(parseInt(oct, 8))
        i += 4
      } else {
        this.fail(node, `unknown escape sequence \\${e ?? ""}`)
      }
    }
    return this.fail(node, "unterminated quoted string")
  }

  // In a duration position a bare number means seconds. Returns ms.
  private duration(node: SyntaxNode): number {
    const text = this.text(node)
    const sign = text.startsWith("-") ? -1 : 1
    const body = text.replace(/^[+-]/, "")
    const parsed = parsePrometheusDuration(body)
    if (parsed !== null) return sign * parsed
    const seconds = parseNumber(body)
    if (seconds === null || !Number.isFinite(seconds)) this.fail(node, `invalid duration "${text}"`)
    return Math.round(sign * seconds * 1000)
  }

  // A DurationExpr or OffsetDurationExpr holding one duration, maybe signed. Returns ms.
  private durationExpr(node: SyntaxNode): number {
    const d = durationLiteral(node, this.src)
    if (!d) return this.fail(node, "duration expressions are not supported; use a single duration such as 5m")
    const ms = this.duration(d.literal)
    return ms === 0 ? 0 : d.sign * ms
  }

  private labelName(node: SyntaxNode): string {
    if (node.name === "LabelName") return this.text(node)
    const literal = this.child(node, "StringLiteral")
    return literal ? this.unquote(literal) : this.fail(node, "expected a label name")
  }

  private groupingLabels(node: SyntaxNode | undefined): string[] {
    return node ? this.children(node).map((c) => this.labelName(c)) : []
  }

  private expectType(node: SyntaxNode, ast: ASTNode, expected: valueType, context: string) {
    const actual = nodeValueType(ast)
    if (actual !== null && actual !== expected) {
      this.fail(node, `expected type ${humanizedValueType[expected]} in ${context}, got ${humanizedValueType[actual]}`)
    }
  }

  expr(node: SyntaxNode): ASTNode {
    switch (node.name) {
      case "AggregateExpr": return this.aggregation(node)
      case "BinaryExpr": return this.binaryExpr(node)
      case "FunctionCall": return this.call(node)
      case "MatrixSelector": return this.matrixSelector(node)
      case "SubqueryExpr": return this.subquery(node)
      case "OffsetExpr": return this.offset(node)
      case "StepInvariantExpr": return this.at(node)
      case "AnchoredExpr": return this.selectorModifier(node, "anchored")
      case "SmoothedExpr": return this.selectorModifier(node, "smoothed")
      case "ParenExpr": return { type: nodeType.parenExpr, expr: this.expr(this.exprChildren(node)[0]) }
      case "UnaryExpr": return this.unaryExpr(node)
      case "VectorSelector": return this.vectorSelector(node)
      case "NumberDurationLiteral": return this.numberLiteral(node)
      case "StringLiteral": return { type: nodeType.stringLiteral, val: this.unquote(node) }
      default: return this.fail(node, `unexpected ${node.name}`)
    }
  }

  private numberLiteral(node: SyntaxNode): ASTNode {
    const n = parseNumber(this.text(node))
    if (n === null) this.fail(node, `invalid number "${this.text(node)}"`)
    return { type: nodeType.numberLiteral, val: formatNumber(n) }
  }

  private aggregation(node: SyntaxNode): ASTNode {
    const opNode = this.child(node, "AggregateOp")!
    const op = this.text(opNode).toLowerCase()
    if (!AGGREGATION_OPS.has(op)) this.fail(opNode, `unknown aggregation operator "${op}"`)

    const modifier = this.child(node, "AggregateModifier")
    const without = modifier !== undefined && this.child(modifier, "Without") !== undefined
    const grouping = modifier ? this.groupingLabels(this.child(modifier, "GroupingLabels")) : []

    const body = this.child(node, "FunctionCallBody")!
    const argNodes = this.exprChildren(body)
    const withParam = aggregatorsWithParam.includes(op)
    const expected = withParam ? 2 : 1
    if (argNodes.length !== expected) {
      this.fail(body, `wrong number of arguments for aggregate expression provided, expected ${expected}, got ${argNodes.length}`)
    }
    const args = argNodes.map((n) => this.expr(n))
    const [param, expr] = withParam ? args : [null, args[0]]

    this.expectType(argNodes[argNodes.length - 1], expr, valueType.vector, "aggregation expression")
    if (param !== null) {
      this.expectType(argNodes[0], param, op === aggregationType.countValues ? valueType.string : valueType.scalar,
        "aggregation parameter")
    }
    return { type: nodeType.aggregation, op: op as aggregationType, expr, param, grouping, without }
  }

  private call(node: SyntaxNode): ASTNode {
    const idNode = this.child(node, "FunctionIdentifier")!
    const name = this.text(idNode)
    const func = functionSignatures[name]
    if (!func) this.fail(idNode, `unknown function with name "${name}"`)

    const body = this.child(node, "FunctionCallBody")!
    const argNodes = this.exprChildren(body)
    const nargs = func.argTypes.length
    if (func.variadic === 0) {
      if (argNodes.length !== nargs) {
        this.fail(body, `expected ${nargs} argument(s) in call to "${name}", got ${argNodes.length}`)
      }
    } else if (argNodes.length < nargs - 1) {
      this.fail(body, `expected at least ${nargs - 1} argument(s) in call to "${name}", got ${argNodes.length}`)
    } else if (func.variadic > 0 && argNodes.length > nargs - 1 + func.variadic) {
      this.fail(body, `expected at most ${nargs - 1 + func.variadic} argument(s) in call to "${name}", got ${argNodes.length}`)
    }

    const args = argNodes.map((argNode, idx) => {
      const arg = this.expr(argNode)
      this.expectType(argNode, arg, func.argTypes[Math.min(idx, nargs - 1)], `call to function "${name}"`)
      return arg
    })
    return { type: nodeType.call, func, args }
  }

  private binaryExpr(node: SyntaxNode): ASTNode {
    const [lhsNode, rhsNode] = this.exprChildren(node)
    const opNode = this.children(node).find((c) => c.name in BINARY_OPERATORS)!
    const op = BINARY_OPERATORS[opNode.name]
    const lhs = this.expr(lhsNode)
    const rhs = this.expr(rhsNode)
    const bool = this.child(node, "BoolModifier") !== undefined
    const clause = this.child(node, "MatchingModifierClause")
    const fill = this.child(node, "FillModifier")

    if (bool && !isComparisonOperator(op)) this.fail(node, "bool modifier can only be used on comparison operators")

    const lt = nodeValueType(lhs)
    const rt = nodeValueType(rhs)
    for (const [n, t] of [[lhsNode, lt], [rhsNode, rt]] as const) {
      if (t !== null && t !== valueType.scalar && t !== valueType.vector) {
        this.fail(n, "binary expression must contain only scalar and instant vector types")
      }
    }
    if (isComparisonOperator(op) && !bool && lt === valueType.scalar && rt === valueType.scalar) {
      this.fail(node, "comparisons between scalars must use BOOL modifier")
    }

    let matching: VectorMatching | null = null
    if (lt === valueType.vector && rt === valueType.vector) {
      matching = this.vectorMatching(clause, fill, op)
    } else {
      if (isSetOperator(op)) this.fail(node, `set operator "${op}" not allowed in binary scalar expression`)
      if (clause) this.fail(clause, "vector matching only allowed between instant vectors")
      if (fill) this.fail(fill, "fill modifiers only allowed between instant vectors")
    }

    const expr: BinaryExpr = { type: nodeType.binaryExpr, op, lhs, rhs, matching, bool }
    return expr
  }

  private vectorMatching(clause: SyntaxNode | undefined, fill: SyntaxNode | undefined, op: binaryOperatorType): VectorMatching {
    const matching: VectorMatching = {
      card: vectorMatchCardinality.oneToOne,
      labels: [],
      on: false,
      include: [],
      fillValues: { lhs: null, rhs: null },
    }

    if (clause) {
      const parts = this.children(clause)
      const labelLists = parts.filter((c) => c.name === "GroupingLabels")
      matching.on = parts.some((c) => c.name === "On")
      matching.labels = this.groupingLabels(labelLists[0])
      const group = parts.find((c) => c.name === "GroupLeft" || c.name === "GroupRight")
      if (group) {
        if (isSetOperator(op)) this.fail(group, `no grouping allowed for "${op}" operation`)
        matching.card = group.name === "GroupLeft" ? vectorMatchCardinality.manyToOne : vectorMatchCardinality.oneToMany
        matching.include = this.groupingLabels(labelLists[1])
        if (matching.on) {
          const both = matching.include.find((l) => matching.labels.includes(l))
          if (both) this.fail(clause, `label "${both}" must not occur in ON and GROUP clause at once`)
        }
      }
    }
    if (isSetOperator(op) && matching.card === vectorMatchCardinality.oneToOne) {
      matching.card = vectorMatchCardinality.manyToMany
    }

    for (const fillClause of fill ? this.children(fill) : []) {
      const valueNode = this.child(fillClause, "NumberDurationLiteral")!
      const value = parseNumber(this.text(valueNode))
      if (value === null) this.fail(valueNode, `invalid fill value "${this.text(valueNode)}"`)
      if (fillClause.name !== "FillRightClause") matching.fillValues.lhs = value
      if (fillClause.name !== "FillLeftClause") matching.fillValues.rhs = value
    }
    return matching
  }

  private unaryExpr(node: SyntaxNode): ASTNode {
    const op = this.text(this.child(node, "UnaryOp")!) as "+" | "-"
    const exprNode = this.exprChildren(node)[0]
    const expr = this.expr(exprNode)
    // Like Prometheus, a signed number is folded into the literal.
    if (expr.type === nodeType.numberLiteral) {
      return op === "-" ? { ...expr, val: formatNumber(-parseNumberVal(expr.val)) } : expr
    }
    const t = nodeValueType(expr)
    if (t !== null && t !== valueType.scalar && t !== valueType.vector) {
      this.fail(node, `unary expression only allowed on expressions of type scalar or instant vector, got ${humanizedValueType[t]}`)
    }
    return { type: nodeType.unaryExpr, op, expr }
  }

  private vectorSelector(node: SyntaxNode): VectorSelector {
    const identifier = this.child(node, "Identifier")
    let name = identifier ? this.text(identifier) : ""
    const matchers: LabelMatcher[] = []

    const setName = (n: SyntaxNode, value: string) => {
      if (name !== "") this.fail(n, `metric name must not be set twice: "${name}" or "${value}"`)
      name = value
    }

    const matcherList = this.child(node, "LabelMatchers")
    for (const m of matcherList ? this.children(matcherList) : []) {
      if (m.name === "QuotedLabelName") {
        // A lone quoted string in the braces is the metric name.
        setName(m, this.labelName(m))
        continue
      }
      const nameNode = this.children(m)[0]
      const opNode = this.children(this.child(m, "MatchOp")!)[0]
      const valueNode = this.child(m, "StringLiteral")!
      const matcher = {
        name: this.labelName(nameNode),
        type: MATCH_OPERATORS[opNode.name],
        value: this.unquote(valueNode),
      }
      if (identifier && matcher.name === "__name__" && matcher.type === matchType.equal) setName(m, matcher.value)
      matchers.push(matcher)
    }

    if (name !== "" && !matchers.some((m) => m.name === "__name__" && m.type === matchType.equal && m.value === name)) {
      matchers.push({ type: matchType.equal, name: "__name__", value: name })
    }
    if (!matchers.some((m) => !matchesEmpty(m))) {
      this.fail(node, "vector selector must contain at least one non-empty matcher")
    }
    return {
      type: nodeType.vectorSelector,
      name,
      matchers,
      offset: 0,
      timestamp: null,
      startOrEnd: null,
      anchored: false,
      smoothed: false,
    }
  }

  private matrixSelector(node: SyntaxNode): MatrixSelector {
    const exprNode = this.exprChildren(node)[0]
    const inner = this.expr(exprNode)
    if (inner.type !== nodeType.vectorSelector) this.fail(exprNode, "ranges only allowed for vector selectors")
    if (inner.offset !== 0 || inner.timestamp !== null || inner.startOrEnd !== null) {
      this.fail(exprNode, "no offset or @ modifiers allowed before range")
    }
    if (inner.anchored || inner.smoothed) this.fail(exprNode, "no anchored or smoothed modifiers allowed before range")
    const rangeNode = this.child(node, "DurationExpr")!
    const range = this.durationExpr(rangeNode)
    if (range <= 0) this.fail(rangeNode, "range must be greater than 0")
    return { ...inner, type: nodeType.matrixSelector, range }
  }

  private subquery(node: SyntaxNode): Subquery {
    const exprNode = this.exprChildren(node)[0]
    const expr = this.expr(exprNode)
    const t = nodeValueType(expr)
    if (t !== null && t !== valueType.vector) {
      this.fail(exprNode, `subquery is only allowed on instant vector, got ${humanizedValueType[t]} instead`)
    }
    const [rangeNode, stepNode] = this.children(node).filter((c) => c.name === "DurationExpr")
    const range = this.durationExpr(rangeNode)
    if (range <= 0) this.fail(rangeNode, "range must be greater than 0")
    const step = stepNode ? this.durationExpr(stepNode) : 0
    if (step < 0) this.fail(stepNode!, "step must not be negative")
    return { type: nodeType.subquery, expr, range, step, offset: 0, timestamp: null, startOrEnd: null }
  }

  // offset and @ modify the selector or subquery they follow, not an arbitrary expression.
  private modifierTarget(node: SyntaxNode, modifier: string): VectorSelector | MatrixSelector | Subquery {
    const exprNode = this.exprChildren(node)[0]
    const target = this.expr(exprNode)
    if (target.type !== nodeType.vectorSelector && target.type !== nodeType.matrixSelector && target.type !== nodeType.subquery) {
      this.fail(exprNode, `${modifier} modifier must be preceded by an instant vector selector or range vector selector or a subquery`)
    }
    return target
  }

  private offset(node: SyntaxNode): ASTNode {
    const target = this.modifierTarget(node, "offset")
    if (target.offset !== 0) this.fail(node, "offset may not be set multiple times")
    return { ...target, offset: this.durationExpr(this.child(node, "OffsetDurationExpr")!) }
  }

  private at(node: SyntaxNode): ASTNode {
    const target = this.modifierTarget(node, "@")
    if (target.timestamp !== null || target.startOrEnd !== null) this.fail(node, "@ <timestamp> may not be set multiple times")

    const preprocessor = this.child(node, "AtModifierPreprocessors")
    if (preprocessor) {
      const startOrEnd: StartOrEnd = this.child(preprocessor, "AtStart") ? "start" : "end"
      return { ...target, startOrEnd }
    }
    const tsNode = this.child(node, "NumberDurationLiteral")!
    const seconds = parseNumber(this.text(tsNode))
    if (seconds === null || !Number.isFinite(seconds)) this.fail(tsNode, "timestamp out of bounds for @ modifier")
    return { ...target, timestamp: Math.round(seconds * 1000) }
  }

  private selectorModifier(node: SyntaxNode, modifier: "anchored" | "smoothed"): ASTNode {
    const exprNode = this.exprChildren(node)[0]
    const target = this.expr(exprNode)
    if (target.type !== nodeType.vectorSelector && target.type !== nodeType.matrixSelector) {
      this.fail(exprNode, `${modifier} modifier must be preceded by an instant vector selector or range vector selector`)
    }
    if (target.anchored || target.smoothed) this.fail(node, "anchored and smoothed modifiers may not be combined")
    return { ...target, [modifier]: true }
  }
}

// Whether a matcher accepts the empty string; a selector needs one that does not.
function matchesEmpty({ type, value }: LabelMatcher): boolean {
  switch (type) {
    case matchType.equal: return value === ""
    case matchType.notEqual: return value !== ""
    case matchType.matchRegexp:
    case matchType.matchNotRegexp: {
      let matches: boolean
      try {
        matches = new RegExp(`^(?:${value})$`).test("")
      } catch {
        // RE2 syntax JavaScript lacks, such as (?i): assume the regex needs some text.
        matches = false
      }
      return type === matchType.matchRegexp ? matches : !matches
    }
  }
}

function syntaxError(src: string, node: SyntaxNode): PromqlParseError {
  // The grammar only knows the real functions, so any other name followed by "(" fails as
  // a selector followed by a stray parenthesis.
  const call = /([a-zA-Z_:][a-zA-Z0-9_:]*)\s*$/.exec(src.slice(0, node.from))
  if (call && src.slice(node.from).trimStart().startsWith("(")) {
    const from = node.from - call[0].length
    return new PromqlParseError(`unknown function with name "${call[1]}"`, from, from + call[1].length)
  }
  const found = src.slice(node.from, node.to).trim() || src.slice(node.from).trim().split(/\s+/)[0]
  const message = found ? `unexpected "${found}"` : "unexpected end of input"
  return new PromqlParseError(message, node.from, Math.max(node.to, node.from + (found?.length ?? 0)))
}

// Throws a PromqlParseError for invalid input.
export function parsePromql(expr: string): ASTNode {
  const tree = parser.parse(expr)
  let errorNode: SyntaxNode | null = null
  tree.iterate({
    enter: (n) => {
      if (errorNode) return false
      if (n.type.isError) {
        errorNode = n.node
        return false
      }
    },
  })
  if (errorNode) {
    if (expr.replace(/#[^\n]*/g, "").trim() === "") throw new PromqlParseError("no expression found in input", 0, expr.length)
    throw syntaxError(expr, errorNode)
  }
  const [unsupported] = unsupportedSyntax(tree, expr)
  if (unsupported) throw new PromqlParseError(unsupported.message, unsupported.from, unsupported.to)

  const top = tree.topNode.firstChild
  let root = top
  while (root && root.name === "LineComment") root = root.nextSibling
  if (!root) throw new PromqlParseError("no expression found in input", 0, expr.length)
  return new Converter(expr).expr(root)
}

// The position of a parse error as Prometheus reports it: "line:column".
export function errorPosition(expr: string, offset: number): string {
  const before = expr.slice(0, offset).split("\n")
  return `${before.length}:${before[before.length - 1].length + 1}`
}
