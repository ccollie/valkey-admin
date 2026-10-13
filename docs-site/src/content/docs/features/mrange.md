---
title: MRANGE
description: Query several sets of time series with TS.MRANGE and compare them on one chart
---

The MRANGE view runs several `TS.MRANGE` queries over one time range and draws every series they return on a single chart. Use it to compare metrics, label sets, or aggregations side by side, for example raw samples next to an hourly average.

Open it with the **MRANGE** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Each query runs `TS.MRANGE`; filter completion reads `TS.METRICNAMES`, `TS.LABELNAMES`, and `TS.LABELVALUES`.
- In cluster mode the module fans each query out across shards.

If the module is not loaded, the page explains that instead of showing an error.

## Queries

Queries are listed below the chart and named A, B, C, and so on. Add one with **Add query**; duplicate or remove one from its **⋯** menu. The eye button hides a query from the chart and skips it in **Run all**. The clipboard button next to **Run** copies the query as the exact `TS.MRANGE` command it runs, on one line, ready to paste into [Send Command](/features/send-command/).

| Field | What it does |
| --- | --- |
| Filter | One [series selector](/reference/series-selectors/) per line. Each line is its own `FILTER` argument, and the server ANDs them. The editor completes metric names, labels, and values and underlines what the server would reject. **Cmd/Ctrl+Enter** runs the query. |
| Legend | A template such as `{{host}}` naming the query's series. Empty names them after the query and series key, e.g. `A: cpu:host1`. |
| Aggregation | An aggregator (`avg`, `sum`, `max`, `countif`, …) and a bucket such as `1m`, `30s`, or milliseconds. `countif`, `sumif`, `share`, `all`, `any`, and `none` need a condition such as `> 5`; `count` and `sum` accept one. **Fill missing** also reports empty buckets (`EMPTY`). |
| Group by | A label to group series by, and the reducer that combines each group. |

**Advanced** holds the rest of `TS.MRANGE`:

| Option | Argument |
| --- | --- |
| Filter by value | `FILTER_BY_VALUE min max` |
| Filter by timestamps | `FILTER_BY_TS`, up to 128 timestamps in ms, comma-separated |
| Count | `COUNT`: the most samples per series |
| Align | `ALIGN`: `start`, `end`, a timestamp, or a duration (with an aggregation) |
| Bucket timestamp | `BUCKETTIMESTAMP start`, `end`, or `mid` (with an aggregation) |
| Latest | `LATEST`: include the latest, possibly partial, compacted bucket |
| Exclude empty | `EXCLUDEEMPTY`: leave out series without samples (not with Group by) |
| Hashtags | `HASHTAG`: query only the nodes owning these hash tags (cluster only) |

A field the server would reject is marked, and that query's **Run** stays disabled until it is fixed.

## Time range

All queries share one range: the last 15 minutes to 7 days, a custom start and end, or **All data**. Changing the range re-runs the queries that already have results.

## Chart

Every enabled query's series are drawn on the one chart, colored in order and grouped by query in the legend, whose header shows the query's aggregation and series count. Click a series in the legend to show only it; Ctrl or Cmd click hides or shows just that series. The tooltip lists each series' sample nearest the cursor, so queries sampled at different times line up.

Each query's footer shows how many series it returned and how long it took, or the server's error, and **Show series** lists them with their labels, sample count, and last value; click one to show only it on the chart.

If no samples fall in the range, the chart says so and offers **Show all data**.

## Limits

- The server sends at most 100 series per query; the footer says when there were more. Narrow the filter or use Group by.
- The chart draws at most 200 series across all queries.
- Queries are kept while the app is open and reset when it reloads.
