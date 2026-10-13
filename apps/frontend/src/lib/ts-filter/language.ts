import { LRLanguage } from "@codemirror/language"
import { parser } from "./filter.grammar"
import { filterHighlight } from "./highlight"
import type { LRParser } from "@lezer/lr"

// Reads the editor as one selector, newlines being whitespace.
export const filterParser = parser.configure({ props: [filterHighlight] })

const linesParser = filterParser.configure({ dialect: "lines" })

// With `multiline`, each line is its own selector.
export const filterParserFor = (multiline: boolean): LRParser => (multiline ? linesParser : filterParser)

export const seriesFilterLanguage = LRLanguage.define({
  name: "ts-filter",
  parser: filterParser,
  languageData: {
    closeBrackets: { brackets: ["(", "{", "'", "\"", "`"] },
  },
})
