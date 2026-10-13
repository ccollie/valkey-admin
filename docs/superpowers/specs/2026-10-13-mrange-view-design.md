# MRANGE View: Design

**Status:** approved in conversation, awaiting written-spec review
**Date:** 2026-10-13
**Base branch:** `timeseries-promql` (feature branch `mrange-view`)

## Purpose

The view queries several sets of time series with `TS.MRANGE` and compares them on one time axis. It is opened from a button on the TimeSeries dashboard. Each query is an independent `TS.MRANGE`, and the queries live in a scrollable list. The samples from every query are drawn on a single shared chart, where you can tell which query each series came from.

**Success:** a user can add several queries (each with its own filter, aggregation, and grouping), run them over one time range, see all their series together on one chart with a legend grouped by query, and inspect each query's series and errors without losing the others.

### References

- valkey-timeseries `TS.MRANGE`: https://github.com/ccollie/valkey-timeseries/blob/main/docs/commands/ts.mrange.md
- Filter syntax: https://github.com/ccollie/valkey-timeseries/blob/main/docs/topics/filter-syntax.md. The editor follows the server parser; see `docs-site/src/content/docs/reference/series-selectors.md`.
- Grafana Redis datasource MRANGE editor (UX reference: label filter, legend label, aggregation + bucket, fill missing, group by/reduce): https://redisgrafana.github.io/redis-datasource/redis-timeseries/TS-MRANGE/

## Decisions (from brainstorming)

| Topic | Decision |
|---|---|
| Layout | The chart is pinned at the top; only the query list beneath it scrolls |
| Time range | One shared range for all queries, with no per-query override |
| Options per query | Core fields always visible, everything else in a collapsed Advanced section. One aggregator per query |
| Persistence | Session only, like the PromQL panels. Kept in Redux, lost on reload |
| Per-query output | A status line and a collapsible series table. Clicking a row isolates that series on the chart |
| Approach | A new feature built like the PromQL page, with the generic chart/legend/tooltip extracted from `promql-query/` into a shared `timeseries-chart/` that both pages use |

## Facts observed on a live server (valkey-timeseries, localhost:6379)

- **RESP2 reply:** an array of `[name, labels(flat pairs), samples([ts, "value"]…)]`.
- **RESP3 reply:** a map of `name → [labels(map), metadata(map, e.g. "aggregators" → ["avg"]), samples]`. Metadata appears with `AGGREGATION`.
- **GROUPBY:** names are `label=value`, e.g. `job=alertmanager`.
- **Unquoted IP values** (`instance=10.122.29.128:8080`) are rejected: `ERR 1:15: parse error: unexpected ".29"…`. The filter linter already flags this.
- **Dataset span:** the local dataset ends about 6.5 days before today (1,440 samples per series), so a short relative window can be empty. The empty state must offer "All data".
- **Volume:** one filter can match about 16,855 series, so the server action must cap series.

## Architecture

### Entry and routing

- The `TimeSeriesDashboard` header gets an **MRANGE** button next to the PromQL and Cardinality buttons, linking to `useMrangePath()`.
- `useMrangePath = () => useConnectionPath("mrange")` is added to `components/timeseries-dashboard/use-cardinality-path.ts`.
- Routes `/:clusterId/:id/mrange` and `/:id/mrange` are added in `apps/frontend/src/main.tsx`, inside `RequireConnection`.

### Layers

| Layer | Status | Responsibility |
|---|---|---|
| `common/src/timeseries-mrange.ts` | new | Types; `buildMrangeArgs`, `validateMrangeQuery`, `parseMrangeReply`, `resolveRange`; aggregator and reducer metadata. Pure functions. |
| `common/src/constants.ts` | modified | A `VALKEY.MRANGE` action-type group (`name`, `queryRequested`, `queryFulfilled`, `queryFailed`). |
| `common/src/index.ts` | modified | Export the new module. |
| `apps/server/src/actions/mrange.ts` | new | Runs `TS.MRANGE` via `runIndexCommand`, parses the reply, caps series, classifies errors, and replies with tagged results. |
| `apps/server/src/index.ts` | modified | Registers the `queryRequested` handler. |
| `apps/frontend/src/state/valkey-features/mrange/mrangeSlice.ts` | new | Per-connection queries, range, run state, and selectors (including the merged chart series). |
| `apps/frontend/src/store.ts`, `state/epics/*` | modified | Register the slice and forward `queryRequested` over the websocket, following the PromQL pattern. |
| `apps/frontend/src/components/timeseries-chart/` | new (extracted) | Generic graph data, colours, stats, chart, tooltip, and legend, moved from `promql-query/` and used by both pages. |
| `apps/frontend/src/components/mrange-view/` | new | Page, toolbar, chart wrapper, query row, and series table. |

### Data flow

1. "Run" (one query) or "Run all" (each enabled query that passes validation) resolves the shared range to absolute ms once, then dispatches `queryRequested({ connectionId, queryId, requestId, args, maxSeries })` for each query.
2. The server runs `TS.MRANGE`, parses the reply, keeps the first `maxSeries` series (100), and replies with `queryFulfilled({ connectionId, queryId, requestId, series, totalSeries, elapsedMs })` or `queryFailed({ connectionId, queryId, requestId, error, unsupported })`.
3. The slice accepts a reply only if its `requestId` is the query's latest; stale replies are dropped.
4. The chart is derived by a memoised selector from enabled, fulfilled queries. No chart data is stored in Redux.

## Query model

### Shared range

```ts
type MrangeRange =
  | { kind: "relative"; durationMs: number }        // last 15m, 1h, 6h, 24h, 7d
  | { kind: "absolute"; start: number; end: number } // ms
  | { kind: "all" }                                  // "-" "+"
```

`resolveRange(range, now)` returns `{ from: string, to: string, domain: [number, number] | null }`. Relative and absolute ranges produce millisecond strings and a domain. "All" produces `"-"`, `"+"` and `domain: null`, so the chart uses the data's extent. The default is `relative 1h`.

### `MrangeQuery`

```ts
interface MrangeQuery {
  id: string            // stable uid
  ref: string           // "A", "B", … "Z", "AA", … the next letter in sequence; shown in legend and row header
  enabled: boolean      // skipped by Run all and hidden from the chart when false
  collapsed: boolean
  filter: string        // multi-line; one selector per line → separate FILTER args
  legend: string        // "{{label}}" template; "" → "<ref>: <name>"
  aggregation: { aggregator: Aggregator; condition: Condition | null; bucket: string } | null
  empty: boolean        // EMPTY (aggregation only)
  groupBy: { label: string; reducer: Aggregator; condition: Condition | null } | null
  advanced: {
    filterByValue: { min: string; max: string } | null
    filterByTs: string           // comma-separated ms timestamps
    count: string                // "" = none
    latest: boolean
    align: "" | "start" | "end" | string   // string = timestamp ms or duration
    bucketTimestamp: "" | "start" | "end" | "mid"
    excludeEmpty: boolean
    hashtag: string              // comma-separated; cluster connections only
  }
}
type Condition = { op: "<" | "<=" | ">" | ">=" | "==" | "!="; value: string }
```

Fields are kept as entered strings and converted when the command is built, so partly typed input survives re-renders.

### Aggregators

`avg count first last max min range rate std.p std.s sum var.p var.s countif sumif share all any none`

- **Condition required:** `countif sumif share all any none`.
- **Condition optional:** `count sum`.
- **No condition:** all others.
- **Reducers:** the same list without `rate`.

The aggregator, condition operator, and value form a single argument token, e.g. `countif>5`.

### Command building (`buildMrangeArgs(query, resolvedRange, { cluster })`)

The order follows the documented grammar. `FILTER` consumes arguments up to `GROUPBY` or `EXCLUDEEMPTY`, so those two come after it:

```
TS.MRANGE from to
  [LATEST]
  [FILTER_BY_TS t1 t2 …]
  [FILTER_BY_VALUE min max]
  WITHLABELS                                   (always: legend, table and tooltip need labels)
  [COUNT n]
  [HASHTAG tags]                               (cluster connections only)
  [[ALIGN a] AGGREGATION agg[op v] bucketMs [BUCKETTIMESTAMP bt] [EMPTY]]
  FILTER sel1 sel2 …                           (filterArgs(filter, multiline=true))
  [GROUPBY label REDUCE red[op v]]
  [EXCLUDEEMPTY]                               (never together with GROUPBY)
```

- **Bucket:** accepts a duration (`30s`, `5m`, `1h`, via the existing `parsePrometheusDuration`) or plain milliseconds, and is always sent as ms.
- **ALIGN** values are `start` and `end`, or a timestamp/duration passed through. `start` is not offered for an "all" range, which starts at `-`.

### Validation (`validateMrangeQuery(query, range) → Record<field, message>`)

Validation is pure and client-side. Any error disables the query's Run button and shows a message on the field.

- **Filter:**
  - It must have at least one selector.
  - Filter lint diagnostics are shown in the editor but **do not block** a run, because the linter is best effort and the server has the final say.
- **Aggregation:**
  - The bucket is required and must be greater than 0.
  - The condition is required for `countif`, `sumif`, `share`, `all`, `any` and `none`, and not allowed for aggregators that take none.
  - The condition value must be numeric.
- **Group by:** the label is required once grouping is on. Reducer conditions follow the same rules as aggregation.
- **Advanced:**
  - `filterByValue` min and max must be numeric, with min ≤ max.
  - `filterByTs` must be integers, at most 128 of them.
  - `count` must be a positive integer.
  - `align` must be `start`, `end`, an integer, or a duration.
  - `bucketTimestamp`, `empty` and `align` only apply with aggregation; the UI disables them otherwise.
  - `excludeEmpty` is disabled while `groupBy` is set.

## Reply parsing (`parseMrangeReply(reply) → MrangeSeries[]`)

```ts
interface MrangeSeries {
  name: string                    // series key, or "label=value" with GROUPBY
  labels: Record<string, string>
  samples: [number, number][]     // [ts ms, value]; NaN/±Inf preserved as numbers
}
```

The parser accepts:
- RESP2 arrays;
- RESP3 maps, as a JS object or a `Map`;
- Glide `{ key, value }[]` records.

For each entry:
- **Labels** are the first pairs-shaped element: flat pairs, `[k, v][]`, a map, or Glide records.
- **Samples** are the last array whose items are `[integer, value]`.
- **Anything between them** is ignored: RESP3 `aggregators` metadata, and GROUPBY's `__reducer__` and `__source__`.
- **Values** use the PromQL value parser, so strings like `"nan"` and `"inf"`, and RESP3 doubles, all become numbers.

## Chart

### Extraction into `components/timeseries-chart/`

Moved from `promql-query/` with no change in PromQL behaviour (its existing tests move with the code and must pass):

- `seriesColor`, `seriesStats`, `SeriesStats`
- the graph series and data model
- the tooltip, axis formatters, and `nextHiddenSeries`
- `GraphLegend` with its settings (view, hide common labels, hide stats, name template)

PromQL keeps only the adapter that turns its matrix result into chart series.

### Per-series data (the one behaviour change in the shared chart)

The chart takes `series: ChartSeries[]`, where each item carries **its own points** `{ t, v: number | null }[]`, and each recharts `<Line>`/`<Area>` gets its own `data`.

Different MRANGE queries return different timestamps (e.g. 1m buckets alongside raw 15s samples). With one merged row table, a series would be `null` at another query's timestamps and draw as broken dots. Per-series arrays avoid that, while NaN and empty buckets still break a line. PromQL output looks the same, because all its series share step timestamps.

**First plan task:** confirm that recharts 3 tooltip and hover work with per-line data and a numeric time axis. If the tooltip cannot list every series near the cursor, use a custom tooltip that looks up each series' nearest point by binary search.

### MRANGE composition (`selectMrangeChart(connectionId)`)

- **Inputs:** queries that are enabled and fulfilled, in row order.
- **Series key:** `${ref}:${index}`.
- **Colour:** `seriesColor(overallIndex)`.
- **Name:**
  - the legend template filled from labels (`{{label}}`; a missing label renders as empty);
  - without a template, `${ref}: ${series.name}`.
- **Legend:** grouped by query, with a header `A · avg 1m · 12 of 340 series` (or `· raw`).
- **Limit:** at most **200** series drawn in total; beyond that, a notice says how many were held back.
- **X domain:** the resolved range's domain, or for "all" the min/max timestamp across the drawn series.
- **Y axis:** one shared axis.
- **Series-table interaction:** clicking a row in a query's series table isolates that series, the same as a legend click (shared hidden-set state on the page).

## UI

```
MrangeView
├─ AppHeader "MRANGE" + [TimeSeries] back link
├─ MrangeToolbar      range picker · [Run all] · [+ Query] · "last run 10:42:05"
├─ MrangeChart        shared chart + grouped legend   (pinned; does not scroll)
└─ query list         (flex-1, overflow-y-auto)
   └─ MrangeQueryRow × n
      ├─ header  [A] [eye] one-line summary  status chip  [Run] [⋮ Duplicate · Remove] [▾]
      ├─ body    SeriesFilterInput (multiline; Mod-Enter runs this query)
      │          Legend · Aggregation [agg][op][value][bucket] · [ ] Fill missing
      │          Group by [label] Reduce [agg][op][value]
      │          ▸ Advanced: Filter by value · Filter by timestamps · Count · Latest ·
      │                      Align · Bucket timestamp · Exclude empty · Hashtag (cluster only)
      └─ footer  "12 of 340 series · 84 ms" or the error · ▸ Series table
                 (name · labels · samples · last value; row click isolates on the chart)
```

**Status chip:** idle · running · `N series` · error · stale (edited since the last run).

**Range picker:** presets 15m, 1h, 6h, 24h, 7d; Custom (start/end datetime inputs); All data. Changing the range re-runs every query that has results.

**Completion:** the filter editor and the Group by label field get name completion from `requestPromqlNames`, as the Cardinality Explorer does.

**First visit:** one expanded, empty query A with focus in its filter.

**Rows:** Duplicate copies the query under the next letter in sequence. Remove deletes it; letters are never reused while the page is open, so legend names stay unambiguous.

**Components:** existing UI pieces (`Button`, `Select`, `Input`, `NumberInput`, `Alert`, `EmptyState`, `DropdownMenu`, `Switch`), plus the PromQL editor theme and chart colours.

### Empty and error states

| Situation | Shown |
|---|---|
| No queries | EmptyState "Add a query" with the button |
| Queries ran, no samples in the window | In the chart area: "No samples between {start} and {end}", with an **All data** button |
| Module missing (`unsupported`) | Page-level EmptyState, same wording as the PromQL page |
| Command error | That query's footer only; other queries keep their series on the chart |
| Series capped | Query footer "100 of N series: narrow the filter or use Group by"; chart notice when the 200 total cap applies |
| Connection lost / timeout | `connectRejected` with `shouldRetry` (existing pattern); the query row shows "Connection lost" |

## Server action (`apps/server/src/actions/mrange.ts`)

- **Payload:** `{ connectionId, queryId, requestId, args: string[], maxSeries: number }`.
- **Command:** runs `["TS.MRANGE", ...args]` with `runIndexCommand` (in cluster mode the module fans out itself).
- **Elapsed time:** measured around the command call.
- **Reply:** parses with `parseMrangeReply`, keeps `series.slice(0, maxSeries)`, and sends `totalSeries`.
- **Errors:** `classifyError` and `unknownCommand` move from `actions/promql.ts` to `actions/utils.ts` so both actions share them. `unsupported` is true when `TS.MRANGE` is an unknown command and `INFO ts_memory` is absent. Connection, timeout and closing errors also send `connectRejected` (existing pattern).
- **Validation:** none server-side beyond what the command does. The client builds the arguments.

## Testing (Vitest, TDD)

| Unit | Cases |
|---|---|
| `resolveRange` | relative→absolute with an injected `now`; absolute passthrough; all → `-` `+` and null domain |
| `buildMrangeArgs` | Minimal (filter only); each option alone; all options together, in grammar order; multi-line filter → several FILTER args; aggregation/reducer conditions as one token; bucket duration → ms; ALIGN/BUCKETTIMESTAMP/EMPTY dropped without aggregation; EXCLUDEEMPTY dropped with GROUPBY; HASHTAG only when cluster |
| `validateMrangeQuery` | Each rule in the Validation section, plus a fully valid query |
| `parseMrangeReply` | Fixtures shaped like the live RESP2 and RESP3 replies (with `aggregators` metadata), Glide records, GROUPBY names, `"nan"`/`"inf"`, empty sample lists, empty reply |
| Server action | Success with timing, series cap and `totalSeries`, unknown command with and without the module, command error, connection error (mocked client, like `promql.test.ts`) |
| Slice | Add (next letter in sequence, past Z to AA), duplicate, remove, toggle enabled/collapsed, edit marks stale, latest `requestId` wins, failed state, range change |
| `selectMrangeChart` | Keys/colours across queries, legend template names, default names, disabled queries excluded, 200 cap with a held-back count, "all" domain from data |
| Shared chart | Moved PromQL graph/legend tests pass unchanged; per-series data keeps one query's line continuous when another query's timestamps interleave; NaN still breaks a line |
| Components | Query row: field validation and disabled Run; status chip states; toolbar Run all dispatches only enabled valid queries; series table row click isolates; dashboard MRANGE button links to `/mrange` |

**Live check before finishing** (local Valkey with valkey-timeseries):
- several queries on one chart;
- GROUPBY/REDUCE;
- an error row next to working rows;
- the "no samples in window" state, then All data;
- the series cap message.

## Documentation (per AGENTS.md)

- New: `docs-site/src/content/docs/features/mrange.md`, covering opening the view, queries and options, the shared range, the chart and legend, limits, and errors.
- `docs-site/astro.config.mjs`: a Features sidebar entry after "PromQL Query".
- `docs-site/src/content/docs/features/timeseries.md`: mention the MRANGE button.
- `README.md`: a feature-list line.

## Out of scope

- Several aggregators per query (`min,avg,max`).
- Per-query time ranges and overlaying shifted ranges.
- Persisting queries across reloads, and saved or named views.
- An automatic bucket size.
- Separate y-axes per unit.
- Streaming or auto-refresh.
- A raw-reply view.
- `SELECTED_LABELS` (`WITHLABELS` is always sent).
