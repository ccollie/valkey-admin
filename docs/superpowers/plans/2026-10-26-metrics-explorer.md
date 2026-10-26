# Metrics Explorer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port Prometheus's metrics explorer (metric list + labels explorer) into a dialog opened from an inlaid icon on `SeriesFilterInput`, writing the built selector back into the box.

**Architecture:** A one-off `TS.LABELSTATS` request (awaited off the action stream, like `requestPromqlNames`) feeds every count. Pure helpers read and write selectors with the existing `lib/ts-filter` grammar and turn stats into label rows; three React components (metric list, labels explorer, dialog) sit on top. `SeriesFilterInput` gains a `labelStats` prop that shows the icon, remembers the target range (the whole doc, or the cursor's selector lines), and applies the result as a CodeMirror transaction.

**Tech Stack:** React 19, TypeScript, Redux Toolkit + rxjs action stream, CodeMirror 6 (`@uiw/react-codemirror`, lezer filter grammar), Radix dialog, Tailwind, lucide-react, vitest + Testing Library (frontend), `node:test` via tsx (server, common).

**Spec:** `docs/superpowers/specs/2026-10-26-metrics-explorer-design.md`

## Global Constraints

- No new npm dependencies (no `@nexucis/fuzzy`, no virtualization library).
- Icons from `lucide-react` only; the trigger icon is `BookOpen` with `title` and `aria-label` "Open metrics explorer".
- Every `TS.LABELSTATS` request uses `LIMIT 1000` (`CARDINALITY.MAX_TOP_N`).
- Selectors are written in Prometheus style: `metric{label="value", ...}`, `metric` with no matchers, `{...}` with no metric, quoted with `nameLiteral`/`quote` from `apps/frontend/src/lib/ts-filter/strings.ts`.
- Cancel, ✕, Escape or clicking outside never change the box's text.
- Accepting never runs the query; focus returns to the editor.
- Styling: Tailwind tokens and existing `components/ui/*`; must work in dark mode.
- Code attributed to Prometheus (Apache-2.0) gets a one-line source comment at the top of the ported component file.
- Commit messages: no `Co-Authored-By` trailer (user preference).
- Frontend tests: `npm --workspace apps/frontend run test -- <path>`; server: `npm --workspace apps/server run test`; lint: `npm run lint`.

## Review Focus

1. Label names/values needing quotes (spaces, `"`, `\`, `.`, `=`, non-ASCII) must round-trip through write → read unchanged — Task 3.
2. Fast successive matcher changes: an older `TS.LABELSTATS` reply must never replace a newer one — Task 6.
3. An invalid regex typed into "Filter…" with `=~`/`!~` must not throw in the UI; the server's error shows inline and the user can still remove the matcher — Tasks 4 and 6.
4. Multi-line target edge cases: cursor on a trailing empty line, at end of doc, inside a selector spanning lines, on a line with an unparseable fragment — Task 5.
5. Server error, timeout, or a server without `TS.LABELSTATS` while the dialog is open: an error/unsupported message, Back and Cancel still work, box unchanged — Tasks 6 and 8.

---

### Task 1: Server — one-off label stats request

**Files:**
- Modify: `common/src/constants.ts` (the `CARDINALITY` namespace, ~line 85)
- Modify: `apps/server/src/actions/cardinality.ts`
- Modify: `apps/server/src/index.ts` (~line 297, action routing)
- Test: `apps/server/src/__tests__/cardinality.test.ts`

**Interfaces:**
- Produces: `VALKEY.CARDINALITY.labelStatsRequested | labelStatsFulfilled | labelStatsFailed` (strings `"labelStatsRequested"` etc., namespaced by `makeNamespace` like the others).
- Produces: `getLabelStats(client, ws, payload: { connectionId: string; requestId: string; query: CardinalityQuery }): Promise<void>` and the routed handler `labelStatsRequested` (built with `withDeps`, like `cardinalityRequested`).
- Fulfilled payload: `{ connectionId, requestId, stats: CardinalityStats }`. Failed payload: `{ connectionId, requestId, error: string, unsupported: boolean }`.

- [ ] **Step 1: Write the failing tests** in `cardinality.test.ts`, new `describe("getLabelStats")`, reusing `createMockWs`/`createMockClient`/`labelStatsReply`:

```ts
it("replies with the parsed stats and the request id, without TS.CARD", async () => {
  const { mockWs, messages } = createMockWs()
  const client = createMockClient({ "TS.LABELSTATS": labelStatsReply })
  await getLabelStats(client as any, mockWs as any, {
    connectionId: "c1", requestId: "r1",
    query: { match: "{__name__=\"cpu\"}", focusLabel: "host", topN: 1000 },
  })
  assert.deepStrictEqual(client.customCommand.mock.calls.map((c) => c.arguments[0]), [
    ["TS.LABELSTATS", "LABEL", "host", "LIMIT", "1000", "FILTER", "{__name__=\"cpu\"}"],
  ])
  const [reply] = parse(messages)
  assert.strictEqual(reply.type, VALKEY.CARDINALITY.labelStatsFulfilled)
  assert.strictEqual(reply.payload.requestId, "r1")
  assert.strictEqual(reply.payload.stats.totalSeries, 3)
})

it("marks unknown command errors as unsupported", async () => { /* TS.LABELSTATS → Error("unknown command 'TS.LABELSTATS'…"); expect labelStatsFailed, unsupported true, requestId "r1" */ })
it("reports a server error with unsupported false", async () => { /* Error("TSDB: please provide at least one matcher") → labelStatsFailed, unsupported false */ })
it("also signals connectRejected on a ConnectionError", async () => { /* messages: labelStatsFailed then VALKEY.CONNECTION.connectRejected */ })
```

- [ ] **Step 2: Run** `npm --workspace apps/server run test` — Expected: FAIL, `getLabelStats` is not exported.
- [ ] **Step 3: Add the three constants and implement `getLabelStats` + `labelStatsRequested`** in `actions/cardinality.ts`, mirroring `getCardinality`/`cardinalityRequested` (no `TS.CARD`, request id echoed; the missing-client branch sends `labelStatsFailed` with `error: "Invalid connection Id"`). Register `[VALKEY.CARDINALITY.labelStatsRequested]: labelStatsRequested` in `index.ts`. Rebuild common if the server imports from `dist` (`npm run build:common`).
- [ ] **Step 4: Run** `npm --workspace apps/server run test` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: add a one-off TS.LABELSTATS request"`

---

### Task 2: Frontend — `requestLabelStats`

**Files:**
- Modify: `apps/frontend/src/state/valkey-features/cardinality/cardinalitySlice.ts`
- Modify: `apps/frontend/src/state/epics/valkeyEpics.ts` (`getCardinalityEpic`, ~line 613)
- Create: `apps/frontend/src/state/valkey-features/cardinality/cardinalityRequests.ts`
- Test: `apps/frontend/src/state/valkey-features/cardinality/cardinalityRequests.test.ts`

**Interfaces:**
- Consumes: Task 1 action types and payloads.
- Produces: slice actions `labelStatsRequested` (prepare adds `requestId: nanoid()`; reducer leaves state untouched), `labelStatsFulfilled`, `labelStatsFailed` (both no-op reducers).
- Produces: `requestLabelStats(dispatch: AppDispatch, connectionId: string, query: CardinalityQuery): Promise<CardinalityStats>`; rejects with `class LabelStatsError extends Error { unsupported: boolean }`. Timeout 30 s (`LABEL_STATS_TIMEOUT_MS = 30_000`).

- [ ] **Step 1: Write the failing tests.** Dispatch through a real store (or push onto `action$` the way the rxjs middleware does) and answer by dispatching the reply action:

```ts
it("resolves with the stats of the reply carrying its request id", async () => {
  const pending = requestLabelStats(store.dispatch, "c1", query)
  const sent = lastAction(labelStatsRequested)            // helper: last dispatched action of that type
  store.dispatch(labelStatsFulfilled({ connectionId: "c1", requestId: "other", stats: statsA }))
  store.dispatch(labelStatsFulfilled({ connectionId: "c1", requestId: sent.payload.requestId, stats: statsB }))
  await expect(pending).resolves.toEqual(statsB)
})
it("rejects with a LabelStatsError carrying unsupported", async () => { /* labelStatsFailed {unsupported:true} → rejects; err instanceof LabelStatsError; err.unsupported === true */ })
it("does not change the cardinality page's state", () => { /* reducer(state, labelStatsRequested(...)) === state */ })
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/state/valkey-features/cardinality` — Expected: FAIL.
- [ ] **Step 3: Implement** the slice actions; extend `getCardinalityEpic` to also `select(labelStatsRequested)` and forward `{ connectionId, requestId, query }` (merge both streams); write `cardinalityRequests.ts` modelled on `requestPromqlNames`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: await TS.LABELSTATS replies off the action stream"`

---

### Task 3: Selector model — read, write, edit

**Files:**
- Create: `apps/frontend/src/components/metrics-explorer/explorer-selector.ts`
- Test: `apps/frontend/src/components/metrics-explorer/explorer-selector.test.ts`

**Interfaces:**
- Produces:

```ts
export type MatchOp = "=" | "!=" | "=~" | "!~"
export interface ExplorerMatcher { label: string; op: MatchOp; value: string }
export interface ExplorerSelector { metric: string | null; matchers: ExplorerMatcher[] }

export function readSelector(text: string): ExplorerSelector | null
export function formatSelector(selector: ExplorerSelector): string
export function hasPositiveMatcher(selector: ExplorerSelector): boolean   // metric, `=` with non-empty value, or `=~`
export function setLabelMatcher(selector: ExplorerSelector, matcher: ExplorerMatcher): ExplorerSelector // replaces every matcher on matcher.label, appends at the end
export function removeLabelMatchers(selector: ExplorerSelector, label: string): ExplorerSelector
export function removeMatcher(selector: ExplorerSelector, index: number): ExplorerSelector
export function matcherSelects(matcher: ExplorerMatcher, value: string): boolean // regex ops anchored ^(?:…)$; invalid regex → false, never throws
```

`readSelector` parses with `filterParserFor(false)` and returns `null` for: empty/whitespace text, any error node, more than one `Selector`, `Or` anywhere, more than one `MatcherGroup`, a `ValueList` value, a value-less matcher, or no positive matcher. It accepts `SeriesSelector` (optional `MetricName`, optional single group) and a single `BasicMatcher`. A `{"my.metric"}` shorthand (op `null`) and `__name__="x"` both become `metric` when no `MetricName` is present; other `__name__` ops stay matchers. Use `readMatcher`/`nameOf` from `lib/ts-filter/syntax.ts`.

- [ ] **Step 1: Write the failing tests:**

```ts
it.each([
  ["cpu", { metric: "cpu", matchers: [] }],
  ["cpu{host=\"a\", env!=\"dev\"}", { metric: "cpu", matchers: [{ label: "host", op: "=", value: "a" }, { label: "env", op: "!=", value: "dev" }] }],
  ["{__name__=\"cpu\", host=~\"a.*\"}", { metric: "cpu", matchers: [{ label: "host", op: "=~", value: "a.*" }] }],
  ["region=us-east-1", { metric: null, matchers: [{ label: "region", op: "=", value: "us-east-1" }] }],
  ["cpu{\n  host=\"a\"\n}", { metric: "cpu", matchers: [{ label: "host", op: "=", value: "a" }] }],
])("reads %j", (text, expected) => expect(readSelector(text)).toEqual(expected))

it.each(["", "  ", "cpu{", "cpu or mem", "cpu{a=\"1\" or b=\"2\"}", "host=(a,b)", "host=", "{host!=\"a\"}", "cpu\nmem"])(
  "returns null for %j", (text) => expect(readSelector(text)).toBeNull())

it("writes Prometheus style", () => {
  expect(formatSelector({ metric: "cpu", matchers: [] })).toBe("cpu")
  expect(formatSelector({ metric: null, matchers: [{ label: "host", op: "=", value: "a" }] })).toBe("{host=\"a\"}")
  expect(formatSelector({ metric: "cpu", matchers: [{ label: "host", op: "!~", value: "a|b" }] })).toBe("cpu{host!~\"a|b\"}")
})

it.each([
  { metric: "my metric", matchers: [] },
  { metric: "cpu", matchers: [{ label: "odd label", op: "=", value: "say \"hi\" \\ back=slash" }] },
  { metric: "cpu.usage", matchers: [{ label: "région", op: "=~", value: "eu-.*" }] },
] as ExplorerSelector[])("round-trips %j", (sel) => expect(readSelector(formatSelector(sel))).toEqual(sel))

it("replaces all matchers on a label", () => { /* host!="a", host!="b", env="p" + set host="c" → env="p", host="c" */ })
it("matcherSelects never throws on a bad regex", () => expect(matcherSelects({ label: "h", op: "=~", value: "(" }, "x")).toBe(false))
it("anchors regex matchers", () => expect(matcherSelects({ label: "h", op: "=~", value: "a" }, "ab")).toBe(false))
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/metrics-explorer/explorer-selector.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the module as specified above.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: read and write metrics explorer selectors"`

---

### Task 4: Explorer data helpers — fuzzy match and label rows

**Files:**
- Create: `apps/frontend/src/components/metrics-explorer/explorer-data.ts`
- Test: `apps/frontend/src/components/metrics-explorer/explorer-data.test.ts`

**Interfaces:**
- Consumes: Task 3 types, `matcherSelects`.
- Produces:

```ts
export interface LabelStatsRequest { filter: string; label?: string }
export type LabelStatsFetcher = (request: LabelStatsRequest) => Promise<CardinalityStats>

export interface FuzzyMatch { name: string; count: number; indices: number[]; score: number }
export function fuzzyMatch(query: string, text: string): { indices: number[]; score: number } | null
export function filterMetrics(query: string, metrics: CardinalityStat[]): FuzzyMatch[]

export interface LabelRow {
  name: string
  values: CardinalityStat[]   // sorted by count desc, then name
  truncated: boolean          // the value list may be incomplete → count shown as "N+"
  matchers: ExplorerMatcher[] // this label's matchers in the selector
  selected: Set<string>       // values every one of `matchers` selects (empty when no matchers)
}
export type LabelSort = "cardinality" | "alphabetic"
export function groupPairs(pairs: CardinalityStat[]): Map<string, CardinalityStat[]> // split "label=value" at the first "="
export function buildLabelRows(input: {
  selector: ExplorerSelector
  main: CardinalityStats                                // stats for the full selector
  ownValues: Record<string, CardinalityStat[] | null>   // per-label request results (seriesCountByFocusLabelValue); null = no positive matcher left, use main
  expanded: Record<string, CardinalityStat[]>           // full lists fetched by "show more"
  sort: LabelSort
}): LabelRow[]
```

Fuzzy algorithm: case-insensitive, query spaces removed; greedy earliest subsequence match; `score = firstIndex + gaps` where `gaps` counts breaks between consecutive matched indices; lower is better. `filterMetrics("")` returns all, in input order (already count-sorted). Otherwise drop non-matches and sort by score, then count desc.

Label rows: labels from `main.seriesCountByLabelName` minus `__name__`, plus any label that has a matcher but isn't listed. Values source, first hit wins: `expanded[name]`, `ownValues[name]` (when not `null`), else `groupPairs(main.seriesCountByLabelValuePair)`. `truncated` is true when the source list came from `main` pairs and `main.seriesCountByLabelValuePair.length >= 1000`, or the source list has 1000 entries. Sort `cardinality` = values length desc then name; `alphabetic` = name.

- [ ] **Step 1: Write the failing tests:**

```ts
it("matches subsequences and ranks tighter matches first", () => {
  const out = filterMetrics("cpu", [{ name: "c_p_u", count: 9 }, { name: "cpu_usage", count: 1 }, { name: "memory", count: 5 }])
  expect(out.map((m) => m.name)).toEqual(["cpu_usage", "c_p_u"])
  expect(out[0].indices).toEqual([0, 1, 2])
})
it("ignores case and spaces in the query", () => expect(fuzzyMatch("C U", "cpu")).not.toBeNull())
it("splits pairs at the first =", () => expect(groupPairs([{ name: "k=a=b", count: 2 }]).get("k")).toEqual([{ name: "a=b", count: 2 }]))
it("keeps listing a filtered label's other values from its own request", () => {
  const rows = buildLabelRows({ selector: { metric: "http", matchers: [{ label: "env", op: "=", value: "prod" }] },
    main: statsWithPairs(["env=prod", 2140]), ownValues: { env: [{ name: "staging", count: 5900 }, { name: "prod", count: 2140 }, { name: "dev", count: 270 }] },
    expanded: {}, sort: "cardinality" })
  const env = rows.find((r) => r.name === "env")!
  expect(env.values.map((v) => v.name)).toEqual(["staging", "prod", "dev"])
  expect([...env.selected]).toEqual(["prod"])
})
it("falls back to the main pairs when the label's own request had no positive matcher", () => { /* ownValues: { host: null } → values from main pairs */ })
it("marks lists cut at 1000 as truncated", () => { /* main pairs length 1000 → truncated true */ })
it("leaves __name__ out and sorts alphabetically on request", () => { /* … */ })
it("selected stays empty for an invalid regex matcher", () => { /* matchers [{ op: "=~", value: "(" }] → selected.size 0 */ })
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/metrics-explorer/explorer-data.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the module.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: fuzzy metric search and label rows for the metrics explorer"`

---

### Task 5: Editor target — what the explorer reads and replaces

**Files:**
- Create: `apps/frontend/src/components/series-filter/explorer-target.ts`
- Test: `apps/frontend/src/components/series-filter/explorer-target.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ExplorerTarget { from: number; to: number; text: string }
export function explorerTarget(doc: string, cursor: number, multiline: boolean): ExplorerTarget
export function applyExplorerResult(view: EditorView, target: ExplorerTarget, text: string): void
```

`explorerTarget`: single line → `{ from: 0, to: doc.length, text: doc }`. Multi-line → the `Selector` node (from `selectorsOf(filterParserFor(true).parse(doc))`) with `from <= cursor <= to` and no error node inside it (walk its subtree for `type.isError`, as `errorsOf` in `lib/ts-filter/syntax.ts` does for the whole tree), widened to the start of its first line and the end of its last line; otherwise the cursor's line. Error-recovered selectors are skipped so a broken `foo{` can never pull neighbouring lines into the target. Use `Text.of(doc.split("\n"))` (`@codemirror/state`) for `lineAt`.
`applyExplorerResult`: one `view.dispatch` with `changes: { from, to, insert: text }`, `selection: { anchor: from + text.length }`, `userEvent: "input.explorer"`, `scrollIntoView: true`; then `view.focus()`.

- [ ] **Step 1: Write the failing tests:**

```ts
const doc = "cpu{env=\"a\"}\nmem{\n  host=\"b\"\n}\n\nregion=x"
it("takes the whole doc when single line", () => expect(explorerTarget("cpu", 1, false)).toEqual({ from: 0, to: 3, text: "cpu" }))
it("takes the cursor's line", () => expect(explorerTarget(doc, 2, true).text).toBe("cpu{env=\"a\"}"))
it("takes every line of a selector spanning lines", () => expect(explorerTarget(doc, doc.indexOf("host"), true).text).toBe("mem{\n  host=\"b\"\n}"))
it("takes an empty line as an empty target", () => { const pos = doc.indexOf("\n\n") + 1; expect(explorerTarget(doc, pos, true)).toEqual({ from: pos, to: pos, text: "" }) })
it("takes the last line at end of doc", () => expect(explorerTarget(doc, doc.length, true).text).toBe("region=x"))
it("takes a trailing empty line", () => { const d = "cpu\n"; expect(explorerTarget(d, 4, true)).toEqual({ from: 4, to: 4, text: "" }) })
it("takes an unparseable line as it is", () => expect(explorerTarget("cpu\nfoo{\nmem", 5, true).text).toBe("foo{"))

it("applyExplorerResult replaces only the target and is undoable", () => {
  const view = new EditorView({ state: EditorState.create({ doc, extensions: [history()] }) })
  applyExplorerResult(view, explorerTarget(doc, 2, true), "cpu{env=\"b\"}")
  expect(view.state.doc.toString()).toBe(doc.replace("env=\"a\"", "env=\"b\""))
  undo(view)
  expect(view.state.doc.toString()).toBe(doc)
})
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/series-filter/explorer-target.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** both functions.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: find and replace the series filter's explorer target"`

---

### Task 6: Labels explorer step

**Files:**
- Create: `apps/frontend/src/components/metrics-explorer/use-labels-explorer-data.ts`
- Create: `apps/frontend/src/components/metrics-explorer/labels-explorer.tsx`
- Test: `apps/frontend/src/components/metrics-explorer/labels-explorer.test.tsx`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:

```ts
export function useLabelsExplorerData(selector: ExplorerSelector, labelStats: LabelStatsFetcher, sort: LabelSort): {
  status: "loading" | "ready" | "error"
  refreshing: boolean          // true while a newer request is in flight and older data is shown (dimmed)
  totalSeries: number | null
  rows: LabelRow[]
  error: { message: string; unsupported: boolean } | null
  expand: (label: string) => void   // fetches { filter, label } once, stores into `expanded`
}

interface LabelsExplorerProps {
  selector: ExplorerSelector
  labelStats: LabelStatsFetcher
  onChange: (selector: ExplorerSelector) => void
  onBack: () => void
  onUse: (selector: ExplorerSelector) => void
}
export function LabelsExplorer(props: LabelsExplorerProps): JSX.Element
```

Hook: on each selector change, fire `labelStats({ filter: formatSelector(selector) })` plus, for each label with matchers, `labelStats({ filter: formatSelector(removeLabelMatchers(selector, label)), label })` when that selector still `hasPositiveMatcher` (else `ownValues[label] = null`); combine with `Promise.all`. Drop a reply whose generation counter is older than the latest. Reset `expanded` when the selector changes. A `LabelStatsError` (or any error) sets `status: "error"` with `unsupported` from the error.

Component (follow Prometheus `LabelsExplorer.tsx` layout, Tailwind/`ui/*` instead of Mantine):
- Selector line (`formatSelector`, mono, PromQL highlight classes if convenient), "Use selector" (primary, disabled unless `hasPositiveMatcher`), Copy (`copyToClipboard(text, "selector")`).
- Filters: one removable pill per matcher (`removeMatcher`; removing the last when `metric === null` calls `onBack()`), else "No label filters".
- Results: "N series" (`toLocaleString`), "loading…" while first loading.
- "Back to all metrics" button; sort toggle "By cardinality" / "Alphabetic" (use `ui/button-group` or `ui/tab-group`).
- Table rows: label name; its pills or "Filter…" → inline editor (`ui/select` with `=`, `!=`, `=~`, `!~`; an `Input` with a `<datalist>` of the row's values; Apply; Cancel ✕); right cell "N values" / "N+ values", top 5 values as buttons `"value" (count series)` with selected values highlighted, then "Show N more values…" (calls `expand` and shows the full list) / "Hide full values".
- Clicking a value → `onChange(setLabelMatcher(selector, { label, op: "=", value }))`.
- First load: 10 `Skeleton` rows. While `refreshing`: table at `opacity-50`. Error: `Alert` destructive with the message; unsupported: "The metrics explorer needs TS.LABELSTATS from the valkey-timeseries module." Pills and Back stay usable in the error state.
- Only negative matchers and no metric (can happen after edits): replace the table with "Add a filter that selects a value, or pick a metric" and do not fetch.

- [ ] **Step 1: Write the failing tests** (fake `labelStats` with `vi.fn` returning canned `CardinalityStats`; `userEvent`):

```ts
it("shows the series count and labels without __name__")
it("adds label=\"value\" when a value is clicked", /* expect onChange toHaveBeenCalledWith({ metric: "http", matchers: [{ label: "env", op: "=", value: "prod" }] }) */)
it("still lists other values of a filtered label, from its own request", /* labelStats called with { filter: "http", label: "env" } for selector http{env="prod"}; "staging" visible */)
it("applies an operator from the Filter… editor", /* choose != and type dev → onChange with op "!=" */)
it("removes a matcher from its pill")
it("calls onUse with the selector")
it("ignores a stale reply", /* first call resolves after the second → rendered count is the second's */)
it("shows the unsupported message and keeps Back working", /* labelStats rejects LabelStatsError(unsupported) */)
it("keeps the pills usable after a server error from a bad regex", /* reject Error("invalid regex") → alert visible, pill remove calls onChange */)
it("disables Use selector and skips fetching with only negative matchers")
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/metrics-explorer/labels-explorer.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** the hook and the component.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: labels explorer step for the metrics explorer"`

---

### Task 7: Metric list step

**Files:**
- Create: `apps/frontend/src/components/metrics-explorer/metric-list.tsx`
- Test: `apps/frontend/src/components/metrics-explorer/metric-list.test.tsx`

**Interfaces:**
- Consumes: Task 4 (`filterMetrics`, `LabelStatsFetcher`).
- Produces:

```ts
interface MetricListProps {
  labelStats: LabelStatsFetcher
  onExplore: (metric: string) => void
  onUse: (metric: string) => void
}
export function MetricList(props: MetricListProps): JSX.Element
```

Fetch `labelStats({ filter: "" })` once on mount. Autofocused input "Filter metric names…", debounced 250 ms. Table columns Metric / Series. Row click (and a `ZoomIn` icon button titled "Explore metric") → `onExplore`; `CodeXml`/`CornerDownLeft` icon "Use metric" → `onUse`; `Copy` icon → `copyToClipboard(name, "metric name")`. Matched characters rendered bold/primary from `indices`. Render 100 rows, then a "Show more" button adding 100. When the reply has 1000 metrics: "Showing the 1,000 metrics with the most series". Empty result: "No metrics match". Loading: skeleton rows. Errors as in Task 6 (same unsupported copy).

- [ ] **Step 1: Write the failing tests:**

```ts
it("lists metrics with series counts, most series first")
it("filters fuzzily after typing", /* vi.useFakeTimers or findBy… after 250ms; "cpu" keeps cpu_usage, drops memory */)
it("calls onExplore on row click and onUse from the row action")
it("pages by 100 with Show more")
it("notes when the list is cut at 1000")
it("shows the unsupported message")
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/metrics-explorer/metric-list.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** the component.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: metric list step for the metrics explorer"`

---

### Task 8: The dialog

**Files:**
- Create: `apps/frontend/src/components/metrics-explorer/metrics-explorer-dialog.tsx`
- Test: `apps/frontend/src/components/metrics-explorer/metrics-explorer-dialog.test.tsx`

**Interfaces:**
- Consumes: Tasks 3, 6, 7.
- Produces:

```ts
interface MetricsExplorerDialogProps {
  open: boolean
  initialText: string              // the target's text when opened
  labelStats: LabelStatsFetcher
  onAccept: (text: string) => void // formatted selector; the caller closes
  onClose: () => void
}
export function MetricsExplorerDialog(props: MetricsExplorerDialogProps): JSX.Element
```

State: `selector: ExplorerSelector | null`, initialised from `readSelector(initialText)` each time `open` turns true (remount via `key` from the caller is fine). `null` → `MetricList`; else `LabelsExplorer`. `onExplore(metric)` → `{ metric, matchers: [] }`. Back → `null`. `onUse`/`onUse(metric)` → `onAccept(formatSelector(...))`. Reuse `ui/chart-modal.tsx` (`title` "Metrics explorer" on the list, the metric name or "Labels" on the label step); body wrapper `max-h-[70vh] overflow-y-auto`. If `ChartModal`'s `mt-8` body spacing looks wrong, add an optional `bodyClassName` prop rather than forking it.

- [ ] **Step 1: Write the failing tests:**

```ts
it("opens on the metric list for empty text")
it("opens on the label step with pills for cpu{host=\"a\"}")
it("opens on the metric list for text it cannot represent", /* "cpu or mem" */)
it("goes metric → labels → back to metrics")
it("accepts the formatted selector", /* click value then Use selector → onAccept("cpu{host=\"a\"}") */)
it("closes without accepting on Escape", /* onClose called, onAccept not */)
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/metrics-explorer/metrics-explorer-dialog.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** the dialog (Prometheus attribution comment here and in `labels-explorer.tsx`/`metric-list.tsx`).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat: metrics explorer dialog"`

---

### Task 9: `SeriesFilterInput` prop, wiring, docs

**Files:**
- Modify: `apps/frontend/src/components/series-filter/series-filter-input.tsx`
- Modify: `apps/frontend/src/components/mrange-view/MrangeView.tsx`, `mrange-query-row.tsx` (and whatever passes `lookupNames` between them, e.g. `MrangeQueryFields`' parent)
- Modify: `apps/frontend/src/components/cardinality-explorer/CardinalityExplorer.tsx`, `cardinality-query-form.tsx`
- Modify: `docs-site/src/content/docs/features/mrange.md`, `docs-site/src/content/docs/features/cardinality-explorer.md`, `docs-site/src/content/docs/reference/series-selectors.md` (only if it describes editing selectors)
- Test: `apps/frontend/src/components/series-filter/series-filter-input.test.tsx` (create), `mrange-query-row.test.tsx`, `cardinality-query-form.test.tsx`

**Interfaces:**
- Consumes: Tasks 2, 4, 5, 8.
- Produces: `SeriesFilterInputProps.labelStats?: LabelStatsFetcher` — documented in a comment as "Fetches TS.LABELSTATS for a selector; passing it shows the metrics explorer icon."

In `SeriesFilterInput`: keep the view from `onCreateEditor`. On icon click compute `target = explorerTarget(doc, cursor, multiline)` from the view's state (fallback without a view: `explorerTarget(value, value.length, multiline)`), store it, open the dialog with `initialText={target.text}`. On accept: with a view, `applyExplorerResult(view, target, text)`; without one, `onChange(value.slice(0, target.from) + text + value.slice(target.to))`. Close in both paths. The icon is a `Button variant="ghost"` (or a plain `button`) at the right, `self-start mt-1.5`, `size={16}`, `text-muted-foreground hover:text-foreground`.

Pages build the fetcher next to `lookupNames`:

```ts
const labelStats = useCallback<LabelStatsFetcher>(
  ({ filter, label }) => requestLabelStats(dispatch, connectionId, { match: filter, focusLabel: label ?? "", topN: CARDINALITY.MAX_TOP_N }),
  [dispatch, connectionId],
)
```

and pass it down to both `SeriesFilterInput`s alongside `lookupNames`.

- [ ] **Step 1: Write the failing tests** (CodeMirror mocked to a textarea, as in `cardinality-query-form.test.tsx`; `MetricsExplorerDialog` may be mocked to a stub with an "Accept" button calling `onAccept("cpu{host=\"a\"}")`):

```ts
it("shows no explorer icon without labelStats")
it("shows the icon with labelStats and opens the explorer on the box's text", /* stub receives initialText "mem" */)
it("replaces the whole value on accept (single line)", /* onChange("cpu{host=\"a\"}") */)
it("replaces only the target line on accept (multi-line, no view → last line)", /* value "a=1\nmem" → onChange("a=1\ncpu{host=\"a\"}") */)
it("leaves the value alone on cancel", /* onChange not called */)
// mrange-query-row.test.tsx / cardinality-query-form.test.tsx:
it("passes labelStats to the filter editor", /* the "Open metrics explorer" button is present */)
```

- [ ] **Step 2: Run** `npm --workspace apps/frontend run test -- src/components/series-filter src/components/mrange-view src/components/cardinality-explorer` — Expected: FAIL.
- [ ] **Step 3: Implement** the prop and the wiring; update the docs with a short "Metrics explorer" subsection on each feature page (how to open it, the two steps, that accepting replaces the box's text — or the cursor's selector in the MRANGE filter — and that it needs `TS.LABELSTATS`).
- [ ] **Step 4: Run** `npm --workspace apps/frontend run test` and `npm --workspace apps/server run test` and `npm run lint` — Expected: all PASS, no lint errors.
- [ ] **Step 5: Manual check** with the `run` skill: open the MRANGE view and the Cardinality Explorer against a server with valkey-timeseries, build `metric{label="value"}` from the icon, accept, confirm the box (and only the cursor's line in MRANGE), Ctrl/Cmd-Z undoes it, and dark mode looks right.
- [ ] **Step 6: Commit** — `git commit -m "feat: open the metrics explorer from the series filter box"`
