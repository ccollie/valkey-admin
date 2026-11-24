---
title: RANGE
description: Chart single time-series keys with TS.RANGE and compare them on one chart
---

The RANGE view runs several `TS.RANGE` queries over one time range and draws each key's samples on a single chart. Each query names one Valkey key, where an [MRANGE](/features/mrange/) query selects series by their labels. Use it to compare particular keys side by side, for example one host's raw samples next to an hourly average of another.

Open it with the **RANGE** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Each query runs `TS.RANGE`, and key completion runs `SCAN … TYPE TSDB-TYPE`.
- In cluster mode each query goes to the node that owns its key, and key completion scans every primary.

If the module is not loaded, the page explains that instead of showing an error.

## Queries

Queries are listed below the chart and named A, B, C, and so on. Add one with **Add query**; duplicate or remove one from its **⋯** menu. The eye button hides a query from the chart and skips it in **Run all**. The clipboard button next to **Run** copies the query as the exact `TS.RANGE` command it runs, on one line, ready to paste into [Send Command](/features/send-command/).

| Field | What it does |
| --- | --- |
| Key | The time-series key to read, exactly as typed (spaces included). As you type, the field suggests up to 50 time-series keys containing the text; type `*`, `?`, or `[` to use your own glob pattern instead, as in the [Key Browser](/features/key-browser/). **Cmd/Ctrl+Enter** runs the query. |
| Legend | The name of the query's line. Empty names it after the query and key, e.g. `A: cpu:host1`. |
| Aggregation | An aggregator (`avg`, `sum`, `max`, `rate`, `increase`, `irate`, `countif`, …) and a bucket such as `1m`, `30s`, or milliseconds. `countif`, `sumif`, `share`, `all`, `any`, and `none` need a condition such as `> 5`; `count` and `sum` accept one. **Fill missing** also reports empty buckets (`EMPTY`). |

**Advanced** holds the rest of `TS.RANGE`:

| Option | Argument |
| --- | --- |
| Filter by value | `FILTER_BY_VALUE min max` |
| Filter by timestamps | `FILTER_BY_TS`: only samples at these timestamps in milliseconds, separated by commas or spaces (up to 128) |
| Count | `COUNT`: the first samples, or the first buckets with an aggregation |
| Align | `ALIGN`: `start`, `end`, a timestamp, or a duration (with an aggregation) |
| Bucket timestamp | `BUCKETTIMESTAMP start`, `end`, or `mid` (with an aggregation) |
| Latest | `LATEST`: include the latest, possibly partial, compacted bucket |

A field the server would reject is marked, and that query's **Run** stays disabled until it is fixed. A key that does not exist, or that is not a time series, shows the server's error in that query's footer, for example `TSDB: the key does not exist`; the other queries keep their lines.

## Time range

All queries share one range, set with the same time range picker as the [MRANGE view](/features/mrange/#time-range), including **All data**. Changing the range, or zooming the chart, re-runs the queries that already have results.

## Chart

Every enabled query's line is drawn on the one chart, colored in order. The legend groups each line under its query, with the query's aggregation and sample count, and the legend's table view lists each line's key. Click a line in the legend to show only it; Ctrl or Cmd click hides or shows just that line. The tooltip, hover, and sample alignment work as in the [MRANGE chart](/features/mrange/#chart), and so do [zoom and pan](/features/mrange/#zoom-and-pan), with **Reset zoom** next to the range picker.

Each query's footer shows how many samples it returned and how long it took, or the server's error. If no samples fall in the range, the chart says so and offers **Show all data**.

## Limits

- Each query returns at most 100,000 samples; the footer says when there were more. Aggregate or shorten the range to see the rest. A **Count** you set yourself is sent as is when it is lower.
- Key completion lists at most 50 keys and stops after examining 20,000 keys, across all primaries in a cluster. A key it does not suggest can still be typed in full.
- Queries are kept while the app is open and reset when it reloads.
