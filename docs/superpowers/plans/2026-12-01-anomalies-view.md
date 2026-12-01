# Anomalies View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an ANOMALIES page that runs `TS.OUTLIERS` on one time-series key over a chosen range and draws the series with its anomalies marked on the chart.

**Architecture:** A single `TS.OUTLIERS … OUTPUT FULL` call returns every sample with its value, score and signal, plus the method's fences, so one round trip feeds the line, the anomaly markers and the normal band. The page copies the RANGE view's structure (a per-connection Redux slice, a websocket action, the server building the command from typed fields) and reuses its key input, key picker, range picker, zoom and chart panel. The shared uPlot `SeriesChart` gains an optional overlay (markers + band) drawn in uPlot hooks.

**Tech Stack:** React 19, Redux Toolkit + rxjs epics, uPlot, Valkey GLIDE (server), vitest (frontend), `node:test` via tsx (server, common), Astro Starlight (docs-site).

**Spec:** No separate spec. The design decisions below come from the user's request and the follow-up answers, the module's `docs/commands/ts.outliers.md` (ccollie/valkey-timeseries, `promql` branch), and the vmanomaly UI docs.

**Branch:** `timeseries-anomalies`, cut from `timeseries` at `a0cbe922`. Its worktree is `.claude/worktrees/timeseries-anomalies`. Everything below runs from that directory.

## Design decisions

- **Selection:** one key, entered with the RANGE view's `RangeKeyInput` (suggestions plus the key picker), reused unchanged. PromQL input is out of scope until PromQL lands on this branch line. `TS.OUTLIERS` accepts only a key.
- **One series or none:** a key that does not exist is the "none" case. It shows an empty state ("No time series named `<key>`"), not a red error.
- **Range:** the shared `DateRangePicker` with **All data**. Zoom, pan and Reset zoom behave as on RANGE, and changing the range re-runs a query that already has a result.
- **Methods (v1):** `ZSCORE` (THRESHOLD, default 3.0), `MODIFIED-ZSCORE` (THRESHOLD, 3.5), `IQR` (THRESHOLD, 1.5), and `ESD` (ALPHA 0.05, MAX_OUTLIERS = server default, `HYBRID` default or `CLASSIC`). The default method is ZSCORE. A blank parameter is not sent, so the module's default applies. The field's placeholder shows that default.
- **Direction:** `BOTH` (default), `POSITIVE`, or `NEGATIVE`.
- **Out of scope for v1:** SEASONALITY, the other methods (CUSUM, EWMA, SMOOTHED-ZSCORE, MAD, DOUBLE-MAD, RCF), aggregation, and multiple queries.
- **Anomaly test:** `score > 0.5`, the module's documented boundary for every method.
- **Drawing:**
  - The series is a line (or area, with the Line/Area toggle).
  - Anomalies are triangles in `--destructive`: ▲ for signal 1, ▼ for signal −1. The shape carries direction, so color is not the only cue.
  - Fence methods also get a shaded normal band between `lower_fence` and `upper_fence`, dashed fence lines and a dotted center line. ESD has no fences, so it draws no band.
  - A **Fences** switch hides the band. While the band is shown, the y axis widens to include the fences.
- **Below the chart:**
  - A summary line: "N anomalies in M samples · method · fences [lower, upper] · elapsed".
  - An anomaly table with Time, Value, Direction and Score, sorted by time. It shows the first 500 rows, with a note when more were found.
- **Wire limits:**
  - The server sends at most 100,000 line points. Past that it decimates the line (min/max per bucket) and says so.
  - Anomalies travel separately, with no decimation, up to 10,000, and the reply says when that cap cut the list.
- **Navigation:** an **Anomalies** button on the TimeSeries dashboard, next to RANGE. The page has no sidebar entry, the same as RANGE.

## Global Constraints

- Keep every change on `timeseries-anomalies`. Do not touch `timeseries` or `timeseries-promql`.
- Commit messages follow the repo's style (`feat(anomalies): …`). Commits carry **no `Co-Authored-By` trailer** (user preference).
- Form fields are stored as typed strings, as in RANGE. Validation reads them, and only a valid query can run.
- The server builds the command from fields. It never accepts raw arguments, so this action only ever runs `TS.OUTLIERS`.
- AGENTS.md requires docs in the same change: `docs-site/src/content/docs/features/`, the docs sidebar, `features/timeseries.md`, and `README.md`.
- Run the checks before each commit: `npm --workspace common test`, `npm --workspace apps/server test`, `npm --workspace apps/frontend test -- <files>`, and `npx eslint <changed files>`.

## Review Focus

1. **A module build without TS.OUTLIERS.** Upstream valkey-timeseries and `valkey/valkey-bundle` lack the command. The page must say that this server's valkey-timeseries build has no `TS.OUTLIERS`, not that the module is missing. This comes from `classifyError`'s `missingCommand`, and Task 4 and Task 5 test it.
2. **A key whose range has 0, 1 or 2 finite samples.** The module refuses it with fewer than 3 data points. The page should say "Not enough samples in this range to detect anomalies (needs at least 3)", not show a raw error. Task 2 tests the mapping, and Task 7 pins the module's exact text.
3. **NaN or ±Inf samples.** In FULL output they come back with score `nan` and signal `0`. They must parse to `value: null, score: null`, break the line, and never become markers. Task 1 tests this.
4. **"All data" on a key with more than 100k samples.** The line is decimated, every anomaly is still drawn, and a notice says so. Task 1 tests decimation and Task 5 tests the notice.
5. **Editing after a run.** Changing the key, method, parameters or direction after a run marks the result "Edited since the last run". A reply to a superseded `requestId` is dropped. Task 4 tests this.

---

### Task 1: Common TS.OUTLIERS module

**Files:**
- Create: `common/src/timeseries-outliers.ts`
- Modify: `common/src/index.ts` (add `export * from "./timeseries-outliers"` after `timeseries-names`)
- Modify: `common/src/constants.ts` (add the `ANOMALIES` namespace after `RANGE`)
- Test: `common/src/__tests__/timeseries-outliers.test.ts`

**Interfaces:**
- Consumes: `MrangeWindow` and `parseSampleValue` from `./timeseries-mrange`, and `toReplyEntries` from `./timeseries`.
- Produces:
  ```ts
  export const OUTLIERS = {
    METHODS: ["zscore", "modified-zscore", "iqr", "esd"] as const,
    DIRECTIONS: ["both", "positive", "negative"] as const,
    DEFAULT_THRESHOLD: { zscore: 3, "modified-zscore": 3.5, iqr: 1.5 } as const,
    DEFAULT_ALPHA: 0.05,
    MAX_ESD_OUTLIERS: 1000,
    MAX_LINE_POINTS: 100_000,
    MAX_ANOMALIES: 10_000,
    SCORE_BOUNDARY: 0.5,
  } as const
  export type OutlierMethod = typeof OUTLIERS.METHODS[number]
  export type OutlierDirection = typeof OUTLIERS.DIRECTIONS[number]
  export interface OutlierParams { threshold: string; alpha: string; maxOutliers: string; esdVariant: "hybrid" | "classic" }
  export const DEFAULT_OUTLIER_PARAMS: OutlierParams // all "" and esdVariant "hybrid"
  export interface OutliersCommand { key: string; method: OutlierMethod; params: OutlierParams; direction: OutlierDirection }
  export type OutliersField = "key" | "threshold" | "alpha" | "maxOutliers"
  export type OutliersErrors = Partial<Record<OutliersField, string>>
  export function validateOutliersCommand(command: OutliersCommand): OutliersErrors
  export function buildOutliersArgs(command: OutliersCommand, window: MrangeWindow): string[]
  export interface OutlierSample { t: number; value: number | null; score: number | null; signal: -1 | 0 | 1 }
  export interface OutlierFences { lower: number | null; upper: number | null; center: number | null }
  export interface OutliersResult { method: string; direction: string; samples: OutlierSample[]; parameters: Record<string, string>; fences: OutlierFences | null }
  export function parseOutliersFullReply(reply: unknown): OutliersResult
  export const isAnomaly = (s: OutlierSample): boolean // s.score !== null && s.score > OUTLIERS.SCORE_BOUNDARY
  export function decimateMinMax(samples: OutlierSample[], maxPoints: number): OutlierSample[]
  export interface Anomaly { t: number; value: number; score: number; signal: -1 | 1 }
  export interface OutliersPayload {
    method: string; direction: string; parameters: Record<string, string>; fences: OutlierFences | null
    points: [t: number, v: number | null][]   // the line, possibly decimated
    anomalies: Anomaly[]                       // time order, at most MAX_ANOMALIES
    sampleCount: number; anomalyCount: number  // before any cap
    decimated: boolean; anomaliesTruncated: boolean
  }
  export function toOutliersPayload(result: OutliersResult): OutliersPayload
  ```
  - `VALKEY.ANOMALIES` = `makeNamespace("anomalies", { queryRequested, queryFulfilled, queryFailed })`.

- [ ] **Step 1: Write the failing tests** in `common/src/__tests__/timeseries-outliers.test.ts` (node:test + `assert`, as in `timeseries-mrange.test.ts`):

```ts
const cmd = (over: Partial<OutliersCommand> = {}): OutliersCommand =>
  ({ key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both", ...over })
const W = { from: "1000", to: "2000" }

it("builds the default ZSCORE command with FULL output", () =>
  assert.deepStrictEqual(buildOutliersArgs(cmd(), W),
    ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "ZSCORE", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))
it("sends THRESHOLD only when typed", () =>
  assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "iqr", params: { ...DEFAULT_OUTLIER_PARAMS, threshold: " 2 " } }), W).slice(4, 8),
    ["METHOD", "IQR", "THRESHOLD", "2"]))
it("uses MODIFIED-ZSCORE as the method token", /* slice(4,6) → ["METHOD","MODIFIED-ZSCORE"] */)
it("builds ESD with ALPHA, MAX_OUTLIERS and the variant", () =>
  assert.deepStrictEqual(
    buildOutliersArgs(cmd({ method: "esd", params: { threshold: "9", alpha: "0.01", maxOutliers: "5", esdVariant: "classic" } }), W).slice(4, 11),
    ["METHOD", "ESD", "ALPHA", "0.01", "MAX_OUTLIERS", "5", "CLASSIC"]))   // threshold ignored for ESD
it("passes the key exactly as typed, spaces included")
it("keeps - and + for All data")

it("requires a key") // validateOutliersCommand(cmd({ key: " " })).key === "Enter a key"
it("rejects a threshold that is not a number above 0") // "0", "-1", "abc" → "Enter a number greater than 0"; "" and "2.5" → no error
it("rejects alpha outside (0, 1)") // "0", "1", "1.5" → "Enter a value between 0 and 1"; "0.05" ok
it("rejects max outliers outside 1–1000 or not whole") // "0", "1001", "2.5" → "Enter a whole number from 1 to 1000"
it("ignores ESD fields when the method is not ESD, and the threshold when it is")

it("parses a RESP2 FULL reply")  // flat [k, v, k, v] map; samples [[1000, "98", "0.28", 0], [2000, "250", "0.97", 1]]
  // → samples[1] deepEqual { t: 2000, value: 250, score: 0.97, signal: 1 }; method "iqr";
  //   fences { lower: -50.3, upper: 250.7, center: 100.2 } from method_info lower_fence/upper_fence/center_line
it("parses a RESP3 FULL reply")  // object / Map form, numbers as doubles; same result
it("reads a nan score as null with signal 0")  // [3000, "nan", "nan", 0] → { value: null, score: null, signal: 0 }
it("has no fences for ESD")  // no method_info → fences === null
it("stringifies parameters, flags included")  // { alpha: "0.01", hybrid: "1", max_outliers: "5" }

it("flags only scores above 0.5")  // isAnomaly: 0.5 → false, 0.5000001 → true, null → false

it("leaves a short series as is")  // decimateMinMax(10 samples, 100) returns the same array
it("keeps each bucket's first, min, max and last")  // 1000 samples, max 100 → length ≤ 100, includes the global min and max, ascending t, first and last sample kept
it("builds the payload from every anomaly even when the line is decimated")
  // 250_000 samples with 3 anomalies → points.length ≤ 100_000, decimated true, anomalies.length 3, sampleCount 250_000
it("caps anomalies at MAX_ANOMALIES and says so")  // anomaliesTruncated true, anomalyCount is the full count
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --workspace common test`
Expected: FAIL. Import errors for `timeseries-outliers`.

- [ ] **Step 3: Implement `common/src/timeseries-outliers.ts`, the `VALKEY.ANOMALIES` namespace, and the index export**
  - Argument order:
    `TS.OUTLIERS key from to METHOD <TOKEN> [method options] DIRECTION <DIR> OUTPUT FULL`
    - `<TOKEN>` is the method in uppercase.
    - `<DIR>` is the direction in uppercase.
    - Method options:
      - THRESHOLD for zscore, modified-zscore and iqr.
      - `[ALPHA a] [MAX_OUTLIERS n] HYBRID|CLASSIC` for esd.
  - `parseOutliersFullReply`:
    - Lowercase the map keys with `toReplyEntries`.
    - Read each value with `parseSampleValue(String(x))` and map NaN to `null`.
    - The FULL sample tuple order is `[t, value, score, signal]`, which is the reverse of SIMPLE.
    - `fences` is `null` unless `method_info` holds `lower_fence` or `upper_fence`.
  - `decimateMinMax`:
    - Return the input unchanged when `samples.length <= maxPoints`.
    - Otherwise split the samples into `B = Math.floor(maxPoints / 4)` buckets of equal count.
    - From each bucket keep the first, the min-value, the max-value and the last sample. Count only finite values for min and max.
    - Remove duplicate indices and emit in index order.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm --workspace common test && npm run build:common`
Expected: PASS, and the build succeeds.

- [ ] **Step 5: Commit**

```bash
git add common/src/timeseries-outliers.ts common/src/__tests__/timeseries-outliers.test.ts common/src/index.ts common/src/constants.ts docs/superpowers/plans/2026-12-01-anomalies-view.md
git commit -m "feat(anomalies): build and parse TS.OUTLIERS commands"
```

---

### Task 2: Server action

**Files:**
- Create: `apps/server/src/actions/anomalies.ts`
- Modify: `apps/server/src/index.ts` (import, then add `[VALKEY.ANOMALIES.queryRequested]: anomaliesQueryRequested` next to the RANGE handlers around line 340)
- Test: `apps/server/src/__tests__/anomalies.test.ts` (copy the mock ws/client helpers from `range.test.ts`)

**Interfaces:**
- Consumes: `buildOutliersArgs`, `parseOutliersFullReply`, `toOutliersPayload`, `OutliersCommand` and `VALKEY.ANOMALIES` from `valkey-common`; `classifyError`, `errorMessage` and `reportConnectionError` from `./timeseries-errors`; `safeSend` and `withDeps` from `./utils`.
- Produces:
  - `runOutliersQuery(client, ws, payload: AnomaliesPayload): Promise<void>`, where `AnomaliesPayload = { connectionId; requestId; command: OutliersCommand; window: MrangeWindow }`.
  - `anomaliesQueryRequested`, the `withDeps` handler.
  - Fulfilled message payload: `{ connectionId, requestId, result: OutliersPayload, elapsedMs }`.
  - Failed message payload: `{ connectionId, requestId, error, reason: "missingKey" | "tooFewSamples" | null, unsupported, missingCommand }`.
  - `export const classifyOutliersError = (error: string): "missingKey" | "tooFewSamples" | null`

- [ ] **Step 1: Write the failing tests**

```ts
it("sends TS.OUTLIERS built from the fields and replies with the payload")
  // the client receives exactly buildOutliersArgs(command, window); the message type is VALKEY.ANOMALIES.queryFulfilled; result.anomalies.length matches the reply
it("reports a missing key as missingKey")      // Error("TSDB: the key does not exist") → reason "missingKey", unsupported false
it("reports too few samples as tooFewSamples") // Error("TSDB: At least 3 data points required") → reason "tooFewSamples"
it("reports a WRONGTYPE key with its own error and no reason")
it("names TS.OUTLIERS when the module lacks it")
  // the first call throws "ERR unknown command 'TS.OUTLIERS'…" and the INFO probe reply has the module → unsupported true, missingCommand "TS.OUTLIERS"
it("says the detection timed out on a TimeoutError") // error "The detection timed out: shorten the range", reason null
it("fails with Invalid connection Id for an unknown connection")
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --workspace apps/server test`
Expected: FAIL. Cannot find `../actions/anomalies`.

- [ ] **Step 3: Implement `apps/server/src/actions/anomalies.ts` and register the handler**
  - Model it on `runRangeQuery`.
  - `classifyOutliersError` matches `/does not exist/i` → `"missingKey"` and `/at least 3/i` → `"tooFewSamples"`. Task 7 confirms both strings against a live module.
  - `CONNECTION_ERROR` is "Error running TS.OUTLIERS - Valkey instance could be down".

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm --workspace apps/server test`
Expected: PASS.

- [ ] **Step 5: Commit**: `feat(anomalies): run TS.OUTLIERS over the websocket`

---

### Task 3: Chart overlay (markers and fence band)

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/chart-overlay.ts`
- Modify: `apps/frontend/src/components/timeseries-chart/series-chart.tsx` (new optional `overlay` prop, hooks in `chartOptions`, y-range widening, and a redraw when only the overlay changes)
- Modify: `apps/frontend/src/components/timeseries-chart/query-chart-panel.tsx` (pass `overlay` through)
- Test: `apps/frontend/src/components/timeseries-chart/chart-overlay.test.ts`, plus new cases in `series-chart.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export interface ChartMarker { t: number; v: number; direction: 1 | -1 }
  export interface ChartBand { lower: number | null; upper: number | null; center: number | null }
  export interface ChartOverlay { markers: ChartMarker[]; band: ChartBand | null }
  export interface OverlayColors { marker: string; band: string; fence: string; ring: string }
  export function overlayYExtent(overlay: ChartOverlay | null | undefined): [number, number] | null  // the finite fences, or null
  export function drawBand(u: uPlot, band: ChartBand, colors: OverlayColors): void      // the drawClear hook, under the series
  export function drawMarkers(u: uPlot, markers: ChartMarker[], colors: OverlayColors): void // the draw hook, over the series
  ```
  - New prop: `SeriesChartProps.overlay?: ChartOverlay | null`. `QueryChartPanelProps.overlay` is the same type.
- Colors are resolved with `resolveCssColor`:
  - `marker` is `var(--destructive)`.
  - `band` is `color-mix(in srgb, var(--chart-2) 12%, transparent)`.
  - `fence` is `var(--muted-foreground)`.
  - `ring` is `palette.background`.

- [ ] **Step 1: Write the failing tests.** In `chart-overlay.test.ts`, use a fake `u` that has `bbox`, `scales.x` and `scales.y`, `valToPos` (linear), and a `ctx` that records `moveTo`/`lineTo`/`fill`/`stroke`/`setLineDash` calls.

```ts
it("draws one triangle per marker inside the x scale")  // 3 markers, 1 outside → 2 fill() calls
it("points ▲ up for direction 1 and ▼ down for -1")     // the apex y is above, then below, the marker's y
it("skips a marker whose value is outside the y scale")
it("fills the band between the fences across the plot width")  // one fillRect/fill with x from bbox.left to bbox.left+width
it("draws an open band to the plot edge when one fence is null")
it("draws dashed fence lines and a dotted center line") // setLineDash called with [6,4] then [2,3]
it("overlayYExtent spans the finite fences")            // { lower: -5, upper: 9 } → [-5, 9]; no band → null
```

  In `series-chart.test.tsx`, follow the file's existing uPlot mock:

```ts
it("adds drawClear and draw hooks only when given an overlay")
it("redraws without rebuilding when only the overlay changes")  // uPlot constructed once; redraw() called
it("widens the y range to include the fences")                  // the y range fn result covers overlayYExtent
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm --workspace apps/frontend test -- chart-overlay series-chart`
Expected: FAIL.

- [ ] **Step 3: Implement**
  - Keep the overlay in a ref, as `latestRef` already does, so the hooks read the latest one.
  - When the series are unchanged and only the overlay changes, call `plot.redraw(false)`.
  - The y scale's `range` merges uPlot's min and max with `overlayYExtent` and pads them with `uPlot.rangeNum(min, max, 0.1, true)`. Only the non-stacked mode is affected.
  - Scale marker size by `devicePixelRatio`: 6 CSS px tall, with a 1.5 px ring.

- [ ] **Step 4: Run the tests to verify they pass**, including the existing chart suites:

Run: `npm --workspace apps/frontend test -- timeseries-chart range-view mrange-view`
Expected: PASS. The RANGE and MRANGE suites are unchanged, which shows that leaving `overlay` out changes nothing.

- [ ] **Step 5: Commit**: `feat(chart): draw marker and band overlays on the series chart`

---

### Task 4: Frontend state (slice, epic, store)

**Files:**
- Create: `apps/frontend/src/state/valkey-features/anomalies/anomaliesSlice.ts`
- Modify: `apps/frontend/src/store.ts` (`[VALKEY.ANOMALIES.name]: anomaliesReducer`)
- Modify: `apps/frontend/src/state/epics/valkeyEpics.ts` (add `getAnomaliesEpic`, modeled on `getRangeEpic` lines 674-696, which sends `window: { from, to }` only)
- Modify: `apps/frontend/src/state/epics/rootEpic.ts` (register it)
- Test: `apps/frontend/src/state/valkey-features/anomalies/anomaliesSlice.test.ts`

**Interfaces:**
- Consumes: the Task 1 types, plus `DEFAULT_MRANGE_RANGE` and `LineAreaMode` the way `rangeSlice` uses them.
- Produces:
  ```ts
  export interface AnomaliesQuery { key: string; method: OutlierMethod; params: OutlierParams; direction: OutlierDirection }
  export interface AnomaliesRun {
    command: OutliersCommand; requestId: string; status: "pending" | "fulfilled" | "failed"; commandKey: string
    result: OutliersPayload | null; elapsedMs: number | null
    error: string | null; reason: "missingKey" | "tooFewSamples" | null
  }
  export interface AnomaliesEntry {
    query: AnomaliesQuery; range: MrangeRange; zoomOrigin: MrangeRange | null
    displayMode: LineAreaMode; showFences: boolean; run: AnomaliesRun | null
    unsupported: boolean; missingCommand: string | null
  }
  export const anomaliesCommandKey: (q: AnomaliesQuery) => string   // JSON of the four fields
  export const toOutliersCommand: (q: AnomaliesQuery) => OutliersCommand
  export const selectAnomaliesEntry: (connectionId: string) => (s: RootState) => AnomaliesEntry | undefined
  // actions: pageOpened, queryChanged({ changes: Partial<AnomaliesQuery> }), rangeChanged({ range, zoomOrigin? }),
  //          displayModeChanged, showFencesChanged, queryRequested (prepare adds requestId, requestedAt), queryFulfilled, queryFailed
  ```
  - `queryRequested` payload: `{ connectionId, command, window: ResolvedRange, commandKey }`.
  - On first open the entry starts as: key `""`, method `"zscore"`, `DEFAULT_OUTLIER_PARAMS`, direction `"both"`, `displayMode: "lines"`, `showFences: true`.
  - Lines are the default here, not areas as on RANGE, so the markers stay readable.

- [ ] **Step 1: Write the failing tests**

```ts
it("opens a connection once with the default query")
it("clears the threshold when the method changes")  // threshold "2" then method "iqr" → threshold ""
it("keeps the previous result on the chart while a re-run is pending")
it("drops a reply to a superseded request")          // fulfilled with an old requestId leaves the run pending
it("records the failure reason")                     // reason "missingKey" is stored, error kept
it("marks the module missing only when no command is named")
  // unsupported with missingCommand null → entry.unsupported true;
  // with "TS.OUTLIERS" → entry.missingCommand "TS.OUTLIERS", unsupported stays false
it("clears zoomOrigin on a hand-set range")
```

- [ ] **Step 2: Run the tests to verify they fail**: `npm --workspace apps/frontend test -- anomaliesSlice`. Expected: FAIL.
- [ ] **Step 3: Implement the slice, the epic, and the store and rootEpic registration.**
- [ ] **Step 4: Run the tests to verify they pass**: `npm --workspace apps/frontend test -- anomaliesSlice valkeyEpics`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(anomalies): keep the anomalies query and its run per connection`

---

### Task 5: The ANOMALIES page

**Files:**
- Create: `apps/frontend/src/components/anomalies-view/AnomaliesView.tsx`. This is the page: header, toolbar (range picker, Reset zoom, Line/Area toggle, Fences switch, TimeSeries link), chart panel, summary, table, form.
- Create: `apps/frontend/src/components/anomalies-view/anomalies-query-form.tsx`. It holds the key (`RangeKeyInput`), method `Select`, the method's fields, direction `Select`, Run, Copy as command, and the status line.
- Create: `apps/frontend/src/components/anomalies-view/anomalies-chart-data.ts`
- Create: `apps/frontend/src/components/anomalies-view/anomalies-table.tsx`
- Create: `apps/frontend/src/components/anomalies-view/use-anomalies-run.ts`
- Modify: `apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts` (`export const useAnomaliesPath = () => useConnectionPath("anomalies")`)
- Modify: `apps/frontend/src/main.tsx` (lazy `AnomaliesView`, plus routes `/:clusterId/:id/anomalies` and `/:id/anomalies` next to RANGE)
- Modify: `apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx` (an **Anomalies** button after RANGE, icon `TriangleAlert`, title "Find anomalies in one time-series key with TS.OUTLIERS")
- Test: `anomalies-chart-data.test.ts`, `AnomaliesView.test.tsx`, `anomalies-query-form.test.tsx` (all in `anomalies-view/`)

**Interfaces:**
- Consumes:
  - From Task 3: `ChartOverlay` and the `QueryChartPanel` `overlay` prop.
  - From Task 4: the slice actions and selector.
  - The key-suggestion and key-picker wiring, copied from `RangeView.tsx` lines 42-77: `requestRangeKeys`, `requestRangeSeries`, `requestSeriesNames` and `requestLabelStats`.
- Produces:
  ```ts
  export function buildAnomaliesChart(run: AnomaliesRun | null, showFences: boolean, color: string):
    { chart: { series: GraphSeries[]; totalSeries: number }; overlay: ChartOverlay | null }
  export function useAnomaliesRun(connectionId: string): { run: () => void; rerun: (range: MrangeRange) => void }
  ```
  - `useAnomaliesRun` resolves the range with `resolveRange(range, Date.now())` and skips the run while `validateOutliersCommand` reports errors. `rerun` runs only when a run already exists.

- [ ] **Step 1: Write the failing tests**

```ts
// anomalies-chart-data.test.ts
it("draws one series named after the run's key")         // series[0].name === "cpu:1"; points from result.points
it("turns anomalies into markers with their direction")  // signal -1 → direction -1
it("adds the band only for fence methods with Fences on") // fences + showFences true → band; showFences false or fences null → band null
it("keeps the previous result while a re-run is pending")
it("draws nothing for a missing key")                    // reason "missingKey" → series []

// anomalies-query-form.test.tsx
it("shows the threshold field with the method's default as placeholder") // zscore → "3", iqr → "1.5"
it("shows ALPHA, MAX_OUTLIERS and Hybrid/Classic for ESD instead of threshold")
it("disables Run while a field is invalid and marks the field")
it("copies the exact TS.OUTLIERS command")              // clipboard gets formatCommandLine(buildOutliersArgs(...))
it("says the result is stale after an edit")             // "Edited since the last run"

// AnomaliesView.test.tsx (render with the store, as RangeView.test.tsx does)
it("asks for a key before the first run")
it("shows 'No time series named cpu:9' for a missing key")
it("explains too few samples")                // "Not enough samples in this range to detect anomalies (needs at least 3)"
it("names TS.OUTLIERS when this module build lacks it")
  // missingCommand → "This server's valkey-timeseries module has no TS.OUTLIERS. Outlier detection needs a build that includes it."
it("explains a missing module")               // unsupported → EmptyState "TimeSeries module not available"
it("summarizes the run")                      // "2 anomalies in 1,440 samples · zscore · fences −1.2 to 8.4 · 12 ms"
it("notes a decimated line and a capped anomaly list")
  // "Showing 100,000 of 250,000 samples on the chart; every anomaly is marked." / "First 10,000 of 12,345 anomalies listed."
it("lists anomalies in time order, first 500 rows")
it("re-runs on a range change once a result exists")
```

- [ ] **Step 2: Run the tests to verify they fail**: `npm --workspace apps/frontend test -- anomalies-view`. Expected: FAIL.
- [ ] **Step 3: Implement the files listed above**
  - Follow `RangeView.tsx` for the toolbar, zoom handling (`latestRef` and `zoomOrigin`) and the unsupported state.
  - The table's Direction cell reads "▲ above" or "▼ below". Score uses 3 decimals. Time uses `formatSampleTime`.
- [ ] **Step 4: Run the tests to verify they pass**: `npm --workspace apps/frontend test -- anomalies-view timeseries-dashboard`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(anomalies): add the ANOMALIES page`

---

### Task 6: Docs

**Files:**
- Create: `docs-site/src/content/docs/features/anomalies.md`. Mirror `features/range.md` with these sections: Requirements (a valkey-timeseries build with `TS.OUTLIERS`), Query (a fields table: Key, Method, Threshold / Alpha / Max outliers / Hybrid-Classic, Direction, with the defaults above), Time range, Chart (line, ▲/▼ markers, the fence band and the Fences switch, zoom), Results (summary and table), and Limits (100,000 line points, 10,000 anomalies, the module's `ts-outliers-max-samples`, at least 3 samples).
- Modify: `docs-site/astro.config.mjs`: add `{ label: 'Anomalies', slug: 'features/anomalies' }` after RANGE (line 44).
- Modify: `docs-site/src/content/docs/features/timeseries.md` line 6: add "to find anomalies in one key, open [Anomalies](/features/anomalies/)".
- Modify: `README.md`: add an **Anomalies** bullet after RANGE (line 19).

- [ ] **Step 1: Write the docs.**
- [ ] **Step 2: Verify the docs build**: `npm --prefix docs-site run build`. Expected: the build succeeds and `/features/anomalies/` is in the output.
- [ ] **Step 3: Commit**: `docs(anomalies): document the ANOMALIES page`

---

### Task 7: Live check against a module with TS.OUTLIERS

This needs a Valkey server with the ccollie/valkey-timeseries `promql` build loaded. Upstream builds lack `TS.OUTLIERS`.

- [ ] **Step 1: Pin the module's error text.** Run these with `valkey-cli`:
  - `TS.OUTLIERS nope - +`
  - `TS.OUTLIERS` on a key with 2 samples
  - `TS.OUTLIERS` on a key with no samples in the range

  If the texts differ from `/does not exist/i` and `/at least 3/i`, update `classifyOutliersError` and the Task 2 fixtures, then commit `fix(anomalies): match the module's error text`.
- [ ] **Step 2: Check the reply shapes.** Seed a key with ~2,000 samples and a few spikes. Run each of the four methods, with both directions, on the page (`preview_start`).
  - The markers should land on the spikes.
  - ZSCORE, MODIFIED-ZSCORE and IQR should show a band. ESD should show none.
  - The table count should equal the summary count, and Copy as command should paste and run in Send Command.
- [ ] **Step 3: Check behavior on a server without TS.OUTLIERS.** Connect to the `valkey-bundle` test container. The page should show the missing-command message (Review Focus 1).
- [ ] **Step 4: Final checks.** Run `npm --workspace common test`, `npm --workspace apps/server test`, `npm --workspace apps/frontend test`, and `npx eslint common apps/server/src apps/frontend/src`. Everything should pass.

## Follow-ups (not in this plan)

- PromQL input, once PromQL returns to this line. Either `TS.OUTLIERS` gains a query input in the module, or a selector is resolved to one key with `TS.QUERYINDEX FILTER_BY_RANGE`.
- SEASONALITY (a list of periods or `AUTO`), and the remaining methods.
- A minimum-score slider that re-filters FULL scores without re-running, the way vmanomaly's threshold works.
- Anomaly details in the chart's hover tooltip.
