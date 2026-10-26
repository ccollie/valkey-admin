import { describe, expect, it } from "vitest"
import { escapeFor, escapeRegex, invalidEscape, isBareValue, isBareWord, nameLiteral, quote, unquote } from "./strings"

describe("unquote", () => {
  it("reads each quote style", () => {
    expect(unquote("\"NYC\"")).toBe("NYC")
    expect(unquote("'NYC'")).toBe("NYC")
    expect(unquote("`NYC`")).toBe("NYC")
  })

  it("applies escapes in double- and single-quoted strings", () => {
    expect(unquote(String.raw`"a\"b\\c\nd"`)).toBe("a\"b\\c\nd")
    expect(unquote(String.raw`'it\'s'`)).toBe("it's")
    expect(unquote(String.raw`"\x41é\101"`)).toBe("AéA")
  })

  it("reads 8-digit unicode escapes", () => {
    expect(unquote(String.raw`"\U0001F600"`)).toBe("😀")
  })

  it("keeps backslashes in raw strings", () => {
    expect(unquote("`a\\nb`")).toBe("a\\nb")
  })

  it("tolerates a missing closing quote", () => {
    expect(unquote("\"us-ea")).toBe("us-ea")
    expect(unquote("\"")).toBe("")
  })
})

describe("invalidEscape", () => {
  it("finds escapes the server does not know", () => {
    expect(invalidEscape(String.raw`"web\.example"`)).toBe(String.raw`\.`)
    expect(invalidEscape(String.raw`'\d+'`)).toBe(String.raw`\d`)
    expect(invalidEscape(String.raw`"\x4"`)).toBe(String.raw`\x`)
  })

  it("accepts the escapes the server knows, and raw strings", () => {
    const known = [String.raw`"a\\.b"`, String.raw`"\a\b\f\n\r\t\v\"\'"`, String.raw`"\101\x41\u00e9\U0001F600"`, "`\\d+`"]
    for (const literal of known) expect(invalidEscape(literal)).toBeNull()
  })
})

describe("quoting", () => {
  it("escapes the quote in use, backslashes and newlines", () => {
    expect(escapeFor("a\"b'c\\d\ne", "\"")).toBe(String.raw`a\"b'c\\d\ne`)
    expect(escapeFor("it's", "'")).toBe(String.raw`it\'s`)
    expect(escapeFor(String.raw`a\b`, "`")).toBe(String.raw`a\b`)
    expect(quote("say \"hi\"")).toBe(String.raw`"say \"hi\""`)
  })

  it("round-trips through unquote", () => {
    for (const value of ["plain", "with \"quotes\"", "back\\slash", "line\nbreak", "it's"]) {
      expect(unquote(quote(value))).toBe(value)
      expect(unquote(quote(value, "'"))).toBe(value)
    }
  })

  it("leaves names bare only when the lexer reads them as one identifier", () => {
    expect(nameLiteral("node.cpu:rate-5m")).toBe("node.cpu:rate-5m")
    expect(nameLiteral("my metric")).toBe("\"my metric\"")
    expect(nameLiteral("5xx")).toBe("\"5xx\"")
    expect(nameLiteral("région")).toBe("\"région\"")
    expect(isBareWord("_a")).toBe(true)
    expect(isBareValue("200")).toBe(true)
    expect(isBareValue("-1.5e3")).toBe(true)
    expect(isBareValue("10.0.0.1")).toBe(false)
  })

  it("quotes the or keyword in any letter case", () => {
    for (const word of ["or", "OR", "Or"]) {
      expect(nameLiteral(word)).toBe(`"${word}"`)
      expect(isBareWord(word)).toBe(false)
      expect(isBareValue(word)).toBe(false)
    }
    expect(nameLiteral("order")).toBe("order")
    expect(nameLiteral("or_x")).toBe("or_x")
  })

  it("escapes regex metacharacters", () => {
    expect(escapeRegex("a.b*(c)")).toBe(String.raw`a\.b\*\(c\)`)
  })
})
