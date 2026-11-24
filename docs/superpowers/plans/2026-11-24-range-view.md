# RANGE View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a RANGE page, opened from the TimeSeries dashboard. Each query charts one Valkey key with `TS.RANGE`, and every query's samples share one chart.

**Architecture:** A separate page built like the MRANGE view. It has its own pure command module in `common`, a server action, a Redux slice and its components. It reuses MRANGE's range, bucket and condition helpers and the shared chart. Field and chart-panel components move out of `mrange-view/` so both pages use them, without changing MRANGE's behaviour.

**Tech Stack:** TypeScript, React 19, Redux Toolkit + redux-observable, Vitest + Testing Library (frontend), `node:test` via tsx (common, server), valkey-glide.

**Spec:** `docs/superpowers/specs/2026-11-24-range-view-design.md`. Read it before any task; it holds the field rules, messages and layout.

## Global Constraints

- The only behaviour changes to the MRANGE view are `increase`/`irate` in the aggregator list. Every existing MRANGE test passes, with only import paths changed.
- `RANGE.MAX_SAMPLES_PER_QUERY = 100_000`, `RANGE.KEY_SUGGESTIONS = 50`, `RANGE.KEY_SCAN_LIMIT = 20_000` (total across primaries).
- The key is sent verbatim (never trimmed). Validation rejects only an empty or whitespace-only key.
- Each series' labels are `{ key: <key> }`; `legendName` = its name; name = `legend.trim() || "<ref>: <key>"`.
- Commits omit any `Co-Authored-By` trailer (user preference).
- Building common is required before server tests see changes: `npm run build:common`.
- Commands:
  - common tests: `cd common && npx tsx --test src/__tests__/<file>.test.ts`
  - server tests: `cd apps/server && npx tsx --test src/__tests__/<file>.test.ts`
  - frontend tests: `cd apps/frontend && npx vitest run <path>`
  - frontend types: `cd apps/frontend && npx tsc -b`
  - lint: `npx eslint <paths>`

## Review Focus

1. **Keys with spaces, quotes or glob characters** (`my key`, `a*b`): TS.RANGE gets the key as typed, and Copy as command quotes it so it still works in Send Command. → Task 2 test `keeps a key with spaces verbatim`, Task 7 test `copies a quoted command for a key with a space`.
2. **A reply that arrives after the query was removed or re-run**: it is dropped and doesn't crash. → Task 4 tests `drops a reply for a removed query` and `keeps only the latest requestId`.
3. **A key that exists but holds zero samples in the window**: the chart says "No samples between …", not "No key returned samples". → Task 6 test `includes a fulfilled zero-sample run as an empty series`.
4. **RESP3 numeric values and `NaN`/`inf` strings**: they become numbers or `null`, never `NaN` in JSON. → Task 2 test `parses RESP2 strings, RESP3 numbers, nan and inf`.
5. **Key completion over a cluster**: the 20,000 scan limit is shared across primaries, so a large cluster can't scan 20,000 × N keys. → Task 3 test `stops scanning a cluster after KEY_SCAN_LIMIT keys in total`.

---

### Task 1: Shared MRANGE helpers and the new aggregators

**Files:**
- Modify: `common/src/timeseries-mrange.ts`
- Test: `common/src/__tests__/timeseries-mrange.test.ts`

**Interfaces:**
- Produces (all exported from `timeseries-mrange.ts`):
  - `MRANGE.AGGREGATORS` now includes `"increase"` and `"irate"`. Put them after `"rate"`.
  - `MRANGE_REDUCERS` excludes `rate`, `increase` and `irate`.
  - `toSample(row: unknown): MrangeSample | null` is now exported.
  - These field validators, each returning an error message or `null`, with MRANGE's current messages, and `validateMrangeCommand` rewritten to use them:
    - `validateBucket(bucket: string)`
    - `validateCondition(aggregator: MrangeAggregator, condition: MrangeCondition | null)` (the existing `conditionError`, renamed and exported)
    - `validateValueRange(range: { min: string; max: string } | null)`
    - `validateCount(count: string)`
    - `validateAlign(align: string, hasAggregation: boolean, range: MrangeRange)`

- [ ] **Step 1: Write failing tests.**
  - `"lists increase and irate as aggregators but not reducers"`: asserts that `MRANGE.AGGREGATORS` includes both and `MRANGE_REDUCERS` includes neither.
  - `"exports the field validators"`:
    - `validateBucket("0")` returns `"Enter a bucket such as 1m, 30s, or 60000"`.
    - `validateCount("-1")` returns `"Enter a whole number above 0"`.
    - `validateAlign("start", true, { kind: "all" })` matches `/All data/`.
    - `validateAlign("start", false, { kind: "all" })` returns `null`.
    - `validateValueRange({ min: "5", max: "1" })` returns `"Enter numbers with min ≤ max"`.
- [ ] **Step 2: Run** `cd common && npx tsx --test src/__tests__/timeseries-mrange.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the Interfaces above. `validateMrangeCommand` keeps returning identical results.
- [ ] **Step 4: Run the same command.** Expected: all pass, including the existing MRANGE tests.
- [ ] **Step 5: Commit** `feat(timeseries): add increase and irate aggregators and share MRANGE field validators`.

### Task 2: `timeseries-range.ts`

**Files:**
- Create: `common/src/timeseries-range.ts`
- Modify: `common/src/constants.ts` (add `RANGE: makeNamespace("range", { queryRequested, queryFulfilled, queryFailed, keysRequested, keysFulfilled, keysFailed })` after `MRANGE`)
- Modify: `common/src/index.ts` (export the module)
- Test: `common/src/__tests__/timeseries-range.test.ts`

**Interfaces:**
- Consumes: Task 1's validators, `toSample`, `parseBucket`, `aggregatorToken`, `MrangeAggregation`, `MrangeBucketTimestamp`, `MrangeRange`, `MrangeWindow`, `MrangeSample`.
- Produces:
  - `RANGE = { MAX_SAMPLES_PER_QUERY: 100_000, KEY_SUGGESTIONS: 50, KEY_SCAN_LIMIT: 20_000, MAX_FILTER_BY_TS: 128 } as const`
  - `interface RangeAdvanced { filterByValue: { min: string; max: string } | null; filterByTs: string; count: string; latest: boolean; align: string; bucketTimestamp: "" | MrangeBucketTimestamp }`
  - `DEFAULT_RANGE_ADVANCED: RangeAdvanced`: all empty, false or null.
  - `interface RangeCommand { key: string; aggregation: MrangeAggregation | null; empty: boolean; advanced: RangeAdvanced }`
  - `type RangeField = "key" | "bucket" | "aggregationCondition" | "filterByValue" | "filterByTs" | "count" | "align"`; `type RangeErrors = Partial<Record<RangeField, string>>`
  - `splitTimestamps(text: string): string[]`: splits on commas and whitespace and drops empty items.
  - `validateRangeCommand(command: RangeCommand, range: MrangeRange): RangeErrors`
  - `buildRangeArgs(command: RangeCommand, window: MrangeWindow, { cap }: { cap?: boolean } = {}): string[]`. `cap` defaults to `true`.
  - `parseRangeReply(reply: unknown): MrangeSample[]`

- [ ] **Step 1: Write failing tests.** These use `const cmd = (c: Partial<RangeCommand> = {}) => ({ key: "cpu:1", aggregation: null, empty: false, advanced: DEFAULT_RANGE_ADVANCED, ...c })` and `WINDOW = { from: "1000", to: "2000" }`.
  - `"builds the minimal command with the sample cap"`: returns `["TS.RANGE","cpu:1","1000","2000","COUNT","100001"]`.
  - `"keeps a key with spaces verbatim"`: `key: " my key "` lands at index 1 unchanged.
  - `"sends the user's COUNT when below the cap and the cap otherwise"`: `count: "10"` gives `COUNT 10`; `count: "500000"` gives `COUNT 100001`.
  - `"omits the cap when cap is false"`: no `COUNT` without a user count; `COUNT 10` with one.
  - `"orders every option as documented"`: latest, filterByTs `"1, 2 3"`, filterByValue 0..10, count 5, align start, `countif>5` with bucket `1m`, bucketTimestamp mid and empty all set. Expected: `["TS.RANGE","cpu:1","1000","2000","LATEST","FILTER_BY_TS","1","2","3","FILTER_BY_VALUE","0","10","COUNT","5","ALIGN","start","AGGREGATION","countif>5","60000","BUCKETTIMESTAMP","mid","EMPTY"]`.
  - `"drops ALIGN, BUCKETTIMESTAMP and EMPTY without aggregation"`.
  - `"requires a non-blank key"`: `""` and `"  "` give `{ key: "Enter a key" }`.
  - `"limits FILTER_BY_TS to 128 integers"`: `"1,x"` and 129 items each give `filterByTs: "Enter up to 128 timestamps in ms"`.
  - `"shares MRANGE's bucket, condition, value, count and align rules"`: one representative case each.
  - `"accepts a fully valid command"`: returns `{}`.
  - `"parses RESP2 strings, RESP3 numbers, nan and inf"`: `[[1,"1.5"],[2,3],[3,"nan"],[4,"inf"],["x",1],[5]]` gives `[[1,1.5],[2,3],[3,null],[4,null]]`.
  - `"returns no samples for a non-array reply"`: `null` and `{}` give `[]`.
- [ ] **Step 2: Run** `cd common && npx tsx --test src/__tests__/timeseries-range.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement.**
  - **`parseRangeReply`** is `Array.isArray(reply) ? reply.map(toSample).filter(nonNull) : []`.
  - **`buildRangeArgs` COUNT:** with `cap`, send `min(userCount || Infinity, MAX + 1)`; without it, send the user's count or nothing.
  - **Other rules:** throw on an invalid bucket, as `buildMrangeArgs` does.
- [ ] **Step 4: Run the same command.** Expected: PASS. Then run `npm run build:common`. Expected: exit 0.
- [ ] **Step 5: Commit** `feat(timeseries): add TS.RANGE command building, validation and reply parsing`.

### Task 3: Server action

**Files:**
- Modify: `apps/server/src/valkey-client-commands.ts`. `BuildScanCommandArgsOptions` gets an optional `type?: string`; when it is set, `TYPE <type>` goes after `COUNT`.
- Modify: `apps/server/src/keys-browser.ts`. Export `scanCluster` and `scanStandalone` only if the action reuses them; otherwise leave the file alone.
- Create: `apps/server/src/actions/range.ts`
- Modify: `apps/server/src/index.ts`. Register `[VALKEY.RANGE.queryRequested]: rangeQueryRequested` and `[VALKEY.RANGE.keysRequested]: rangeKeysRequested` beside MRANGE.
- Test: `apps/server/src/__tests__/range.test.ts`; `apps/server/src/__tests__/utils.test.ts` (or wherever `buildScanCommandArgs` is tested; add a case there)

**Interfaces:**
- Consumes: `buildRangeArgs`, `parseRangeReply`, `RANGE`, `VALKEY.RANGE`, `TIMESERIES.TYPE` (`"TSDB-TYPE"`), `toScanPattern` from `valkey-common`; `classifyError`, `errorMessage`, `reportConnectionError` from `./timeseries-errors`; `safeSend`, `withDeps`, `Deps` from `./utils`.
- Produces:
  - `runRangeQuery(client, ws, { connectionId, queryId, requestId, command: RangeCommand, window: MrangeWindow }): Promise<void>`
    - Success sends `queryFulfilled { connectionId, queryId, requestId, samples, truncated, elapsedMs }`.
    - Failure sends `queryFailed { connectionId, queryId, requestId, error, unsupported, missingCommand }`.
  - `findRangeKeys(client, ws, { connectionId, requestId, prefix }): Promise<void>`
    - Success sends `keysFulfilled { connectionId, requestId, keys: string[] }`, sorted and unique.
    - Failure sends `keysFailed { connectionId, requestId, error }`.
  - `rangeQueryRequested` and `rangeKeysRequested` are `withDeps` handlers. An unknown connection sends the failure with `"Invalid connection Id"`.

- [ ] **Step 1: Write failing tests.** They reuse `mrange.test.ts`'s mock ws/client shapes.
  - `"runs TS.RANGE on the key and sends the samples"`: the first `customCommand` arguments equal `buildRangeArgs(command, window)`; the payload has `samples: [[T,1]]`, `truncated: false` and a numeric `elapsedMs`.
  - `"keeps MAX samples and marks truncated when the reply has MAX+1"`.
  - `"reports a timeout as a query error"`: a `TimeoutError` gives error `"The query timed out: shorten the range or aggregate"`, `unsupported: false`.
  - `"reports a command error"`: `new Error("TSDB: the key does not exist")` gives that error and `unsupported: false`.
  - `"also rejects the connection on a ConnectionError"`: one of the messages is `VALKEY.CONNECTION.connectRejected`.
  - `"fails an unknown connection"`: the handler sends `"Invalid connection Id"`.
  - `"scans standalone keys of type TSDB-TYPE with the Key Browser pattern"`: the SCAN args are `["SCAN","0","MATCH","*up*","COUNT","1000","TYPE","TSDB-TYPE"]`; the cursor loop stops once 50 keys are found; the reply is sorted.
  - `"stops scanning a cluster after KEY_SCAN_LIMIT keys in total"`: a mock with 3 primaries that never finish leads to at most `KEY_SCAN_LIMIT / 1000` SCAN calls in total.
  - `buildScanCommandArgs` with and without `type`.
- [ ] **Step 2: Run** `cd apps/server && npx tsx --test src/__tests__/range.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`runRangeQuery`** uses `client.customCommand(args)` (not `runIndexCommand`) and mirrors `runMrangeQuery`'s try/catch.
  - **Cluster scan:**
    1. `SCAN 0` with `{ route: "allPrimaries" }`.
    2. Continue each node with `routeByAddress`, as `scanCluster` does.
    3. Keep one shared `examined` counter, incremented by COUNT for every SCAN call, and stop when `examined >= KEY_SCAN_LIMIT` or there are 50 keys.
  - **Standalone scan:** the same loop with one cursor.
- [ ] **Step 4: Run** the range test and the full server suite: `cd apps/server && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): add the RANGE server action and time-series key completion`.

### Task 4: Slice, requests and epic

**Files:**
- Create: `apps/frontend/src/state/valkey-features/range/rangeSlice.ts`
- Create: `apps/frontend/src/state/valkey-features/range/rangeRequests.ts`
- Modify: `apps/frontend/src/store.ts` (`[VALKEY.RANGE.name]: rangeReducer`)
- Modify: `apps/frontend/src/state/epics/valkeyEpics.ts`, `rootEpic.ts` (`getRangeEpic`)
- Test: `apps/frontend/src/state/valkey-features/range/rangeSlice.test.ts`, `apps/frontend/src/state/epics/valkeyEpics.range.test.ts` (modelled on `valkeyEpics.mrange.test.ts`)

**Interfaces:**
- Consumes: `refFor`, `DEFAULT_MRANGE_RANGE` from `mrangeSlice`; Task 2 types; `DEFAULT_LEGEND_SETTINGS`.
- Produces:
  - Types, as in the spec's Query model: `RangeQuery`, `RangeRun`, `RangeEntry`, `RangeQueryChanges = Partial<Omit<RangeQuery,"id"|"ref">>`.
  - `newRangeQuery(id, ref): RangeQuery`
  - `rangeCommandKey(q): string` = `JSON.stringify([q.key, q.aggregation, q.empty, q.advanced])`
  - `toRangeCommand(q): RangeCommand`
  - `selectRangeEntry(connectionId)`
  - Actions with MRANGE's names and payloads: `pageOpened`, `queryAdded`, `queryDuplicated`, `queryRemoved`, `queryChanged`, `rangeChanged`, `legendChanged`, `queryRequested` (prepare adds `requestId` and `requestedAt`; payload `{ connectionId, queryId, command, window: ResolvedRange, commandKey }`), `queryFulfilled { queryId, requestId, samples, truncated, elapsedMs }`, `queryFailed`.
  - Key-completion actions with no state: `keysRequested` (prepare adds `requestId`; payload `{ connectionId, prefix }`), `keysFulfilled`, `keysFailed`.
  - `requestRangeKeys(dispatch, connectionId, prefix): Promise<string[]>`: the `requestPromqlNames` pattern with the same timeout constant.
  - `getRangeEpic()` sends `queryRequested` with `window` reduced to `{ from, to }`, and sends `keysRequested` as is.

- [ ] **Step 1: Write failing slice tests** (mirror `mrangeSlice.test.ts`):
  - `"opens with one empty query A"`
  - `"adds, duplicates and removes queries without reusing refs"`
  - `"marks a run stale when the key changes"` (via `rangeCommandKey`)
  - `"keeps only the latest requestId"`
  - `"drops a reply for a removed query"`
  - `"keeps the previous samples while a re-run is pending"`
  - `"sets unsupported only without missingCommand"`
  - `"stores and clears zoomOrigin"`

  Epic test: `"sends a RANGE query with only from and to"`.
- [ ] **Step 2: Run** `cd apps/frontend && npx vitest run src/state/valkey-features/range src/state/epics/valkeyEpics.range.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the slice, the requests, the epic and the registrations.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): add RANGE view state and websocket wiring`.

### Task 5: Extract shared field and chart-panel components

**Files:**
- Create: `apps/frontend/src/components/timeseries-query/field.tsx` (`Field`)
- Create: `apps/frontend/src/components/timeseries-query/aggregation-fields.tsx` (`ConditionInput`, `nextCondition`, `AggregationFields`)
- Create: `apps/frontend/src/components/timeseries-query/advanced-fields.tsx` (`FilterByValueField`, `CountField`, `AlignField`, `BucketTimestampField`, `LatestSwitch`, `valueRange`)
- Create: `apps/frontend/src/components/timeseries-query/describe.ts` (`describeAggregation`)
- Modify: `apps/frontend/src/components/mrange-view/mrange-query-fields.tsx` (import the above)
- Modify: `apps/frontend/src/components/mrange-view/mrange-chart-data.ts` (`describeQuery` uses `describeAggregation`)
- Move: `mrange-view/mrange-chart-panel.tsx` → `timeseries-chart/query-chart-panel.tsx`, and its test → `timeseries-chart/query-chart-panel.test.tsx`
- Modify: `MrangeView.tsx` (import `QueryChartPanel`)

**Interfaces:**
- Produces:
  - `AggregationFields({ aggregation: MrangeAggregation | null; empty: boolean; error?: string; onChange: (changes: { aggregation?: MrangeAggregation | null; empty?: boolean }) => void })`
  - Each advanced field takes `{ value, onChange, error?, disabled? }` for its own `RangeAdvanced`/`MrangeAdvanced` field. Both advanced types share these field names.
  - `describeAggregation(aggregation: MrangeAggregation | null): string`: `"raw"`, or `` `${aggregatorToken(...)} ${bucket.trim()}` ``.
  - `QueryChartPanel(props)`: the old `MrangeChartPanelProps` with `chart: { series: GraphSeries[]; totalSeries: number }`, plus optional `notRunText` (default `"Run a query to draw its series here."`) and `noSeriesText` (default `"No series matched"`).

- [ ] **Step 1: Add a failing test** to `query-chart-panel.test.tsx`: `"uses the given empty-state wording"`. `notRunText="Run a query to draw its key here."` renders that text, and so does `noSeriesText="No key returned samples"` with empty series.
- [ ] **Step 2: Run** `cd apps/frontend && npx vitest run src/components/timeseries-chart/query-chart-panel.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Move and extract.** The MRANGE DOM stays identical: same aria-labels, classes and order. Group by, Exclude empty and Hashtags stay in `mrange-query-fields.tsx`.
- [ ] **Step 4: Run** `cd apps/frontend && npx vitest run src/components/mrange-view src/components/timeseries-chart && npx tsc -b`. Expected: all pass, with no MRANGE test edited except import paths.
- [ ] **Step 5: Commit** `refactor(timeseries): share query fields and the chart panel between MRANGE and RANGE`.

### Task 6: RANGE chart data and run hook

**Files:**
- Create: `apps/frontend/src/components/range-view/range-chart-data.ts`
- Create: `apps/frontend/src/components/range-view/use-range-run.ts`
- Test: `apps/frontend/src/components/range-view/range-chart-data.test.ts`

**Interfaces:**
- Consumes: Task 4 types; `describeAggregation`; `createColorAssigner`, `seriesStats`, `GraphSeries`, `ColorFor`.
- Produces:
  - `describeRangeQuery(q: RangeQuery): string`: `describeAggregation(q.aggregation)`.
  - `countSamples(run): string`: `"1,440 samples"`.
  - `buildRangeChart(queries, runs, colorFor = createColorAssigner()): { series: GraphSeries[]; totalSeries: number }`
  - `useRangeRun(connectionId): { runQuery(q), runAll(), rerun(range) }`: the `useMrangeRun` contract, using `validateRangeCommand` and `toRangeCommand`.

- [ ] **Step 1: Write failing tests.**
  - `"names a series by its legend, or ref and key"`: `"A: cpu:1"`; with legend `" CPU "`, `"CPU"`.
  - `"keys series by ref and key, with a key label and legendName"`: `key: "A:cpu:1"`, `labels: { key: "cpu:1" }`, `legendName` = the name.
  - `"groups each series under its query"`: `"A · avg 1m · 2 samples"`.
  - `"skips disabled, unrun, pending-without-samples and failed queries"`.
  - `"includes a fulfilled zero-sample run as an empty series"`: `points: []`.
  - `"keeps colours across runs with one colorFor"`.
  - `"maps null values to null points"`.
- [ ] **Step 2: Run** `cd apps/frontend && npx vitest run src/components/range-view/range-chart-data.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** A pending run counts while it still holds samples from the previous run.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): build the RANGE chart from each query's samples`.

### Task 7: RANGE page, query row, key input, route and dashboard button

**Files:**
- Create: `apps/frontend/src/components/range-view/range-key-input.tsx`
- Create: `apps/frontend/src/components/range-view/range-query-fields.tsx`
- Create: `apps/frontend/src/components/range-view/range-query-row.tsx`
- Create: `apps/frontend/src/components/range-view/RangeView.tsx`
- Modify: `apps/frontend/src/main.tsx` (lazy `rangeView`; routes `/:clusterId/:id/range` and `/:id/range` next to the MRANGE ones)
- Modify: `apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts` (`useRangePath`; update the comment)
- Modify: `apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx` (a RANGE `Link` button after MRANGE, title `"Chart single time-series keys with TS.RANGE on one chart"`)
- Test: `apps/frontend/src/components/range-view/range-query-row.test.tsx`, `apps/frontend/src/components/range-view/RangeView.test.tsx` (modelled on the MRANGE tests and their mocks)

**Interfaces:**
- Consumes: Tasks 4–6; `QueryChartPanel`; `DateRangePicker`; `formatCommandLine`; `copyToClipboard`.
- Produces:
  - `RangeKeyInput({ id, value, onChange, onSubmit, suggest: (prefix: string) => Promise<string[]>, autoFocus? })`
    - It is an `Input` with a `<datalist>` and the aria-label "Key for query <ref>".
    - It calls `suggest` on focus and on change, debounced by 250 ms, and ignores stale replies.
    - Mod-Enter calls `onSubmit`; plain Enter does nothing.
  - `RangeQueryRow` has `MrangeQueryRow`'s props, minus `cluster`, `lookupNames`, `labelStats`, `colors` and `onIsolate`, plus `suggestKeys`.
  - `RangeView`: the exported page.

- [ ] **Step 1: Write failing row tests.**
  - `"disables Run until a key is entered"`
  - `"shows samples and time after a run"`: `"1,440 samples · 12 ms"`.
  - `"shows the truncation note"`: `"First 100,000 samples: aggregate or shorten the range to see the rest."`
  - `"marks a run edited since"`: `"Edited since the last run"`.
  - `"shows a run error"`
  - `"copies a quoted command for a key with a space"`: the clipboard gets `formatCommandLine(buildRangeArgs(cmd, window, { cap: false }))` for key `my key`, which contains `"my key"`.
  - `"lists key suggestions"`: a mocked `suggestKeys` resolving `["cpu:1"]` renders `<option value="cpu:1">` after focus.
  - `"runs on Mod-Enter in the key field but not on Enter"`

  Page tests:
  - `"opens with query A focused on its key"`
  - `"Run all dispatches only enabled, valid queries"`
  - `"shows the module-missing state"`: text contains `"TS.RANGE is provided by the valkey-timeseries module"`.
  - `"shows Add a query when every query is removed"`
  - `"a zoom sets an absolute range and Reset zoom restores it"`: copy the MRANGE test.
- [ ] **Step 2: Run** `cd apps/frontend && npx vitest run src/components/range-view`. Expected: FAIL.
- [ ] **Step 3: Implement.** Follow `MrangeView`/`MrangeQueryRow` for layout, header buttons, `latestRef` zoom handling and copy. Use the spec's UI section for the wording. The legend placeholder is `` `${ref}: <key>` ``.
- [ ] **Step 4: Run** `cd apps/frontend && npx vitest run && npx tsc -b && npx eslint src`. Expected: all pass, no errors.
- [ ] **Step 5: Commit** `feat(timeseries): add the RANGE view and its dashboard button`.

### Task 8: Documentation

**Files:**
- Create: `docs-site/src/content/docs/features/range.md`: follows `mrange.md`'s structure (Requirements, Queries table with Key/Legend/Aggregation, Advanced table, key completion, Time range, Chart, Zoom and pan (link to MRANGE's section rather than repeating it), Limits: 100,000 samples per query, 50 key suggestions)
- Modify: `docs-site/astro.config.mjs` (`{ label: 'RANGE', slug: 'features/range' }` after MRANGE)
- Modify: `docs-site/src/content/docs/features/timeseries.md` (mention the RANGE button)
- Modify: `docs-site/src/content/docs/features/mrange.md` (add `increase` and `irate` to the Aggregation row; one sentence pointing to RANGE for single keys)
- Modify: `README.md` (a feature line after MRANGE)

- [ ] **Step 1: Write the docs.** Quote only the error text that was checked live (`TSDB: the key does not exist`).
- [ ] **Step 2: Run** `cd docs-site && npx astro check 2>&1 | tail -5` if it is available, otherwise `npx astro build`. Expected: no broken links or errors for the new page.
- [ ] **Step 3: Commit** `docs: document the RANGE view`.

### Task 9: Full verification and live check

- [ ] **Step 1: Run the full suites.**
  - `cd common && npm test`
  - `npm run build:common`
  - `cd apps/server && npm test`
  - `cd apps/frontend && npx vitest run && npx tsc -b`
  - `npx eslint apps/frontend/src apps/server/src common/src`

  Expected: all green.
- [ ] **Step 2: Live check** against localhost:6379, in the app's dev server via the browser preview:
  - Add `k8s:up:ts:10547` plus two more keys found through completion; they draw on one chart.
  - An aggregated query (`avg 1h`) next to a raw one.
  - Key `nosuchkey` shows `TSDB: the key does not exist` on its row only.
  - A relative range with no data shows "No samples between …" and **Show all data**.
  - A zoom, then Reset zoom.
  - The RANGE button on the TimeSeries dashboard opens the page.
- [ ] **Step 3: Fix and commit** anything the live check finds, with a test for each fix.
