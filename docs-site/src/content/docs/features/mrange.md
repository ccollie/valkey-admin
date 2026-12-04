---
title: MRANGE
description: Query several sets of time series with TS.MRANGE and compare them on one chart
---

The MRANGE view runs several `TS.MRANGE` queries over one time range and draws every series they return on a single chart. Use it to compare metrics, label sets, or aggregations side by side, for example raw samples next to an hourly average. To chart particular keys by name instead, use [Range](/features/range/).

Open it with the **MRANGE** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Each query runs `TS.MRANGE`; filter completion reads `TS.METRICNAMES`, `TS.LABELNAMES`, and `TS.LABELVALUES`, and the [metrics explorer](#metrics-explorer) reads `TS.LABELSTATS`.
- In cluster mode the module fans each query out across shards.

If the module is not loaded, the page explains that instead of showing an error.

## Queries

Queries are listed below the chart and named A, B, C, and so on. Add one with **Add query**; duplicate or remove one from its **⋯** menu. The eye button hides a query from the chart and skips it in **Run all**. The clipboard button next to **Run** copies the query as the exact `TS.MRANGE` command it runs, on one line, ready to paste into [Send Command](/features/send-command/).

| Field | What it does |
| --- | --- |
| Filter | One [series selector](/reference/series-selectors/) per line. Each line is its own `FILTER` argument, and the server ANDs them. The editor completes metric names, labels, and values and underlines what the server would reject. **Cmd/Ctrl+Enter** runs the query. |
| Legend | A template such as `{{host}}` naming the query's series. Empty names them after the query and series key, e.g. `A: cpu:host1`. |
| Aggregation | An aggregator (`avg`, `sum`, `max`, `rate`, `increase`, `irate`, `countif`, …) and a bucket such as `1m`, `30s`, or milliseconds. `countif`, `sumif`, `share`, `all`, `any`, and `none` need a condition such as `> 5`; `count` and `sum` accept one. **Fill missing** also reports empty buckets (`EMPTY`). |
| Group by | A label to group series by, and the reducer that combines each group. The **×** beside them, or emptying the label, turns grouping off. |

**Advanced** holds the rest of `TS.MRANGE`:

| Option | Argument |
| --- | --- |
| Filter by value | `FILTER_BY_VALUE min max` |
| Count | `COUNT`: the most samples per series |
| Align | `ALIGN`: `start`, `end`, a timestamp, or a duration (with an aggregation) |
| Bucket timestamp | `BUCKETTIMESTAMP start`, `end`, or `mid` (with an aggregation) |
| Latest | `LATEST`: include the latest, possibly partial, compacted bucket |
| Exclude empty | `EXCLUDEEMPTY`: leave out series without samples (not with Group by) |
| Hashtags | `HASHTAG`: query only the nodes owning these hash tags (cluster only) |

A field the server would reject is marked, and that query's **Run** stays disabled until it is fixed.

### Metrics explorer

The book icon at the right of a query's Filter opens the metrics explorer, which builds a selector from what the server holds:

1. Pick a metric from the list of metric names, ranked by series count. **Use metric** takes the bare name.
2. Narrow it by labels: each label shows how many values it has. Click a label to list its values with their series counts (labels you have already filtered on start open). Click a value, or use **Filter…** for another operator, and the matching series count updates. **Use selector** takes the result, such as `cpu{host="a"}`.

Opened on a line that already holds a selector, the explorer starts from its metric and matchers. Accepting replaces only the selector under the cursor (its line, or every line of a selector that spans several), so the other lines keep their filters; **Cmd/Ctrl+Z** undoes it. Closing the explorer (✕ or Escape) leaves the filter as it was; Escape inside a **Filter…** editor only cancels that editor. Accepting does not run the query.

The counts come from `TS.LABELSTATS` in [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries), at most 1,000 entries per request.

## Time range

All queries share one range, set with the same time range picker as the [PromQL Graph tab](/features/promql-query/#time-range): **Last 5 minutes** to **Last 1 year** ending now, **Today**, **Yesterday**, a From and To typed or picked from a calendar, or **All data**, which this view adds to the list. Changing the range, or [zooming the chart](#zoom-and-pan), re-runs the queries that already have results.

## Chart

Every enabled query's series are drawn on the one chart, colored in order and grouped by query in the legend, whose header shows the query's aggregation and series count. By default each series is filled down to zero as a translucent area; the **Line** and **Area** buttons at the top right of the page switch between plain lines and filled areas, and the choice is kept while the app is open. Click a series in the legend to show only it; Ctrl or Cmd click hides or shows just that series. Hovering a series in the legend draws its line thicker. The tooltip lists the values of the series nearest the cursor, highest first (up to 10, then "and N more"), and a dot on each line marks the sample it shows, so queries sampled at different times line up. The line nearest the cursor is drawn thicker too.

When many series are drawn together and their samples fall at different times, as raw samples often do, the chart aligns the samples to a common step to stay responsive and says so under the chart: "Samples aligned to 15s for display." The lines and the tooltip then use the aligned samples.

Each query's footer shows how many series it returned and how long it took, or the server's error, and **Show series** lists them with their labels, sample count, and last value; click one to show only it on the chart.

If no samples fall in the range, the chart says so and offers **Show all data**, and **Reset zoom** after a zoom.

### Zoom and pan

| Gesture | What it does |
| --- | --- |
| Drag across the chart | Zooms into the region you drag over. |
| Ctrl (Cmd on macOS) + scroll | Zooms in or out around the cursor. |
| Ctrl (Cmd) + drag | Pans along the time axis. |
| `+` and `-` | Zoom in and out by 10% of the window at each end while the pointer is over the chart. They do nothing in text fields and editors. |
| Two-finger touch | Pinch to zoom, drag to pan. |

The axis follows a gesture straight away, and the queries run once when it finishes: on release for a drag and a pan, and about 300 ms after the last scroll or key press. The window is never narrower than 1 second or wider than 730 days.

A zoom or pan sets the shared range to a custom range, which the range picker shows as the new From and To, to the second, and re-runs the queries that already have results. Hidden series stay hidden. **Reset zoom** appears next to the range picker and restores the range from before the first zoom; a range ending now, such as **Last 1 hour**, returns as one. Choosing a range by hand clears it.

## Limits

- The server sends at most 500 series per query; the footer says when there were more. Narrow the filter or use Group by.
- The chart draws at most 1,000 series across all queries; an alert above the chart says when there were more.
- Queries are kept while the app is open and reset when it reloads.
