// String literals as the module reads them: "..." and '...' take backslash escapes,
// `...` is raw.

export type Quote = "\"" | "'" | "`"

const IDENTIFIER = /^[_a-zA-Z][_a-zA-Z0-9:.-]*$/
const NUMBER = /^-?(\d[\d_]*(\.\d[\d_]*)?|\.\d[\d_]*)([eE][+-]?\d+)?$/

export const isQuote = (ch: string | undefined): ch is Quote => ch === "\"" || ch === "'" || ch === "`"

// `or` joins selectors in any letter case, as in the module's lexer, so a name spelled that way
// has to be quoted.
export const isOrKeyword = (s: string): boolean => s.toLowerCase() === "or"

// True when the text can stand unquoted as a label name, metric name, or basic-syntax value.
export const isBareWord = (s: string): boolean => IDENTIFIER.test(s) && !isOrKeyword(s)

export const isBareValue = (s: string): boolean => isBareWord(s) || NUMBER.test(s)

const SIMPLE_ESCAPES: Record<string, string> = {
  a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v",
}

// The value of a string literal. A missing closing quote is tolerated, so a literal still
// being typed reads as what has been typed so far.
export function unquote(literal: string): string {
  const quote = literal[0]
  const closed = literal.length > 1 && literal.endsWith(quote)
  const body = literal.slice(1, closed ? -1 : undefined)
  if (quote === "`") return body
  return body.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[0-7]{3}|[^])/g, (_, esc: string) => {
    if (esc.length > 1) {
      const hex = /^[xuU]/.test(esc)
      return String.fromCodePoint(parseInt(hex ? esc.slice(1) : esc, hex ? 16 : 8))
    }
    return SIMPLE_ESCAPES[esc] ?? esc
  })
}

// The escapes the module's unquoting accepts; any other is a syntax error on the server.
const KNOWN_ESCAPE = /^(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[0-7]{3}|[abfnrtv\\"'`])/

// The first escape in a "..." or '...' literal the server would reject, such as \. or \d.
export function invalidEscape(literal: string): string | null {
  if (literal[0] === "`") return null
  const body = literal.slice(1)
  for (let i = body.indexOf("\\"); i >= 0;) {
    const known = KNOWN_ESCAPE.exec(body.slice(i + 1))
    if (!known) return body.slice(i, i + 2)
    i = body.indexOf("\\", i + 1 + known[0].length)
  }
  return null
}

// Escapes a value for the inside of a literal opened with `quote`. Raw strings cannot hold a
// backtick, so callers should not offer such values inside one.
export function escapeFor(value: string, quote: Quote): string {
  if (quote === "`") return value
  return value.replace(/\\/g, "\\\\").replace(new RegExp(quote, "g"), `\\${quote}`).replace(/\n/g, "\\n")
}

export const quote = (value: string, q: Quote = "\""): string => `${q}${escapeFor(value, q)}${q}`

// A name as it must be written: bare when it can be, double-quoted otherwise.
export const nameLiteral = (name: string): string => (isBareWord(name) ? name : quote(name))

export const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
