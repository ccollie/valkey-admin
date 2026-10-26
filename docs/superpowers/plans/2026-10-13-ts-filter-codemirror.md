# Series Filter Editor (CodeMirror + Lezer) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CodeMirror editor for valkey-timeseries `FILTER` series selectors, with a Lezer grammar, syntax highlighting, server-backed completion, and linting that mirrors the server's parser. It replaces the plain `<Input>` for the Cardinality Explorer's "Series selector" field.

**Architecture:** A Lezer grammar (`filter.grammar`) is compiled at build time by `@lezer/generator`'s Rollup plugin, which Vite and Vitest both run. On top of it, a framework-free module under `apps/frontend/src/lib/ts-filter/` provides the language, a completion source, a linter, and a `seriesFilter()` extension bundle. That bundle is the counterpart of codemirror-promql's `PromQLExtension`. A thin React wrapper (`SeriesFilterInput`) reuses the PromQL editor's theme and its cached websocket name lookup (`ValkeyPrometheusClient` with `requestPromqlNames`).

**Tech Stack:** TypeScript, React 19, `@uiw/react-codemirror` 4.25, `@codemirror/*` 6, `@lezer/lr` 1.4, `@lezer/generator` 1.8 (Rollup plugin + `fileTests`), Vitest 4 (jsdom).

**Spec:**
- Doc: https://github.com/ccollie/valkey-timeseries/blob/main/docs/topics/filter-syntax.md
- Ground truth, where the doc and the server disagree: `src/parser/series_selector.rs`, `src/parser/lex.rs`, `src/parser/utils.rs`, `src/labels/filters.rs` and `src/commands/command_parser.rs` (`parse_series_selector_list`, `validate_selector_list`), at valkey-timeseries commit `0ef86731` (2026-09-30).

### Where the server differs from the doc (the grammar follows the server)

| Topic | Doc says | Server does |
| --- | --- | --- |
| Multiple FILTER args | ORed | **ANDed** (RedisTimeSeries-compatible; see `validate_selector_list`) |
| `or` | not mentioned | Joins alternatives within one argument, case-insensitive: `a=1 or b=2`, `m{a="1" or b="2"}`, `m1{} or m2{}` |
| Operators | `=` `!=` `=~` `!~` | Also `^=` (starts with) and `^~` (does not start with). **Not supported by the editor**, by decision. They are flagged as syntax errors |
| Value lists | Basic syntax only | Also inside braces: `{a=(x,y)}`; empty slots allowed: `(a,,b,)` |
| Metric name | Bare identifier | Also quoted (`"my.metric"{...}`) and as shorthand inside braces (`{"my.metric", a="b"}`) |
| Comments | not mentioned | `#` to end of line. **Not supported by the editor**, by decision. Flagged as a syntax error |
| Unquoted values | `us-east-1` | Identifier `[_a-zA-Z][_a-zA-Z0-9:.-]*` or a number. `1.2.3`, `5m` and `10.0.0.1` must be quoted |
| Label names | May start with `:` | Same identifier rule, so no leading `:`. Such names must be quoted (`nameLiteral` does this) |
| Boundedness | not mentioned | The list needs ≥1 selector whose every `or` branch has a positive matcher that can't match `""`, otherwise `MISSING_FILTER` |
| Quoted list `x='(y y,z z)'` (RedisTimeSeries TS.MRANGE doc) | not mentioned | Read as **one literal value** `(y y,z z)`, not a list, and the editor matches. If RedisTimeSeries reads it as a list, that is a server compatibility bug. `x=("y y","z z")` works on both |

## Global Constraints

- Branch from `timeseries-promql`, **not** `timeseries-dashboard`. It provides the `@codemirror/*`, `@lezer/common` and `@lezer/highlight` deps, `@uiw/react-codemirror`, `promqlEditorTheme`/`promqlHighlightStyle`/`ValkeyPrometheusClient` in `apps/frontend/src/components/promql-query/promql-codemirror.ts`, and `requestPromqlNames` in `apps/frontend/src/state/valkey-features/promql/promqlRequests.ts`.
- New deps (frontend workspace only): `@lezer/lr@^1.4.10` (dependency) and `@lezer/generator@^1.8.0` (devDependency). Do not use `@lezer/generator` 1.8.1 or later; 1.8.1 was published 2026-09-25 and is too new to pin.
- Code style is enforced by `eslint.config.mjs`: double quotes, no semicolons, 2-space indent, `max-len` 145, `arrow-parens: always`, trailing commas on multiline, `react/jsx-sort-props`, and `import/order` (externals, then relatives, then `import type`, then `@/` aliases). Run `npx eslint --fix <files>` to settle import order.
- Commits are DCO-signed (`git commit -s`), conventional-commit subjects, and **no** `Co-Authored-By` trailer.
- Frontend tests run in jsdom (`apps/frontend/vitest.config.ts`). Do not use `import.meta.url` file URLs in tests because they break under jsdom. Use Vite `?raw` imports instead (typed via `src/vite-env.d.ts` → `vite/client`).
- Per `AGENTS.md`, docs change in the same branch: `docs-site/src/content/docs/**` and `astro.config.mjs`.
- No `tsc` runs in CI. The gates are `npm --workspace apps/frontend test` and eslint (`lint.yml`).

## Review Focus

1. **Enter while the completion list is open** must accept the completion, not submit the form. The submit keymap has to come after `autocompletion()` in the extension array. Pinned in Task 6 (`accepts an open completion on Enter instead of submitting`). CodeMirror also ignores Enter for 75ms after the list opens (`interactionDelay`), so a very fast Enter submits. That is upstream behaviour.
2. **Name lookups failing** (module without `TS.LABELNAMES`, dropped socket, 10s timeout) must leave the editor usable, with no popup and no unhandled rejection. Pinned in Task 4 (`offers nothing when a lookup fails`). `ValkeyPrometheusClient` also catches and un-caches failures.
3. **Rust-only regex syntax** such as `(?i)prod` and `(?P<x>…)` must not get a false "invalid regex" warning, since JavaScript `RegExp` rejects both. Pinned in Task 3 (`accepts Rust regex syntax that JavaScript lacks`).
4. **Unquoted values the lexer splits** (`ver=1.2.3`, `dur=5m`, `ip=10.0.0.1`) must produce "Quote this value: …", not "Unexpected '.3'". Pinned in Task 3 (`asks for quotes around values the lexer splits`).
5. **Non-ASCII or spaced names and values** (`région`, `us east`, values containing quotes) must be inserted quoted and escaped so the server unquotes them back exactly. Pinned in Task 2 (`round-trips through unquote`, `nameLiteral("région")`) and Task 4 (quoting tests).

## Out of Scope (note for follow-ups)

- `addMatcher` in `common/src/timeseries-cardinality.ts` appends a drill-down matcher before the final `}`. With `{a="1" or b="2"}` it ANDs only into the last `or` group, a pre-existing bug that the editor makes easier to hit.
- Fixing the upstream `filter-syntax.md` (OR vs AND, missing operators). That belongs in the valkey-timeseries repo.
- Using the editor elsewhere (a future TS.MRANGE or QUERYINDEX UI). `filterArgs` and `multiline` are ready for it.
- Hover docs and a formatter (codemirror-promql has neither for selectors).
- The server's `^=` / `^~` prefix operators and `#` comments. They are dropped by decision, so the editor reports them as "Unexpected '^'" / "Unexpected '#'" even though the server would accept them.

## File Structure

```
apps/frontend/
  package.json                                   (modify: deps)
  vite.config.ts                                 (modify: lezer() plugin; vitest inherits it)
  src/lib/ts-filter/
    filter.grammar          Lezer grammar (one selector per line)
    grammar.d.ts            module types for *.grammar / *.grammar.terms
    tokens.ts               case-insensitive `or` specializer
    highlight.ts            styleTags → @lezer/highlight tags
    language.ts             filterParser + seriesFilterLanguage (LRLanguage)
    filter-grammar.txt      lezer fileTests cases
    grammar.test.ts
    strings.ts              quote/unquote/escape helpers (server's literal rules)
    strings.test.ts
    syntax.ts               tree readers shared by lint + completion
    syntax.test.ts
    lint.ts                 lintFilter(tree, doc, opts) → Diagnostic[]
    lint.test.ts
    complete.ts             analyzeCompletion + filterCompletionSource
    complete.test.ts
    extension.ts            seriesFilter(config) + filterArgs(state)
    extension.test.ts
    index.ts                public surface
  src/components/series-filter/
    series-filter-extensions.ts       editor setup (theme, keymaps, seriesFilter)
    series-filter-extensions.test.ts  real EditorView in jsdom
    series-filter-input.tsx           React wrapper
  src/components/cardinality-explorer/
    cardinality-query-form.tsx        (modify: use SeriesFilterInput)
    cardinality-query-form.test.tsx   (create)
    CardinalityExplorer.tsx           (modify: pass lookupNames)
docs-site/
  astro.config.mjs                                (modify: sidebar)
  src/content/docs/reference/series-selectors.md  (create)
  src/content/docs/features/cardinality-explorer.md (modify)
```

---

### Task 0: Branch setup

- [ ] **Step 1: Create the feature branch from `timeseries-promql`**

```bash
git switch timeseries-promql
git switch -c ts-filter-editor
```

(Optionally use superpowers:using-git-worktrees for an isolated worktree instead.) This plan file is untracked and travels with the switch. Leave it uncommitted unless the user asks otherwise.

- [ ] **Step 2: Confirm the baseline is green**

Run: `npm --workspace apps/frontend test`
Expected: all tests pass.

---

### Task 1: Grammar, build integration, grammar tests

**Files:**
- Modify: `apps/frontend/package.json`, `apps/frontend/vite.config.ts`, `package-lock.json`
- Create: `apps/frontend/src/lib/ts-filter/{filter.grammar,grammar.d.ts,tokens.ts,highlight.ts,language.ts,filter-grammar.txt,grammar.test.ts}`

**Interfaces:**
- Produces: `filterParser: LRParser` (with highlight props) and `seriesFilterLanguage: LRLanguage` from `language.ts`. Node names used by later tasks: `FilterList`, `Selector`, `Or`, `Alternative`, `SeriesSelector`, `MetricName`, `BasicMatcher`, `LabelMatchers`, `MatcherGroup`, `LabelMatcher`, `LabelName`, `MatchOp` (children `Eq`, `Neq`, `EqRegex`, `NeqRegex`), `MatchValue`, `ValueList`, `String`, `Identifier`, `Number`, and the punctuation `"{" "}" "(" ")" ","`. `newline` and `listValue` are anonymous.

- [ ] **Step 1: Add dependencies**

```bash
npm install --workspace apps/frontend @lezer/lr@^1.4.10
npm install --workspace apps/frontend -D @lezer/generator@^1.8.0
```

Expected: `apps/frontend/package.json` gains `"@lezer/lr": "^1.4.10"` under dependencies and `"@lezer/generator": "^1.8.0"` under devDependencies, and `package-lock.json` updates.

- [ ] **Step 2: Register the Lezer plugin with Vite (Vitest inherits it via `mergeConfig`)**

In `apps/frontend/vite.config.ts`, add the import after the `@vitejs/plugin-react` import and append the plugin:

```ts
import { lezer } from "@lezer/generator/rollup"
```

```ts
  plugins: [react(), tailwindcss(), lezer()],
```

- [ ] **Step 3: Write the grammar test cases (failing test first)**

Create `apps/frontend/src/lib/ts-filter/filter-grammar.txt`. Lezer's format is a `# name` line, then the input, then `==>`, then the expected tree. Inputs are trimmed.

```text
# Basic equality

region=us-east-1

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Identifier)))))

# Basic inequality with a value list

region!=(us-east-1, "us west")

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Neq),MatchValue(ValueList("(",Identifier,",",String,")"))))))

# Basic matcher without a value

region=

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq)))))

# Basic matchers joined by or

a=1 OR b=2

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number))),Or,Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number)))))

# Metric name only

temperature

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier)))))

# Quoted metric name

"my.metric"{a="b"}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(String),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Metric name with label matchers

temperature{city="NYC",sensor!='outdoor', zone=`a`}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String)),",",LabelMatcher(LabelName(Identifier),MatchOp(Neq),MatchValue(String)),",",LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Label matchers only

{city=~"NY.*", type!~"x"}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(EqRegex),MatchValue(String)),",",LabelMatcher(LabelName(Identifier),MatchOp(NeqRegex),MatchValue(String))),"}")))))

# Empty braces

metric_name{}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{","}")))))

# Value lists in braces

{service=(api,worker), env!=dev}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(ValueList("(",Identifier,",",Identifier,")"))),",",LabelMatcher(LabelName(Identifier),MatchOp(Neq),MatchValue(Identifier))),"}")))))

# Metric name shorthand inside braces

{"my.metric", a="b"}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(String)),",",LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Or inside braces

http_requests{status="400" or method="POST"}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),Or,MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Or between selectors

cpu{} or {__name__="mem"}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{","}"))),Or,Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Identifiers with dots, colons and dashes

node.cpu:rate-5m{host=web-1}

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Identifier))),"}")))))

# Numbers

{a=-1.5e3, b=0x1F, c=1_000}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number)),",",LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number)),",",LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number))),"}")))))

# One selector per line

region=
foo{a="b",
  c="d"}

{e="f"}

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq)))),Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String)),",",LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))),Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),"}")))))

# Two selectors on one line

a=1 b=2

==>

FilterList(Selector(Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number))),⚠,Alternative(BasicMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(Number)))))

# Trailing comma

{a="b",}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String)),",",⚠),"}")))))

# Missing value in braces

{a=}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),⚠)),"}")))))

# Unclosed braces

foo{a="b"

==>

FilterList(Selector(Alternative(SeriesSelector(MetricName(Identifier),LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),MatchValue(String))),⚠)))))

# Unterminated string

{a="x}

==>

FilterList(Selector(Alternative(SeriesSelector(LabelMatchers("{",MatcherGroup(LabelMatcher(LabelName(Identifier),MatchOp(Eq),⚠,MatchValue(Identifier))),"}")))))
```

Create `apps/frontend/src/lib/ts-filter/grammar.test.ts`:

```ts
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
```

- [ ] **Step 4: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/grammar.test.ts`
Expected: FAIL with `Failed to resolve import "./language"`.

- [ ] **Step 5: Write the grammar**

Create `apps/frontend/src/lib/ts-filter/filter.grammar`:

```text
// Series selectors for the valkey-timeseries FILTER argument (TS.MRANGE, TS.QUERYINDEX, TS.LABELSTATS, ...).
// Follows the module's own parser (src/parser/series_selector.rs), which accepts more than its
// filter-syntax doc describes: `or`, quoted metric names, and value lists in braces. The parser's
// ^= / ^~ prefix operators and # comments are deliberately left out.
//
// Each line holds one selector, i.e. one FILTER argument; the server ANDs the arguments.
// Inside braces and value lists, newlines are plain whitespace.

@top FilterList { newline* (Selector (newline+ Selector)* newline*)? }

Selector { Alternative (Or Alternative)* }

Alternative { SeriesSelector | BasicMatcher }

// Prometheus style: metric, metric{...} or {...}.
SeriesSelector { MetricName LabelMatchers? | LabelMatchers }

MetricName { Identifier | String }

// RedisTimeSeries style: label=value, label!=(a,b). The value may be left off at the end of the
// selector (label= means "label absent", label!= means "label present").
BasicMatcher { LabelName MatchOp MatchValue? }

@skip { whitespace | newline } {
  LabelMatchers { "{" (MatcherGroup (Or MatcherGroup)*)? "}" }

  // Matchers joined by commas are ANDed; groups joined by `or` are ORed.
  MatcherGroup { LabelMatcher ("," LabelMatcher)* }

  // A bare name is shorthand for the metric name: {"my.metric", env="prod"}.
  LabelMatcher { LabelName (MatchOp MatchValue)? }

  // The module tolerates empty slots: (a,,b,) is (a,b).
  ValueList { "(" (listValue | ",")* ")" }
}

LabelName { Identifier | String }

MatchOp { Eq | Neq | EqRegex | NeqRegex }

MatchValue { String | Identifier | Number | ValueList }

listValue { String | Identifier | Number }

@external specialize { Identifier } specializeIdentifier from "./tokens" { Or }

@skip { whitespace }

@tokens {
  whitespace { $[ \t\r\f]+ }

  newline { "\n" }

  Identifier { $[_a-zA-Z] $[_a-zA-Z0-9:.\-]* }

  String {
    '"' (!["\\] | "\\" _)* '"' |
    "'" (!['\\] | "\\" _)* "'" |
    "`" (![`\\] | "\\" _)* "`"
  }

  digits { @digit (@digit | "_")* }

  Number {
    "-"? (digits ("." digits)? | "." digits) ($[eE] $[+\-]? digits)? |
    "-"? "0" ($[xX] $[0-9a-fA-F_]+ | $[bB] $[01_]+ | $[oO] $[0-7_]+)
  }

  Eq { "=" }
  Neq { "!=" }
  EqRegex { "=~" }
  NeqRegex { "!~" }

  "{" "}" "(" ")" ","
}

@detectDelim
```

Why one `@top`: a second top for single-selector mode would have to repeat every rule under a skip set that includes newlines. The linter's `multiline: false` rule does the same job instead (Task 3).

- [ ] **Step 6: Add module types, the `or` specializer, highlighting and the language**

`apps/frontend/src/lib/ts-filter/grammar.d.ts`:

```ts
// Lezer grammars are compiled by @lezer/generator's Vite plugin at build time.
declare module "*.grammar" {
  import type { LRParser } from "@lezer/lr"
  export const parser: LRParser
}

declare module "*.grammar.terms" {
  export const Or: number
}
```

`apps/frontend/src/lib/ts-filter/tokens.ts`:

```ts
import { Or } from "./filter.grammar.terms"

// `or` is a keyword in any letter case, as in the module's lexer. A label or metric actually
// named "or" has to be quoted.
export const specializeIdentifier = (value: string): number => (value.toLowerCase() === "or" ? Or : -1)
```

`apps/frontend/src/lib/ts-filter/highlight.ts`:

```ts
import { styleTags, tags } from "@lezer/highlight"

export const filterHighlight = styleTags({
  "MetricName/Identifier MetricName/String": tags.variableName,
  "LabelName/Identifier LabelName/String": tags.labelName,
  "MatchValue/String ValueList/String": tags.string,
  // Unquoted values read as strings too.
  "MatchValue/Identifier ValueList/Identifier": tags.special(tags.string),
  Number: tags.number,
  Or: tags.keyword,
  "Eq Neq EqRegex NeqRegex": tags.operator,
  "( )": tags.paren,
  "{ }": tags.brace,
  ",": tags.separator,
  "⚠": tags.invalid,
})
```

`apps/frontend/src/lib/ts-filter/language.ts`:

```ts
import { LRLanguage } from "@codemirror/language"
import { parser } from "./filter.grammar"
import { filterHighlight } from "./highlight"

export const filterParser = parser.configure({ props: [filterHighlight] })

export const seriesFilterLanguage = LRLanguage.define({
  name: "ts-filter",
  parser: filterParser,
  languageData: {
    closeBrackets: { brackets: ["(", "{", "'", "\"", "`"] },
  },
})
```

- [ ] **Step 7: Run the grammar tests to make sure they pass**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/grammar.test.ts`
Expected: PASS, 21 tests. If the generator reports a shift/reduce conflict, the grammar was mistyped. Diff it against Step 5.

- [ ] **Step 8: Confirm the production build compiles the grammar**

Run: `npm run build:frontend`
Expected: build succeeds with no `.grammar` resolution errors. (`language.ts` isn't imported by the app yet, so this mainly checks that the plugin loads.)

- [ ] **Step 9: Commit**

```bash
git add apps/frontend/package.json package-lock.json apps/frontend/vite.config.ts apps/frontend/src/lib/ts-filter
git commit -s -m "feat: add Lezer grammar for valkey-timeseries FILTER selectors"
```

---

### Task 2: String literal helpers and syntax-tree readers

**Files:**
- Create: `apps/frontend/src/lib/ts-filter/{strings.ts,strings.test.ts,syntax.ts,syntax.test.ts}`

**Interfaces:**
- Consumes: `filterParser` (Task 1).
- Produces (`strings.ts`): `type Quote = "\"" | "'" | "\`"`, `isQuote(ch: string | undefined): ch is Quote`, `isBareWord(s: string): boolean`, `isBareValue(s: string): boolean`, `unquote(literal: string): string`, `escapeFor(value: string, quote: Quote): string`, `quote(value: string, q?: Quote): string`, `nameLiteral(name: string): string`, `escapeRegex(s: string): string`.
- Produces (`syntax.ts`): `type MatchOpName`, `MATCH_OPS: ReadonlySet<string>`, `interface MatcherValue { kind: "string" | "bare" | "list" | "none"; values: string[] }`, `interface Matcher { node: SyntaxNode; label: string; op: MatchOpName | null; value: MatcherValue }`, `textOf(doc, node): string`, `nameOf(doc, node: SyntaxNode | null): string`, `readMatcher(doc, node): Matcher`, `selectorsOf(tree): SyntaxNode[]`, `errorsOf(tree): SyntaxNode[]`, `metricOf(doc, labelMatchers: SyntaxNode): string | undefined`.

Server literal rules (`src/parser/utils.rs::extract_string_value`): backtick strings are raw and cannot contain a backtick. Double- and single-quoted strings take Go-style escapes (`\n \t \\ \" \' \xHH \uHHHH \NNN`).

- [ ] **Step 1: Write the failing tests**

`apps/frontend/src/lib/ts-filter/strings.test.ts`:

```ts
import { describe, expect, it } from "vitest"
import { escapeFor, escapeRegex, isBareValue, isBareWord, nameLiteral, quote, unquote } from "./strings"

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

  it("keeps backslashes in raw strings", () => {
    expect(unquote("`a\\nb`")).toBe("a\\nb")
  })

  it("tolerates a missing closing quote", () => {
    expect(unquote("\"us-ea")).toBe("us-ea")
    expect(unquote("\"")).toBe("")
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

  it("escapes regex metacharacters", () => {
    expect(escapeRegex("a.b*(c)")).toBe(String.raw`a\.b\*\(c\)`)
  })
})
```

`apps/frontend/src/lib/ts-filter/syntax.test.ts`:

```ts
import { describe, expect, it } from "vitest"
import { filterParser } from "./language"
import { errorsOf, metricOf, readMatcher, selectorsOf } from "./syntax"

const matchersIn = (doc: string) => {
  const tree = filterParser.parse(doc)
  const nodes: ReturnType<typeof readMatcher>[] = []
  tree.iterate({
    enter: (n) => {
      if (n.name === "LabelMatcher" || n.name === "BasicMatcher") nodes.push(readMatcher(doc, n.node))
    },
  })
  return nodes.map(({ label, op, value }) => ({ label, op, value }))
}

describe("readMatcher", () => {
  it("reads quoted, bare, list and missing values", () => {
    expect(matchersIn("{a=\"x\\\"y\", b!=bare, c=(p, 'q',, 3)}")).toEqual([
      { label: "a", op: "Eq", value: { kind: "string", values: ["x\"y"] } },
      { label: "b", op: "Neq", value: { kind: "bare", values: ["bare"] } },
      { label: "c", op: "Eq", value: { kind: "list", values: ["p", "q", "3"] } },
    ])
    expect(matchersIn("region=")).toEqual([{ label: "region", op: "Eq", value: { kind: "none", values: [] } }])
  })

  it("reads the metric name shorthand as a matcher without an operator", () => {
    expect(matchersIn("{\"my.metric\"}")).toEqual([{ label: "my.metric", op: null, value: { kind: "none", values: [] } }])
  })
})

describe("metricOf", () => {
  const metric = (doc: string) => {
    const tree = filterParser.parse(doc)
    let braces = tree.topNode
    tree.iterate({ enter: (n) => { if (n.name === "LabelMatchers") braces = n.node } })
    return metricOf(doc, braces)
  }

  it("finds the metric before the braces or inside them", () => {
    expect(metric("cpu{a=\"b\"}")).toBe("cpu")
    expect(metric("\"my.metric\"{}")).toBe("my.metric")
    expect(metric("{a=\"b\", __name__=\"mem\"}")).toBe("mem")
    expect(metric("{\"disk\", a=\"b\"}")).toBe("disk")
    expect(metric("{a=\"b\"}")).toBeUndefined()
    expect(metric("{__name__=~\"m.*\"}")).toBeUndefined()
  })
})

describe("selectorsOf and errorsOf", () => {
  it("lists one selector per line and the error nodes", () => {
    const doc = "a=1\nb=2 c=3"
    const tree = filterParser.parse(doc)
    expect(selectorsOf(tree).map((n) => doc.slice(n.from, n.to))).toEqual(["a=1", "b=2 c=3"])
    expect(errorsOf(tree).map((n) => n.from)).toEqual([8])
  })
})
```

- [ ] **Step 2: Run them to make sure they fail**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/strings.test.ts src/lib/ts-filter/syntax.test.ts`
Expected: FAIL, `Failed to resolve import "./strings"` / `"./syntax"`.

- [ ] **Step 3: Implement `strings.ts`**

```ts
// String literals as the module reads them: "..." and '...' take backslash escapes,
// `...` is raw.

export type Quote = "\"" | "'" | "`"

const IDENTIFIER = /^[_a-zA-Z][_a-zA-Z0-9:.-]*$/
const NUMBER = /^-?(\d[\d_]*(\.\d[\d_]*)?|\.\d[\d_]*)([eE][+-]?\d+)?$/

export const isQuote = (ch: string | undefined): ch is Quote => ch === "\"" || ch === "'" || ch === "`"

// True when the text can stand unquoted as a label name, metric name, or basic-syntax value.
export const isBareWord = (s: string): boolean => IDENTIFIER.test(s)

export const isBareValue = (s: string): boolean => IDENTIFIER.test(s) || NUMBER.test(s)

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
  return body.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|[0-7]{3}|[^])/g, (_, esc: string) => {
    if (esc.length > 1) {
      const radix = esc[0] === "x" || esc[0] === "u" ? 16 : 8
      return String.fromCharCode(parseInt(radix === 16 ? esc.slice(1) : esc, radix))
    }
    return SIMPLE_ESCAPES[esc] ?? esc
  })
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
```

- [ ] **Step 4: Implement `syntax.ts`**

```ts
import { unquote } from "./strings"
import type { SyntaxNode, Tree } from "@lezer/common"

// Reads the parts of a filter's syntax tree that completion and linting need.

export type MatchOpName = "Eq" | "Neq" | "EqRegex" | "NeqRegex"

export const MATCH_OPS: ReadonlySet<string> = new Set<MatchOpName>(["Eq", "Neq", "EqRegex", "NeqRegex"])

export interface MatcherValue {
  // "string" is quoted, "bare" an identifier or number, "none" left off (basic syntax only).
  kind: "string" | "bare" | "list" | "none"
  values: string[]
}

export interface Matcher {
  node: SyntaxNode // LabelMatcher or BasicMatcher
  label: string
  // null for the metric name shorthand inside braces: {"my.metric"}.
  op: MatchOpName | null
  value: MatcherValue
}

export const textOf = (doc: string, node: SyntaxNode): string => doc.slice(node.from, node.to)

// The name a LabelName or MetricName node spells, unquoted.
export function nameOf(doc: string, node: SyntaxNode | null): string {
  const inner = node?.firstChild
  if (!inner) return ""
  return inner.name === "String" ? unquote(textOf(doc, inner)) : textOf(doc, inner)
}

const literalValue = (doc: string, node: SyntaxNode): string =>
  node.name === "String" ? unquote(textOf(doc, node)) : textOf(doc, node)

export function readMatcher(doc: string, node: SyntaxNode): Matcher {
  const op = node.getChild("MatchOp")?.firstChild?.name ?? null
  const inner = node.getChild("MatchValue")?.firstChild
  let value: MatcherValue = { kind: "none", values: [] }
  if (inner?.name === "ValueList") {
    const values: string[] = []
    for (let child = inner.firstChild; child; child = child.nextSibling) {
      if (["String", "Identifier", "Number"].includes(child.name)) values.push(literalValue(doc, child))
    }
    value = { kind: "list", values }
  } else if (inner) {
    value = { kind: inner.name === "String" ? "string" : "bare", values: [literalValue(doc, inner)] }
  }
  return { node, label: nameOf(doc, node.getChild("LabelName")), op: op as MatchOpName | null, value }
}

export const selectorsOf = (tree: Tree): SyntaxNode[] => tree.topNode.getChildren("Selector")

// Error nodes, in document order.
export function errorsOf(tree: Tree): SyntaxNode[] {
  const errors: SyntaxNode[] = []
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) errors.push(node.node)
    },
  })
  return errors
}

// The metric a set of braces is about: the name before them, or a metric name matcher inside.
export function metricOf(doc: string, labelMatchers: SyntaxNode): string | undefined {
  const name = labelMatchers.parent?.getChild("MetricName")
  if (name) return nameOf(doc, name)
  for (const group of labelMatchers.getChildren("MatcherGroup")) {
    for (const node of group.getChildren("LabelMatcher")) {
      const m = readMatcher(doc, node)
      if (m.op === null) return m.label
      if (m.label === "__name__" && m.op === "Eq" && m.value.kind === "string") return m.value.values[0]
    }
  }
  return undefined
}
```

- [ ] **Step 5: Run the tests to make sure they pass**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter`
Expected: PASS (grammar 21 + strings 8 + syntax 4).

- [ ] **Step 6: Commit**

```bash
git add apps/frontend/src/lib/ts-filter/strings.ts apps/frontend/src/lib/ts-filter/strings.test.ts apps/frontend/src/lib/ts-filter/syntax.ts apps/frontend/src/lib/ts-filter/syntax.test.ts
git commit -s -m "feat: add string and syntax helpers for FILTER selectors"
```

---

### Task 3: Linter

**Files:**
- Create: `apps/frontend/src/lib/ts-filter/{lint.ts,lint.test.ts}`

**Interfaces:**
- Consumes: `errorsOf`, `nameOf`, `readMatcher`, `selectorsOf`, `textOf`, `Matcher` from `./syntax`, and `filterParser` (tests).
- Produces: `interface FilterLintOptions { multiline: boolean }`, `lintFilter(tree: Tree, doc: string, options: FilterLintOptions): Diagnostic[]` (`Diagnostic` from `@codemirror/lint`).

Rules, each mirroring a server rejection:

| Rule | Server source |
| --- | --- |
| Syntax errors, the first per selector, with a specific message. redis-cli style `type=temperature room=study` on one line (meant as AND) gets the braces form spelled out, or "own line" in multiline mode. Unquoted values the lexer can't read (`/api/v1`, `10.0.0.1`) get "Quote this value" | lexer/parser |
| `multiline: false` → only one selector | (editor sends one arg) |
| Regex ops need a quoted pattern | `parse_string_literal` for regex ops |
| Invalid regex → **warning** (dialects differ) | regex compile |
| Empty basic value only as last alternative | `parse_matcher_value` accepts `Eof` only |
| Bare metric name can't be followed by `or` | `SECONDARY_TOKENS` lacks `OpOr` |
| `{}` without a metric name | `EmptySeriesSelector` |
| ≤1 metric name per group (shorthand or `__name__=`) | `only one metric name allowed` |
| List must be bounded (checked last, only when otherwise error-free) | `validate_selector_list` → `MISSING_FILTER` |

- [ ] **Step 1: Write the failing test**

`apps/frontend/src/lib/ts-filter/lint.test.ts`:

```ts
import { describe, expect, it } from "vitest"
import { filterParser } from "./language"
import { lintFilter } from "./lint"

const lint = (doc: string, multiline = false) =>
  lintFilter(filterParser.parse(doc), doc, { multiline }).map(({ from, to, severity, message }) => ({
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
    it("allows one selector unless multiline", () => {
      expect(lint("a=1\nb=2")).toEqual([
        { text: "b=2", severity: "error", message: "Only one selector is allowed here; join alternatives with 'or'" },
      ])
      expect(lint("a=1\nb=2", true)).toEqual([])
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
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/lint.test.ts`
Expected: FAIL, `Failed to resolve import "./lint"`.

- [ ] **Step 3: Implement `lint.ts`**

```ts
import { quote } from "./strings"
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

  if (!multiline) {
    for (const extra of selectors.slice(1)) {
      out.push(diagnostic(extra, "error", "Only one selector is allowed here; join alternatives with 'or'"))
    }
  }

  const valid = selectors.filter((s) => !reported.has(s))
  for (const selector of valid) {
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
```

- [ ] **Step 4: Run it to make sure it passes**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/lint.test.ts`
Expected: PASS (38 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/frontend/src/lib/ts-filter/lint.ts apps/frontend/src/lib/ts-filter/lint.test.ts
git commit -s -m "feat: lint FILTER selectors against the valkey-timeseries parser rules"
```

---

### Task 4: Completion

**Files:**
- Create: `apps/frontend/src/lib/ts-filter/{complete.ts,complete.test.ts}`

**Interfaces:**
- Consumes: `strings.ts` helpers, `MATCH_OPS`, `metricOf`, `nameOf` (Task 2), and `seriesFilterLanguage`/`filterParser` (Task 1).
- Produces:
  - `type FilterCompletionContext = { kind: "selector"; from; to } | { kind: "labelName"; from; to; metric?: string } | { kind: "labelValue"; from; to; label: string; metric?: string; quote: Quote | null; closeQuote: boolean; inBraces: boolean; regex: boolean }`
  - `analyzeCompletion(tree: Tree, doc: string, pos: number): FilterCompletionContext | null`
  - `interface FilterNameSource { metricNames(): Promise<string[]>; labelNames(metric?: string): Promise<string[]>; labelValues(label: string, metric?: string): Promise<string[]> }`. The PromQL branch's `ValkeyPrometheusClient` satisfies this structurally.
  - `filterCompletionSource(names: FilterNameSource): CompletionSource`

How the context is found: take the word being typed (or the inside of a string), skip whitespace backwards, then look at the token before it. An op means a value. `(` or `,` in a `ValueList` means a value. `{`, `,` in a group, or `or` in braces means a label name. `or` at the top level, the document start, or a newline outside braces means a selector start. An unclosed quote lexes as an error node `⚠["]` just before the word.

- [ ] **Step 1: Write the failing test**

`apps/frontend/src/lib/ts-filter/complete.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest"
import { EditorState } from "@codemirror/state"
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import { seriesFilterLanguage, filterParser } from "./language"
import { analyzeCompletion, filterCompletionSource, type FilterNameSource } from "./complete"

// `|` marks the cursor.
const at = (input: string) => {
  const pos = input.indexOf("|")
  const doc = input.slice(0, pos) + input.slice(pos + 1)
  return { doc, pos }
}

const analyze = (input: string) => {
  const { doc, pos } = at(input)
  return analyzeCompletion(filterParser.parse(doc), doc, pos)
}

describe("analyzeCompletion", () => {
  it.each([
    ["|", { kind: "selector", from: 0, to: 0 }],
    ["tem|", { kind: "selector", from: 0, to: 3 }],
    ["{a=\"b\"} or cp|", { kind: "selector", from: 11, to: 13 }],
    ["a=1\n|", { kind: "selector", from: 4, to: 4 }],
    ["foo{a=\"b\"}\n  ba|", { kind: "selector", from: 13, to: 15 }],
    ["foo|{}", { kind: "selector", from: 0, to: 3 }],
  ])("offers selector starts in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  it.each([
    ["foo{|", { kind: "labelName", from: 4, to: 4, metric: "foo" }],
    ["foo{|}", { kind: "labelName", from: 4, to: 4, metric: "foo" }],
    ["foo{ci|}", { kind: "labelName", from: 4, to: 6, metric: "foo" }],
    ["{a=\"x\", |}", { kind: "labelName", from: 8, to: 8, metric: undefined }],
    ["{__name__=\"cpu\", |}", { kind: "labelName", from: 17, to: 17, metric: "cpu" }],
    ["{a=\"x\" or |}", { kind: "labelName", from: 10, to: 10, metric: undefined }],
    ["{a=\"x\",\n  |}", { kind: "labelName", from: 10, to: 10, metric: undefined }],
  ])("offers label names in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  const value = { kind: "labelValue", quote: null, closeQuote: false, regex: false }

  it.each([
    ["region=|", { ...value, from: 7, to: 7, label: "region", metric: undefined, inBraces: false }],
    ["region!=us-|", { ...value, from: 8, to: 11, label: "region", metric: undefined, inBraces: false }],
    ["region=(a, |", { ...value, from: 11, to: 11, label: "region", metric: undefined, inBraces: false }],
    ["foo{a=|}", { ...value, from: 6, to: 6, label: "a", metric: "foo", inBraces: true }],
    ["foo{a=~|}", { ...value, from: 7, to: 7, label: "a", metric: "foo", inBraces: true, regex: true }],
    ["foo{a=\"x|\"}", { ...value, from: 7, to: 8, label: "a", metric: "foo", inBraces: true, quote: "\"" }],
    ["foo{a=\"|", { ...value, from: 7, to: 7, label: "a", metric: "foo", inBraces: true, quote: "\"", closeQuote: true }],
    ["foo{a='us|", { ...value, from: 7, to: 9, label: "a", metric: "foo", inBraces: true, quote: "'", closeQuote: true }],
    ["{\"my.metric\", a=|}", { ...value, from: 16, to: 16, label: "a", metric: "my.metric", inBraces: true }],
    ["{__name__=|}", { ...value, from: 10, to: 10, label: "__name__", metric: undefined, inBraces: true }],
  ])("offers label values in %j", (input, expected) => {
    expect(analyze(input)).toEqual(expected)
  })

  it.each(["foo{a!|", "{a=\"b\" |}", "\"unclosed|"])("offers nothing in %j", (input) => {
    expect(analyze(input)).toBeNull()
  })
})

describe("filterCompletionSource", () => {
  const names: FilterNameSource = {
    metricNames: vi.fn(async () => ["cpu", "my metric"]),
    labelNames: vi.fn(async () => ["env", "host.name"]),
    labelValues: vi.fn(async () => ["prod", "us east", "a.b", "say \"hi\""]),
  }

  const complete = async (input: string, explicit = false) => {
    const { doc, pos } = at(input)
    const state = EditorState.create({ doc, extensions: seriesFilterLanguage })
    const result = await filterCompletionSource(names)(new CompletionContext(state, pos, explicit))
    return result as CompletionResult | null
  }

  const applied = (result: CompletionResult | null) => result?.options.map((o) => o.apply ?? o.label)

  it("offers metrics and labels at a selector start, quoting names that need it", async () => {
    const result = await complete("c|")
    expect(applied(result)).toEqual(["cpu", "\"my metric\"", "env", "host.name"])
    expect(result?.options.map((o) => o.detail)).toEqual(["metric", "metric", "label", "label"])
  })

  it("waits for a keystroke or Ctrl-Space on an empty line", async () => {
    expect(await complete("a=1\n|")).toBeNull()
    expect(await complete("a=1\n|", true)).not.toBeNull()
  })

  it("asks for the labels of the metric being filtered", async () => {
    await complete("cpu{|}")
    expect(names.labelNames).toHaveBeenLastCalledWith("cpu")
  })

  it("asks for the values of the label being matched", async () => {
    await complete("cpu{env=|}")
    expect(names.labelValues).toHaveBeenLastCalledWith("env", "cpu")
  })

  it("quotes values in braces and escapes them for regex operators", async () => {
    expect(applied(await complete("{env=|}"))).toEqual(["\"prod\"", "\"us east\"", "\"a.b\"", "\"say \\\"hi\\\"\""])
    expect(applied(await complete("{env=~|}"))).toEqual(["\"prod\"", "\"us east\"", "\"a\\\\.b\"", "\"say \\\"hi\\\"\""])
  })

  it("leaves basic-syntax values bare where the lexer allows", async () => {
    expect(applied(await complete("env=|"))).toEqual(["prod", "\"us east\"", "a.b", "\"say \\\"hi\\\"\""])
  })

  it("offers nothing when a lookup fails", async () => {
    const failing: FilterNameSource = { ...names, labelValues: async () => { throw new Error("unknown command") } }
    const state = EditorState.create({ doc: "{env=}", extensions: seriesFilterLanguage })
    expect(await filterCompletionSource(failing)(new CompletionContext(state, 5, false))).toBeNull()
  })

  it("fills an opened quote and closes it when needed", async () => {
    expect(applied(await complete("{env=\"|\"}"))).toEqual(["prod", "us east", "a.b", "say \\\"hi\\\""])
    expect(applied(await complete("{env='|"))).toEqual(["prod'", "us east'", "a.b'", "say \"hi\"'"])
  })
})
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/complete.test.ts`
Expected: FAIL, `Failed to resolve import "./complete"`.

- [ ] **Step 3: Implement `complete.ts`**

```ts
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
```

- [ ] **Step 4: Run it to make sure it passes**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/complete.test.ts`
Expected: PASS (34 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/frontend/src/lib/ts-filter/complete.ts apps/frontend/src/lib/ts-filter/complete.test.ts
git commit -s -m "feat: complete metric, label and value names in FILTER selectors"
```

---

### Task 5: Extension bundle and FILTER argument splitting

**Files:**
- Create: `apps/frontend/src/lib/ts-filter/{extension.ts,extension.test.ts,index.ts}`

**Interfaces:**
- Consumes: `filterCompletionSource`, `FilterNameSource` (Task 4), `lintFilter` (Task 3), `selectorsOf` (Task 2), `seriesFilterLanguage` (Task 1).
- Produces: `interface SeriesFilterConfig { multiline?: boolean; names?: FilterNameSource; lint?: boolean }`, `seriesFilter(config?: SeriesFilterConfig): Extension`, `filterArgs(state: EditorState, multiline?: boolean): string[]`, and the barrel `@/lib/ts-filter`.

- [ ] **Step 1: Write the failing test**

`apps/frontend/src/lib/ts-filter/extension.test.ts`:

```ts
import { describe, expect, it } from "vitest"
import { EditorState } from "@codemirror/state"
import { seriesFilter, filterArgs } from "./extension"

const stateOf = (doc: string, multiline = false) => EditorState.create({ doc, extensions: seriesFilter({ multiline }) })

describe("filterArgs", () => {
  it("sends a single-selector editor's text as one argument", () => {
    expect(filterArgs(stateOf("  foo{a=\"b\"}\n"))).toEqual(["foo{a=\"b\"}"])
    expect(filterArgs(stateOf("   "))).toEqual([])
  })

  it("sends each selector of a multiline editor as its own argument", () => {
    const doc = "\nregion=us-east-1\n\nfoo{a=\"b\",\n  c=\"d\"}\n"
    expect(filterArgs(stateOf(doc, true), true)).toEqual(["region=us-east-1", "foo{a=\"b\",\n  c=\"d\"}"])
  })
})

describe("seriesFilter", () => {
  it("registers completion only when given a name source", () => {
    const sources = (state: EditorState) => state.languageDataAt("autocomplete", 0)
    expect(sources(stateOf(""))).toEqual([])
    const names = { metricNames: async () => [], labelNames: async () => [], labelValues: async () => [] }
    expect(sources(EditorState.create({ extensions: seriesFilter({ names }) }))).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/extension.test.ts`
Expected: FAIL, `Failed to resolve import "./extension"`.

- [ ] **Step 3: Implement `extension.ts` and `index.ts`**

`apps/frontend/src/lib/ts-filter/extension.ts`:

```ts
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { linter } from "@codemirror/lint"
import { filterCompletionSource, type FilterNameSource } from "./complete"
import { seriesFilterLanguage } from "./language"
import { lintFilter } from "./lint"
import { selectorsOf } from "./syntax"
import type { EditorState, Extension } from "@codemirror/state"

export interface SeriesFilterConfig {
  // One selector per line, each its own FILTER argument (ANDed by the server).
  multiline?: boolean
  // Completion draws names from here; without it the editor completes nothing.
  names?: FilterNameSource
  lint?: boolean
}

const treeOf = (state: EditorState) => ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)

// Syntax highlighting, completion and linting for FILTER series selectors, the counterpart of
// codemirror-promql's PromQLExtension. Highlight colors come from the editor's HighlightStyle.
export function seriesFilter({ multiline = false, names, lint = true }: SeriesFilterConfig = {}): Extension {
  const extensions: Extension[] = [seriesFilterLanguage]
  if (names) extensions.push(seriesFilterLanguage.data.of({ autocomplete: filterCompletionSource(names) }))
  if (lint) {
    extensions.push(linter((view) => lintFilter(treeOf(view.state), view.state.doc.toString(), { multiline }), { delay: 300 }))
  }
  return extensions
}

// The FILTER arguments an editor's text stands for: the whole text as one argument, or with
// `multiline` one per selector.
export function filterArgs(state: EditorState, multiline = false): string[] {
  const doc = state.doc.toString()
  if (!multiline) return doc.trim() ? [doc.trim()] : []
  return selectorsOf(treeOf(state)).map((node) => doc.slice(node.from, node.to))
}
```

`apps/frontend/src/lib/ts-filter/index.ts`:

```ts
export { seriesFilter, filterArgs, type SeriesFilterConfig } from "./extension"
export { seriesFilterLanguage, filterParser } from "./language"
export { lintFilter, type FilterLintOptions } from "./lint"
export { analyzeCompletion, filterCompletionSource, type FilterCompletionContext, type FilterNameSource } from "./complete"
```

- [ ] **Step 4: Run the whole module's tests**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter`
Expected: PASS (108 tests across 7 files).

- [ ] **Step 5: Lint the module**

Run: `npx eslint apps/frontend/src/lib/ts-filter`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add apps/frontend/src/lib/ts-filter/extension.ts apps/frontend/src/lib/ts-filter/extension.test.ts apps/frontend/src/lib/ts-filter/index.ts
git commit -s -m "feat: bundle the FILTER language, completion and linter as a CodeMirror extension"
```

---

### Task 6: `SeriesFilterInput` and Cardinality Explorer integration

**Files:**
- Create: `apps/frontend/src/components/series-filter/{series-filter-extensions.ts,series-filter-extensions.test.ts,series-filter-input.tsx}`
- Create: `apps/frontend/src/components/cardinality-explorer/cardinality-query-form.test.tsx`
- Modify: `apps/frontend/src/components/cardinality-explorer/cardinality-query-form.tsx`, `apps/frontend/src/components/cardinality-explorer/CardinalityExplorer.tsx`

**Interfaces:**
- Consumes: `seriesFilter`, `FilterNameSource` from `@/lib/ts-filter` (Task 5); `promqlEditorTheme`, `promqlHighlightStyle`, `ValkeyPrometheusClient` from `../promql-query/promql-codemirror` (constructor `(lookup: (l: PromqlNameLookup) => Promise<string[]>, knownMetricNames: () => string[])`); `requestPromqlNames(dispatch, connectionId, lookup)` from `@/state/valkey-features/promql/promqlRequests`.
- Produces: `filterEditorExtensions(options: FilterEditorOptions): Extension[]` and `<SeriesFilterInput value onChange onSubmit lookupNames? multiline? placeholder? aria-label className? />`. `CardinalityQueryForm` gains a required prop `lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>`.

`series-filter-extensions.ts` and its test were verified on a real `EditorView` in jsdom. The React files below were **not** prototyped, so lean on Steps 6–8.

- [ ] **Step 1: Write the failing editor test**

`apps/frontend/src/components/series-filter/series-filter-extensions.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest"
import { EditorState } from "@codemirror/state"
import { EditorView, runScopeHandlers } from "@codemirror/view"
import { completionStatus, startCompletion } from "@codemirror/autocomplete"
import { filterEditorExtensions } from "./series-filter-extensions"
import type { FilterNameSource } from "@/lib/ts-filter"

const names: FilterNameSource = {
  metricNames: async () => [],
  labelNames: async () => [],
  labelValues: async () => ["prod"],
}

let view: EditorView | undefined
afterEach(() => view?.destroy())

const open = (doc: string, multiline = false) => {
  const submit = vi.fn()
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: doc.indexOf("|") },
      extensions: filterEditorExtensions({ ariaLabel: "Series selector", multiline, names, submit }),
    }),
    parent: document.body,
  })
  view.dispatch({ changes: { from: doc.indexOf("|"), to: doc.indexOf("|") + 1 } })
  return { view, submit }
}

const press = (v: EditorView, key: string, mods: KeyboardEventInit = {}) =>
  runScopeHandlers(v, new KeyboardEvent("keydown", { key, ...mods }), "editor")

describe("filterEditorExtensions", () => {
  it("labels the editable element", () => {
    const { view } = open("|")
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Series selector")
  })

  it("submits on Enter", () => {
    const { view, submit } = open("env=prod|")
    expect(press(view, "Enter")).toBe(true)
    expect(submit).toHaveBeenCalledOnce()
    expect(view.state.doc.toString()).toBe("env=prod")
  })

  it("accepts an open completion on Enter instead of submitting", async () => {
    const { view, submit } = open("{env=|}")
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"))
    // CodeMirror ignores Enter for a moment after the list opens (interactionDelay, 75ms).
    await new Promise((resolve) => setTimeout(resolve, 100))
    press(view, "Enter")
    expect(view.state.doc.toString()).toBe("{env=\"prod\"}")
    expect(submit).not.toHaveBeenCalled()
  })

  it("starts a new line on Enter and submits on Mod-Enter when multiline", () => {
    const { view, submit } = open("env=prod|", true)
    press(view, "Enter")
    expect(view.state.doc.lines).toBe(2)
    expect(submit).not.toHaveBeenCalled()
    press(view, "Enter", /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true })
    expect(submit).toHaveBeenCalledOnce()
  })
})
```

- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/components/series-filter`
Expected: FAIL, `Failed to resolve import "./series-filter-extensions"`.

- [ ] **Step 3: Implement `series-filter-extensions.ts`**

```ts
import { Prec, type Extension } from "@codemirror/state"
import { EditorView, keymap, placeholder as placeholderText } from "@codemirror/view"
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands"
import { bracketMatching, syntaxHighlighting } from "@codemirror/language"
import { lintKeymap } from "@codemirror/lint"
import { promqlEditorTheme, promqlHighlightStyle } from "../promql-query/promql-codemirror"
import { seriesFilter, type FilterNameSource } from "@/lib/ts-filter"

export interface FilterEditorOptions {
  ariaLabel: string
  // One selector per line; Enter then starts a new line and Mod-Enter submits.
  multiline: boolean
  placeholder?: string
  names?: FilterNameSource
  submit: () => void
}

// The editor setup behind SeriesFilterInput, kept apart from React so it can be tested on a
// real EditorView.
export function filterEditorExtensions({ ariaLabel, multiline, placeholder, names, submit }: FilterEditorOptions): Extension[] {
  const run = (): boolean => {
    submit()
    return true
  }
  return [
    promqlEditorTheme,
    history(),
    bracketMatching(),
    closeBrackets(),
    // Ahead of the submit binding, so Enter picks a completion while the list is open.
    autocompletion(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap]),
    placeholder ? placeholderText(placeholder) : [],
    syntaxHighlighting(promqlHighlightStyle),
    seriesFilter({ multiline, names }),
    Prec.highest(
      keymap.of(
        multiline
          ? [{ key: "Mod-Enter", run }]
          : [
            { key: "Enter", run },
            { key: "Shift-Enter", run: insertNewlineAndIndent },
          ],
      ),
    ),
  ]
}
```

- [ ] **Step 4: Run the editor test to make sure it passes**

Run: `npm --workspace apps/frontend exec vitest run src/components/series-filter`
Expected: PASS (4 tests). If "accepts an open completion" submits, `autocompletion()` has been moved after the `Prec.highest` keymap.

- [ ] **Step 5: Implement `series-filter-input.tsx`**

```tsx
import { useMemo, useRef } from "react"
import CodeMirror from "@uiw/react-codemirror"
import { Filter } from "lucide-react"
import { ValkeyPrometheusClient } from "../promql-query/promql-codemirror"
import { filterEditorExtensions } from "./series-filter-extensions"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import { cn } from "@/lib/utils"

interface SeriesFilterInputProps {
  value: string
  onChange: (value: string) => void
  // Runs on Enter, or Mod-Enter when multiline.
  onSubmit: () => void
  // Fetches names for completion; leave it out to only highlight and lint.
  lookupNames?: (lookup: PromqlNameLookup) => Promise<string[]>
  // One selector per line, each its own FILTER argument (split them with filterArgs).
  multiline?: boolean
  placeholder?: string
  "aria-label": string
  className?: string
}

// An editor for FILTER series selectors: highlighting, completion from the server, and the
// server's parse errors shown inline before the query runs.
export function SeriesFilterInput({
  value,
  onChange,
  onSubmit,
  lookupNames,
  multiline = false,
  placeholder,
  "aria-label": ariaLabel,
  className,
}: SeriesFilterInputProps) {
  // The extensions are built once per configuration, so they reach the latest callbacks through refs.
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit
  const lookupRef = useRef(lookupNames)
  lookupRef.current = lookupNames
  const completes = lookupNames !== undefined

  const extensions = useMemo(
    () =>
      filterEditorExtensions({
        ariaLabel,
        multiline,
        placeholder,
        // Caches lookups for the editor's life, as the PromQL editor does.
        names: completes ? new ValkeyPrometheusClient((lookup) => lookupRef.current!(lookup), () => []) : undefined,
        submit: () => submitRef.current(),
      }),
    [ariaLabel, multiline, placeholder, completes],
  )

  return (
    <div
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-md border border-input bg-white px-3 shadow-xs dark:bg-input/30",
        "transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        className,
      )}
    >
      <Filter className="mt-2.5 shrink-0 text-muted-foreground" size={16} />
      <CodeMirror
        aria-label={ariaLabel}
        basicSetup={false}
        className="min-w-0 flex-1 text-sm"
        extensions={extensions}
        onChange={onChange}
        theme="none"
        value={value}
      />
    </div>
  )
}
```

- [ ] **Step 6: Write the failing form test**

`apps/frontend/src/components/cardinality-explorer/cardinality-query-form.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { CardinalityQueryForm } from "./cardinality-query-form"
import { DEFAULT_CARDINALITY_QUERY } from "@common/src/timeseries-cardinality"

// The editor is covered by series-filter-extensions.test.ts; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

describe("CardinalityQueryForm", () => {
  it("runs the query with the trimmed selector from the editor", async () => {
    const onRun = vi.fn()
    render(<CardinalityQueryForm lookupNames={async () => []} onRun={onRun} pending={false} query={DEFAULT_CARDINALITY_QUERY} />)
    const editor = screen.getByRole("textbox", { name: "Series selector" })
    // The selector is the editor (here its textarea stand-in), not a plain input.
    expect(editor.tagName).toBe("TEXTAREA")
    fireEvent.change(editor, { target: { value: "  cpu{env=\"prod\"}  " } })
    await userEvent.setup().click(screen.getByRole("button", { name: "Run" }))
    expect(onRun).toHaveBeenCalledWith({ ...DEFAULT_CARDINALITY_QUERY, match: "cpu{env=\"prod\"}" })
  })
})
```

Run: `npm --workspace apps/frontend exec vitest run src/components/cardinality-explorer`
Expected: FAIL with `expected 'INPUT' to be 'TEXTAREA'`, since the form still renders the plain `<Input>`.

- [ ] **Step 7: Switch the form to `SeriesFilterInput`**

In `cardinality-query-form.tsx`:

1. Imports: change `import { useState, type FormEvent } from "react"` to `import { useRef, useState, type FormEvent } from "react"`. Add `import { SeriesFilterInput } from "../series-filter/series-filter-input"` and `import type { PromqlNameLookup } from "@common/src/timeseries-promql"`. Keep `Input`, since the focus label still uses it.
2. Props: add `lookupNames` to the interface:

```ts
  // Completion lookups for the series selector.
  lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
```

3. Signature and a form ref:

```tsx
export function CardinalityQueryForm({ query, pending, onRun, lookupNames }: CardinalityQueryFormProps) {
  const formRef = useRef<HTMLFormElement>(null)
```

4. Replace the opening `<form ...>` tag and the whole "Series selector" block with:

```tsx
    <form className="flex flex-wrap items-end gap-3" onSubmit={handleSubmit} ref={formRef}>
      <div className="flex min-w-64 flex-1 flex-col gap-1.5">
        <Label>Series selector</Label>
        <SeriesFilterInput
          aria-label="Series selector"
          lookupNames={lookupNames}
          onChange={setMatch}
          onSubmit={() => formRef.current?.requestSubmit()}
          placeholder={"{__name__=\"http_requests_total\", env=\"prod\"}"}
          value={match}
        />
      </div>
```

In `CardinalityExplorer.tsx`:

1. `import { useEffect, useState } from "react"` becomes `import { useCallback, useEffect, useState } from "react"`.
2. Add `import type { PromqlNameLookup } from "@common/src/timeseries-promql"` and `import { requestPromqlNames } from "@/state/valkey-features/promql/promqlRequests"`.
3. After `const run = ...`:

```tsx
  // Completion for the selector editor, answered by TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES.
  const lookupNames = useCallback(
    (lookup: PromqlNameLookup) => requestPromqlNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )
```

4. Render: `<CardinalityQueryForm key={JSON.stringify(query)} lookupNames={lookupNames} onRun={run} pending={pending} query={query} />`

- [ ] **Step 8: Run tests and lint**

Run: `npm --workspace apps/frontend exec vitest run src/components/cardinality-explorer src/components/series-filter`
Expected: PASS (1 + 4 tests).

Run: `npx eslint --fix apps/frontend/src/components/series-filter apps/frontend/src/components/cardinality-explorer && npx eslint apps/frontend/src/components/series-filter apps/frontend/src/components/cardinality-explorer`
Expected: second command prints nothing.

Run: `npx tsc -p apps/frontend/tsconfig.app.json --noEmit`
Expected: no errors in the new or changed files. Pre-existing errors elsewhere are out of scope; note them if present.

- [ ] **Step 9: Commit**

```bash
git add apps/frontend/src/components/series-filter apps/frontend/src/components/cardinality-explorer
git commit -s -m "feat: edit the Cardinality Explorer series selector with the FILTER editor"
```

---

### Task 7: Documentation

**Files:**
- Create: `docs-site/src/content/docs/reference/series-selectors.md`
- Modify: `docs-site/astro.config.mjs`, `docs-site/src/content/docs/features/cardinality-explorer.md`

- [ ] **Step 1: Add the reference page**

`docs-site/src/content/docs/reference/series-selectors.md`:

```markdown
---
title: Series Selectors
description: The FILTER syntax valkey-timeseries accepts, and how the selector editor helps write it.
---

Commands such as `TS.MRANGE`, `TS.QUERYINDEX` and `TS.LABELSTATS` pick series with a `FILTER` list of series selectors. Valkey Admin's selector editor (used by the [Cardinality Explorer](/features/cardinality-explorer/)) understands the same syntax as the valkey-timeseries parser.

## Forms

| Form | Example |
| --- | --- |
| Label matcher (RedisTimeSeries style) | `region=us-east-1`, `region!=(us-east-1,us-west-2)` |
| Metric name | `temperature`, `"my.metric"` |
| Metric name with label matchers | `temperature{city="NYC", sensor!="outdoor"}` |
| Label matchers only | `{city=~"NY.*", sensor_type="temp"}` |

Inside braces, a bare name is shorthand for the metric name: `{"my.metric", env="prod"}`.

## Operators

| Operator | Meaning |
| --- | --- |
| `=` | Equals (or any of a list) |
| `!=` | Not equal (to any of a list) |
| `=~` | Matches a regular expression (quoted) |
| `!~` | Does not match a regular expression (quoted) |

## Values

- Quote with `"…"`, `'…'` or `` `…` ``. Double and single quotes take backslash escapes, and backticks are raw.
- Unquoted values must be a single word (`[_a-zA-Z][_a-zA-Z0-9:.-]*`) or a number. Quote anything else, such as `"10.0.0.1"`, `"5m"` or `"1.2.3"`.
- Lists match any member: `env=(prod,staging)`, `{env=("prod","staging")}`.
- In the label-matcher form, leaving the value off at the end tests presence: `region=` matches series without `region`, and `region!=` matches series that have it.

## Combining

- Commas inside braces **AND** matchers: `{env="prod", region="us"}`.
- `or` (any letter case) **ORs** alternatives within one selector: `{status="500" or status="503"}`, `cpu{} or mem{}`.
- Separate `FILTER` arguments are **ANDed**, as in RedisTimeSeries. In editors that accept several selectors, each line is one argument.
- The redis-cli habit of writing `type=temperature room=study` on one line is flagged. Put each filter on its own line, or AND them in one selector with braces: `{type="temperature", room="study"}`.

## Rules the server enforces

- At least one selector must include a matcher that selects a non-empty value, such as `env="prod"` or a metric name. Filters made only of `!=`, `!~`, or matchers that also match an empty value (`=~".*"`, `=""`) are rejected.
- A bare metric name followed by `or` needs braces: `cpu{} or mem{}`.
- Each brace group may name the metric only once.

## Editor

- **Completion** offers metric names, label names (for the metric being filtered) and label values, fetched from the server. It opens as you type after `{`, `,`, an operator or `(`. Press Ctrl-Space to open it anywhere.
- **Inline errors** underline what the server would reject, with a fix in the tooltip. Regex checks are a best effort, since the server uses Rust's regex dialect.
- **Enter** runs the query (it picks the highlighted completion when the list is open), and **Shift+Enter** inserts a line break.
```

- [ ] **Step 2: Add it to the sidebar**

In `docs-site/astro.config.mjs`, in the `Reference` group, after `{ label: 'Limitations', slug: 'reference/limitations' },` add:

```js
						{ label: 'Series Selectors', slug: 'reference/series-selectors' },
```

(The file indents with tabs. Match the neighbouring lines.)

- [ ] **Step 3: Update the Cardinality Explorer page**

In `docs-site/src/content/docs/features/cardinality-explorer.md`, replace the `Series selector` table row with:

```markdown
| Series selector | A [series selector](/reference/series-selectors/) such as `{__name__="http_requests_total", env="prod"}`. The editor completes metric names, labels and values and underlines anything the server would reject. Empty means every series. |
```

Then replace the line `Press **Run** (or Enter) to apply the fields, and **Reset** to return to the unfiltered view.` with:

```markdown
Press **Run** (or Enter) to apply the fields, and **Reset** to return to the unfiltered view. While the completion list is open, Enter picks the highlighted entry instead.
```

- [ ] **Step 4: Check the top-level docs**

Run: `grep -n -i "cardinality\|series selector\|FILTER" README.md TROUBLESHOOTING.md CONTRIBUTING.md`
Expected: no claims about the selector input that are now wrong. If one exists, update it in this commit.

- [ ] **Step 5: Commit**

```bash
git add docs-site
git commit -s -m "docs: document series selector syntax and the selector editor"
```

---

### Task 8: Final verification

- [ ] **Step 1: Full frontend test suite**

Run: `npm --workspace apps/frontend test`
Expected: all pass, including the new files (grammar 21, strings 8, syntax 4, lint 38, complete 34, extension 3, editor 4, form 1).

- [ ] **Step 2: Lint the whole repo without fixing**

Run: `npx eslint .`
Expected: no new errors in the touched files.

- [ ] **Step 3: Production build**

Run: `npm run build:frontend`
Expected: success. Confirms the `.grammar` / `.grammar.terms` virtual modules resolve in Rollup.

- [ ] **Step 4: Run the app and exercise the editor**

Use the `run` skill (or `npm run dev`) against a Valkey with valkey-timeseries loaded, open **Cardinality Explorer**, and check:
- Typing `{` offers label names, and `env=` offers quoted values. Enter with the list open inserts and does not run.
- `{a!="x"}` shows the "Add a matcher that selects a non-empty value…" error, and `ver=1.2.3` shows "Quote this value".
- Enter with no list open runs the query, and a drill-down still replaces the editor contents.
- Light and dark themes both color strings, labels and `or`.
- Against a server without the module, the editor still highlights and lints, and completion stays silent.
