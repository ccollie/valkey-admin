import { describe, it } from "vitest"
import { fileTests } from "@lezer/generator/test"
import cases from "./filter-grammar.txt?raw"
import { filterParser } from "./language"

// Cases are in lezer's test format: a "# name" line, the input, "==>", then the expected tree.
describe("filter grammar", () => {
  for (const { name, run } of fileTests(cases, "filter-grammar.txt")) {
    it(name, () => run(filterParser))
  }
})
