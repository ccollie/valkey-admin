# RANGE Key Picker: Design

**Status:** approach approved in conversation; written spec awaiting review
**Date:** 2026-11-24
**Branch:** `mrange-view`

## Purpose

A RANGE query names one Valkey key, but people often know a series by its metric and labels, not by its key. Keys such as `k8s:go_threads:ts:10296` say nothing about which pod or instance they hold. The key picker lets a user find a key by writing a series selector, and then choose from the matching series by their labels.

**Success:** a user who knows `go_threads` for pod `coredns-94lv9sr2wz-z2mvv` opens the picker from a query's key field and types `go_threads{pod="coredns-94lv9sr2wz-z2mvv"}`. They see the matching key, or a short list told apart by its labels, and click one. The key field now holds that key, ready to run.

### References

- valkey-timeseries `TS.MGET`: https://github.com/opensource-for-valkey/valkey-timeseries/blob/unstable/docs/commands/ts.mget.md
- valkey-timeseries `TS.QUERYINDEX` (considered, not used): https://github.com/opensource-for-valkey/valkey-timeseries/blob/unstable/docs/commands/ts.queryindex.md
- The [RANGE view design](./2026-11-24-range-view-design.md) and the [metrics explorer design](./2026-10-26-metrics-explorer-design.md).

## Goals, non-goals, anti-goals

- **Goals:**
  - An icon button at the right of each RANGE query's key field opens a key picker dialog.
  - The top of the dialog is the same series selector as the Cardinality Explorer: highlighting, name completion, inline parse errors, and the metrics explorer popup.
  - A valid selector lists the matching keys, each with the labels that tell it apart.
  - Picking a key fills that query's key field and closes the dialog.
- **Non-goals:**
  - Picking several keys at once, or adding one query per key. (The user picks one key at a time: they know the metric and labels and want a single series.)
  - Showing samples or last values in the list.
  - Limiting results to series with data in the page's time range (`TS.MGET` has no `FILTER_BY_RANGE`).
  - Remembering the selector across page reloads.
  - Adding the picker to MRANGE or any other view.
- **Anti-goals:**
  - Changing how the key field's typed completion (SCAN … TYPE TSDB-TYPE) behaves.
  - Changing the series selector or the metrics explorer, beyond what reusing them needs.

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| 1. Key names only, from `TS.QUERYINDEX` | Simplest, and the command originally named. On real data (952 `go_threads` keys that differ only by a number) the list cannot be chosen from without narrowing the selector to one series. | Rejected. |
| 2. Keys with their labels, from `TS.MGET WITHLABELS FILTER …` | One command returns each key and its labels. It takes the same selectors and rules as `TS.QUERYINDEX`. The reply is larger (labels and the last sample per key), so the server caps the rows it sends. | **Chosen.** |
| 3. `TS.QUERYINDEX` for names, then labels per key | Same rows as option 2, with an extra command per key or a second `TS.MGET` anyway. | Rejected: slower for no gain. |

Both commands were checked against the user's local server. `TS.MGET WITHLABELS` returns a map of key → [labels, sample] in RESP3 and an array of [key, labels, sample] in RESP2.

## Design

### Key field

- A ghost icon button (lucide `ListFilter`, 16 px) sits at the right edge of the RANGE key input, inside the field's border, like the metrics explorer button in the series selector.
- Its accessible name and tooltip are "Pick a key by labels".
- It is always enabled. Typed completion in the key field stays as it is.

### Dialog

- A `ChartModal` titled "Pick a key", with the subtitle "Write a series selector, then pick a series."
- **Selector:** a single-line `SeriesFilterInput` at the top, with `lookupNames` (TS.METRICNAMES / LABELNAMES / LABELVALUES) and `labelStats` (TS.LABELSTATS), so it completes names and shows the metrics explorer button. The RANGE view builds both callbacks exactly as the MRANGE view does.
- **Starting text:** the selector the user last used in a picker on this page, while the page stays mounted; empty on the first open. The selector takes focus when the dialog opens. A carried-over selector is queried as soon as the dialog opens. *(My call.)*
- **When it queries:** 400 ms after typing stops, and at once on Enter. An empty selector does not query and shows the empty state. Only the latest query's answer is shown.
- **Accepting from the metrics explorer** puts the selector into the picker's field and queries at once. `SeriesFilterInput` gains an optional callback for an accepted explorer selector; that is the one change to it. *(My call.)*

### Results

- **Count line:** "952 series" or, when capped, "Showing the first 1,000 of 4,210 series". While a query runs, the previous list stays and a small "Searching…" note shows beside the count.
- **Common labels:** labels with the same value on every row are shown once, above the list, as "All share:" followed by `name=value` chips. They are left off the rows.
- **Rows:** each row shows the key in monospace, then the labels whose values differ across the results, as `name=value` chips. A series that lacks such a label shows nothing for it. Rows are sorted by key in natural order, so `ts:999` comes before `ts:10296`.
- **Search box:** above the list, a plain input labelled "Search keys and labels" narrows the shown rows to those whose key or any label value contains the text, case-insensitively. It filters what was returned; it does not query again.
- **Choosing:** clicking a row, or pressing Enter on a focused row, picks it. Up and Down move between rows. The dialog closes, the key field gets the key and takes focus, and the query's other fields are left as they are. The query is not run.
- **Empty states:**
  - Empty selector: "Write a series selector to find keys, e.g. `go_threads{pod=\"…\"}`."
  - No matches: "No series match this selector."
  - No rows left after the search box: "No series match the search."
- **Errors** replace the list and show under the selector, in the row's error style:
  - The module's own text for a bad selector, including "please provide at least one matcher".
  - "The search timed out: narrow the selector" on a command timeout.
  - The TimeSeries-module-missing message the RANGE view already uses. It shows inside the dialog only; the page does not switch to its "module not available" state. *(My call.)*

### Server

- A new websocket action pair in `VALKEY.RANGE`: `seriesRequested`, answered by `seriesFulfilled` or `seriesFailed`. The payload carries `connectionId`, `requestId` and `selector`.
- The handler sends `TS.MGET WITHLABELS FILTER <selector>`. The selector goes as one argument, the way MRANGE sends a FILTER line. It is sent with `runIndexCommand`, as MRANGE is: a random node in a cluster, where the module asks every shard. A Glide `TimeoutError` (5 s request timeout) gets the timeout message, as in the RANGE query handler.
- It parses the reply into `{ key, labels }` rows (RESP2 and RESP3), sorts them by key in natural order, and sends at most `RANGE.SERIES_PICKER_LIMIT` = 1,000 rows, plus `total`, the number of matching series.
- Errors are classified and reported as the RANGE query handler does. An unknown connection gets "Invalid connection Id".
- Shared parsing lives in `common`, next to `parseRangeReply`, reusing MRANGE's label parsing.

### Frontend state

- `requestRangeSeries(dispatch, connectionId, selector)` takes the reply off the action stream, as `requestRangeKeys` does, with a 15 s timeout. The rows are not stored in Redux.
- The last selector used on the page is kept in the `RangeView` component's state and passed to each row's picker.

### Docs

- `docs-site/src/content/docs/features/range.md` gains a "Pick a key by labels" section.
- `docs-site/src/content/docs/reference/series-selectors.md` names the RANGE key picker among the places the editor is used.

## Left to the builder

- Component and file names, and how the picker splits into components.
- The exact chip styling, within the existing badge and info-chip styles.
- Whether the "common labels" line wraps or scrolls when there are many.
