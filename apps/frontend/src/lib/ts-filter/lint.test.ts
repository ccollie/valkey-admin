import { describe, expect, it } from "vitest"
import { filterParserFor } from "./language"
import { lintFilter } from "./lint"

const lint = (doc: string, multiline = false) =>
  lintFilter(filterParserFor(multiline).parse(doc), doc, { multiline }).map(({ from, to, severity, message }) => ({
    text: doc.slice(from, to),
    severity,
    message,
  }))

const messages = (doc: string, multiline = false) => lint(doc, multiline).map((d) => d.message)

const UNBOUNDED = expect.stringMatching(/^Add a matcher that selects a non-empty value/)

describe("lintFilter", () => {
  it.each([
    "",
    "region=us-east-1",
    "region=(us-east-1,us-west-2)",
    "temperature",
    "temperature{city=\"NYC\",sensor!=\"outdoor\"}",
    "{city=~\"NY.*\",sensor_type=\"temp\"}",
    "a=1 or b=2",
    "cpu{} or mem{}",
    "http_requests{status=\"400\" or method=\"POST\"}",
    "{\"my.metric\", a=\"b\"}",
    "cpu{__name__=\"mem\"}",
    "{service=(api,worker)}",
  ])("accepts %j", (doc) => {
    expect(lint(doc)).toEqual([])
  })

  describe("syntax errors", () => {
    it("explains the first error in each selector", () => {
      expect(lint("{a=\"b\",}")).toEqual([
        { text: "}", severity: "error", message: "Expected a label matcher after ','" },
      ])
      expect(messages("foo{a=")).toEqual(["Expected a value"])
      expect(messages("{a=\"x}")).toEqual(["Unterminated string: add the closing quote"])
      expect(messages("foo{a=\"b\"")).toEqual(["Missing closing '}'"])
      expect(messages("region=(a,b")).toEqual(["Missing closing ')'"])
      expect(messages("{a==\"b\"}")).toEqual(["Unexpected '='"])
    })

    it("asks for quotes around values the lexer splits", () => {
      expect(lint("ver=1.2.3")).toEqual([{ text: ".3", severity: "error", message: "Quote this value: \"1.2.3\"" }])
      expect(messages("dur=5m")).toEqual(["Quote this value: \"5m\""])
      expect(messages("{ip=10.0.0.1, a=\"b\"}")).toEqual(["Quote this value: \"10.0.0.1\""])
      expect(messages("path=/api/v1")).toEqual(["Quote this value: \"/api/v1\""])
      expect(messages("{a=1, p=/x/y}")).toEqual(["Quote this value: \"/x/y\""])
    })

    it("expects something after or", () => {
      expect(messages("a=1 or")).toEqual(["Expected a selector after 'or'"])
      expect(messages("{a=\"1\" or }")).toEqual(["Expected a label matcher after 'or'"])
    })

    it("tells how to AND filters written redis-cli style on one line", () => {
      expect(messages("type=temperature room=(study,den)")).toEqual([
        "To AND these filters in one selector, write {type=\"temperature\", room=(study,den)}; to OR them, join with 'or'",
      ])
      expect(messages("a=1 b=2", true)).toEqual(["Put each filter on its own line to AND them, or join them with 'or'"])
      expect(messages("cpu{} b=2")).toEqual(["Join alternatives with 'or', or put the filters in one pair of braces"])
    })

    it("rejects the prefix operators and comments the editor leaves out", () => {
      expect(messages("{a^=\"x\"}")).toEqual(["Unexpected '^'"])
      expect(messages("cpu # note")).toEqual(["Unexpected '#'"])
    })

    it("reports each broken line once", () => {
      expect(messages("{a==1}\n{b==2}", true)).toEqual(["Unexpected '='", "Unexpected '='"])
    })
  })

  describe("selectors per editor", () => {
    it("reads newlines as whitespace unless multiline, as the server does", () => {
      expect(lint("cpu{} or\nmem{}")).toEqual([])
      expect(lint("{a=\"1\"}\nor {b=\"2\"}")).toEqual([])
      expect(messages("a=1\nb=2")).toEqual(["To AND these filters in one selector, write {a=\"1\", b=\"2\"}; to OR them, join with 'or'"])
      expect(lint("a=1\nb=2", true)).toEqual([])
      expect(messages("cpu{} or\nmem{}", true)).toEqual(["Expected a selector after 'or'"])
    })

    it("keeps newlines inside braces within one selector", () => {
      expect(lint("foo{a=\"b\",\n  c=\"d\"}")).toEqual([])
    })
  })

  describe("matchers", () => {
    it("requires a quoted pattern for regex operators", () => {
      expect(lint("{a=~bar}")).toEqual([
        { text: "a=~bar", severity: "error", message: "A regex matcher needs a quoted pattern, e.g. =~\"api.*\"" },
      ])
      expect(messages("{a!~(x,y)}")).toEqual(["A regex matcher needs a quoted pattern, e.g. =~\"api.*\""])
      expect(messages("a=~")).toEqual(["A regex matcher needs a quoted pattern, e.g. =~\"api.*\""])
    })

    it("accepts Rust regex syntax that JavaScript lacks", () => {
      expect(lint("{a=~\"(?i)prod\", b=~\"(?P<x>a)b\"}")).toEqual([])
    })

    it("rejects escapes the server does not know", () => {
      expect(lint(String.raw`{host=~"web\.example"}`)).toEqual([
        {
          text: String.raw`"web\.example"`,
          severity: "error",
          message: String.raw`Unknown escape '\.': write '\\.' or use a backtick-quoted raw string`,
        },
      ])
      expect(lint(String.raw`{a=~"\\d+", b=~` + "`\\d+`}")).toEqual([])
    })

    it("warns about patterns that do not compile", () => {
      expect(lint("{a=~\"(\"}")).toEqual([
        { text: "\"(\"", severity: "warning", message: expect.stringMatching(/^Invalid regular expression/) },
      ])
    })

    it("allows an empty basic value only at the end", () => {
      expect(messages("a= or b=1")).toEqual(["An empty value is only allowed at the end; write a=\"\" before 'or'"])
      expect(messages("b=1 or a=")).toEqual([UNBOUNDED])
    })

    it("needs braces after a bare metric name joined with or", () => {
      expect(lint("cpu or mem")).toEqual([
        { text: "cpu", severity: "error", message: "Write cpu{} to join a bare metric name with 'or'" },
      ])
    })

    it("rejects empty braces without a metric name", () => {
      expect(messages("{}")).toEqual(["Empty selector: add a metric name or a label matcher"])
    })

    it("allows one metric name per group", () => {
      expect(lint("{\"cpu\", __name__=\"mem\"}")).toEqual([
        { text: "__name__=\"mem\"", severity: "error", message: "Only one metric name is allowed in each group" },
      ])
      expect(lint("{\"cpu\" or \"mem\"}")).toEqual([])
    })
  })

  describe("bounded filters", () => {
    it.each([
      "{a!=\"x\"}",
      "{a=~\".*\"}",
      "{a=\"\"}",
      "x=",
      "x!=",
      "a=\"\" or b=1",
    ])("rejects %j, which selects no positive value", (doc) => {
      expect(messages(doc)).toEqual([UNBOUNDED])
    })

    it.each(["{a=~\".+\"}", "{a=(p,q)}", "{a!=\"x\", b=\"y\"}", "{a=~\"x|y\"}"])("accepts %j", (doc) => {
      expect(lint(doc)).toEqual([])
    })

    it("judges the list as a whole, as the server ANDs the arguments", () => {
      expect(lint("n=1\ni!=a", true)).toEqual([])
      expect(messages("i!=a\nj!=b", true)).toEqual([UNBOUNDED])
    })
  })
})
