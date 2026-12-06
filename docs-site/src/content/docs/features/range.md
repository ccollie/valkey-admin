---
title: Range
description: Chart single time-series keys with TS.RANGE and compare them on one chart
---

The Range view runs several `TS.RANGE` queries over one time range and draws each key's samples on a single chart. Each query names one Valkey key, where an [MRANGE](/features/mrange/) query selects series by their labels. Use it to compare particular keys side by side, for example one host's raw samples next to an hourly average of another.

Open it with the **RANGE** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Each query runs `TS.RANGE`, key completion runs `SCAN … TYPE TSDB-TYPE`, and the key picker runs `TS.MGET WITHLABELS`.
- In cluster mode each query goes to the node that owns its key, key completion scans every primary, and the key picker's search is answered by every shard.

If the module is not loaded, the page explains that instead of showing an error.

## Queries

Queries are listed below the chart and named A, B, C, and so on. Add one with **Add query**; duplicate or remove one from its **⋯** menu. **Find anomalies** in the same menu opens [Anomalies](/features/anomalies/) on the query's key over the page's time range (the zoomed range, if the chart is zoomed); the query's aggregation, filters, and other options are not carried over, since `TS.OUTLIERS` scores raw samples. Press **Run** there to score the key. The eye button hides a query from the chart and skips it in **Run all**. The clipboard button next to **Run** copies the query as the exact `TS.RANGE` command it runs, on one line, ready to paste into [Send Command](/features/send-command/).

| Field | What it does |
| --- | --- |
| Key | The time-series key to read, exactly as typed (spaces included). Once you have typed three characters, the field suggests up to 50 time-series keys containing the text; type `*`, `?`, or `[` to use your own glob pattern instead, as in the [Key Browser](/features/key-browser/). **Cmd/Ctrl+Enter** runs the query. The filter button at the right of the field opens the [key picker](#pick-a-key-by-labels). |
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

A field the server would reject is marked, and that query's **Run** stays disabled until it is fixed. A key that does not exist, or that is not a time series, shows the server's error in that query's footer, such as that the key does not exist; the other queries keep their lines.

## Pick a key by labels

Keys often say little about what they hold (`k8s:go_threads:ts:10296`), while their labels say which pod or host they measure. The filter button at the right of a query's **Key** field opens **Pick a key**, which finds a key by its labels:

1. Write a [series selector](/reference/series-selectors/), such as `go_threads{pod="coredns-94lv9sr2wz-z2mvv"}`. It is the same editor as the [Cardinality Explorer](/features/cardinality-explorer/)'s, with name completion and the [metrics explorer](/features/cardinality-explorer/#metrics-explorer) button. The search runs `TS.MGET WITHLABELS FILTER <selector>` once you stop typing, or straight away on **Enter**.
2. The matching series are listed by key. Labels every match shares are shown once, after **All share:**; each row shows only the labels that tell it apart. **Search keys and labels** narrows the list by any text in a key or a label value.
3. Click a series, or move to it with the arrow keys and press **Enter**. Its key goes into the query's **Key** field. The query does not run until you run it.

The picker remembers the last selector while the page is open, so each query's picker starts from it. A selector the server rejects, such as one with no positive matcher, shows the server's message under the selector.

## Time range

All queries share one range, set with the same time range picker as the [MRANGE view](/features/mrange/#time-range), including **All data**. Changing the range, or zooming the chart, re-runs the queries that already have results.

## Chart

Every enabled query's line is drawn on the one chart, colored in order. By default each line is filled down to zero as a translucent area; the **Line** and **Area** buttons at the top right of the page switch between plain lines and filled areas, and the choice is kept while the app is open. A simple legend under the chart names each line, by the query's **Legend** or else its ref and key, next to the line's color. Click a line in the legend to show only it; Ctrl or Cmd click hides or shows just that line. Hovering a legend entry, or tabbing to it, draws its line thicker. The tooltip, hover, and sample alignment work as in the [MRANGE chart](/features/mrange/#chart), and so do [zoom and pan](/features/mrange/#zoom-and-pan), with **Reset zoom** next to the range picker.

Once a query has run, its header shows how many samples it returned and how long it took, next to the clipboard button, for example `1,440 samples · 12 ms`. The footer under the query says when it has not run yet, is running, or failed with the server's error, and notes when the query was edited since its last run. Below **Advanced**, a collapsed **Samples** section lists what the latest run returned, newest first, in three columns: **Time**, **Timestamp** (milliseconds since the epoch, as `TS.RANGE` takes them), and **Value**. With an aggregation the first column is **Bucket start** and the value column is named by the aggregator, and an empty bucket from **Fill missing** reads `empty`. The table shows the newest 1,000 rows; the section's title gives the count, and says when it shows only part of it. A failed run has no Samples section. If no samples fall in the range, the chart says so and offers **Show all data**.

## Limits

- Each query returns at most 100,000 samples; the footer says when there were more. Aggregate or shorten the range to see the rest. A **Count** you set yourself is sent as is when it is lower.
- Key completion starts at the third character, lists at most 50 keys, and stops after examining 20,000 keys, across all primaries in a cluster. A key it does not suggest can still be typed in full.
- The key picker lists at most 1,000 series and says how many matched in all. The search box filters only the series listed; narrow the selector to find the rest.
- Queries are kept while the app is open and reset when it reloads.
