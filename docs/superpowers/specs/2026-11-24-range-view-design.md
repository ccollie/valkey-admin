# RANGE View: Design

**Status:** approach approved in conversation; written spec awaiting review
**Date:** 2026-11-24
**Branch:** `mrange-view`

## Purpose

The RANGE view charts single time-series keys with `TS.RANGE`. It is opened from a button on the TimeSeries dashboard, next to MRANGE. Each query names **one Valkey key**, where an MRANGE query uses a series selector. The queries live in a scrollable list, and the samples from every query are drawn on one shared chart.

It is the key-based companion to the [MRANGE view](./2026-10-13-mrange-view-design.md) and works the same way wherever the two commands agree: the pinned chart, the queries named A, B, C, the shared time range, zoom and pan, the legend, Run / Run all, the stale marker, and Copy as command.

**Success:** a user types or picks several keys, sets aggregation per query, runs them over one range, and sees every key's line on one chart. Each query's errors (a missing key, the wrong type, a bad argument) stay on that query's row.

### References

- valkey-timeseries `TS.RANGE`: https://github.com/opensource-for-valkey/valkey-timeseries/blob/unstable/docs/commands/ts.range.md
- Grafana Redis datasource TS.RANGE editor (UX reference: key, legend, aggregation, bucket, fill missing): https://redisgrafana.github.io/redis-datasource/redis-timeseries/TS-RANGE/

## Goals, non-goals, anti-goals

- **Goals:**
  - Select series by key.
  - Support several queries in a scrolling list, all drawn on one chart.
  - Cover the whole `TS.RANGE` grammar except multiple aggregators.
  - Complete key names as the user types.
- **Non-goals:**
  - Several aggregators per query (`avg,max`): duplicate the query instead.
  - Mixing MRANGE and RANGE queries on one page.
  - Persisting queries across reloads.
  - Opening the view from the Key Browser.
- **Anti-goals:**
  - Changing how the MRANGE view behaves. The only MRANGE changes allowed are:
    - shared code moving out of it;
    - the two new aggregators.

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| **1. A separate RANGE page reusing MRANGE's parts** | There are two similar slices and server actions, but each page stays simple, and MRANGE changes only where shared parts move out | **Chosen** by the user |
| 2. Turn MRANGE into one generic "query page" set up for either a selector or a key | Least duplication, but every MRANGE file changes and MRANGE-only options become conditionals in the shared code | Rejected |
| 3. Add key queries to the MRANGE page | Allows mixing on one chart, but that isn't the separate view asked for, and the page gets harder to understand | Rejected |

## Facts about TS.RANGE (from the module docs)

- **Syntax:**

  ```
  TS.RANGE key from to [LATEST] [FILTER_BY_TS ts…] [FILTER_BY_VALUE min max] [COUNT n]
    [[ALIGN a] AGGREGATION agg[op v] bucketMs [BUCKETTIMESTAMP start|end|mid] [EMPTY]]
  ```

- **Reply:** an array of `[timestamp, value]` pairs, the same in RESP2 and RESP3. The value is a string in RESP2 and a double in RESP3. With aggregation, each row is `[bucketTimestamp, value]`.
- **No labels** are returned, so a legend template like `{{label}}` has nothing to fill.
- **`COUNT`** keeps the *first* n samples or buckets.
- **Aggregators:** the MRANGE list plus `increase` and `irate`. The condition rules are the same:
  - `countif`, `sumif`, `share`, `all`, `any` and `none` need a condition;
  - `count` and `sum` accept one;
  - the others refuse one.
- **Routing:** it is a key command. In cluster mode the client sends it to the slot owner, as the Key Browser's `getTimeSeriesRange` already does with `client.customCommand`.

## Decisions

| Topic | Decision |
|---|---|
| Selection | One key per query. A plain text field with completion of time-series key names |
| Layout | As in MRANGE: the toolbar, then the chart pinned at the top (max 60vh), then the query list, which scrolls on its own |
| Time range | One shared range, using the same `DateRangePicker allowAll` as MRANGE, with zoom/pan and Reset zoom as in MRANGE |
| Aggregation | One aggregator per query, the same fields as MRANGE (aggregator, condition, bucket, Fill missing) |
| Legend | Plain text per query; empty names the line `A: <key>`. No `{{label}}` templating |
| Persistence | Session only, in Redux |
| Per-query output | Status line: `1,440 samples · 12 ms`, or the error. No series table (one series per query) |
| New aggregators | `increase` and `irate` are added to the shared aggregator list, so MRANGE gets them too (see "Builder checks") |

## Architecture

### Entry and routing

- `TimeSeriesDashboard` header gets a **RANGE** button immediately after **MRANGE**, linking to `useRangePath()`. Title: "Chart single time-series keys with TS.RANGE on one chart".
- `useRangePath = () => useConnectionPath("range")` goes in `timeseries-dashboard/use-cardinality-path.ts`, and its header comment is updated.
- Routes `/:clusterId/:id/range` and `/:id/range` are added in `main.tsx`, lazily loaded like `mrangeView`.

### Layers

| Layer | Status | Responsibility |
|---|---|---|
| `common/src/timeseries-mrange.ts` | modified | Add `increase` and `irate` to `MRANGE.AGGREGATORS`; exclude them from `MRANGE_REDUCERS` (as `rate` already is) |
| `common/src/timeseries-range.ts` | new | `RangeCommand` type, `validateRangeCommand`, `buildRangeArgs`, `parseRangeReply`, `RANGE` constants. It imports range/bucket/condition helpers from `timeseries-mrange.ts` (`MrangeRange`, `resolveRange`, `parseBucket`, `conditionRule`, `aggregatorToken`, types) rather than moving them |
| `common/src/constants.ts` | modified | `VALKEY.RANGE` namespace: `queryRequested`, `queryFulfilled`, `queryFailed`, `keysRequested`, `keysFulfilled`, `keysFailed` |
| `common/src/index.ts` | modified | Export the new module |
| `apps/server/src/actions/range.ts` | new | `rangeQueryRequested` (runs TS.RANGE) and `rangeKeysRequested` (key completion) |
| `apps/server/src/valkey-client-commands.ts` | modified | `buildScanCommandArgs` gains an optional `type` → appends `TYPE <type>` |
| `apps/server/src/index.ts` | modified | Register both handlers |
| `apps/frontend/src/state/valkey-features/range/rangeSlice.ts` | new | Per-connection queries, range, zoom origin, legend settings, runs |
| `apps/frontend/src/state/valkey-features/range/rangeRequests.ts` | new | `requestRangeKeys(dispatch, connectionId, prefix)` with the same promise-over-action$ pattern as `requestPromqlNames` |
| `apps/frontend/src/store.ts`, `state/epics/valkeyEpics.ts`, `rootEpic.ts` | modified | Register the slice; `getRangeEpic` forwards `queryRequested` (window reduced to from/to) and `keysRequested` over the socket |
| `apps/frontend/src/components/timeseries-query/` | new (extracted) | Shared field pieces moved out of `mrange-view/mrange-query-fields.tsx` (see below) |
| `apps/frontend/src/components/timeseries-chart/query-chart-panel.tsx` | moved | `MrangeChartPanel` moved here and renamed `QueryChartPanel`, typed against `{ series: GraphSeries[]; totalSeries: number }`. Its empty-state wording becomes optional props (`notRunText`, `noSeriesText`), whose defaults are MRANGE's current text, so MRANGE renders the same. RANGE passes "Run a query to draw its key here." and "No key returned samples" *(my call)*. MRANGE imports it from here; its tests move with it |
| `apps/frontend/src/components/range-view/` | new | `RangeView`, `range-query-row`, `range-query-fields`, `range-key-input`, `range-chart-data`, `use-range-run` |

### Shared field extraction (`components/timeseries-query/`)

These move out of `mrange-query-fields.tsx` unchanged in behaviour, and MRANGE imports them back:

- `Field` (the label + control + error wrapper);
- `ConditionInput` and `nextCondition`;
- `AggregationFields`, the Aggregation field group: aggregator select (with "None (raw samples)"), condition, bucket, and the Fill missing switch. Props: `{ aggregation, empty, error, onChange({ aggregation?, empty? }) }`;
- the shared Advanced inputs: Filter by value, Count, Align, Bucket timestamp, Latest (`valueRange` goes with them).

The MRANGE-only fields (Group by, Exclude empty, Hashtags) stay in `mrange-query-fields.tsx`. How the Advanced pieces are split into components is left to the builder, as long as MRANGE's rendered DOM and its tests stay the same.

### Data flow

1. **Run** (one query) or **Run all** (every enabled query that passes validation) resolves the shared range once with `resolveRange`. Each query then dispatches `queryRequested({ connectionId, queryId, requestId, command, window, commandKey })`.
2. The server builds the args with `buildRangeArgs` and runs them with `client.customCommand`. It replies `queryFulfilled({ connectionId, queryId, requestId, samples, truncated, elapsedMs })`, or `queryFailed({ connectionId, queryId, requestId, error, unsupported, missingCommand })`.
3. The slice accepts only the latest `requestId`, as MRANGE does.
4. The chart is derived in the page with `useMemo(buildRangeChart(...))`. Nothing chart-shaped is stored.

## Query model

```ts
// common/src/timeseries-range.ts
interface RangeAdvanced {
  filterByValue: { min: string; max: string } | null
  filterByTs: string       // comma- or space-separated ms timestamps
  count: string            // "" = no COUNT from the user
  latest: boolean
  align: string            // "", "start", "end", ms, or a duration
  bucketTimestamp: "" | MrangeBucketTimestamp
}
interface RangeCommand {
  key: string
  aggregation: MrangeAggregation | null
  empty: boolean
  advanced: RangeAdvanced
}

// rangeSlice.ts
interface RangeQuery {
  id: string
  ref: string              // "A", "B", …; reuses refFor from mrangeSlice
  enabled: boolean
  collapsed: boolean
  key: string
  legend: string           // plain text; "" → "<ref>: <key>"
  aggregation: MrangeAggregation | null
  empty: boolean
  advanced: RangeAdvanced
}
interface RangeRun {
  requestId: string
  status: "pending" | "fulfilled" | "failed"
  commandKey: string
  samples: MrangeSample[]  // [ts, value | null]
  truncated: boolean
  elapsedMs: number | null
  error: string | null
}
interface RangeEntry {
  queries: RangeQuery[]; refCount: number; range: MrangeRange; zoomOrigin: MrangeRange | null
  legend: GraphLegendSettings; runs: Record<string, RangeRun>; window: ResolvedRange | null
  lastRunAt: number | null; unsupported: boolean
}
```

The slice actions mirror MRANGE's: `pageOpened`, `queryAdded`, `queryDuplicated`, `queryRemoved`, `queryChanged`, `rangeChanged` (with the `zoomOrigin` semantics), `legendChanged`, `queryRequested`, `queryFulfilled`, `queryFailed`, and the key-completion pair `keysRequested`/`keysFulfilled`/`keysFailed` (no state; they are listened to by `requestRangeKeys`). `commandKey(q) = JSON.stringify([q.key, q.aggregation, q.empty, q.advanced])`.

The first visit gets one expanded, empty query A with focus in its key field.

## Validation (`validateRangeCommand(command, range) → RangeErrors`)

Fields: `key`, `bucket`, `aggregationCondition`, `filterByValue`, `filterByTs`, `count`, `align`.

- **Key:** must not be empty or whitespace-only ("Enter a key"). Like MRANGE's empty filter, the message isn't rendered while the field is empty; Run is just disabled *(my call: MRANGE shows its filter error only when text is present)*.
- **Bucket, condition, filter by value, count, align:** exactly MRANGE's rules and messages. Refactor `validateMrangeCommand`'s per-field checks into exported helpers so both validators share them, rather than copying.
- **Filter by timestamps:** split on commas and whitespace. Each item must be an integer, with at most 128 items ("Enter up to 128 timestamps in ms").
- **EMPTY, ALIGN and BUCKETTIMESTAMP** apply only with aggregation; the UI disables them otherwise and the builder drops them.

## Command building (`buildRangeArgs(command, window)`)

```
TS.RANGE key from to
  [LATEST]
  [FILTER_BY_TS t1 t2 …]
  [FILTER_BY_VALUE min max]
  COUNT n                                  (always: see the sample cap)
  [[ALIGN a] AGGREGATION agg[op v] bucketMs [BUCKETTIMESTAMP bt] [EMPTY]]
```

- **The key is sent as typed**, not trimmed, since keys may contain spaces. Validation rejects only an empty or all-whitespace key.
- **Sample cap:**
  - `RANGE.MAX_SAMPLES_PER_QUERY = 100_000`.
  - The builder sends `COUNT min(userCount, MAX + 1)`, and `MAX + 1` when the user gave none.
  - The server keeps the first `MAX` samples and sets `truncated` when it got `MAX + 1`.
  - The row then says: "First 100,000 samples: aggregate or shorten the range to see the rest."
  - Copy as command sends the user's own COUNT, or none, rather than the cap: `buildRangeArgs(command, window, { cap: false })`.
- **Bucket and condition tokens:** as in MRANGE (`parseBucket` → ms; `aggregatorToken`).

## Reply parsing (`parseRangeReply(reply) → MrangeSample[]`)

- Accepts an array of `[ts, value]` rows.
- Values may be strings (`"1.5"`, `"nan"`, `"inf"`) or numbers; they go through `parsePromqlValue`, and NaN/±Inf become `null`, as in MRANGE's `toSample`. Export `toSample` from `timeseries-mrange.ts` and reuse it.
- Rows that aren't `[number-like, value]` are skipped.
- A non-array reply gives `[]`.

## Key completion

- **Request:** `keysRequested({ connectionId, requestId, prefix })`.
- **Server:** scans `SCAN cursor MATCH <toScanPattern(prefix)> TYPE TSDB-TYPE COUNT 1000` *(my call, changed during planning)*. `toScanPattern` is the Key Browser's existing helper: substring match (`*up*`), or the user's own glob when they type `*`, `?` or `[`. Typing `up` then finds `k8s:up:ts:1`.
  - Standalone: loop the cursor.
  - Cluster: every primary, following the `scanCluster` pattern in `keys-browser.ts`; reuse or lightly generalise it rather than copying.
  - It stops at `RANGE.KEY_SUGGESTIONS = 50` keys or `RANGE.KEY_SCAN_LIMIT = 20_000` keys examined (COUNT × iterations, **in total across primaries** in cluster mode), whichever comes first.
- **Reply:** `keysFulfilled({ connectionId, requestId, keys: sorted unique string[] })` or `keysFailed({ connectionId, requestId, error })`.
- **Client:** `RangeKeyInput` is an `Input` with a `<datalist>`, the same mechanism as MRANGE's Group by label suggestions.
  - It requests suggestions on focus and on typing, debounced 250 ms, keeping only the latest reply.
  - Mod-Enter in the field runs the query when it is valid. Plain Enter does nothing, so picking a suggestion never runs the query by accident *(my call)*.
  - A failed lookup leaves the list empty, silently.

## Chart (`buildRangeChart(queries, runs, colorFor)`)

- **Inputs:** enabled queries with a run that has samples, in row order.
- **Series key:** `${ref}:${key}`, so a hidden series stays hidden across re-runs.
- **Name:** `legend.trim() || "${ref}: ${key}"`.
- **Group:** `${ref} · ${describeAggregation(query)} · ${n.toLocaleString()} samples`, where `describeAggregation` gives "raw" or `avg 1m`. Extract MRANGE's aggregation part of `describeQuery` into a shared helper.
- **Colour:** a page-lifetime `createColorAssigner`, as in MRANGE.
- **Labels:** `{ key: "<key>" }` *(my call)*. TS.RANGE returns no labels, and the shared legend keys its table columns, Legend format, Group by label and Hide common labels off labels. One made-up `key` label makes all of those work unchanged: a key column in table view, and `{{key}}` in Legend format. `legendName` is set to the series name, so the lines view shows it.
- **Empty runs:** fulfilled runs with zero samples are included as series with no points, so the panel can say "No samples between …".
- **No series cap:** one series per query keeps the count small, so `totalSeries` = `series.length`.
- **Drawing:** `QueryChartPanel` with the shared `window` and the zoom and reset handlers, wired exactly as `MrangeView` does (including the `latestRef` pattern for the gesture commit).

## UI

```
RangeView
├─ AppHeader "RANGE" (description: "Chart single time-series keys with TS.RANGE on one chart")
├─ toolbar   DateRangePicker(allowAll) · [Reset zoom] · [Run all] · [+ Add query] · "Last run at …"   [TimeSeries] back link
├─ chart     QueryChartPanel (max-h 60vh, does not scroll with the list)
└─ list      (flex-1, overflow-y-auto)
   └─ RangeQueryRow × n
      ├─ header  [▾] [A] [eye] "<key or 'no key'> · <raw | avg 1m>"  [copy cmd] [Run] [⋯ Duplicate · Remove]
      ├─ body    Key (RangeKeyInput, wide) · Legend (plain text, placeholder "A: <key>")
      │          AggregationFields
      │          ▸ Advanced: Filter by value · Filter by timestamps · Count · Align · Bucket timestamp · Latest
      └─ footer  "1,440 samples · 12 ms" | "Running…" | error | "Not run yet"
                 + "Edited since the last run" when stale; + the truncation note
```

- The run-status rendering and the header buttons follow `MrangeQueryRow`. Extract the shared status pieces only if that is clean; copying the small JSX is acceptable.
- **Unsupported module:** a page-level EmptyState, as in MRANGE, but with "TS.RANGE is provided by the valkey-timeseries module…".
- **Errors:** set when `classifyError` reports `unsupported` without `missingCommand`. A per-key error such as `WRONGTYPE`, or the module's "key does not exist", shows only in that row's footer.
- **Timeout:** a timeout error says "The query timed out: shorten the range or aggregate". Connection errors also trigger `reportConnectionError`, as in MRANGE.
- **No queries:** EmptyState "Add a query" — "Each query runs TS.RANGE on one key and adds its line to the chart."

## Server action (`apps/server/src/actions/range.ts`)

- **Payload:** `{ connectionId, queryId, requestId, command: RangeCommand, window: MrangeWindow }`. The command is built server-side from the fields, so the action only ever runs `TS.RANGE`, as `mrange.ts` does.
- **Command:** `client.customCommand(buildRangeArgs(command, window))`. Not `runIndexCommand`: TS.RANGE is keyed, and the client routes it to the slot owner.
- **Timing and errors:** handled exactly as in `runMrangeQuery`: elapsed time is measured around the call; a `TimeoutError` becomes a row error; anything else goes through `classifyError` and `reportConnectionError`; an unknown `connectionId` gives `queryFailed` "Invalid connection Id".
- **Key completion:** `rangeKeysRequested` in the same file.

## Testing (Vitest, TDD)

| Unit | Cases |
|---|---|
| `buildRangeArgs` | Minimal (key + window + capped COUNT); each option alone; all options in grammar order; user COUNT below and above the cap; `cap: false` omits COUNT or keeps the user's; ALIGN/BUCKETTIMESTAMP/EMPTY dropped without aggregation; bucket duration → ms; condition token; FILTER_BY_TS splitting; key with a space kept verbatim |
| `validateRangeCommand` | Empty/whitespace key; every shared rule (reusing the MRANGE helper tests where moved); filterByTs non-integer and >128; a fully valid command |
| `parseRangeReply` | RESP2 string values, RESP3 numbers, `"nan"`/`"inf"` → null, malformed rows skipped, empty and non-array replies |
| MRANGE aggregators | `increase`/`irate` present in `MRANGE.AGGREGATORS`, absent from `MRANGE_REDUCERS` |
| Server `range.ts` | Success with timing and samples; truncation at MAX+1; TimeoutError; command error with classification; connection error triggers `connectRejected`; missing client; key scan standalone (cursor loop, stops at 50) and cluster (all primaries); `TYPE` arg present (mocked client, like `mrange.test.ts`) |
| `buildScanCommandArgs` | With and without `type` |
| Slice | Add/duplicate/remove/refs, change marks stale, latest requestId wins, failed run, unsupported flag, range/zoomOrigin |
| `buildRangeChart` | Key/name/legend default and custom, disabled queries excluded, group text, colours stable across runs |
| Components | Row: Run disabled without a key; status states incl. stale and truncation; copy-command text; key datalist populated from a mocked `requestRangeKeys`. Page: Run all dispatches only enabled valid queries; dashboard RANGE button links to `/range` |
| MRANGE regression | All existing MRANGE, chart-panel, and query-row tests pass unchanged apart from import paths |

**Live check before finishing** (local Valkey with valkey-timeseries on localhost:6379):

- several keys on one chart;
- an aggregated query next to a raw one;
- a missing key and a non-timeseries key, each erroring on its own row;
- key completion;
- the "no samples" state, then All data;
- zoom, then Reset zoom.

## Documentation (per AGENTS.md)

- New: `docs-site/src/content/docs/features/range.md`, modelled on `mrange.md`: opening it, the query fields, Advanced, key completion, the time range, the chart, limits, and errors.
- `docs-site/astro.config.mjs`: a Features sidebar entry "RANGE" after "MRANGE".
- `docs-site/src/content/docs/features/timeseries.md`: mention the RANGE button.
- `docs-site/src/content/docs/features/mrange.md`: add `increase` and `irate` to the aggregator mention, and link to RANGE for single keys.
- `README.md`: a feature-list line after MRANGE.

## Checked on the live server (localhost:6379, 2026-11-24)

- `TS.MRANGE … AGGREGATION increase 3600000` and `… irate …` are accepted, as are the TS.RANGE forms, so adding them to `MRANGE.AGGREGATORS` is safe.
- Missing key: `TSDB: the key does not exist`.
- Missing condition: `TSDB: missing condition for aggregator`.
- Condition on `avg`: `TSDB: aggregation type does not support a filter condition`.
- `SCAN 0 TYPE TSDB-TYPE COUNT 1000` returns time-series keys.
- The local dataset has no non-time-series keys, so the wrong-type message wasn't observed. Tests use a `WRONGTYPE…` fixture, and the docs don't quote it.
- The RESP2 and RESP3 replies have the same `[ts, value]` row shape.

## Existing helpers

`common/src/timeseries.ts` already has `buildTimeSeriesRangeArgs` and `parseTimeSeriesSamples`, which the Key Browser uses, and `toScanPattern`. Leave them as they are. The new functions sit beside them, because the Key Browser builds a narrower TS.RANGE call (fixed COUNT, no options).

## Left to the builder

- The exact component split inside `timeseries-query/`.
- Whether the run status and header JSX are shared or copied.
- Test fixture shapes.
- Lazy-loading message text.
