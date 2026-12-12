---
title: PromQL
description: Evaluate PromQL expressions against the valkey-timeseries module
---

The PromQL page runs PromQL expressions against the time series in a database and shows the result as a table, a graph, or raw JSON. Use it to check what a dashboard or alert expression returns without leaving Valkey Admin.

Open it with the **PromQL** button on the [TimeSeries](/features/timeseries/) page.

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Instant queries run with `TS.QUERY` and graphs with `TS.QUERYRANGE`; autocompletion reads `TS.METRICNAMES`, `TS.LABELNAMES`, and `TS.LABELVALUES`, and the [metrics explorer](#metrics-explorer) reads `TS.LABELSTATS`.
- Queries are per logical database: they read the series of the current connection's database. In cluster mode the module fans each query out across shards.

If the module is not loaded, the page explains that instead of showing an error. If the module is loaded but the build does not include a command the page needs, the page names the missing command instead: queries report that the build has no PromQL (`TS.QUERY` / `TS.QUERYRANGE`), and a missing name lookup only turns off metric name autocompletion.

## Writing expressions

The editor highlights PromQL syntax, flags syntax errors, and completes:

- function names, aggregation operators, and keywords,
- metric names, label names, and label values from the connected server,
- past queries on this connection, offered when the cursor is at the start of the expression.

The server sends at most 1,000 names for one list. When it has more metric names than that, the editor asks it for the metric names that match what you have typed when the completion list opens (its `SEARCH` option, ignoring case, best matches first), so a metric past the first 1,000 is still offered. Label names and values are not searched in this editor; the [series selector editor](/reference/series-selectors/#editor) searches all three.

The editor also flags two things that Prometheus accepts but valkey-timeseries rejects, so you see them before you run the query:

- a grouping label that contains a colon without quotes, as in `sum by (a:b) (foo)`. Write `sum by ("a:b") (foo)` instead.
- arithmetic in a duration, such as `foo[5m+1m]`, `foo[step()]` or `foo offset (1m*2)`. Use a single duration such as `6m`. A sign is fine, as in `offset -5m`.

Press **Enter** (or click **Execute**) to run the expression and **Shift+Enter** for a new line. Each query is limited to 4.5 seconds on the server.

The metrics explorer, history, favorite, and format buttons sit at the right edge of the editor; the tree view button and **Execute** follow it, and the **⋯** menu after **Execute** holds the actions for the query panel itself.

**Format expression** (the align button in the editor) rewrites the expression in canonical form, splitting it over indented lines where it is longer than 100 characters. If the expression does not parse, a message says where.

### Metrics explorer

The book icon at the right of the editor, left of the history button, opens the same [metrics explorer](/features/cardinality-explorer/#metrics-explorer) as the Cardinality Explorer's series selector: pick a metric, narrow it by label values with series counts from `TS.LABELSTATS`, then **Use metric** or **Use selector**.

The explorer works on the vector selector under the cursor: if the cursor is on one, such as `http_requests_total{env="prod"}` in `rate(http_requests_total{env="prod"}[5m])`, the explorer starts from its metric and matchers and accepting replaces it, leaving any range, `offset`, or surrounding function in place. Otherwise the selector is inserted at the cursor, or replaces the selected text. Accepting does not run the query (**Cmd/Ctrl+Z** undoes it); closing the explorer leaves the expression as it was.

A page can hold several queries: **Add query** appends one, and **Duplicate query** and **Remove query** in the **⋯** menu copy or remove it. Queries and their results are kept per connection while you move around the app.

## Query history and favorites

Every executed expression is recorded against the connection it ran on. The history button (the clock in the editor) opens three lists, most recent first:

| List | What it holds | How long it is kept |
| --- | --- | --- |
| Session history | The last 50 queries run in this browser session | Until the browser tab (or the desktop app window) is closed |
| Saved history | The last 100 queries run on the connection | Until the connection is deleted |
| Favorites | Queries you starred | Until the connection is deleted |

Each query can be run in the panel the list was opened from, copied, starred, or removed from the list with its trash button. On the Favorites list there is no star, and the trash button deletes the favorite without touching the session or saved history. The filter box narrows the list. **Clear** empties the session or saved history after you confirm. The star button in the editor adds the expression being edited to the favorites, or removes it.

Saved history and favorites are stored with the connection in the browser, so deleting the connection deletes them. Editing a connection keeps them, even when the new host, port, or database gives it a new identity.

## Tree view

The tree button after the editor shows the executed expression as its syntax tree. Each node runs its own subexpression once the nodes below it have succeeded, and reports the number of results, how long it took, and the labels its series carry; hover over a label to see its most common values. A node whose query fails marks the nodes above it as blocked, which pins down the part of an expression that returns nothing or errors.

Range selectors are run as `last_over_time()` of themselves, which returns the same series without fetching every sample in the range.

Click a node to show its subexpression in the Table, Graph, and JSON tabs; click it again, or the root, to go back to the whole expression. A range selector or subquery node can't be graphed (see [Graph](#graph)); use the Table tab to see its samples. The [Explain](#explain) tab documents the selected node when it is a function call.

Expressions are parsed in the browser with the official PromQL grammar ([@prometheus-io/lezer-promql](https://www.npmjs.com/package/@prometheus-io/lezer-promql)) and the checks Prometheus applies after parsing, such as function argument types and where `offset` and `@` may appear. The tree view and **Format expression** also refuse the two forms that valkey-timeseries rejects.

## Table

The **Table** tab runs an instant query and lists each series with its value. Range vector selectors (for example `http_requests_total[5m]`) list every sample in the range as `value @timestamp`.

- **Evaluation time** — the time the query is evaluated at; leave it empty for now. The arrows move it by half of the graph range.
- Double click a `label="value"` pair to copy it as a label matcher.
- Results with more than 10,000 series show the first 10,000 until you ask for all of them.

## Graph

The **Graph** tab runs a range query and plots each series.

A range query needs one value per series at each step, so an expression that evaluates to a range vector (such as `http_requests_total[5m]` or a subquery) or to a string can't be graphed. The tab says so instead of running the query; the [Table](#table) tab shows the result, and wrapping a range vector in a function such as `rate()` or `avg_over_time()` makes it graphable. An expression that doesn't parse is still sent, so the error comes from the server.

| Control | What it does |
| --- | --- |
| Time range | The window the graph covers; see [Time range](#time-range). The arrows either side move it back or forward by half its length. |
| Resolution | The query step: automatic (low, medium, or high detail for the range), a fixed step, or a custom duration. A query is refused above 11,000 points per series. |
| Unstacked / Stacked / Heatmap | Draws the series as lines, as stacked areas, or, for a histogram, as a heatmap. **Heatmap** appears only when the result is histogram buckets. |

At most 1,000 series are graphed; an alert above the graph says when there were more. NaN and infinite values appear as gaps.

Hovering lists the values of the series nearest the cursor, highest first (up to 10, then "and N more"), and a dot on each line marks the sample it shows (Stacked leaves out the dots). The line nearest the cursor is drawn thicker, so you can pick it out where lines cross. If the series are too many and too finely sampled to draw as they are, the graph merges samples onto a coarser step and says so under the chart: "Samples aligned to 5m for display."

### Time range

The time range button shows the window, such as **Last 1 hour** or `2026-11-23 21:00:00 – 2026-11-23 22:00:00`, and opens a panel modeled on VictoriaMetrics' VMUI:

- **From** and **To** take a date and time as `YYYY-MM-DD HH:mm:ss`, typed or picked from the calendar beside each field. Picking a day keeps the time and moves the cursor to it. **Apply**, or Enter in a field, sets the range; a time that cannot be read, or a From after To, is refused.
- The list on the right sets a range at once: **Last 5 minutes** to **Last 1 year**, each ending now, and **Today** and **Yesterday**, the whole day.
- **Switch to now** keeps a fixed range's length and moves it to end now.
- Times are in the browser's time zone, shown with its UTC offset under the fields.
- **Cancel**, Escape, or a click outside closes the panel and keeps the range as it was.

A range ending now moves with the clock: each run queries up to the moment it runs. A range with a fixed end, typed, picked as Today or Yesterday, moved by the arrows, or set by a zoom, stays where it is.

### Heatmap

A result made only of classic histogram buckets, series with an `le` label such as `sum by (le) (rate(request_duration_seconds_bucket[5m]))`, is drawn as a heatmap until you pick Unstacked or Stacked. The pick stays for later expressions; a result that is not a histogram is always drawn as lines or a stack.

- Time runs across and buckets run up, one row per bucket, labeled with its bounds. Each column is one query step.
- **% of step** colors each cell by its share of the step's observations; **Count** colors it by the bucket's own count. Darker cells hold more (lighter in the dark theme), and the scale under the chart gives the least and most a cell holds.
- Hovering a cell shows its time, bucket range, count, and share of the step.
- Series that share their labels other than `le` make one histogram, so `sum by (le, instance) (...)` draws a heatmap for each instance, up to 20; an alert says when there were more.
- Empty buckets at the bottom and top are left out; empty buckets between them keep their rows.
- If the buckets still carry their `_bucket` metric name, they are the counters' totals since they started rather than the observations in each step, and an alert suggests wrapping the expression in `rate()` or `increase()`.

Zoom and pan work on a heatmap as they do on lines.

### Zoom and pan

| Gesture | What it does |
| --- | --- |
| Drag across the graph | Zooms into the region you drag over. |
| Ctrl (Cmd on macOS) + scroll | Zooms in or out around the cursor. |
| Ctrl (Cmd) + drag | Pans along the time axis. |
| `+` and `-` | Zoom in and out by 10% of the window at each end while the pointer is over the graph. They do nothing in text fields and editors. |
| Two-finger touch | Pinch to zoom, drag to pan. |

The axis follows a gesture straight away, and the query runs once when it finishes: on release for a drag and a pan, and about 300 ms after the last scroll or key press. The window is never narrower than 1 second or wider than 730 days.

A zoom or pan sets a fixed time range and runs the query again. The graph stays visible and responsive while it loads, and a small spinner shows above it, where the load time normally is. Hidden series stay hidden. **Reset zoom** appears in the controls row and restores the time range from before the first zoom; a range ending now returns as one. Picking a time range by hand clears it.

**Resolution** is not changed. On an automatic resolution the step follows the window. With a fixed or custom step, zooming out stops where a query would ask for more than 11,000 steps per series, and zooming in keeps the step, so a narrow window may return few points; pick a finer resolution for more.

The end of the time range is shared with the [Table](#table) and **JSON** tabs as their evaluation time, so a zoom, or a fixed range picked in the Graph tab, moves their evaluation time too. A range ending now leaves it at now. **Reset zoom** brings it back, as does the reset-to-now button in the evaluation time field.

### Legend

The legend lists each series with its min, median, max, range (max − min), and last value over the graphed range, largest median first. Click a series to show only that series; click it again (or any shown series) to bring the rest back. Hold Ctrl or Cmd while clicking to hide or show just that series. Hovering a series, or tabbing to it, draws its line thicker. Click a label matcher such as `instance="node-1"` to copy it.

| Control | What it does |
| --- | --- |
| Table view | Lists the series as a table with a column per label. The column headers stay in view as you scroll the legend. |
| Hide common labels | Leaves out labels every series in a group shares and lists them once above the group. |
| Hide statistics | Leaves out each series' statistics. |
| Group by | Groups the series by a label's value instead of listing them all under the query. Groups of more than 50 series start collapsed. |
| Legend format | Names series by a template such as `{{instance}} ({{job}})`; applied on Enter or when leaving the field. |

The legend settings belong to the panel, so they stay as you change the query or switch tabs.

## JSON

The **JSON** tab shows the instant query's result in the Prometheus API's shape (`resultType` and `result`), with timestamps in milliseconds and values as strings.

## Explain

The **Explain** tab explains the node selected in the [tree view](#tree-view), or the whole expression when none is selected, as the Prometheus UI's Explain tab does. With the tree hidden, the tab offers to show it.

For a function call, such as `rate(...)` or `histogram_quantile(...)`, the tab shows that function's section of the [Prometheus function documentation](https://prometheus.io/docs/prometheus/latest/querying/functions/), with a link to it. For other nodes it names the kind of node and leaves the explanation to function calls.

The documentation comes from the Prometheus release whose PromQL grammar the editor uses, and is bundled with Valkey Admin, so the tab works offline. It describes Prometheus: valkey-timeseries may differ in places, for example in which experimental functions it accepts. To update it after upgrading the `@prometheus-io` packages, run `npm run gen:promql-docs -w apps/frontend -- <tag>` with the matching Prometheus tag, such as `v3.17.0`.
