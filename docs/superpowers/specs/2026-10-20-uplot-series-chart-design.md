# uPlot Series Chart: Design

**Status:** draft, awaiting review
**Date:** 2026-10-20
**Base branch:** `mrange-view`

## Purpose

The graphs on the PromQL page and the MRANGE view are slow and janky with many series, and you cannot zoom or pan them. Both pages draw through one shared component, `SeriesChart`, built on Recharts, which draws every point as SVG.

Replace its internals with a [uPlot](https://github.com/leeoniya/uPlot) canvas chart, modelled on the chart in the VictoriaMetrics UI (vmui). Zooming or panning re-runs the query for the new time range, the way vmui does. Also raise the series cap, since the cap exists because of Recharts' cost.

**Success:** with around a thousand series the graph draws and responds to hover without lag, and a user can drag-select, scroll-zoom, or pan to a new time window and see the query re-run for it, without losing which series they had hidden.

### References

- vmui chart: `app/vmui/packages/vmui/src/components/Chart/Line/LineChart/LineChart.tsx` in https://github.com/VictoriaMetrics/VictoriaMetrics, with `hooks/uplot/*` and `utils/uplot/*` under the same `src/`. The repository is Apache-2.0, so copying with attribution is allowed.
- uPlot is MIT (npm `uplot`, 1.6.32 at the time of writing).
- Earlier design for the pages this chart sits in: `2026-10-13-mrange-view-design.md`.

## Goals, non-goals, anti-goals

**Goals**

- Smooth drawing, hover, and legend interaction at the new series cap.
- Zoom and pan on the time axis, each re-running the page's query for the new window.
- Keep everything the current chart does that is not about Recharts: the props contract, lines and stacked modes, the legend and hidden-series behavior, the tooltip's content, hover dots, gaps for missing or NaN samples, axis formatting.

**Non-goals**

- Other charts keep Recharts: the dashboard tiles, the key browser's time series charts, `ts-trend-chart`, `area-chart`, `donut-chart`.
- vmui's legend is not copied; `GraphLegend` stays.
- No pinned tooltips (my call), y-axis range controls, graph-size selector, heatmap, or bar charts.
- No server change other than the series cap constant. Zoom state is not saved in the URL or across reloads.

**Anti-goals** (a failure even if it technically works)

- Zooming or panning clears the hidden series, or blanks and flashes the chart while the query reloads.
- A page with a handful of series looks or behaves worse than it does today.
- The tooltip or hover dots show samples that are not on the drawn lines.
- Typing `+` or `-` in a query editor zooms the chart.
- The graph dims or stops accepting gestures while a zoom reloads, or a failed or empty result leaves the page stuck on a zoomed range with no way back.

## Current state

- `components/timeseries-chart/series-chart.tsx` (Recharts) is the only chart either page uses. Both pages render `<SeriesChart series domain hidden legend onChangeLegend onHiddenChange displayMode? />`. `MrangeView.test.tsx` mocks the whole component, so swapping its insides does not touch page tests.
- Series are `GraphSeries[]` (`chart-data.ts`): each has its own sorted `points: {t, v: number | null}[]`. `null` means a missing, NaN, or infinite sample and breaks the line. Series are **not** aligned to common timestamps: the local dataset's series start a few seconds apart, and MRANGE queries can use different buckets. Today lines draw from each series' own points, and the tooltip finds each series' nearest sample within half its usual step (`pointsAt`).
- Stacked mode (PromQL only) aligns series into one row per timestamp (`buildChartRows`) and stacks the visible ones.
- Colors are `var(--chart-1)` to `var(--chart-7)`, then `hsl(...)`. A CSS variable cannot be used as a canvas color directly.
- Caps today: PromQL graph 100 series (`MAX_GRAPH_SERIES`); MRANGE chart 200 (`MAX_CHART_SERIES`), with the server also sending at most 100 per query (`MRANGE.MAX_SERIES_PER_QUERY` in `common/src/timeseries-mrange.ts`).
- Time range state:
  - **MRANGE:** `MrangeRange` is `relative`, `absolute`, or `all`. `changeRange(range)` in `MrangeView.tsx` updates the slice and re-runs all queries.
  - **PromQL:** `panel.range` (a duration in ms), `panel.endTime` (ms, `null` means now), and `panel.resolution`, set through `onChange` on `PromqlGraphTab`. A new query re-runs through `usePanelQuery`.
- `PromqlGraphTab` renders `GraphResult` with `key={JSON.stringify(query.query)}`, so any change to the query remounts it, which resets the hidden series. As written, a zoom would reset them.

## What vmui does (read from its source)

- **Gestures:** drag-select zooms in; Ctrl/Cmd + wheel zooms around the cursor; Ctrl/Cmd + left-drag pans; `+` and `-` zoom 10% unless focus is in an input or textarea; two-finger touch pinches and drags. Zooms outside minimum or maximum duration limits are ignored.
- **Re-query:** every gesture calls `setPlotScale` and then `setPeriod`. The page stores the new period and the fetch hook re-runs on that change, debounced by 300 ms. Panning updates on every mouse-move and relies on that debounce.
- **Limits:** charts draw 20 series by default (table 100, raw 1,000). The limit is a saved setting, and a warning above the chart has a "show all" toggle. The legend collapses above 100 series.

## Decisions

**Yours**

| Topic | Decision |
|---|---|
| Scope | Both the MRANGE and PromQL pages, through the shared chart |
| Source | Copy vmui's chart behavior (Apache-2.0) |
| Zoom and pan | Re-run the query for the new time range, as vmui does; not a client-side magnify |
| Series cap | Start higher and scale back if performance is bad |
| Kept as is | Legend, hidden series, stacked mode |

**My calls** (change any of them)

| Topic | Call |
|---|---|
| Gestures | vmui's: drag-select, Ctrl/Cmd + wheel, Ctrl/Cmd + drag to pan, `+`/`-`, touch. Keys act only while the pointer is over the chart or it has focus, not on the whole document |
| Live preview | The time axis follows the gesture live on the data already loaded; the query fires once when the gesture ends (selection release, pan release, or 300 ms after the last wheel or key event). vmui fires per move and debounces |
| Window limits | No narrower than 1 second and no wider than 730 days (the PromQL range stepper's bounds) |
| Reset | A "Reset zoom" button in each page's range controls, not inside the chart, so it is still there when the chart is replaced by an error or an empty state. It shows whenever the current range came from a zoom and restores the range from before the first zoom, exactly as it was (a relative MRANGE range stays relative; a PromQL end time of "now" stays "now"). Setting a range by hand clears it. The saved range lives in each page's Redux state, so it survives switching tabs |
| PromQL resolution | Zoom leaves the resolution setting alone. On Auto the step follows the window. On a fixed step the step stays, and zooming out is clamped so a query never asks for more than 11,000 steps per series (Prometheus's own limit; my number). Zooming in under a fixed step returns few points; the user changes the resolution if they want more |
| While reloading | During a zoom-triggered reload the graph stays fully opaque and interactive, with a small loading indicator. Today `PromqlResultView` dims the whole result to half opacity and blocks pointer input while a query is pending; the graph tab opts out of that, and the Table and JSON tabs keep it |
| Shared end time | A PromQL zoom sets `panel.endTime` and `panel.range`, which the Table and JSON tabs also use (as the evaluation time). That is how the End time field already behaves when edited by hand, so I accept it; Reset zoom, or the End time field's reset-to-now button, restores "now" |
| Starting caps | PromQL graph 1,000 series. MRANGE chart 1,000 and `MRANGE.MAX_SERIES_PER_QUERY` 500, keeping today's two-to-one ratio so two full queries still fit on the chart and one cannot hide every later query. Reduce after measuring |
| Tooltip | Same content as now: up to 10 series by value, "and N more", positioned beside the cursor and flipped at the edges |
| Hover dots | One per series that has a sample near the cursor, as `pointsAt` decides today |
| Hidden series | Toggle with `setSeries({ show })` where possible, not by rebuilding the chart |
| Version | `uplot` `^1.6.32` in `apps/frontend` |

## Design

### Shape

`SeriesChart` keeps its props and gains one optional one:

- `onZoom?: (window: [startMs, endMs]) => void`, called once per finished gesture. The chart never changes the range itself; the page does, and the page owns the Reset zoom button and the saved pre-zoom range (see "Re-running on zoom").

New code goes in `components/timeseries-chart/`:

| File | Responsibility |
|---|---|
| `series-chart.tsx` | Rewritten around uPlot. Creates the instance once, updates it on prop changes, resizes with its container, shows the tooltip, and reports finished gestures through `onZoom` |
| `uplot/*` | Code adapted from vmui: scale and select handling, wheel, drag, and touch handlers, and tooltip positioning. Each file keeps vmui's origin noted at the top and says what changed, as Apache-2.0 §4 requires |
| `uplot-data.ts` (name is the builder's) | Turns `GraphSeries[]` into uPlot's column format; pure and unit-tested |
| `zoom.ts` (name is the builder's) | Turns a finished gesture into a clamped window; pure and unit-tested |

### Data

uPlot wants one shared x array and one y array per series. The risk is the joined table: when series have different timestamps, one column per series over the union of all timestamps is `series × union` cells. 1,000 series with 240 distinct timestamps each could mean around 240 million cells, which is not acceptable. PromQL range results are step-aligned and join cheaply, as do MRANGE queries with a bucket; raw MRANGE samples are the problem.

Requirements, mechanism left to the builder:

- A series' missing sample (not on the union) must not break its line, while a real `null` (NaN or infinite) must. uPlot treats `null` as a break and, as I understand it, `undefined` as "no sample here"; **verify this in the spike**.
- Do not build a dense table for unaligned data beyond a budget. Past the budget, snap timestamps to a common step for display and say so in the UI; the tooltip must then agree with what is drawn.
- Stacked mode needs aligned data and keeps its current semantics: the visible series stack, hidden ones drop out.

### Rendering

- Resolve each series' color to a real value before drawing (`getComputedStyle` for `var(--chart-N)`), and again when the theme changes. The legend keeps using the CSS variable.
- X ticks use `axisTimeFormatter(span)`, y ticks `formatAxisValue`, 1.5 px lines, a dashed horizontal grid, and the theme's border and muted colors, matching the current chart.
- The y range fits the data inside the visible x window.
- Fixed height 360 inside a `figure` with `shrink-0`, so it holds its height in the MRANGE view's height-limited column; width follows the container.
- Lines mode is unstacked; stacked mode uses uPlot bands with 0.25 fill opacity.

### Re-running on zoom

| Page | A finished gesture does |
|---|---|
| MRANGE | `changeRange({ kind: "absolute", start, end })`, the same path the range picker uses. The picker then shows "Custom range" |
| PromQL | `onChange({ range: end - start, endTime: end })`. Resolution is untouched, so on Auto the step follows the window |

The chart stays mounted and keeps the previewed axis until the new data arrives. Stale replies are already dropped by request id in both pages.

**Zoom state.** Each page's Redux state (`promqlSlice` panel, `mrangeSlice` entry) gets a saved pre-zoom range, set by the first zoom, cleared by any hand-set range or by Reset zoom, and read by the page's range controls to show the Reset zoom button. It is not stored in the chart or in `GraphResult`, because both unmount when a query fails, when MRANGE shows "No samples between…", or when the PromQL tab changes. In the MRANGE empty state, Reset zoom sits next to "Show all data".

**Hidden series survive a zoom.** `GraphResult` must not remount on a zoom. Change its `key` so it only changes when the expression does (not the range, end time, or step), or move the hidden set out of the remounted component. Also, `buildGraphData` keys series by position (`s${idx}`), so a zoom that returns a different set or order of series would hide different series. Key series by their label set, and keep a series' color stable across a zoom for as long as it is still in the result. Check MRANGE's keys for the same problem.

**MRANGE range picker.** Its Custom Start and End inputs take their values once, when they mount. After a zoom sets an absolute range they must show it, and show seconds, since a zoomed window can be shorter than a minute.

### Series cap

Set `MAX_GRAPH_SERIES` to 1,000, `MAX_CHART_SERIES` to 1,000, and `MRANGE.MAX_SERIES_PER_QUERY` to 500, and update the docs that quote them. The server cap raises the websocket payload for MRANGE (up to 500 series per query); check the payload on the largest local result. The collapsed "Show series" table in each MRANGE query row lists every series it returned; check it stays usable at 500 rows. The legend already collapses a group above 50 series (`LEGEND_COLLAPSE_SERIES_LIMIT`).

## Also changes (per AGENTS.md)

- `docs-site/src/content/docs/features/mrange.md` ("Chart" and "Limits"; the 100 and 200 figures) and `features/promql-query.md` ("Graph"; the 100 figure): add the zoom and pan gestures and Reset zoom, and the new caps. Check `README.md` and `features/timeseries.md` for anything that now reads wrong.
- Attribution: file headers as above, and the repo's `NOTICES` file if it is generated from a script (check how it is built before editing it by hand).
- `apps/frontend/package.json` and the lockfile for `uplot`, plus its stylesheet import.

## Tests

Pure functions (data conversion, gesture to window, cap handling) get unit tests. jsdom has no canvas, so component tests mock `uplot`, as page tests already mock `SeriesChart`. Assert that a gesture calls `onZoom` once with the right window, that the Reset zoom button appears (also over an error or an empty result) and restores the earlier range, that a zoom keeps the hidden series, and that a fixed PromQL step clamps a zoom-out.

## Verification

Use the local dataset: about 121k series, 240 samples each, roughly 15 s apart over the hour starting 2026-10-20 01:10 UTC (relative ranges are empty because the data is old; use an absolute range). Measure at 100, 500, 1,000, and 2,000 series, aligned (PromQL) and raw unaligned (MRANGE), and in stacked mode. Proposed targets, my numbers: draw 1,000 series × 240 samples in under 500 ms; hover work under about 16 ms per mouse-move; a zoom or pan preview that feels continuous. If a target fails, scale the cap back and record the number the measurement supports.

## Order of work

1. **Spike (throwaway):** uPlot with the local data, to settle the three risks above (`undefined` versus `null`, unaligned memory, canvas colors) and see real numbers. Decide the data approach from what it shows.
2. Chart with hover, tooltip, and legend wiring, no zoom yet; swap it in; update tests.
3. Zoom and pan gestures and the page wiring, including the `key` fix and Reset zoom.
4. Raise the caps, run the measurements, and tune.
5. Docs and attribution.

## Left to the builder

File names and splits inside `timeseries-chart/`; how hover dots are drawn (uPlot cursor points or a draw hook); how the preview and commit steps are timed; how theme changes are detected; the snapping rule and budget for unaligned data; the stacked mode's treatment of missing samples if it differs from today's.
