# Metrics Explorer: Design

**Status:** awaiting approval
**Date:** 2026-10-26
**Base branch:** `mrange-view`

## Purpose

Writing a series selector by hand means remembering metric names, label names and label values. Port the Prometheus UI's metrics explorer so a user can build a full selector by browsing instead: pick a metric, then narrow it by clicking label values, and drop the result into the filter box they opened it from.

**Success:** from either filter box, a user who knows nothing about the data can click the explorer icon, find a metric, narrow it to a few label values, press "Use selector", and run the query with no typing.

### References

- Prometheus source: `web/ui/mantine-ui/src/pages/query/MetricsExplorer/` in https://github.com/prometheus/prometheus (`MetricsExplorer.tsx`, `LabelsExplorer.tsx`). Apache-2.0, so copying with attribution is allowed.
- The filter box: `apps/frontend/src/components/series-filter/series-filter-input.tsx`.
- Its two users: `mrange-view/mrange-query-row.tsx` (multi-line) and `cardinality-explorer/cardinality-query-form.tsx` (single line).
- Mockups from the brainstorm: `.superpowers/brainstorm/54414-1793038042/content/explorer-flow.html`. The operator control there differs from this design; see "Narrowing by labels".

## Goals, non-goals, anti-goals

**Goals**

- A new opt-in prop on `SeriesFilterInput` that shows an icon inside the box on its right edge. Clicking it opens the explorer.
- Both current filter boxes turn it on.
- The explorer starts from the selector already in the box (or, in the multi-line box, the line the cursor is on).
- Accepting writes the built selector into the box: the whole value for the single-line box, and only the cursor's line for the multi-line box. Cancelling changes nothing.

**Non-goals**

- No metric type, help text, or unit. Valkey does not store them, so a series count takes their place.
- The PromQL expression editor does not get the explorer.
- No `or` alternatives or value lists (`label=(a,b)`) built in the explorer.
- No new npm dependencies.

**Anti-goals** (a failure even if it technically works)

- Opening the explorer and then cancelling or closing it changes the box's text.
- In the multi-line box, accepting touches any selector other than the cursor's.
- The explorer drops a matcher that was in the box and that it can represent.

## How it works

### The icon and the prop

`SeriesFilterInput` takes one new optional prop that turns the feature on and supplies its data. *(My call.)* For example:

```ts
// Fetches TS.LABELSTATS for a selector; passing it shows the metrics explorer icon.
labelStats?: (request: { filter: string; label?: string }) => Promise<CardinalityStats>
```

When the prop is set, a lucide icon button (`BookOpen`, Prometheus's own choice of icon in spirit) sits inside the box's border at the right, after the editor. It mirrors the existing left-hand `Filter` icon, with a `title`/`aria-label` of "Open metrics explorer". Without the prop, the box renders exactly as today.

### Data: TS.LABELSTATS through a one-off request

Every count in the explorer comes from `TS.LABELSTATS`, which the cardinality explorer already uses (`buildLabelStatsArgs`, `parseLabelStats` in `common/src/timeseries-cardinality.ts`).

Do not reuse `cardinalityRequested`, because its reply is stored as the Cardinality Explorer page's state and would overwrite it. Instead, add an awaited one-off request modelled on `requestPromqlNames` in `state/valkey-features/promql/promqlRequests.ts`: an action with a `requestId`, a server handler that runs `runIndexCommand(client, buildLabelStatsArgs(...))` and replies with the parsed stats, and a `requestLabelStats(dispatch, connectionId, query)` helper that takes the reply off `action$`. `MrangeView` and `CardinalityExplorer` each build a `labelStats` callback the same way they build `lookupNames`, and pass it down.

Every request uses `LIMIT 1000` (`CARDINALITY.MAX_TOP_N`).

If the server doesn't support the command (the `unknown command` case the cardinality action already detects), the dialog shows a message explaining that the explorer needs the valkey-timeseries module's TS.LABELSTATS.

### Opening: reading the existing selector

When the explorer opens, it takes the box's text and parses it with the existing series-filter grammar (`apps/frontend/src/lib/ts-filter`, `filterParser`).

In the multi-line box it takes only the cursor's selector. The `lines` dialect treats newlines inside braces as whitespace, so one selector can span several lines (`cpu{` / `host="a"` / `}`). The target is therefore the parsed selector node under the cursor (as `filterTextArgs` finds them), widened to whole lines. In the usual case of one selector per line, that is exactly the cursor's line. If the cursor is on an empty line, or between selectors, the target is that line. *(My call: replacing only the literal line would corrupt a selector that spans lines.)*

- **Empty text:** open on the metric list.
- **One selector the explorer can represent:** a metric name and/or a single matcher group of `label op value` matchers, in either Prometheus `{...}` or `label=value` style, with at least one positive matcher (a metric name, `=` with a non-empty value, or `=~`). This is because `TS.LABELSTATS` rejects a selector without one. Open on the label step with that metric and those matchers. With no metric name, open on the label step with no metric; the selector is then `{...}`.
- **Anything else** (a parse error, `or`, value lists, a value-less `label=`, only negative matchers): open on the metric list with nothing filled in. The box keeps its text unless the user accepts. *(My call.)*

### Step 1: the metric list

- A text input at the top with autofocus: "Filter metric names…".
- A table with the columns Metric and Series. Rows come from `seriesCountByMetricName` of an unfiltered `TS.LABELSTATS LIMIT 1000`, sorted by series count.
- Fuzzy matching on the input, debounced by about 250 ms as Prometheus does. Use a small local subsequence matcher with the matched characters highlighted, in the spirit of `ui/highlight-search-match.tsx`, which only does substrings. *(My call; it replaces `@nexucis/fuzzy`.)*
- Each row has these actions, as in Prometheus: open in the label step (the main click target); "Use metric" to accept the bare metric name and close; and Copy (`copyToClipboard` from `timeseries-chart/copy-matcher.ts`).
- If the list is cut off at 1,000 rows, say so under the table ("Showing the 1,000 metrics with the most series").
- Render incrementally (for example, 100 rows, then more on scroll or a "Show more" button), since Prometheus uses infinite scroll and there is no virtualized list in the app. *(Builder's choice of mechanism.)*

### Step 2: narrowing by labels (LabelsExplorer)

This follows Prometheus's `LabelsExplorer` closely.

- **Header area:** the selector being built, shown as highlighted PromQL. Below it are the current matchers as removable pills, with "No label filters" when there are none, and the result count ("2,140 series", from `totalSeries`).
- **Actions:**
  - "Use selector" accepts the selector and closes the dialog.
  - Copy copies the selector.
  - "Back to all metrics" returns to the metric list.
  - A "By cardinality / Alphabetic" sort toggle orders the labels by how many values each has, or by name.
- **The label table:** one row per label from `TS.LABELSTATS FILTER <selector> LIMIT 1000`. `__name__` is left out. The left cell has the label name and either the pill for its current matcher or a "Filter…" button. The right cell has the value count and the top five values with their series counts. Under those is "Show N more values…" or "Hide full values".
- **Values of a label that has a matcher:** these are counted without that label's own matchers, so the row keeps listing its other values to switch to (`env="prod"` set: the env row still shows `staging 5,900`, `dev 270`). This is unlike Prometheus. *(Your decision.)* Each such label gets its own `TS.LABELSTATS LABEL <name> FILTER <selector without that label's matchers> LIMIT 1000` request, run in parallel with the main one on every selector change. Values that the label's current matchers select are highlighted. If removing the label's matchers leaves no positive matcher, fall back to the main request's values for that row. Those values also feed the "Filter…" editor's suggestions.
- **Values per label:** for labels without a matcher, start from `seriesCountByLabelValuePair` in the selector's stats, grouped by label. Those are only the top 1,000 pairs across all labels, so when a label is expanded, fetch `TS.LABELSTATS LABEL <name> FILTER <selector> LIMIT 1000` for its full list. If the pair list was cut off, show the value count as "N+". *(My call: TS.LABELSTATS stands in for Prometheus's `/series` fetch, which has no Valkey equivalent that is cheap.)*
- **Clicking a value** sets that label's matcher to `label="value"`, replacing any matcher already on that label. This is as Prometheus does it.
- **"Filter…"** opens an inline editor in the label's row: an operator select (`=`, `!=`, `=~`, `!~`), a value input with the label's known values as suggestions, Apply, and Cancel. This is Prometheus's per-row control. It replaces the single operator toggle in the mockup. *(My call: it ports Prometheus faithfully and lets each label use its own operator.)*
- **Selector changes:** any change to the matchers refetches the stats, keeping the previous table visible (dimmed) while loading rather than blanking it. On the first load, show skeleton rows (`ui/skeleton.tsx`).
- **Matchers from the box:** these may include several on one label (`host!="a", host!="b"`). Keep them all as pills. A value click or "Filter…" on that label replaces all of them. *(My call.)*
- **Choosing a different metric:** if the user goes back and picks another metric, the matchers built so far are cleared, as Prometheus does it.
- **No positive matcher left:** this can only happen when there is no metric. If the user removes the last pill, go back to the metric list. If only negative matchers remain, show an inline message in place of the table ("Add a filter that selects a value, or pick a metric") and disable "Use selector". *(My call.)*

### Writing the selector

The selector is written in Prometheus style, `metric{label="value", ...}` or `{...}` when there is no metric. Label names and values are quoted with the existing helpers: `nameLiteral`/`quote` in `lib/ts-filter/strings.ts`, or `maybeQuoteLabelName`/`escapePromqlString` in `common/src/timeseries-promql.ts`. Pick one set and use it consistently. The output must parse with `filterParser` back into the same metric and matchers.

How it is applied:

- **Single-line box:** replace the whole document.
- **Multi-line box:** replace the target found on opening (the cursor's line, or the lines of the selector under the cursor). An empty line is filled the same way. Other selectors' lines are never touched, and the counts are not scoped by them.

Apply it as a CodeMirror transaction on the editor's `EditorView`, so it lands in the undo history and fires `onChange` like typing does. *(My call.)* `SeriesFilterInput` needs a handle on the view for this: `@uiw/react-codemirror` exposes `onCreateEditor` and a ref with `.view`. Remember the cursor's line when the explorer opens, so a document change while the dialog is open can't move the target.

After accepting, focus returns to the editor. Don't auto-run the query.

### The dialog

Use the app's Radix dialog styling. Either reuse `ui/chart-modal.tsx` (it already takes a title and an `action` slot and is `max-w-4xl`) or build a sibling with the same classes. The body scrolls inside a bounded height (about 70vh) so the header and actions stay put. The title is "Metrics explorer" on step 1 and the metric name on step 2.

Styling uses Tailwind tokens and the existing components: `Button`, `Input`/`search-input`, `table-container`, `Typography`, `Skeleton`, `tooltip`, and `select`. It uses lucide icons, never Tabler. It must work in dark mode like the rest of the app.

## Where the code goes

- `components/metrics-explorer/`: the dialog, the metric list step, the labels step, and pure helpers (selector parse and format, fuzzy match, grouping pairs by label) with unit tests.
- `components/series-filter/series-filter-input.tsx`: the prop, the icon, the view handle, and applying the selector.
- Plus the one-off request (shared action types in `common`, a frontend helper, and a server handler next to `actions/cardinality.ts`), and the wiring in `MrangeView` and `CardinalityExplorer`.

## Testing

- Unit tests for the pure helpers. Parse and format must round-trip, including quoting of odd label names and values, and the "can't represent it" cases.
- Component tests: the icon appears only with the prop. Cancel leaves the value unchanged. Accept replaces the whole value (single line) or only the cursor's line (multi-line). An existing selector opens on the label step with its pills.
- A server test for the new handler, alongside `apps/server/src/__tests__/cardinality.test.ts`.

## Docs

Per `AGENTS.md`, update `docs-site/src/content/docs/features/mrange.md` and `features/cardinality-explorer.md`, plus `reference/series-selectors.md` if it describes editing selectors. Also update any doc that lists websocket actions.

## Left to the builder

- Action and type names, how the label step's components are split up, and the incremental-render mechanism.
- Which quoting helpers to use, provided the output round-trips.
- Exact spacing and typography, within the app's existing look.
