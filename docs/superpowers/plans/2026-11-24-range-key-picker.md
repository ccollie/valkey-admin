# RANGE Key Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a RANGE query's key be picked from a dialog that lists the series matching a selector, each with the labels that tell it apart.

**Architecture:** `common` builds `TS.MGET WITHLABELS FILTER <selector>` and parses its reply into sorted `{ key, labels }` rows. A new server action runs it through `runIndexCommand` and caps the rows. The frontend takes the reply off the action stream (as `requestRangeKeys` does). A `KeyPickerDialog` reuses `SeriesFilterInput` and is opened from a button in `RangeKeyInput`.

**Tech Stack:** TypeScript; `node:test` via tsx (common, server); React 19, Redux Toolkit, redux-observable, Vitest + Testing Library (frontend); lucide icons; Radix dialog via `ChartModal`.

**Spec:** `docs/superpowers/specs/2026-11-24-range-key-picker-design.md`

## Global Constraints

- Command: `TS.MGET WITHLABELS FILTER <selector>`, the trimmed selector as one argument, sent with `runIndexCommand`.
- `RANGE.SERIES_PICKER_LIMIT` = 1000 rows sent; `total` is the number of matching series.
- Rows sort by key in natural order: `a.localeCompare(b, undefined, { numeric: true })`.
- Websocket actions: `range/seriesRequested`, `range/seriesFulfilled`, `range/seriesFailed`.
- Server timeout text: "The search timed out: narrow the selector". Unknown connection: "Invalid connection Id".
- Frontend request timeout 15 000 ms. Picker query debounce 400 ms; Enter queries at once.
- Copy (exact):
  - Button name and title: "Pick a key by labels".
  - Dialog title "Pick a key"; subtitle "Write a series selector, then pick a series."
  - Count line: "{n} series" / "Showing the first {limit} of {total} series" (numbers with `toLocaleString()`); "Searching…" while a query runs.
  - Common labels lead-in: "All share:".
  - Search input label and placeholder: "Search keys and labels".
  - Empty states: "Write a series selector to find keys, e.g. go_threads{pod=\"…\"}." / "No series match this selector." / "No series match the search."
  - Module missing: "TS.MGET is provided by the valkey-timeseries module. Load the module on this server to pick keys by labels."
- After `common` changes, run `npm run build:common` from the repo root before server tests.
- Gate per task: the named tests pass, eslint is clean on touched files, and no new `tsc` errors in files this plan creates (the repo has pre-existing tsc errors).
- Commits omit any Co-Authored-By trailer.

## Review Focus

1. A selector that matches no series in RESP3 comes back as an empty map (`{}` or `[]` from Glide): the picker must show "No series match this selector.", not an error.
2. A reply for an older selector arriving after a newer one must not replace the newer list.
3. Closing the dialog while a query is pending must not throw or set state on an unmounted component.
4. A series that lacks one of the differing labels must render its row without that chip, and must not make that label "common".
5. Enter inside the selector queries; it must not submit any outer form or run the RANGE query.

---

### Task 1: Common — command, reply parsing, constants

**Files:**
- Modify: `common/src/timeseries-range.ts`, `common/src/constants.ts`
- Test: `common/src/__tests__/timeseries-range.test.ts`

**Interfaces:**
- Produces:
  - `RANGE.SERIES_PICKER_LIMIT: 1000`
  - `interface RangeSeriesRow { key: string; labels: Record<string, string> }`
  - `buildSeriesPickerArgs(selector: string): string[]`
  - `parseSeriesPickerReply(reply: unknown): RangeSeriesRow[]` (sorted, natural order)
  - `VALKEY.RANGE.seriesRequested | seriesFulfilled | seriesFailed`

- [ ] **Step 1: Write the failing tests** in the existing file:
  - "pins the limits from the spec" also asserts `RANGE.SERIES_PICKER_LIMIT === 1000`; "names the websocket actions" also asserts `VALKEY.RANGE.seriesRequested === "range/seriesRequested"`.
  - `buildSeriesPickerArgs("  go_threads{pod=\"a\"} ")` → `["TS.MGET", "WITHLABELS", "FILTER", "go_threads{pod=\"a\"}"]`.
  - `parseSeriesPickerReply` on RESP2 `[["k:10", [["__name__","cpu"],["pod","b"]], [1, "2"]], ["k:9", [["__name__","cpu"],["pod","a"]], []]]` → `[{ key: "k:9", labels: { __name__: "cpu", pod: "a" } }, { key: "k:10", labels: { __name__: "cpu", pod: "b" } }]`.
  - Same rows from RESP3 shapes: a plain object `{ "k:10": [{ __name__: "cpu", pod: "b" }, [1, 2]], "k:9": [{ __name__: "cpu", pod: "a" }, []] }` and Glide records `[{ key: "k:10", value: [[{ key: "__name__", value: "cpu" }, { key: "pod", value: "b" }], [1, 2]] }]` (assert the record case's single row).
  - Empty: `[]`, `{}`, `null` → `[]`.
- [ ] **Step 2: Run** `npm --workspace common test` — Expected: FAIL (exports missing).
- [ ] **Step 3: Implement** in `timeseries-range.ts`: `parseSeriesPickerReply` maps `parseMrangeReply(reply)` to `{ key: name, labels }` and sorts; add the constant and the namespace entries.
- [ ] **Step 4: Run** `npm --workspace common test` — Expected: PASS. Then `npm run build:common`.
- [ ] **Step 5: Commit** `feat(timeseries): build and parse the RANGE key picker's TS.MGET`

### Task 2: Server — the series action

**Files:**
- Modify: `apps/server/src/actions/range.ts`, `apps/server/src/index.ts` (register next to `rangeKeysRequested`)
- Test: `apps/server/src/__tests__/range.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `findRangeSeries(client, ws, { connectionId, requestId, selector }): Promise<void>`
  - `rangeSeriesRequested` handler (`withDeps`)
  - Fulfilled payload `{ connectionId, requestId, rows: RangeSeriesRow[], total: number }`
  - Failed payload `{ connectionId, requestId, error: string, unsupported: boolean }`

- [ ] **Step 1: Write the failing tests** (`describe("findRangeSeries")`, using the file's `createMockWs` / `createMockClient`):
  - "runs TS.MGET WITHLABELS on the selector": `customCommand` received `buildSeriesPickerArgs(selector)`; message type `seriesFulfilled`, rows sorted, `total` 2.
  - "caps the rows and reports the total": a reply of 1001 RESP2 rows → `rows.length === 1000`, `total === 1001`.
  - "reports a module error as failed": the client throws `new Error("TSDB: please provide at least one matcher")` → `seriesFailed` with that error and `unsupported: false`.
  - "reports a timeout": throws `new TimeoutError("t")` → error "The search timed out: narrow the selector".
  - "answers an unknown connection": `rangeSeriesRequested` with no client → `seriesFailed`, "Invalid connection Id".
- [ ] **Step 2: Run** `npm --workspace apps/server test` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, following `runRangeQuery` for error handling: `classifyError(client, error).unsupported` for `unsupported`, `reportConnectionError(ws, connectionId, err, "Error running TS.MGET - Valkey instance could be down")` for non-timeouts.
- [ ] **Step 4: Run** `npm --workspace apps/server test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): answer RANGE key picker searches with TS.MGET`

### Task 3: Frontend state — actions, epic, request helper

**Files:**
- Modify: `apps/frontend/src/state/valkey-features/range/rangeSlice.ts`, `rangeRequests.ts`, `apps/frontend/src/state/epics/valkeyEpics.ts` (`getRangeEpic`)
- Test: create `apps/frontend/src/state/valkey-features/range/rangeRequests.test.ts`, modelled on `cardinalityRequests.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `seriesRequested` (prepare adds `requestId: nanoid()`), `seriesFulfilled`, `seriesFailed` (`createAction`, payloads as Task 2)
  - `interface RangeSeriesResult { rows: RangeSeriesRow[]; total: number }`
  - `requestRangeSeries(dispatch, connectionId, selector): Promise<RangeSeriesResult>`, rejecting with `Error(message)`; when `unsupported`, the message is the module-missing copy.

- [ ] **Step 1: Write the failing tests:**
  - "sends the selector and resolves with the rows": the socket stub receives `{ type: "range/seriesRequested", payload: { connectionId: "c1", selector, requestId } }`; dispatching `seriesFulfilled` with that `requestId` resolves `{ rows, total }`.
  - "ignores another request's reply": a fulfilled with a different `requestId` first, then the matching one; resolves with the matching one.
  - "rejects with the server's error" and "rejects with the module message when unsupported".
- [ ] **Step 2: Run** `npx vitest run src/state/valkey-features/range` (in `apps/frontend`) — Expected: FAIL.
- [ ] **Step 3: Implement**; the epic forwards `seriesRequested` exactly as it forwards `keysRequested`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): request RANGE key picker series from the server`

### Task 4: SeriesFilterInput — report an accepted explorer selector

**Files:**
- Modify: `apps/frontend/src/components/series-filter/series-filter-input.tsx`
- Test: `apps/frontend/src/components/series-filter/series-filter-input.test.tsx`

**Interfaces:**
- Produces: optional prop `onExplorerAccept?: (value: string) => void`, called after the accepted text is applied, with the input's whole new value.

- [ ] **Step 1: Write the failing test** "reports the new value after an explorer accept": render with `value="mem"` and `onExplorerAccept`; open the explorer, click Accept; expect `onExplorerAccept` called with `cpu{host="a"}`.
- [ ] **Step 2: Run** `npx vitest run src/components/series-filter` — Expected: FAIL.
- [ ] **Step 3: Implement** in `acceptExplorer`: with a view, read `view.state.doc.toString()` after `applyExplorerResult`; without one, pass the string given to `onChange`.
- [ ] **Step 4: Run** the same command — Expected: PASS (all existing tests too).
- [ ] **Step 5: Commit** `feat(series-filter): report a selector accepted from the metrics explorer`

### Task 5: Key picker data helpers

**Files:**
- Create: `apps/frontend/src/components/range-view/key-picker-data.ts`
- Test: `apps/frontend/src/components/range-view/key-picker-data.test.ts`

**Interfaces:**
- Consumes: `RangeSeriesRow`.
- Produces:
  - `splitLabels(rows: RangeSeriesRow[]): { common: [string, string][]; distinct: string[] }`: a label is common when every row has it with one value; `distinct` holds every other label name. Both sort by label name, `__name__` first.
  - `matchesSearch(row: RangeSeriesRow, text: string): boolean`: case-insensitive substring of the key or any label value; empty text matches.

- [ ] **Step 1: Write the failing tests:**
  - Rows `{__name__:cpu, env:prod, pod:a}`, `{__name__:cpu, env:prod, pod:b}`, `{__name__:cpu, env:prod}` → common `[["__name__","cpu"],["env","prod"]]`, distinct `["pod"]` (a missing label makes it distinct, Review Focus 4).
  - One row → every label common, distinct `[]`. No rows → both empty.
  - `matchesSearch` hits on the key, on a label value ignoring case, not on a label name, and on empty text.
- [ ] **Step 2: Run** `npx vitest run src/components/range-view/key-picker-data.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): split the key picker's labels into shared and distinct`

### Task 6: KeyPickerDialog

**Files:**
- Create: `apps/frontend/src/components/range-view/key-picker-dialog.tsx`
- Test: `apps/frontend/src/components/range-view/key-picker-dialog.test.tsx` (stand in for CodeMirror with a textarea, as `cardinality-query-form.test.tsx` does; use fake timers or `waitFor` for the 400 ms debounce)

**Interfaces:**
- Consumes: Tasks 3, 4, 5; `SeriesFilterInput`, `ChartModal`, `EmptyState`, `Input`.
- Produces:
  ```ts
  interface KeyPickerSource {
    findSeries: (selector: string) => Promise<RangeSeriesResult>
    lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
    labelStats: LabelStatsFetcher
    // The page's last selector, and where a new one is reported.
    selector: string
    onSelectorChange: (selector: string) => void
  }
  KeyPickerDialog(props: { open: boolean; source: KeyPickerSource; onPick: (key: string) => void; onClose: () => void })
  ```
  `source` is passed down to `RangeKeyInput` in Task 7.

Behavior is the spec's "Dialog" and "Results" sections; the copy is in Global Constraints.

- [ ] **Step 1: Write the failing tests:**
  - "shows the empty state for an empty selector and does not search".
  - "searches 400 ms after typing and lists rows with distinct labels": typing `cpu` reports `onSelectorChange("cpu")`; `findSeries("cpu")` called once after the debounce; "All share:" shows `env=prod`; rows show `pod=a` / `pod=b`; count "2 series".
  - "searches at once on Enter".
  - "searches a carried-over selector on open": `selector: "cpu"` → `findSeries` called without typing.
  - "shows the capped count": 1000 rows with `total: 4210` → "Showing the first 1,000 of 4,210 series" (capped means `total > rows.length`).
  - "closing while a search is pending is harmless" (Review Focus 3): unmount with `findSeries` unresolved, then resolve it; no React warning (`console.error` spy not called).
  - "narrows rows with the search box" and "shows 'No series match the search.'".
  - "shows 'No series match this selector.'" for `{ rows: [], total: 0 }` (Review Focus 1).
  - "shows the error under the selector" for a rejected `findSeries`.
  - "keeps the newest answer": the first `findSeries` resolves after the second; the list shows the second's rows (Review Focus 2).
  - "picks a row by click" and "picks a row with Down and Enter": `onPick("k:2")`.
  - "Enter in the selector does not submit an enclosing form" (Review Focus 5): render inside a `<form onSubmit={spy}>`; spy not called.
- [ ] **Step 2: Run** `npx vitest run src/components/range-view/key-picker-dialog.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.** Track the latest request with a counter ref, as `RangeKeyInput` does, and clear the debounce timer on unmount (Review Focus 3). Stop submit events at the dialog content, as `MetricsExplorerDialog` does. Rows are buttons in a list (`role="listbox"` / `role="option"` with `aria-selected` is acceptable); key in `font-mono`, chips in the existing badge style.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(timeseries): add the RANGE key picker dialog`

### Task 7: Wire the picker into the RANGE view

**Files:**
- Modify: `apps/frontend/src/components/range-view/range-key-input.tsx`, `range-query-row.tsx`, `RangeView.tsx`
- Test: `range-query-row.test.tsx`, `RangeView.test.tsx`

**Interfaces:**
- Consumes: `KeyPickerSource`, `KeyPickerDialog`.
- Produces: `RangeKeyInput` and `RangeQueryRow` take `keyPicker: KeyPickerSource`. `RangeView` builds it with `findSeries = requestRangeSeries(dispatch, connectionId, …)`, `lookupNames` and `labelStats` built exactly as `MrangeView` builds them, and `selector` / `onSelectorChange` from a `useState("")` in `RangeView`.

- [ ] **Step 1: Write the failing tests:**
  - `range-query-row.test.tsx`: "picks a key from the key picker": click "Pick a key by labels" (mock `./key-picker-dialog` with a stub that has a "Pick k:2" button calling `onPick("k:2")`); expect `onChange({ key: "k:2" })`, the dialog gone, the key input focused, and `onRun` not called.
  - `RangeView.test.tsx`: "keeps the picker's selector across rows": with the same dialog stub reporting `source.selector`, set it from query A's picker, open query B's picker, and see the same selector.
- [ ] **Step 2: Run** `npx vitest run src/components/range-view` — Expected: FAIL.
- [ ] **Step 3: Implement.** The button is a ghost icon (`ListFilter`, 16 px) inside the key field's right edge; the input gets right padding so text does not run under it. The dialog mounts only while open.
- [ ] **Step 4: Run** `npx vitest run src/components/range-view` and `npx eslint src/components/range-view src/components/series-filter src/state/valkey-features/range` — Expected: PASS, no lint errors.
- [ ] **Step 5: Commit** `feat(timeseries): open the key picker from each RANGE query`

### Task 8: Docs and full check

**Files:**
- Modify: `docs-site/src/content/docs/features/range.md` (new "Pick a key by labels" section: the button, the selector and metrics explorer, the shared/distinct labels, the search box, the 1,000-series cap, that picking does not run the query), `docs-site/src/content/docs/reference/series-selectors.md` (name the RANGE key picker where the editor is used, and that it runs `TS.MGET`).

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Run** the full suites: `npm --workspace common test`, `npm --workspace apps/server test`, `npm --workspace apps/frontend test` — Expected: all PASS.
- [ ] **Step 3: Live check** in the `valkey-admin-alt` preview: on the RANGE page, pick a `go_threads` key by `pod`, run it, and see its line.
- [ ] **Step 4: Commit** `docs: describe the RANGE key picker`
