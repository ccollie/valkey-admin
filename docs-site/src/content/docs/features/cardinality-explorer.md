---
title: Cardinality Explorer
description: Find the metric names and labels that contribute the most time series
---

The Cardinality Explorer shows which metric names, labels, and label values account for the most time series in a database. Use it to track down the source of series growth before it turns into memory pressure.

Open it with the **Cardinality Explorer** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Statistics come from its series index via `TS.LABELSTATS` (and `TS.CARD` for the overall total when a selector is applied).
- Statistics are per logical database: the explorer reports on the database of the current connection.

If the module is not loaded, the page explains that instead of showing an error.

## Overview

The page opens with the totals for the database:

- **Total series** — the number of series in the database, or **Matching series** when a selector is applied.
- **Share of all series** — shown with a selector: the matching series as a percentage of every series in the database.
- **Label names** and **Label=value pairs** — the number of distinct label names and label/value combinations among those series.

Below the totals, tables rank the entries with the most series. Each table can be collapsed.

| Table | What it shows |
| --- | --- |
| Metric names with the most series | Series per metric name (`__name__`) |
| Labels with the most series | Series carrying each label name |
| Label=value pairs with the most series | Series per label/value combination |
| Values of "*label*" with the most series | Series per value of the focus label |

## Filtering

| Field | Description |
| --- | --- |
| Series selector | A [series selector](/reference/series-selectors/) such as `{__name__="http_requests_total", env="prod"}`. The editor completes metric names, labels and values and underlines anything the server would reject. Empty means every series. |
| Focus label | A label name whose values are broken down by series count. |
| Limit entries | How many entries each table returns (1–1000, default 10). |

Press **Run** (or Enter) to apply the fields, and **Reset** to return to the unfiltered view. While the completion list is open, Enter picks the highlighted entry instead.

### Metrics explorer

The book icon at the right of the Series selector opens the metrics explorer, which builds a selector from what the server holds:

1. Pick a metric from the list of metric names, ranked by series count. **Use metric** takes the bare name.
2. Narrow it by labels: each label shows how many values it has. Click a label to list its values with their series counts (labels you have already filtered on start open). Click a value, or use **Filter…** for another operator, and the matching series count updates. **Use selector** takes the result, such as `http_requests_total{env="prod"}`.

If the box already holds a selector, the explorer starts from its metric and matchers. Accepting replaces the box's text (**Cmd/Ctrl+Z** undoes it) without running the query; press **Run** to apply it. Closing the explorer (✕ or Escape) leaves the box as it was; Escape inside a **Filter…** editor only cancels that editor.

The explorer's counts come from its own `TS.LABELSTATS` requests (at most 1,000 entries each), so it needs the same [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module and leaves the page's tables untouched.

## Drilling Down

Select any row (or bar) to narrow the view to it. The selector is extended rather than replaced, so each step refines the previous one:

1. Selecting a **metric name** adds `__name__="…"` and shows that metric's labels and label/value pairs.
2. Selecting a **label** adds `label=~".+"` and makes it the focus label, showing its values ranked by series.
3. Selecting a **focus label value** replaces the label's `=~".+"` matcher with the chosen value.

Label/value pairs that the selector already pins are hidden, since they would only repeat the total.

## Tips

**Show tips** displays guidance for the current view, such as dropping labels with unbounded values (request paths, user or session IDs), setting a `RETENTION`, or keeping coarser series with compaction rules (`TS.CREATERULE`).
