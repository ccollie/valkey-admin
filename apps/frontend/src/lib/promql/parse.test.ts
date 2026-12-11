import { describe, expect, it } from "vitest"
import { errorPosition, parsePromql, PromqlParseError } from "./parse"
import serializeNode, { formatExpression } from "./serialize"
import { functionSignatures } from "./functionSignatures"
import type { ASTNode } from "./ast"

const selector = (name: string, extra: Partial<Record<string, unknown>> = {}) => ({
  type: "vectorSelector",
  name,
  matchers: name ? [{ type: "=", name: "__name__", value: name }] : [],
  offset: 0,
  timestamp: null,
  startOrEnd: null,
  anchored: false,
  smoothed: false,
  ...extra,
})

const parseError = (expr: string): PromqlParseError => {
  try {
    parsePromql(expr)
  } catch (e) {
    if (e instanceof PromqlParseError) return e
    throw e
  }
  throw new Error(`expected "${expr}" not to parse`)
}

describe("parsePromql selectors", () => {
  it("parses a vector selector with matchers, adding the metric name matcher last like Prometheus", () => {
    expect(parsePromql("foo{a=\"b\", c!~'d.*', e=~`f\\d`}")).toEqual(selector("foo", {
      matchers: [
        { type: "=", name: "a", value: "b" },
        { type: "!~", name: "c", value: "d.*" },
        { type: "=~", name: "e", value: "f\\d" },
        { type: "=", name: "__name__", value: "foo" },
      ],
    }))
  })

  it("parses quoted UTF-8 metric and label names", () => {
    expect(parsePromql("{\"my.metric\", \"a.b\"=\"c\"}")).toEqual(selector("my.metric", {
      matchers: [{ type: "=", name: "a.b", value: "c" }, { type: "=", name: "__name__", value: "my.metric" }],
    }))
  })

  it("parses range selectors with offset, @, and anchored modifiers in milliseconds", () => {
    expect(parsePromql("foo[5m] offset -1h @ 1700000000.5")).toEqual({
      ...selector("foo"),
      type: "matrixSelector",
      range: 300_000,
      offset: -3_600_000,
      timestamp: 1_700_000_000_500,
    })
    expect(parsePromql("foo @ end()")).toMatchObject({ type: "vectorSelector", startOrEnd: "end" })
    expect(parsePromql("foo[5m] anchored")).toMatchObject({ type: "matrixSelector", anchored: true })
    expect(parsePromql("foo[300]")).toMatchObject({ range: 300_000 })
  })

  it("rejects selectors that could match every series, or name the metric twice", () => {
    expect(parseError("{}").message).toMatch(/at least one non-empty matcher/)
    expect(parseError("{a=\"\"}").message).toMatch(/at least one non-empty matcher/)
    expect(parseError("{a=~\".*\"}").message).toMatch(/at least one non-empty matcher/)
    expect(parsePromql("{a=~\".+\"}")).toMatchObject({ name: "" })
    expect(parseError("foo{__name__=\"bar\"}").message).toMatch(/metric name must not be set twice/)
  })

  it("only allows offset and @ after selectors and subqueries, once", () => {
    expect(parseError("sum(foo) offset 5m").message).toMatch(/offset modifier must be preceded by/)
    expect(parseError("(foo) @ 100").message).toMatch(/@ modifier must be preceded by/)
    expect(parseError("foo offset 1m offset 2m").message).toMatch(/offset may not be set multiple times/)
    expect(parseError("(foo)[5m]").message).toMatch(/ranges only allowed for vector selectors/)
  })
})

describe("parsePromql literals", () => {
  it("parses number forms the way Prometheus reports them", () => {
    const val = (expr: string) => (parsePromql(expr) as { val: string }).val
    expect(val("1e3")).toBe("1000")
    expect(val("0x1F")).toBe("31")
    expect(val("1_000")).toBe("1000")
    expect(val("5m")).toBe("300")
    expect(val("Inf")).toBe("+Inf")
    expect(val("-Inf")).toBe("-Inf")
    expect(val("NaN")).toBe("NaN")
  })

  it("folds a sign into a number literal but keeps unary operators on vectors", () => {
    expect(parsePromql("-1.5")).toEqual({ type: "numberLiteral", val: "-1.5" })
    expect(parsePromql("-foo")).toEqual({ type: "unaryExpr", op: "-", expr: selector("foo") })
  })

  it("unquotes strings like Go", () => {
    expect(parsePromql("\"a\\\"b\\n\\x41\\u00e9\\101\"")).toEqual({ type: "stringLiteral", val: "a\"b\nAéA" })
    expect(parsePromql("'it\\'s'")).toEqual({ type: "stringLiteral", val: "it's" })
    expect(parsePromql("`raw\\n`")).toEqual({ type: "stringLiteral", val: "raw\\n" })
    expect(parseError("\"open").message).toMatch(/unterminated/)
    expect(parseError("\"\\q\"").message).toMatch(/unknown escape sequence/)
  })
})

describe("parsePromql functions and aggregations", () => {
  it("parses calls with their signatures", () => {
    expect(parsePromql("rate(foo[5m])")).toEqual({
      type: "call",
      func: functionSignatures.rate,
      args: [{ ...selector("foo"), type: "matrixSelector", range: 300_000 }],
    })
  })

  it("checks function names, argument counts, and argument types", () => {
    expect(parseError("nope(foo)").message).toMatch(/unknown function with name "nope"/)
    expect(parseError("rate(foo)").message).toMatch(/expected type range vector in call to function "rate", got instant vector/)
    expect(parseError("clamp(foo, 1)").message).toMatch(/expected 3 argument\(s\) in call to "clamp", got 2/)
    expect(parseError("round(foo, 1, 2)").message).toMatch(/expected at most 2 argument\(s\)/)
    expect(parsePromql("label_join(foo, \"dst\", \",\", \"a\", \"b\", \"c\")")).toMatchObject({ type: "call" })
  })

  it("parses aggregations with grouping and parameters", () => {
    expect(parsePromql("topk by (job, \"a.b\") (3, foo)")).toEqual({
      type: "aggregation",
      op: "topk",
      param: { type: "numberLiteral", val: "3" },
      expr: selector("foo"),
      grouping: ["job", "a.b"],
      without: false,
    })
    expect(parsePromql("SUM(foo) without (x)")).toMatchObject({ op: "sum", grouping: ["x"], without: true, param: null })
  })

  it("checks aggregation arguments", () => {
    expect(parseError("topk(foo)").message).toMatch(/expected 2, got 1/)
    expect(parseError("sum(1)").message).toMatch(/expected type instant vector in aggregation expression, got scalar/)
    expect(parseError("count_values(1, foo)").message).toMatch(/expected type string in aggregation parameter/)
  })

  it("parses subqueries", () => {
    expect(parsePromql("rate(foo[5m])[1h:1m] offset 10m")).toMatchObject({
      type: "subquery",
      range: 3_600_000,
      step: 60_000,
      offset: 600_000,
      expr: { type: "call" },
    })
    expect(parsePromql("foo[1h:]")).toMatchObject({ type: "subquery", step: 0 })
    expect(parseError("foo[5m][1h:]").message).toMatch(/subquery is only allowed on instant vector, got range vector/)
  })
})

describe("parsePromql binary expressions", () => {
  it("parses vector matching", () => {
    expect(parsePromql("a / on(x) group_left(y) b")).toMatchObject({
      type: "binaryExpr",
      op: "/",
      bool: false,
      matching: { card: "many-to-one", on: true, labels: ["x"], include: ["y"], fillValues: { lhs: null, rhs: null } },
    })
    expect(parsePromql("a and b")).toMatchObject({ matching: { card: "many-to-many", on: false, labels: [] } })
    expect(parsePromql("a > bool b")).toMatchObject({ bool: true, matching: { card: "one-to-one" } })
  })

  it("parses fill modifiers", () => {
    expect(parsePromql("a + fill(0) b")).toMatchObject({ matching: { fillValues: { lhs: 0, rhs: 0 } } })
    expect(parsePromql("a + ignoring(x) fill_left(1) fill_right(2) b")).toMatchObject({
      matching: { on: false, labels: ["x"], fillValues: { lhs: 1, rhs: 2 } },
    })
  })

  it("leaves matching out unless both sides are vectors", () => {
    expect(parsePromql("foo * 2")).toMatchObject({ matching: null })
    expect(parseError("1 + on(x) foo").message).toMatch(/vector matching only allowed between instant vectors/)
    expect(parseError("1 and foo").message).toMatch(/set operator "and" not allowed in binary scalar expression/)
  })

  it("applies Prometheus' operator rules", () => {
    expect(parseError("1 > 2").message).toMatch(/comparisons between scalars must use BOOL modifier/)
    expect(parsePromql("1 > bool 2")).toMatchObject({ bool: true, matching: null })
    expect(parseError("a + bool b").message).toMatch(/bool modifier can only be used on comparison operators/)
    expect(parseError("a and on(x) group_left b").message).toMatch(/no grouping allowed for "and" operation/)
    expect(parseError("foo[5m] + 1").message).toMatch(/only scalar and instant vector types/)
    expect(parseError("a / on(x) group_left(x) b").message).toMatch(/must not occur in ON and GROUP clause at once/)
  })

  it("respects precedence", () => {
    const ast = parsePromql("a + b * c ^ d ^ e") as Extract<ASTNode, { type: "binaryExpr" }>
    expect(ast.op).toBe("+")
    expect(ast.rhs).toMatchObject({ op: "*", rhs: { op: "^", rhs: { op: "^" } } })
  })
})

describe("parsePromql errors", () => {
  it("reports syntax errors with their position", () => {
    const err = parseError("sum(foo")
    expect(err.message).toBe("unexpected end of input")
    expect(parseError("foo bar").message).toBe("unexpected \"bar\"")
    expect(parseError("foo{a=\"b\"} )")).toMatchObject({ from: 11 })
    expect(errorPosition("a +\n  )", 6)).toBe("2:3")
  })

  it("reports an empty expression", () => {
    expect(parseError("").message).toBe("no expression found in input")
    expect(parseError("  # just a comment").message).toBe("no expression found in input")
  })

  it("ignores comments", () => {
    expect(parsePromql("# requests\nfoo # trailing")).toEqual(selector("foo"))
  })

  it("rejects what valkey-timeseries does not take, though the grammar does", () => {
    expect(parseError("sum by (job, a:b) (foo)")).toMatchObject({ message: "label name with \":\" must be quoted: \"a:b\"", from: 13, to: 16 })
    expect(parseError("a + on(x:y) b").message).toMatch(/must be quoted: "x:y"/)
    expect(parsePromql("sum by (\"a:b\") (foo)")).toMatchObject({ grouping: ["a:b"] })

    for (const expr of ["rate(foo[5m+1m])", "foo[step()]", "foo offset (1m*2)", "foo[1h:min_of(1m, 2m)]"]) {
      expect(parseError(expr).message, expr).toMatch(/duration expressions are not supported/)
    }
    expect(parseError("foo offset (1m*2)")).toMatchObject({ from: 11, to: 17 })
  })

  it("reads signed durations", () => {
    expect(parsePromql("foo offset +5m")).toMatchObject({ offset: 300_000 })
    expect(parsePromql("foo offset -0s")).toMatchObject({ offset: 0 })
    expect(parseError("foo[-5m]").message).toMatch(/range must be greater than 0/)
  })
})

describe("serializing parsed expressions", () => {
  it.each([
    "foo",
    "foo{a=\"b\",c!~\"d\"}",
    "{\"my.metric\",\"a.b\"=\"c\"}",
    "rate(foo[5m] offset 1h)",
    "foo @ start() offset -5m",
    "foo[5m] smoothed",
    "sum by(job, instance) (rate(foo[5m]))",
    "topk(5, foo)",
    "count_values(\"value\", foo)",
    "a / on(x) group_left(y) b",
    "a + ignoring(x) fill_left(1) fill_right(2) b",
    "a > bool 2",
    "(a + b) * c",
    "-foo",
    "rate(foo[5m])[1h:1m]",
    "histogram_quantile(0.9, sum by(le) (rate(foo_bucket[5m])))",
  ])("round-trips %s", (expr) => {
    expect(serializeNode(parsePromql(expr))).toBe(expr)
  })

  it("re-parses its own output to the same AST, up to added parentheses", () => {
    const ast = parsePromql("sum without(a) (rate(x{y=~\"z.*\"}[1h:5m] @ 100)) / ignoring(b) group_right(c) -bar ^ 3")
    expect(parsePromql(serializeNode(ast))).toEqual(ast)
    // The serializer parenthesizes same-precedence operands, so the text settles after one pass.
    const text = serializeNode(parsePromql("a / b * - -2"))
    expect(text).toBe("(a / b) * 2")
    expect(serializeNode(parsePromql(text))).toBe(text)
  })

  it("formats long expressions over several lines and leaves short ones alone", () => {
    expect(formatExpression(parsePromql("sum  by (job)(rate( foo[5m] ))"))).toBe("sum by(job) (rate(foo[5m]))")
    const long = "sum by(job) (rate(http_requests_total{status=~\"5..\",handler!=\"/health\"}[5m])) / " +
      "sum by(job) (rate(http_requests_total[5m]))"
    expect(formatExpression(parsePromql(long))).toBe([
      "  sum by(job) (rate(http_requests_total{status=~\"5..\",handler!=\"/health\"}[5m]))",
      "/",
      "  sum by(job) (rate(http_requests_total[5m]))",
    ].join("\n"))
  })
})
