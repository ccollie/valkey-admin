# uPlot Series Chart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Recharts internals of the shared `SeriesChart` with a uPlot canvas chart that stays smooth at around a thousand series and lets users zoom and pan, re-running the PromQL or MRANGE query for the new time window.

**Architecture:** `SeriesChart` (`apps/frontend/src/components/timeseries-chart/series-chart.tsx`) keeps its props and gains `onZoom` and `maxZoomSpan`. New pure modules do the data join (`uplot-data.ts`), the window math (`zoom.ts`), and the DOM gestures (`chart-gestures.ts`). Each page owns the range, so a finished gesture calls `onZoom`, and the page sets its range through the path its own range controls use. The pre-zoom range is saved in each page's Redux state, with Reset zoom in the page's controls.

**Tech Stack:** React 19, TypeScript (strict), Redux Toolkit, uPlot `^1.6.32`, next-themes, Vitest + Testing Library (jsdom, no canvas).

**Spec:** `docs/superpowers/specs/2026-10-20-uplot-series-chart-design.md`

**The spec's separate spike is replaced.** Its three questions were settled from the uPlot 1.6.32 source: `findGaps` breaks a line only at `=== null`, so `undefined` bridges a missing sample; `ms: 1` makes x values milliseconds; and the table-size risk is handled by the cell budget in Task 2. Colors are resolved in Task 5, which ends with a browser check.

## Global Constraints

- Dependency: `uplot` `^1.6.32` in `apps/frontend`. Recharts stays; other charts use it.
- Only `SeriesChart` and the MRANGE and PromQL graph pages change. Do not touch the dashboard tiles, key browser charts, `ts-trend-chart`, `area-chart`, or `donut-chart`. `GraphLegend` stays.
- Series caps: `MAX_GRAPH_SERIES` 1,000; `MAX_CHART_SERIES` 1,000; `MRANGE.MAX_SERIES_PER_QUERY` 500.
- Zoom window: no narrower than 1 second, no wider than 730 days. PromQL fixed or custom step: at most 11,000 steps per series.
- One query per gesture. Drag-select and pan commit on release; wheel and `+`/`-` commit 300 ms after the last event.
- Gestures: drag-select zoom; Ctrl/Cmd + wheel zooms around the cursor; Ctrl/Cmd + left-drag pans; `+`/`-` zoom 10%, only while the pointer is over the chart or it has focus, and never in an input, textarea, or contenteditable; two-finger touch pinches and drags.
- Chart: `figure` of height 360 with `shrink-0`; 1.5 px lines; stacked fill at 0.25 opacity; the existing tick formatters (`axisTimeFormatter`, `formatAxisValue`); colors resolved from CSS variables and re-resolved on theme change.
- Attribution: a file adapted from vmui starts with a comment naming its origin (`app/vmui/packages/vmui/src/...` in VictoriaMetrics/VictoriaMetrics, Apache-2.0) and what changed.
- Docs change in the same work (AGENTS.md): `docs-site/src/content/docs/features/mrange.md` and `features/promql-query.md`, and a check of `README.md` and `features/timeseries.md`.
- Commits are conventional (`feat:`, `fix:`, `docs:`) with no `Co-Authored-By` trailer (the project owner's preference).
- Commands, run from the repo root. Test one file: `npm --workspace apps/frontend run test:run -- <path>`. Typecheck: `npx tsc -p apps/frontend/tsconfig.app.json --noEmit`. Lint: `npx eslint <changed paths>`; do not run `npm run lint`, which fixes the whole repo.

## Review Focus

Inputs the spec implies but its tests do not name, most likely to bite first. Each has a test in the task shown.

1. Every series hidden, or no series at all: the chart renders empty and nothing throws (Tasks 2 and 5).
2. A series with a single sample, or only gaps: it appears in the table and the tooltip without breaking the others (Task 2).
3. Duplicate or unsorted timestamps inside a series: uPlot needs ascending x (Task 2).
4. A zoom into a window with no samples, or narrower than the sampling step: Reset zoom stays reachable and nothing crashes (Tasks 9 and 10).
5. Rapid repeated wheel or key events, and a pan that never moved: exactly one query, or none (Task 4).

---

### Task 1: Dependency and stable series identity

PromQL series are keyed by position (`s${idx}`) and colored by index, so a zoom that changes the result would move hidden state and colors onto other series.

**Files:**
- Modify: `apps/frontend/package.json`, `package-lock.json`
- Modify: `apps/frontend/src/components/timeseries-chart/chart-data.ts` (+ `chart-data.test.ts`)
- Modify: `apps/frontend/src/components/promql-query/promql-graph-data.ts` (+ `promql-graph-data.test.ts`)
- Modify: `apps/frontend/src/components/mrange-view/mrange-chart-data.ts` (+ `mrange-chart-data.test.ts`)
- Modify: `apps/frontend/src/components/promql-query/promql-graph-tab.tsx` (`GraphResult`), `apps/frontend/src/components/mrange-view/MrangeView.tsx`

**Interfaces:**
- Produces, in `chart-data.ts`:
  ```ts
  export type ColorFor = (key: string) => string
  // The nth distinct key it is asked about gets seriesColor(n); a known key keeps its color.
  export function createColorAssigner(): ColorFor
  ```
- Produces: `buildGraphData(matrix, expr, maxSeries?, grid?, colorFor: ColorFor = createColorAssigner())` and `buildMrangeChart(queries, runs, maxSeries?, colorFor: ColorFor = createColorAssigner())`. PromQL series keys become `formatSeries(metric)`, with `#2`, `#3` appended to repeats of the same label set. MRANGE keys already are `${ref}:${name}`.

- [ ] **Step 1: Install**: `npm install uplot@^1.6.32 --workspace apps/frontend`; confirm `apps/frontend/package.json` and `package-lock.json` changed.
- [ ] **Step 2: Write failing tests**:
  - `chart-data.test.ts` "createColorAssigner colors keys in first-seen order and repeats a known key's color": `colorFor("a") === seriesColor(0)`, `colorFor("b") === seriesColor(1)`, `colorFor("a") === seriesColor(0)`.
  - `promql-graph-data.test.ts`: change the existing expectations from `s0`/`s1` to `a{}` and `b{job="x"}` (and the row field names); add "keeps a series' key and color when the result changes": build `[A, B]` then `[B]` with one shared `colorFor`; B's `key` and `color` are equal in both. Add "suffixes a repeated label set": two identical metrics give keys `a{}` and `a{}#2`.
  - `mrange-chart-data.test.ts` "keeps a series' color when an earlier series disappears" using one shared `colorFor` across two builds.
- [ ] **Step 3: Run them to see failures**: `... test:run -- src/components/timeseries-chart/chart-data.test.ts src/components/promql-query/promql-graph-data.test.ts src/components/mrange-view/mrange-chart-data.test.ts`. Expected: FAIL (`createColorAssigner` not exported; key assertions differ).
- [ ] **Step 4: Implement** the signatures above. In `GraphResult` and `MrangeView` hold one assigner per mounted component (`useRef(createColorAssigner()).current`) and pass it to the builders.
- [ ] **Step 5: Run the same tests**: Expected: PASS. Then typecheck and lint the changed files.
- [ ] **Step 6: Commit**: `git add -A apps/frontend package-lock.json && git commit -m "feat: key and color chart series by identity, add uplot"`.

---

### Task 2: Aligned data for uPlot

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/uplot-data.ts`, `uplot-data.test.ts`

**Interfaces:**
- Consumes: `GraphSeries`, `ChartPoint`, `typicalStep` from `chart-data.ts`.
- Produces:
  ```ts
  import type uPlot from "uplot"
  export const MAX_TABLE_CELLS = 4_000_000
  export interface UplotTable {
    // [xs in ms, ...one y array per input series, in order]; undefined = no sample, null = a gap.
    data: uPlot.AlignedData
    // The series as drawn: snapped to snapStep when that is not null.
    series: GraphSeries[]
    // ms; null when samples keep their own times.
    snapStep: number | null
  }
  export function buildUplotData(series: GraphSeries[], maxCells?: number): UplotTable
  // Cumulative sum down the series in order; undefined and null count as 0. The first series is the bottom.
  export function stackData(data: uPlot.AlignedData): uPlot.AlignedData
  ```

- [ ] **Step 1: Write failing tests** (`buildUplotData` unless noted):
  - "joins series that share timestamps": `[{1000:1,2000:2},{1000:3,2000:4}]` gives `data` `[[1000,2000],[1,2],[3,4]]`, `snapStep` `null`.
  - "uses undefined where a series has no sample and null where its sample is a gap": A at 1000 and 2000 (1, 2), B at 2000 and 3000 (5, null) gives `[[1000,2000,3000],[1,2,undefined],[undefined,5,null]]`.
  - "sorts samples and lets the last duplicate timestamp win": points `[2000:2, 1000:1, 1000:9]` gives xs `[1000,2000]`, ys `[9,2]`.
  - "keeps a lone sample and an all-null series": one series with a single point, another with only null values; both appear in `data`.
  - "returns only the x array for no series": `buildUplotData([]).data` equals `[[]]`.
  - "snaps to the typical step when the table would exceed the budget": three series of four samples at `0,1000,2000,3000` / `100,1100,2100,3100` / `200,1200,2200,3200`, `maxCells` 12: `snapStep` 1000, xs `[0,1000,2000,3000]`, and `series[i].points` hold the snapped times (the last sample in a bucket wins).
  - "doubles the step until the table fits": same input, `maxCells` 6: `snapStep` 2000, xs `[0,2000]`.
  - `stackData`: "adds each series onto those below it, counting undefined and null as zero": `[[1,2,3],[1,2,3],[10,undefined,null]]` gives `[[1,2,3],[1,2,3],[11,2,3]]`.
- [ ] **Step 2: Run**: `... test:run -- src/components/timeseries-chart/uplot-data.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the signatures. Estimate cells as `distinct timestamps × series`; snap by flooring each timestamp to a multiple of the step, starting from the median of the series' non-zero `typicalStep`s (1000 if none) and doubling until the table fits. Build `data` with typed values as the interface says; do not use `uPlot.join`.
- [ ] **Step 4: Run the tests.** Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: join chart series into a uPlot table within a cell budget`.

---

### Task 3: Window math

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/zoom.ts`, `zoom.test.ts`

**Interfaces:**
- Consumes: `GraphResolution` type from `@/state/valkey-features/promql/promqlSlice`.
- Produces:
  ```ts
  export type TimeWindow = [start: number, end: number]
  export const MIN_ZOOM_SPAN = 1_000
  export const MAX_ZOOM_SPAN = 730 * 86_400_000
  export const MAX_STEPS_PER_SERIES = 11_000
  // null when narrower than MIN_ZOOM_SPAN; wider than maxSpan is narrowed around its center.
  export function clampWindow(window: TimeWindow, maxSpan?: number): TimeWindow | null
  // anchor is the cursor's fraction (0..1) of the width; the time under it stays put. One notch scales the span by 0.9.
  export function zoomAround(window: TimeWindow, anchor: number, zoomIn: boolean): TimeWindow
  export function shiftWindow(window: TimeWindow, delta: number): TimeWindow
  // 10% off each end (zoom in) or added to each end (zoom out).
  export function stepZoom(window: TimeWindow, zoomIn: boolean): TimeWindow
  export function maxSpanForStep(resolution: GraphResolution): number
  ```
  The wheel and key math is adapted from vmui's `useReadyChart.ts` and `useZoomChart.ts`; start the file with the attribution comment.

- [ ] **Step 1: Write failing tests**: `zoomAround([0,1000], 0.5, true)` is `[50,950]`; `zoomAround([0,1000], 0, true)` is `[0,900]`; zooming out at 0.5 gives span `1000/0.9` centered on 500 (`toBeCloseTo`); `stepZoom([0,1000], true)` is `[100,900]` and out is `[-100,1100]`; `shiftWindow([0,1000], 250)` is `[250,1250]`; `clampWindow([0,999])` is `null`; `clampWindow([0, 800 days])` has span `MAX_ZOOM_SPAN` and the same center; a normal window is returned unchanged; `maxSpanForStep({type:"auto",density:"medium"})` is `MAX_ZOOM_SPAN`, `{type:"fixed",step:10_000}` is `110_000_000`, and `{type:"custom",step:1e9}` is `MAX_ZOOM_SPAN`.
- [ ] **Step 2: Run**: Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the signatures.
- [ ] **Step 4: Run.** Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: add time window math for chart zoom and pan`.

---

### Task 4: Gestures

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/chart-gestures.ts`, `chart-gestures.test.ts`

**Interfaces:**
- Consumes: `TimeWindow`, `zoomAround`, `stepZoom`, `shiftWindow`, `clampWindow`, `MAX_ZOOM_SPAN` from `zoom.ts`.
- Produces:
  ```ts
  // The part of a uPlot instance the gestures use.
  export interface GestureChart {
    over: HTMLElement
    cursor: { left?: number | null }
    select: { left: number; width: number }
    posToVal(pos: number, scale: string): number
  }
  export interface GestureOptions {
    getWindow: () => TimeWindow // what the axis shows now
    getMaxSpan: () => number
    preview: (window: TimeWindow) => void // the axis follows the gesture
    commit: (window: TimeWindow) => void // once per finished gesture
    commitDelayMs?: number // default 300
  }
  // From the drag selection; null when empty.
  export function selectedWindow(u: GestureChart): TimeWindow | null
  // Returns a function that removes every listener.
  export function attachGestures(u: GestureChart, options: GestureOptions): () => void
  ```
  Adapted from vmui's `useReadyChart.ts`, `useDragChart.ts`, and `useZoomChart.ts`; attribution comment at the top. One change: panning has no speed factor, so the content follows the pointer.

- [ ] **Step 1: Write failing tests** (jsdom; a fake chart whose `over.getBoundingClientRect` reports width 1000; `vi.useFakeTimers()`):
  - "Ctrl+wheel previews at once and commits once, 300 ms after the last event": three wheel events, `preview` called three times, `commit` not yet; after `advanceTimersByTime(300)`, `commit` called once with the last previewed window. This is Review Focus 5.
  - "ignores a wheel without Ctrl or Meta" (no preview, `preventDefault` not called); "calls `preventDefault` on a handled wheel".
  - "Ctrl-drag pans and commits on release": window `[0,10000]`, mousedown with ctrl at clientX 100, mousemove to 200 previews `[-1000,9000]`; mouseup commits that window once; a mouseup without movement does not commit; a mousedown without ctrl does nothing; after mouseup, further mousemoves do nothing.
  - "`+` and `-` zoom 10% only with the pointer over the chart": keydown after `mouseenter` previews and commits after 300 ms; after `mouseleave` nothing; keydown whose target is an `<input>`, a `<textarea>`, or inside `[contenteditable="true"]` does nothing.
  - "ignores a gesture that would leave a window under one second" (no preview, no commit).
  - "pinching two fingers closer zooms out and commits once after the delay" (synthetic `touchstart` and `touchmove` carrying a `touches` array of two points).
  - "removes its listeners when detached" (events after detach do nothing).
  - `selectedWindow`: "converts a selection to a window and returns null when its width is 0".
- [ ] **Step 2: Run**: `... test:run -- src/components/timeseries-chart/chart-gestures.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the two functions. Debounce the commit for wheel, keys, and touch; pan commits on mouseup only if the pointer moved; the pointer-over-chart state comes from `mouseenter` and `mouseleave` on `u.over`.
- [ ] **Step 4: Run.** Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: add vmui-style zoom and pan gestures for the chart`.

---

### Task 5: uPlot `SeriesChart` (draw, resize, theme, hidden, stacked)

Hover and gestures come in Tasks 6 and 7, so between them the chart has no tooltip.

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/chart-colors.ts`, `chart-colors.test.ts`
- Modify: `apps/frontend/src/components/timeseries-chart/series-chart.tsx` (rewrite), create `series-chart.test.tsx`
- Modify: `apps/frontend/src/components/timeseries-chart/chart-data.ts`, `chart-data.test.ts` (delete `buildChartRows` and `chartTimes` if nothing else uses them)

**Interfaces:**
- Consumes: `buildUplotData`, `stackData` (Task 2); `ColorFor` results already in `GraphSeries.color` (Task 1); `seriesExtent`, `axisTimeFormatter`, `formatAxisValue`, `formatPrometheusDuration` (from `@common/src/timeseries-promql`).
- Produces:
  ```ts
  // chart-colors.ts
  export interface ChartPalette { border: string; mutedForeground: string; background: string }
  // A color a canvas can use: var(--x) and other CSS colors are resolved through a probe element in host.
  export function resolveCssColor(color: string, host: HTMLElement): string
  export function readPalette(host: HTMLElement): ChartPalette
  ```
  `SeriesChart` props are unchanged in this task.

Behavior to implement in `series-chart.tsx`:
- Import `uplot/dist/uPlot.min.css`. Render a `figure` (`aria-label="Graph of N series"`, `className="relative w-full shrink-0"`, height 360) holding the uPlot root, then `GraphLegend` exactly as today. Under the figure, when `snapStep` is not null, a `Typography variant="bodyXs"` note: `Samples aligned to {formatPrometheusDuration(snapStep)} for display.`
- Options: `ms: 1`; `legend: { show: false }`; x scale `time: true` with its range from `domain` or `seriesExtent`; y auto-ranged to the visible x window (stacked: minimum 0); x axis labels via `axisTimeFormatter(span)`, y via `formatAxisValue`, y axis size 64; horizontal dashed grid only, in `palette.border`; each series 1.5 px, no points, `spanGaps: false`, stroke from `resolveCssColor`. Width follows the container through a `ResizeObserver` and `setSize`.
- Lines mode passes every series and uses `setSeries(i, { show })` for hidden; stacked mode passes only visible series through `stackData`, with each series filling down to the one below by `bands` and the bottom one filling to zero, fill `color-mix(in srgb, <stroke> 25%, transparent)`.
- Rebuild the instance when the series keys, display mode, or theme (`useTheme().resolvedTheme` from next-themes) change; call `setData` when only values change; call `setScale("x", ...)` when `domain` changes. With no visible series, create no instance (destroy any existing one) and still render the figure.

- [ ] **Step 1: Write failing tests**:
  - `chart-colors.test.ts`: "returns a plain color unchanged"; "resolves a var() through a probe element and removes the probe" (stub `getComputedStyle` to return `{ color: "rgb(1, 2, 3)" }`).
  - `series-chart.test.tsx` with `vi.mock("uplot")` (a fake class recording constructor options and data and exposing `setData`, `setSize`, `setSeries`, `setScale`, `destroy`, `batch`) and `vi.mock("./graph-legend")`:
    - "creates one chart with a series per input and the joined data".
    - "hiding a series calls `setSeries(i, { show: false })` and does not rebuild".
    - "creates no chart and renders the figure when every series is hidden" (Review Focus 1).
    - "rebuilds with stacked data and bands when the display mode becomes stacked".
    - "calls `setScale` when the domain changes".
    - "shows the alignment note when the data was snapped" (mock `buildUplotData` to a tiny budget).
- [ ] **Step 2: Run**: Expected: FAIL.
- [ ] **Step 3: Implement** `chart-colors.ts` and the rewritten `series-chart.tsx` as described; remove the Recharts imports from this file only.
- [ ] **Step 4: Run** both test files plus `chart-data.test.ts`. Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Check in the browser** (`npm run dev`, then http://localhost:5173): open a connection with the local dataset, the PromQL page, Graph tab, expression `go_goroutines`, Range `1h`, End time set to the data's last sample (2026-10-20 02:10 UTC, in local time). Expect: lines draw, the x axis times match the End time, toggling the light and dark theme recolors lines and axes, resizing the window resizes the chart, clicking a legend entry isolates a series.
- [ ] **Step 6: Commit**: `feat: draw the shared series chart with uPlot`.

---

### Task 6: Hover tooltip and dots

**Files:**
- Create: `apps/frontend/src/components/timeseries-chart/chart-tooltip.tsx`, `chart-tooltip.test.tsx`, `series-chart.css`
- Modify: `apps/frontend/src/components/timeseries-chart/series-chart.tsx`, `series-chart.test.tsx`

**Interfaces:**
- Consumes: `pointsAt`, `typicalStep`, `SeriesPoint` from `chart-data.ts`; `formatSampleTime`, `formatSampleValue`.
- Produces:
  ```ts
  export function tooltipPosition(
    cursor: { left: number; top: number },
    tooltip: { width: number; height: number },
    bounds: { width: number; height: number },
    gap?: number,
  ): { left: number; top: number } // right and below the cursor; flips left or up at an edge; never negative
  export function GraphTooltip(props: { time: number; entries: SeriesPoint[] }): JSX.Element | null
  ```

Behavior: `GraphTooltip` is today's tooltip moved out of `series-chart.tsx` (up to 10 series, highest values first, a color dot, a name, a value; "and N more"; null when empty). In `series-chart.tsx`, a `setCursor` hook turns the cursor into a time (`posToVal`), finds `pointsAt` over the drawn visible series (`UplotTable.series`) with `typicalStep` per series, and updates React state at most once per animation frame. Dots (lines mode only) are drawn for every entry on a transparent canvas over the plot area, radius 4, series color, 2 px ring in `palette.background`. uPlot's own cursor points are off. `series-chart.css` styles the vertical crosshair (`.u-cursor-x`: dashed, `var(--muted-foreground)`) and `.u-select`.

- [ ] **Step 1: Write failing tests**: `tooltipPosition` places right and below by default, flips left at the right edge, flips up at the bottom edge, and clamps at 0; `GraphTooltip` lists the 10 highest values in descending order with "and 2 more" for 12 entries and renders nothing for none; in `series-chart.test.tsx`, invoking the captured `setCursor` hook with a fake cursor renders the tooltip for entries near it and removes it when the cursor leaves (`left: -1`).
- [ ] **Step 2: Run**: Expected: FAIL.
- [ ] **Step 3: Implement** as described.
- [ ] **Step 4: Run.** Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Browser check**: hovering shows the crosshair, one dot per series with a sample near the cursor, and a tooltip that flips at edges; stacked mode shows no dots.
- [ ] **Step 6: Commit**: `feat: add hover tooltip and dots to the uPlot series chart`.

---

### Task 7: Gestures in `SeriesChart`

**Files:**
- Modify: `apps/frontend/src/components/timeseries-chart/series-chart.tsx`, `series-chart.test.tsx`

**Interfaces:**
- Consumes: `attachGestures`, `selectedWindow` (Task 4); `clampWindow`, `MAX_ZOOM_SPAN`, `TimeWindow` (Task 3).
- Produces: two optional `SeriesChartProps`:
  ```ts
  // Called once per finished gesture with a window already clamped to the limits.
  onZoom?: (window: TimeWindow) => void
  // Widest window a gesture may reach; defaults to MAX_ZOOM_SPAN.
  maxZoomSpan?: number
  ```

Behavior: only when `onZoom` is passed, set `cursor.drag` to `{ x: true, y: false, setScale: false }` and add a `setSelect` hook that converts the selection with `selectedWindow`, clears the selection, ignores it unless `clampWindow` accepts it, previews it with `setScale("x", ...)`, and calls `onZoom`. Set `cursor.bind.mousedown` to return `null` when `ctrlKey` or `metaKey` is held, so a pan does not start a selection. Attach the gestures in the `ready` hook (`getWindow` from the x scale's min and max, `preview` is `setScale("x", ...)`, `commit` is `onZoom`) and detach them when the chart is destroyed. Ignore `domain` changes while a gesture is previewing.

- [ ] **Step 1: Write failing tests** (fake uPlot as in Task 5): "does not attach gestures or enable drag when `onZoom` is absent"; "a drag selection calls `onZoom` with the selected window and clears the selection"; "ignores a selection narrower than one second"; "the mousedown bind returns null with Ctrl held and passes through otherwise"; "attaches gestures on ready and detaches on destroy".
- [ ] **Step 2: Run**: Expected: FAIL.
- [ ] **Step 3: Implement** as described.
- [ ] **Step 4: Run.** Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: zoom and pan the series chart with vmui gestures`.

---

### Task 8: Zoom origin in Redux

**Files:**
- Modify: `apps/frontend/src/state/valkey-features/promql/promqlSlice.ts`, `promqlSlice.test.ts`
- Modify: `apps/frontend/src/state/valkey-features/mrange/mrangeSlice.ts`, `mrangeSlice.test.ts`

**Interfaces:**
- Produces: `PromqlPanel.zoomOrigin: { endTime: number | null; range: number } | null` (default `null` in `newPromqlPanel`). In `panelUpdated`, `changes` that include `range` or `endTime` without a `zoomOrigin` key set `panel.zoomOrigin = null`.
- Produces: `MrangeEntry.zoomOrigin: MrangeRange | null` (default `null` in `newEntry`). `rangeChanged` takes an optional `zoomOrigin?: MrangeRange | null` and sets `entry.zoomOrigin = zoomOrigin ?? null`.

- [ ] **Step 1: Write failing tests**: PromQL "a zoom update stores the origin": `panelUpdated` with `{ range, endTime, zoomOrigin }` leaves `zoomOrigin` set; "setting range or end time by hand clears the origin"; "changing other fields keeps it". MRANGE "a zoom range change stores the origin" and "a plain range change clears it".
- [ ] **Step 2: Run**: Expected: FAIL.
- [ ] **Step 3: Implement** the fields and reducer changes; update any typed panel or entry literals in tests and fixtures that now fail the typecheck.
- [ ] **Step 4: Run** both slice tests. Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: remember the range before a chart zoom`.

---

### Task 9: PromQL graph tab

**Files:**
- Modify: `apps/frontend/src/components/promql-query/promql-graph-tab.tsx`, `promql-result-view.tsx`
- Create: `apps/frontend/src/components/promql-query/promql-graph-tab.test.tsx`

**Interfaces:**
- Consumes: `maxSpanForStep` (Task 3), `zoomOrigin` (Task 8), `SeriesChart` `onZoom`/`maxZoomSpan` (Task 7).
- Produces: `PromqlResultView` takes `interactiveWhilePending?: boolean` (skips the `pointer-events-none opacity-50` class). `PromqlGraphTab`'s `onChange` type adds `"zoomOrigin"` to its `Pick`.

Behavior:
- The graph tab passes `interactiveWhilePending` to `PromqlResultView`; the Table and JSON tabs do not.
- `GraphResult` is keyed by `query.query.expr` only, not by the whole query, so the hidden series survive a zoom.
- `SeriesChart` gets `onZoom={([start, end]) => onChange({ range: Math.round(end - start), endTime: Math.round(end), zoomOrigin: panel.zoomOrigin ?? { endTime: panel.endTime, range: panel.range } })}` and `maxZoomSpan={maxSpanForStep(panel.resolution)}`.
- While `query?.status === PENDING`, show a small `Loader2` (`aria-label="Loading"`, animate-spin) beside the stats line.
- When `panel.zoomOrigin` is set, the controls row shows a **Reset zoom** button (`ZoomOut` icon, `size="sm"`, `variant="outline"`) calling `onChange({ range: origin.range, endTime: origin.endTime, zoomOrigin: null })`. It sits above the result view, so it also shows over an error or an empty result.

- [ ] **Step 1: Write failing tests** (mock `./use-panel-query` to return a fake query result, mock `../timeseries-chart/series-chart` to capture its props and count mounts):
  - "a zoom sets range and end time and records the origin": `onZoom([T, T + 60000])` calls `onChange` with `{ range: 60000, endTime: T + 60000, zoomOrigin: { endTime: null, range: 3600000 } }`.
  - "a second zoom keeps the first origin".
  - "Reset zoom restores range and end time, including an end time of now": `endTime: null`.
  - "no Reset zoom button without an origin".
  - "passes the step limit": fixed step 10,000 gives `maxZoomSpan` 110,000,000; auto gives `MAX_ZOOM_SPAN`.
  - "does not remount the chart when only the range changes" (rerender with a new query range but the same expression: one mount).
  - "keeps Reset zoom over a failed query and over an empty result" (Review Focus 4).
  - "does not dim the graph while pending".
- [ ] **Step 2: Run**: `... test:run -- src/components/promql-query/promql-graph-tab.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the behavior above.
- [ ] **Step 4: Run** this file plus `promql-graph-data.test.ts` and any other promql tests. Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Browser check**: on the PromQL Graph tab, drag across part of the chart: Range and End time update, the query reruns, the chart does not blank or dim, hidden series stay hidden, Reset zoom restores Range `1h` and End time. Ctrl/Cmd + scroll zooms around the cursor; Ctrl/Cmd + drag pans.
- [ ] **Step 6: Commit**: `feat: zoom and pan the PromQL graph`.

---

### Task 10: MRANGE view

**Files:**
- Modify: `apps/frontend/src/components/mrange-view/MrangeView.tsx`, `mrange-chart-panel.tsx`, `mrange-range-picker.tsx`
- Test: `MrangeView.test.tsx` (extend), create `mrange-chart-panel.test.tsx`, `mrange-range-picker.test.tsx`

**Interfaces:**
- Consumes: Task 7's `onZoom`, Task 8's `rangeChanged` `zoomOrigin`.
- Produces: `MrangeChartPanel` props gain `onZoom: (window: TimeWindow) => void` and `onResetZoom?: () => void`. `changeRange` in `MrangeView` becomes `(range: MrangeRange, zoomOrigin?: MrangeRange | null) => void`, passing `zoomOrigin` (default `null`) to `rangeChanged`.

Behavior:
- Zoom: `changeRange({ kind: "absolute", start: Math.round(start), end: Math.round(end) }, entry.zoomOrigin ?? entry.range)`.
- Reset: `changeRange(entry.zoomOrigin)`, shown as a **Reset zoom** button beside the range picker while `entry.zoomOrigin` is set, and also next to **Show all data** in the "No samples" state.
- `MrangeRangePicker`: when `range` becomes absolute from outside, the Custom Start and End inputs follow it; both inputs use `step={1}` so seconds show.

- [ ] **Step 1: Write failing tests**:
  - `MrangeView.test.tsx`: "zooming applies an absolute range, remembers the previous one, and reruns": capture the mocked chart's `onZoom` and assert the store's `range` and `zoomOrigin`; "Reset zoom restores the earlier range and clears the origin"; "a range picked by hand clears the origin".
  - `mrange-chart-panel.test.tsx`: "the no-samples state offers Show all data and Reset zoom" (Review Focus 4); "passes `onZoom` to the chart".
  - `mrange-range-picker.test.tsx`: "shows an absolute range set from outside, with seconds": render with a relative range, rerender with an absolute one, and expect the inputs to read `2026-10-20T01:10:50` and `2026-10-20T01:20:50` (the picker's local-time format).
- [ ] **Step 2: Run**: Expected: FAIL.
- [ ] **Step 3: Implement** as described.
- [ ] **Step 4: Run** all `src/components/mrange-view` tests. Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Browser check**: MRANGE page, filter `__name__=go_goroutines`, absolute range covering 2026-10-20 01:10 to 02:11 UTC: the chart draws, drag-select zooms and the picker switches to Custom range with the new times, Reset zoom restores the earlier range. Zoom into a gap to see the no-samples state with both buttons.
- [ ] **Step 6: Commit**: `feat: zoom and pan the MRANGE chart`.

---

### Task 11: Series caps

**Files:**
- Modify: `apps/frontend/src/components/promql-query/promql-graph-data.ts` (`MAX_GRAPH_SERIES = 1000`), `apps/frontend/src/components/mrange-view/mrange-chart-data.ts` (`MAX_CHART_SERIES = 1000`), `common/src/timeseries-mrange.ts` (`MAX_SERIES_PER_QUERY: 500`)
- Test: any test that hard-codes 100 or 200 (find with `grep -rn "MAX_SERIES_PER_QUERY\|MAX_CHART_SERIES\|MAX_GRAPH_SERIES\|toHaveLength(100)\|toHaveLength(200)" apps common`)

- [ ] **Step 1: Write failing tests**: change the cap assertions to the new values or, better, to the exported constants: "draws at most MAX_GRAPH_SERIES series but counts them all"; "draws at most MAX_CHART_SERIES across queries"; the server test that slices a reply at `MRANGE.MAX_SERIES_PER_QUERY`.
- [ ] **Step 2: Run** the affected tests and `npm --workspace common run build`. Expected: FAIL.
- [ ] **Step 3: Change** the three constants and their comments.
- [ ] **Step 4: Run** the frontend and server test suites for the touched files. Expected: PASS. Typecheck and lint.
- [ ] **Step 5: Commit**: `feat: raise the graph series caps for the canvas chart`.

---

### Task 12: Docs, attribution, and measurement

**Files:**
- Modify: `docs-site/src/content/docs/features/mrange.md` ("Chart", "Limits"), `features/promql-query.md` ("Graph"), `NOTICES`; check `README.md`, `features/timeseries.md`

- [ ] **Step 1: Docs**: in both pages add a "Zoom and pan" part (the gestures; the query re-runs on release; Reset zoom; the PromQL fixed-step limit; the alignment note), and update the caps: MRANGE "at most 500 series per query" and "draws at most 1,000 series across all queries"; PromQL "At most 1,000 series are graphed". Fix anything in `README.md` or `timeseries.md` that now reads wrong.
- [ ] **Step 2: NOTICES**: add `uplot@<installed version>` (MIT) in the file's existing entry format, and an entry stating the chart code adapted from VictoriaMetrics vmui (Apache-2.0) with its project URL.
- [ ] **Step 3: Measure** against the local dataset (about 121k series, 240 samples, 2026-10-20 01:10 to 02:10 UTC), with the dev server running and an absolute range or End time covering it. Record in the PR description, for 100, 500, 1,000, and 2,000 series (use `__name__=~` filters on MRANGE and `go_goroutines` on PromQL): time to draw, hover cost per mouse-move, whether a wheel or pan preview feels continuous, raw unaligned MRANGE (expect the alignment note) and stacked mode. Targets: 1,000 series × 240 samples draws in under 500 ms; hover work under about 16 ms. If a target fails, lower the three caps in Task 11's constants and the docs to the value the measurement supports.
- [ ] **Step 4: Check** the websocket payload for the largest MRANGE result (500 series in one query) in the network panel; check the collapsed "Show series" table in a query row stays usable at 500 rows.
- [ ] **Step 5: Final verification**: `npm --workspace apps/frontend run test:run`; `npx tsc -p apps/frontend/tsconfig.app.json --noEmit`; `npx eslint` on every changed file; `npm run build:frontend`. All pass.
- [ ] **Step 6: Commit**: `docs: document chart zoom and pan and the raised series caps`.
