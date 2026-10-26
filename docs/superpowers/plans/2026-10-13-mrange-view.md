# MRANGE View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an MRANGE view, opened from the TimeSeries dashboard. It runs several `TS.MRANGE` queries over one shared time range and draws every query's series on one shared chart. The queries live in a scrollable list below the pinned chart.

**Architecture:**
- **Pure layer.** `common/src/timeseries-mrange.ts` builds commands, validates queries, resolves the range, and parses replies.
- **Server.** `apps/server/src/actions/mrange.ts` runs `TS.MRANGE` from a structured command, so it never accepts raw arguments.
- **State.** A session-only Redux slice holds the queries and runs, and an epic forwards requests over the websocket.
- **Shared chart.** The PromQL page's chart, legend, and tooltip move into `components/timeseries-chart/`, where each line draws from its own points. The PromQL page and the MRANGE view both use it.
- **UI.** The view is in `components/mrange-view/`, behind a lazy route.

**Tech Stack:** TypeScript, React 19, Redux Toolkit + RxJS epics, recharts 3.8, CodeMirror (the existing series-filter editor), Vitest (frontend), `node:test` via tsx (common, server), Valkey Glide.

**Spec:** `docs/superpowers/specs/2026-10-13-mrange-view-design.md` (approved).

**Provenance:** every code block and diff below was built and run in a scratch worktree before the plan was written:
- frontend 508/508 tests, common 205/205, server 317/317;
- `npx eslint .` clean, and `vite build` succeeds;
- a live browser check against a local Valkey with valkey-timeseries (16,855 series), using a separate server and Vite.

The live check exercised:
- several queries on one chart, mixing raw samples with an hourly average grouped by `job`, each drawn as one unbroken line;
- the "no samples" state, then All data;
- an error row next to working rows;
- Mod-Enter in a multi-line filter.

It also found and fixed one bug: the chart collapsed to zero height inside the pinned area. Task 4's `shrink-0` is that fix. A separate browser check of the real `SeriesChart` confirmed that the hover dots (state plus `<ReferenceDot>`) land exactly on each line's sample and match the tooltip.

## Global Constraints

- Work on branch `mrange-view`, cut from `timeseries-promql`, which holds the committed spec. No new dependencies, and no dependency range changes: recharts stays at the branch's declared `^3.3.0`. Everything the chart uses (`onMouseMove`'s `activeLabel`, `ReferenceDot`, per-line `data`) exists across recharts 3.x.
- **Style** (`eslint.config.mjs`): double quotes, no semicolons, 2-space indent, `max-len` 145, trailing commas on multiline, `react/jsx-sort-props`, and `import/order` (run `npx eslint --fix <files>` to settle order). Files that export React components may not export constants (`react-refresh/only-export-components`).
- **Commits** are DCO-signed (`git commit -s`), conventional-commit subjects, with **no** `Co-Authored-By` trailer.
- **Server tests** import `valkey-common` from `common/dist`, so run `npm run build:common` before them whenever `common/src` changes.
- **Frontend tests** run in jsdom. Recharts needs a laid-out DOM, so component tests mock `SeriesChart`; chart behaviour is tested through its pure data helpers.
- **`tsc` is not part of CI.** `valkeyEpics.ts` already has 22 errors from how `getSocket().next` is typed, and the new epic adds one more of the same kind (23). Leave that typing alone.
- **Docs** change in the same branch (AGENTS.md).

## Deviations from the spec (decided while planning)

| Spec says | Plan does | Why |
| --- | --- | --- |
| "The client builds the arguments" | The client sends a structured `MrangeCommand` plus a `{from, to}` window. The server calls `buildMrangeArgs`, taking the cluster flag from its real client | The action can only ever run `TS.MRANGE`, never arbitrary commands, and HASHTAG follows the real topology |
| NaN/±Inf kept as numbers | Non-finite samples travel as `null` | Replies cross the websocket as JSON, where NaN becomes null anyway. The chart treats both as gaps |
| Split selectors with `filterArgs` | Adds `filterTextArgs(doc, multiline)` to `lib/ts-filter` (`filterArgs` now delegates to it) | Building a command shouldn't need an `EditorState` |
| Move error helpers to `actions/utils.ts` | New `actions/timeseries-errors.ts` | Keeps `utils.ts` free of `INFO` parsing and module detection |
| Tooltip fallback only if needed | The fallback is the design. The chart's `data` is the union of all series' timestamps, each `<Line>` has its own `data`, and a custom tooltip looks up each series' nearest point | A browser prototype (recharts 3.8.1) showed that with per-line data and no chart-level data, hover snapped to wrong times (5000 reported as 3000) and the payload held only exact-time matches |
| Legend unchanged | Series get a `group` (replacing the legend's `expr` prop) and an optional `legendName` | Groups come from each series' query |
| (not covered) | In lines mode, the chart keeps the hovered time in state (from the chart's `onMouseMove` `activeLabel`) and draws one `<ReferenceDot>` per visible series at `pointsAt(...)`, the same samples the tooltip lists. The lines are memoized, so hovering redraws only the dots. Recharts' own `activeDot` stays on in stacked mode only | With per-line data, recharts places the active dot by index into the chart's rows, so it would be wrong. Recharts 3.8's chart hooks would also work, but this branch can't raise the base recharts range. A browser check of the real `SeriesChart` put every dot exactly on a vertex of its own line, matching the tooltip |

## Review Focus

1. **The PromQL graph must look and behave as before**:
   - lines and stacked modes;
   - legend isolate and toggle, table view, format template;
   - the "Showing limited results" notice;
   - tooltip values.

   The moved PromQL tests cover the data side. Task 9 adds a live look at a PromQL graph, including the hover dots.
2. **The chart inside the pinned, height-limited area** must keep its 360px height. Before `shrink-0` it collapsed to 0. Pinned by the Task 9 live check.
3. **A query that matches thousands of series** sends 100 and says "100 of N series · narrow the filter or use Group by", and the chart draws at most 200. Pinned in Task 2 (server cap) and Task 6 (`draws at most the given number of series and counts the rest`).
4. **Replies to replaced runs** (Run pressed twice, or a range change) must be dropped, not drawn. Pinned in Task 5 (`drops a reply to a run that has been replaced`).
5. **Series sampled at different times** (raw next to aggregated) must each stay one unbroken line, and the tooltip must still list them. Pinned in Task 4 (`chartTimes`, `nearestPoint`) and by the live check.

---

### Task 0: Branch check

- [ ] **Step 1: Confirm the branch and baseline**

Run: `git branch --show-current && git log --oneline -1 && npm --workspace apps/frontend test 2>&1 | grep -E "Tests "`
Expected: `mrange-view`, top commit `docs: add MRANGE view design spec`, and 474 tests passing. One PromQL test, `promql-tree.test.tsx › blocks a parent on a child's error`, is a known flake that also fails at random on `timeseries-promql`; re-run it if it fails.

---

### Task 1: `common`: command, validation, range, and reply parsing

**Files:**
- Create: `common/src/timeseries-mrange.ts`, `common/src/__tests__/timeseries-mrange.test.ts`
- Modify: `common/src/constants.ts`, `common/src/index.ts`

**Interfaces (produced, used by later tasks):**
- Constants: `MRANGE.{MAX_SERIES_PER_QUERY=100, MAX_FILTER_BY_TS=128, AGGREGATORS, CONDITION_REQUIRED, CONDITION_OPTIONAL, CONDITION_OPS, BUCKET_TIMESTAMPS}`, `MRANGE_REDUCERS`, `DEFAULT_MRANGE_ADVANCED`.
- Types: `MrangeAggregator`, `MrangeCondition {op, value}`, `MrangeAggregation {aggregator, condition, bucket}`, `MrangeGroupBy {label, reducer, condition}`, `MrangeAdvanced`, `MrangeCommand {filters: string[], aggregation, empty, groupBy, advanced}`, `MrangeRange`, `MrangeWindow {from, to}`, `ResolvedRange extends MrangeWindow {domain: [number, number] | null}`, `MrangeField`, `MrangeErrors`, `MrangeSample = [number, number | null]`, `MrangeSeries {name, labels, samples}`.
- Functions:
  - `resolveRange(range, now): ResolvedRange`
  - `parseBucket(text): number | null`
  - `conditionRule(aggregator): "required" | "optional" | "none"`
  - `validateMrangeCommand(command, range): MrangeErrors`
  - `aggregatorToken(aggregator, condition): string`
  - `buildMrangeArgs(command, window, { cluster }): string[]`, which starts with `"TS.MRANGE"` and throws on an invalid bucket
  - `parseMrangeReply(reply): MrangeSeries[]`
- Action types: `VALKEY.MRANGE.{name: "mrange", queryRequested, queryFulfilled, queryFailed}`.

The test fixtures match the live Glide replies:
- **Plain series:** `{key, value: [labels records, [{key:"aggregators"}], samples]}`.
- **GROUPBY:** `[labels, reducers, sources, samples]`.

- [ ] **Step 1: Write the failing test**

`common/src/__tests__/timeseries-mrange.test.ts`:

```ts
import { describe, it } from "node:test"
import assert from "node:assert"
import {
  DEFAULT_MRANGE_ADVANCED,
  buildMrangeArgs,
  conditionRule,
  parseBucket,
  parseMrangeReply,
  resolveRange,
  validateMrangeCommand,
  type MrangeCommand
} from "../timeseries-mrange"

const T = 1_791_345_510_651
const WINDOW = { from: "1000", to: "2000" }

const command = (changes: Partial<MrangeCommand> = {}): MrangeCommand => ({
  filters: ["__name__=cpu"],
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
  ...changes,
})

const advanced = (changes: Partial<MrangeCommand["advanced"]>) => ({ ...DEFAULT_MRANGE_ADVANCED, ...changes })

describe("resolveRange", () => {
  it("turns a relative range into milliseconds ending now", () => {
    assert.deepStrictEqual(resolveRange({ kind: "relative", durationMs: 3_600_000 }, T + 0.7), {
      from: String(T - 3_600_000),
      to: String(T),
      domain: [T - 3_600_000, T],
    })
  })

  it("passes an absolute range through", () => {
    assert.deepStrictEqual(resolveRange({ kind: "absolute", start: 1000, end: 2000 }, T), {
      from: "1000",
      to: "2000",
      domain: [1000, 2000],
    })
  })

  it("asks for every sample and leaves the axis to the data for all", () => {
    assert.deepStrictEqual(resolveRange({ kind: "all" }, T), { from: "-", to: "+", domain: null })
  })
})

describe("parseBucket", () => {
  it("reads durations and plain milliseconds", () => {
    assert.strictEqual(parseBucket("1m"), 60_000)
    assert.strictEqual(parseBucket(" 1h30m "), 5_400_000)
    assert.strictEqual(parseBucket("60000"), 60_000)
    assert.strictEqual(parseBucket("soon"), null)
    assert.strictEqual(parseBucket(""), null)
  })
})

describe("conditionRule", () => {
  it("says which aggregators need, accept, or refuse a condition", () => {
    assert.deepStrictEqual(["countif", "share", "count", "sum", "avg", "rate"].map(conditionRule), [
      "required", "required", "optional", "optional", "none", "none",
    ])
  })
})

describe("buildMrangeArgs", () => {
  it("builds the minimal query: window, WITHLABELS, FILTER", () => {
    assert.deepStrictEqual(buildMrangeArgs(command(), WINDOW, { cluster: false }), [
      "TS.MRANGE", "1000", "2000", "WITHLABELS", "FILTER", "__name__=cpu",
    ])
  })

  it("sends each selector as its own FILTER argument", () => {
    const args = buildMrangeArgs(command({ filters: ["region=us", "{env=\"prod\"}"] }), WINDOW, { cluster: false })
    assert.deepStrictEqual(args.slice(-3), ["FILTER", "region=us", "{env=\"prod\"}"])
  })

  it("puts every option in the documented order", () => {
    const args = buildMrangeArgs(command({
      aggregation: { aggregator: "countif", condition: { op: ">", value: " 5 " }, bucket: "1m" },
      empty: true,
      groupBy: { label: "host", reducer: "sum", condition: { op: "<=", value: "2" } },
      advanced: advanced({
        filterByValue: { min: "0", max: " 10" },
        filterByTs: "1, 2,3",
        count: "50",
        latest: true,
        align: "start",
        bucketTimestamp: "mid",
        hashtag: "a, b",
      }),
    }), WINDOW, { cluster: true })
    assert.deepStrictEqual(args, [
      "TS.MRANGE", "1000", "2000",
      "LATEST",
      "FILTER_BY_TS", "1", "2", "3",
      "FILTER_BY_VALUE", "0", "10",
      "WITHLABELS",
      "COUNT", "50",
      "HASHTAG", "a,b",
      "ALIGN", "start", "AGGREGATION", "countif>5", "60000", "BUCKETTIMESTAMP", "mid", "EMPTY",
      "FILTER", "__name__=cpu",
      "GROUPBY", "host", "REDUCE", "sum<=2",
    ])
  })

  it("drops aggregation-only options without an aggregation", () => {
    const args = buildMrangeArgs(command({ empty: true, advanced: advanced({ align: "start", bucketTimestamp: "end" }) }), WINDOW, {
      cluster: false,
    })
    assert.deepStrictEqual(args, ["TS.MRANGE", "1000", "2000", "WITHLABELS", "FILTER", "__name__=cpu"])
  })

  it("sends EXCLUDEEMPTY only without GROUPBY", () => {
    const exclude = advanced({ excludeEmpty: true })
    assert.deepStrictEqual(buildMrangeArgs(command({ advanced: exclude }), WINDOW, { cluster: false }).slice(-1), ["EXCLUDEEMPTY"])
    const grouped = buildMrangeArgs(command({ advanced: exclude, groupBy: { label: "job", reducer: "max", condition: null } }), WINDOW, {
      cluster: false,
    })
    assert.deepStrictEqual(grouped.slice(-4), ["GROUPBY", "job", "REDUCE", "max"])
  })

  it("sends HASHTAG only to a cluster", () => {
    const args = buildMrangeArgs(command({ advanced: advanced({ hashtag: "t1" }) }), WINDOW, { cluster: false })
    assert.ok(!args.includes("HASHTAG"))
  })

  it("refuses an invalid bucket rather than sending it", () => {
    assert.throws(
      () => buildMrangeArgs(command({ aggregation: { aggregator: "avg", condition: null, bucket: "x" } }), WINDOW, { cluster: false }),
      /Invalid bucket/,
    )
  })
})

describe("validateMrangeCommand", () => {
  const relative = { kind: "relative", durationMs: 3_600_000 } as const

  it("accepts a complete query", () => {
    assert.deepStrictEqual(validateMrangeCommand(command({
      aggregation: { aggregator: "avg", condition: null, bucket: "1m" },
      groupBy: { label: "host", reducer: "sum", condition: null },
      advanced: advanced({ filterByValue: { min: "1", max: "2" }, filterByTs: "1,2", count: "3", align: "end" }),
    }), relative), {})
  })

  it("needs a selector", () => {
    assert.deepStrictEqual(validateMrangeCommand(command({ filters: [] }), relative), { filter: "Add at least one selector" })
  })

  it("needs a positive bucket", () => {
    for (const bucket of ["", "0", "soon"]) {
      const errors = validateMrangeCommand(command({ aggregation: { aggregator: "avg", condition: null, bucket } }), relative)
      assert.match(errors.bucket ?? "", /bucket/)
    }
  })

  it("requires, allows, or forbids a condition by aggregator", () => {
    const check = (aggregator: "countif" | "count" | "avg", condition: { op: ">"; value: string } | null) =>
      validateMrangeCommand(command({ aggregation: { aggregator, condition, bucket: "1m" } }), relative).aggregationCondition
    assert.strictEqual(check("countif", null), "countif needs a condition, e.g. countif>5")
    assert.strictEqual(check("count", null), undefined)
    assert.strictEqual(check("count", { op: ">", value: "2" }), undefined)
    assert.strictEqual(check("avg", { op: ">", value: "2" }), "avg takes no condition")
    assert.strictEqual(check("countif", { op: ">", value: "x" }), "The condition needs a number")
  })

  it("checks the group by label and reducer condition", () => {
    const errors = validateMrangeCommand(command({ groupBy: { label: " ", reducer: "share", condition: null } }), relative)
    assert.deepStrictEqual(errors, { groupByLabel: "Enter a label to group by", reducerCondition: "share needs a condition, e.g. share>5" })
  })

  it("checks the advanced fields", () => {
    const errors = validateMrangeCommand(command({
      advanced: advanced({
        filterByValue: { min: "5", max: "1" },
        filterByTs: "1,two",
        count: "0",
        align: "later",
      }),
    }), relative)
    assert.deepStrictEqual(Object.keys(errors).sort(), ["align", "count", "filterByTs", "filterByValue"])
  })

  it("allows at most 128 timestamps", () => {
    const filterByTs = Array.from({ length: 129 }, (_, i) => String(i)).join(",")
    assert.ok(validateMrangeCommand(command({ advanced: advanced({ filterByTs }) }), relative).filterByTs)
  })

  it("rejects align start or end with all data, which has no fixed ends", () => {
    const errors = validateMrangeCommand(command({ advanced: advanced({ align: "start" }) }), { kind: "all" })
    assert.match(errors.align ?? "", /fixed start time/)
    assert.deepStrictEqual(validateMrangeCommand(command({ advanced: advanced({ align: "1h" }) }), { kind: "all" }), {})
  })
})

describe("parseMrangeReply", () => {
  it("reads Glide's RESP3 records, skipping the aggregators metadata", () => {
    const reply = [{
      key: "k8s:go_goroutines:ts:10055",
      value: [
        [{ key: "__name__", value: "go_goroutines" }, { key: "instance", value: "10.122.29.128:8080" }],
        [{ key: "aggregators", value: ["avg"] }],
        [[T, 110], [T + 15_000, 100.25]],
      ],
    }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{
      name: "k8s:go_goroutines:ts:10055",
      labels: { __name__: "go_goroutines", instance: "10.122.29.128:8080" },
      samples: [[T, 110], [T + 15_000, 100.25]],
    }])
  })

  it("reads GROUPBY groups, skipping reducers and sources", () => {
    const reply = [{
      key: "job=aws-node",
      value: [
        [{ key: "job", value: "aws-node" }],
        [{ key: "reducers", value: ["sum"] }],
        [{ key: "sources", value: ["k8s:a", "k8s:b"] }],
        [[T, 27]],
      ],
    }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "job=aws-node", labels: { job: "aws-node" }, samples: [[T, 27]] }])
  })

  it("reads RESP2 arrays with string values", () => {
    const reply = [["temperature:1", [["sensor", "1"]], [[T, "23.5"], [T + 1, "nan"], [T + 2, "+inf"]]]]
    assert.deepStrictEqual(parseMrangeReply(reply), [{
      name: "temperature:1",
      labels: { sensor: "1" },
      samples: [[T, 23.5], [T + 1, null], [T + 2, null]],
    }])
  })

  it("reads a RESP3 map", () => {
    const reply = new Map([["a", [{ host: "h1" }, [[1, 2]]]]])
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "a", labels: { host: "h1" }, samples: [[1, 2]] }])
  })

  it("keeps series without samples and returns nothing for an empty reply", () => {
    const reply = [{ key: "a", value: [[], [{ key: "aggregators", value: [] }], []] }]
    assert.deepStrictEqual(parseMrangeReply(reply), [{ name: "a", labels: {}, samples: [] }])
    assert.deepStrictEqual(parseMrangeReply([]), [])
    assert.deepStrictEqual(parseMrangeReply(null), [])
  })
})
```


- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace common exec tsx --test src/__tests__/timeseries-mrange.test.ts`
Expected: FAIL with `Cannot find module '../timeseries-mrange'`.

- [ ] **Step 3: Implement the module, the action types, and the export**

`common/src/timeseries-mrange.ts`:

```ts
import { toReplyEntries } from "./timeseries"
import { parsePrometheusDuration, parsePromqlValue } from "./timeseries-promql"

// TS.MRANGE: one query of the MRANGE view. Commands are built here from the view's fields and
// replies normalized here, so the server action and the UI share one definition of both.

export const MRANGE = {
  // The server sends at most this many series per query; the rest are only counted.
  MAX_SERIES_PER_QUERY: 100,
  // FILTER_BY_TS accepts at most this many timestamps.
  MAX_FILTER_BY_TS: 128,
  AGGREGATORS: [
    "avg", "count", "first", "last", "max", "min", "range", "rate", "std.p", "std.s", "sum", "var.p", "var.s",
    "countif", "sumif", "share", "all", "any", "none",
  ],
  // Aggregators that only make sense against a condition, e.g. countif>5.
  CONDITION_REQUIRED: ["countif", "sumif", "share", "all", "any", "none"],
  // Aggregators that count or sum only matching samples when given a condition.
  CONDITION_OPTIONAL: ["count", "sum"],
  CONDITION_OPS: ["<", "<=", ">", ">=", "==", "!="],
  BUCKET_TIMESTAMPS: ["start", "end", "mid"],
} as const

export type MrangeAggregator = typeof MRANGE.AGGREGATORS[number]
export type MrangeConditionOp = typeof MRANGE.CONDITION_OPS[number]
export type MrangeBucketTimestamp = typeof MRANGE.BUCKET_TIMESTAMPS[number]

// Reducers are the aggregators without rate.
export const MRANGE_REDUCERS: MrangeAggregator[] = MRANGE.AGGREGATORS.filter((a) => a !== "rate")

export interface MrangeCondition {
  op: MrangeConditionOp
  value: string
}

export interface MrangeAggregation {
  aggregator: MrangeAggregator
  condition: MrangeCondition | null
  // A duration such as "1m" or plain milliseconds.
  bucket: string
}

export interface MrangeGroupBy {
  label: string
  reducer: MrangeAggregator
  condition: MrangeCondition | null
}

// Fields are kept as typed, so a half-entered value survives until it is valid.
export interface MrangeAdvanced {
  filterByValue: { min: string; max: string } | null
  // Comma-separated timestamps in ms.
  filterByTs: string
  count: string
  latest: boolean
  // "", "start", "end", a timestamp in ms, or a duration.
  align: string
  bucketTimestamp: "" | MrangeBucketTimestamp
  excludeEmpty: boolean
  // Comma-separated hash tags; cluster connections only.
  hashtag: string
}

// What TS.MRANGE needs from a query: its selectors, one per FILTER argument, and its options.
export interface MrangeCommand {
  filters: string[]
  aggregation: MrangeAggregation | null
  // EMPTY: report empty buckets too.
  empty: boolean
  groupBy: MrangeGroupBy | null
  advanced: MrangeAdvanced
}

export const DEFAULT_MRANGE_ADVANCED: MrangeAdvanced = {
  filterByValue: null,
  filterByTs: "",
  count: "",
  latest: false,
  align: "",
  bucketTimestamp: "",
  excludeEmpty: false,
  hashtag: "",
}

// ---------- Time range ----------

export type MrangeRange =
  | { kind: "relative"; durationMs: number }
  | { kind: "absolute"; start: number; end: number }
  // Every sample: "-" to "+".
  | { kind: "all" }

export interface MrangeWindow {
  from: string
  to: string
}

export interface ResolvedRange extends MrangeWindow {
  // The chart's time axis; null for "all", where the data decides.
  domain: [number, number] | null
}

export function resolveRange(range: MrangeRange, now: number): ResolvedRange {
  switch (range.kind) {
    case "relative": {
      const end = Math.trunc(now)
      const start = end - range.durationMs
      return { from: String(start), to: String(end), domain: [start, end] }
    }
    case "absolute":
      return { from: String(Math.trunc(range.start)), to: String(Math.trunc(range.end)), domain: [range.start, range.end] }
    case "all":
      return { from: "-", to: "+", domain: null }
  }
}

// ---------- Validation ----------

export type MrangeField =
  | "filter"
  | "bucket"
  | "aggregationCondition"
  | "groupByLabel"
  | "reducerCondition"
  | "filterByValue"
  | "filterByTs"
  | "count"
  | "align"

export type MrangeErrors = Partial<Record<MrangeField, string>>

const isNumber = (s: string): boolean => s.trim() !== "" && Number.isFinite(Number(s))
const isInteger = (s: string): boolean => /^-?\d+$/.test(s.trim())
const splitList = (s: string): string[] => s.split(",").map((x) => x.trim()).filter(Boolean)

// "1m" → 60000, "60000" → 60000; null when neither a duration nor milliseconds.
export function parseBucket(text: string): number | null {
  const s = text.trim()
  if (/^\d+$/.test(s)) return Number(s)
  return parsePrometheusDuration(s)
}

// Whether an aggregator needs, accepts, or refuses an inline condition such as >5.
export function conditionRule(aggregator: MrangeAggregator): "required" | "optional" | "none" {
  if ((MRANGE.CONDITION_REQUIRED as readonly string[]).includes(aggregator)) return "required"
  if ((MRANGE.CONDITION_OPTIONAL as readonly string[]).includes(aggregator)) return "optional"
  return "none"
}

function conditionError(aggregator: MrangeAggregator, condition: MrangeCondition | null): string | null {
  const rule = conditionRule(aggregator)
  if (!condition) return rule === "required" ? `${aggregator} needs a condition, e.g. ${aggregator}>5` : null
  if (rule === "none") return `${aggregator} takes no condition`
  return isNumber(condition.value) ? null : "The condition needs a number"
}

export function validateMrangeCommand(command: MrangeCommand, range: MrangeRange): MrangeErrors {
  const errors: MrangeErrors = {}
  const { aggregation, groupBy, advanced } = command

  if (command.filters.length === 0) errors.filter = "Add at least one selector"

  if (aggregation) {
    const bucket = parseBucket(aggregation.bucket)
    if (bucket === null || bucket <= 0) errors.bucket = "Enter a bucket such as 1m, 30s, or 60000"
    const condition = conditionError(aggregation.aggregator, aggregation.condition)
    if (condition) errors.aggregationCondition = condition
  }

  if (groupBy) {
    if (!groupBy.label.trim()) errors.groupByLabel = "Enter a label to group by"
    const condition = conditionError(groupBy.reducer, groupBy.condition)
    if (condition) errors.reducerCondition = condition
  }

  if (advanced.filterByValue) {
    const { min, max } = advanced.filterByValue
    if (!isNumber(min) || !isNumber(max) || Number(min) > Number(max)) errors.filterByValue = "Enter numbers with min ≤ max"
  }

  const timestamps = splitList(advanced.filterByTs)
  if (timestamps.length > MRANGE.MAX_FILTER_BY_TS || !timestamps.every(isInteger)) {
    errors.filterByTs = `Enter up to ${MRANGE.MAX_FILTER_BY_TS} timestamps in ms, separated by commas`
  }

  if (advanced.count.trim() && !(isInteger(advanced.count) && Number(advanced.count) > 0)) {
    errors.count = "Enter a whole number above 0"
  }

  const align = advanced.align.trim()
  if (align) {
    if (range.kind === "all" && (align === "start" || align === "end")) {
      errors.align = `Align ${align} needs a fixed ${align} time; pick a time range other than All data`
    } else if (align !== "start" && align !== "end" && !isInteger(align) && parsePrometheusDuration(align) === null) {
      errors.align = "Enter start, end, a timestamp in ms, or a duration"
    }
  }

  return errors
}

// ---------- Command ----------

// countif with >5 → "countif>5": the aggregator and its condition are one argument.
export const aggregatorToken = (aggregator: MrangeAggregator, condition: MrangeCondition | null): string =>
  condition ? `${aggregator}${condition.op}${condition.value.trim()}` : aggregator

// The arguments in the order TS.MRANGE documents. FILTER reads arguments up to GROUPBY or
// EXCLUDEEMPTY, so those two come after it. Expects a command that passed validation.
export function buildMrangeArgs(command: MrangeCommand, window: MrangeWindow, { cluster }: { cluster: boolean }): string[] {
  const { aggregation, groupBy, advanced } = command
  const args = ["TS.MRANGE", window.from, window.to]

  if (advanced.latest) args.push("LATEST")
  const timestamps = splitList(advanced.filterByTs)
  if (timestamps.length > 0) args.push("FILTER_BY_TS", ...timestamps)
  if (advanced.filterByValue) args.push("FILTER_BY_VALUE", advanced.filterByValue.min.trim(), advanced.filterByValue.max.trim())
  // The legend, series table, and tooltip all name series by their labels.
  args.push("WITHLABELS")
  if (advanced.count.trim()) args.push("COUNT", advanced.count.trim())
  const hashtags = splitList(advanced.hashtag)
  if (cluster && hashtags.length > 0) args.push("HASHTAG", hashtags.join(","))

  if (aggregation) {
    const bucket = parseBucket(aggregation.bucket)
    if (bucket === null || bucket <= 0) throw new Error(`Invalid bucket: ${aggregation.bucket}`)
    if (advanced.align.trim()) args.push("ALIGN", advanced.align.trim())
    args.push("AGGREGATION", aggregatorToken(aggregation.aggregator, aggregation.condition), String(bucket))
    if (advanced.bucketTimestamp) args.push("BUCKETTIMESTAMP", advanced.bucketTimestamp)
    if (command.empty) args.push("EMPTY")
  }

  args.push("FILTER", ...command.filters)

  // The module rejects EXCLUDEEMPTY together with GROUPBY.
  if (groupBy) args.push("GROUPBY", groupBy.label.trim(), "REDUCE", aggregatorToken(groupBy.reducer, groupBy.condition))
  else if (advanced.excludeEmpty) args.push("EXCLUDEEMPTY")

  return args
}

// ---------- Reply ----------

// [timestamp in ms, value]; NaN and ±Inf travel as null, which JSON can carry.
export type MrangeSample = [timestamp: number, value: number | null]

export interface MrangeSeries {
  // The series key, or the group ("job=api") with GROUPBY.
  name: string
  labels: Record<string, string>
  samples: MrangeSample[]
}

function toSample(row: unknown): MrangeSample | null {
  if (!Array.isArray(row) || row.length < 2) return null
  const t = Number(row[0])
  if (!Number.isFinite(t)) return null
  const value = typeof row[1] === "number" ? row[1] : parsePromqlValue(String(row[1]))
  return [t, Number.isFinite(value) ? value : null]
}

// Each series is [labels, …metadata, samples]: RESP3 adds aggregators, or reducers and
// sources with GROUPBY, between them. Labels come first and samples last in every shape.
function parseSeries(name: string, parts: unknown): MrangeSeries {
  const items = Array.isArray(parts) ? parts : []
  const labels = items.length > 1
    ? Object.fromEntries(toReplyEntries(items[0]).map(([k, v]) => [k, v == null ? "" : String(v)]))
    : {}
  const last = items.length > 0 ? items[items.length - 1] : []
  const samples = Array.isArray(last) ? last.map(toSample).filter((s): s is MrangeSample => s !== null) : []
  return { name, labels, samples }
}

// RESP2 is an array of [name, labels, samples]; RESP3 is a map of name → [labels, …, samples],
// which Glide may surface as { key, value }[] records.
export function parseMrangeReply(reply: unknown): MrangeSeries[] {
  if (Array.isArray(reply) && reply.length > 0 && reply.every((e) => Array.isArray(e) && e.length >= 3 && !Array.isArray(e[0]))) {
    return reply.map((e) => parseSeries(String((e as unknown[])[0]), (e as unknown[]).slice(1)))
  }
  return toReplyEntries(reply).map(([name, parts]) => parseSeries(name, parts))
}
```


```diff
diff --git a/common/src/constants.ts b/common/src/constants.ts
index 13e60e08..99a40742 100644
--- a/common/src/constants.ts
+++ b/common/src/constants.ts
@@ -95,6 +95,11 @@ export const VALKEY = {
     namesFulfilled: "namesFulfilled",
     namesFailed: "namesFailed",
   }),
+  MRANGE: makeNamespace("mrange", {
+    queryRequested: "queryRequested",
+    queryFulfilled: "queryFulfilled",
+    queryFailed: "queryFailed",
+  }),
   TIMESERIES_DASHBOARD: makeNamespace("timeSeriesDashboard", {
     statsRequested: "statsRequested",
     statsFulfilled: "statsFulfilled",
diff --git a/common/src/index.ts b/common/src/index.ts
index 3baf7802..f966b38f 100644
--- a/common/src/index.ts
+++ b/common/src/index.ts
@@ -20,6 +20,7 @@ export * from "./time-utils"
 export * from "./timeseries"
 export * from "./timeseries-cardinality"
 export * from "./timeseries-dashboard"
+export * from "./timeseries-mrange"
 export * from "./timeseries-promql"
 export * from "./ttl-conversion"
 export * from "./url-utils"
```


- [ ] **Step 4: Run it to make sure it passes**

Run: `npm --workspace common exec tsx --test src/__tests__/timeseries-mrange.test.ts`
Expected: PASS, 25 tests. Then run `npm --workspace common test`: all pass.

- [ ] **Step 5: Commit**

```bash
git add common/src/timeseries-mrange.ts common/src/__tests__/timeseries-mrange.test.ts common/src/constants.ts common/src/index.ts
git commit -s -m "feat: build, validate, and parse TS.MRANGE queries in common"
```

---

### Task 2: Server: shared error helpers and the MRANGE action

**Files:**
- Create: `apps/server/src/actions/timeseries-errors.ts`, `apps/server/src/actions/mrange.ts`, `apps/server/src/__tests__/mrange.test.ts`
- Modify: `apps/server/src/actions/promql.ts` (uses the shared helpers), `apps/server/src/index.ts` (registers the handler)

**Interfaces:**
- Consumes: `buildMrangeArgs`, `parseMrangeReply`, `MRANGE`, `VALKEY.MRANGE`, `MrangeCommand`, `MrangeWindow` (Task 1).
- Produces:
  - `timeseries-errors.ts` exports `errorMessage`, `unknownCommand`, `classifyError(client, error)` and `reportConnectionError(ws, connectionId, err, errorMessage)`.
  - `mrange.ts` exports `runMrangeQuery(client, ws, { connectionId, queryId, requestId, command, window })` and `mrangeQueryRequested`.
  - The `queryFulfilled` payload is `{connectionId, queryId, requestId, series (≤100), totalSeries, elapsedMs}`.
  - The `queryFailed` payload is `{connectionId, queryId, requestId, error, unsupported, missingCommand}`.

- [ ] **Step 1: Write the failing test**

`apps/server/src/__tests__/mrange.test.ts`:

```ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError } from "@valkey/valkey-glide"
import { DEFAULT_MRANGE_ADVANCED, MRANGE, VALKEY, type MrangeCommand } from "valkey-common"
import { runMrangeQuery } from "../actions/mrange"

function createMockWs() {
  const messages: string[] = []
  const mockWs = {
    // OPEN readyState so safeSend delivers.
    readyState: 1,
    OPEN: 1,
    send: mock.fn((msg: string) => messages.push(msg)),
  }
  return { mockWs, messages }
}

function createMockClient(responses: Record<string, any>) {
  return {
    customCommand: mock.fn(async (cmd: string[]) => {
      const reply = responses[cmd[0]]
      if (reply instanceof Error) throw reply
      return reply ?? null
    }),
  }
}

const parse = (messages: string[]) => messages.map((msg) => JSON.parse(msg))

const T = 1_791_345_510_651
const command: MrangeCommand = {
  filters: ["__name__=go_goroutines"],
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
}
const payload = { connectionId: "c1", queryId: "q1", requestId: "r1", command, window: { from: "-", to: "+" } }

const series = (name: string) => ({ key: name, value: [[{ key: "job", value: "api" }], [{ key: "aggregators", value: [] }], [[T, 1]]] })

describe("runMrangeQuery", () => {
  it("runs TS.MRANGE built from the command and sends the parsed series", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": [series("a")] })

    await runMrangeQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], [
      "TS.MRANGE", "-", "+", "WITHLABELS", "FILTER", "__name__=go_goroutines",
    ])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFulfilled)
    assert.strictEqual(msg.payload.queryId, "q1")
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.deepStrictEqual(msg.payload.series, [{ name: "a", labels: { job: "api" }, samples: [[T, 1]] }])
    assert.strictEqual(msg.payload.totalSeries, 1)
    assert.strictEqual(typeof msg.payload.elapsedMs, "number")
  })

  it("sends at most the per-query limit of series and counts them all", async () => {
    const { mockWs, messages } = createMockWs()
    const reply = Array.from({ length: MRANGE.MAX_SERIES_PER_QUERY + 5 }, (_, i) => series(`s${i}`))
    const client = createMockClient({ "TS.MRANGE": reply })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.series.length, MRANGE.MAX_SERIES_PER_QUERY)
    assert.strictEqual(msg.payload.totalSeries, MRANGE.MAX_SERIES_PER_QUERY + 5)
  })

  it("reports a command error without flagging the module as missing", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new Error("ERR 1:15: parse error: unexpected \".29\"") })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFailed)
    assert.strictEqual(msg.payload.queryId, "q1")
    assert.match(msg.payload.error, /parse error/)
    assert.strictEqual(msg.payload.unsupported, false)
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new Error("ERR unknown command 'TS.MRANGE'"), INFO: "" })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("reports a refused command without calling the server", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({})
    const bad = { ...command, aggregation: { aggregator: "avg" as const, condition: null, bucket: "soon" } }

    await runMrangeQuery(client as any, mockWs as any, { ...payload, command: bad })

    assert.strictEqual(client.customCommand.mock.callCount(), 0)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFailed)
    assert.match(msg.payload.error, /Invalid bucket/)
  })

  it("also reports a lost connection", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new ConnectionError("closed") })

    await runMrangeQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(parse(messages).map((m) => m.type), [VALKEY.MRANGE.queryFailed, VALKEY.CONNECTION.connectRejected])
  })
})
```


- [ ] **Step 2: Run it to make sure it fails**

Run: `npm run build:common && npm --workspace apps/server exec tsx --test src/__tests__/mrange.test.ts`
Expected: FAIL with `Cannot find module '../actions/mrange'`.

- [ ] **Step 3: Move the error helpers out of the PromQL action**

`apps/server/src/actions/timeseries-errors.ts`:

```ts
import { type WebSocket } from "ws"
import {
  ClosingError,
  ConnectionError,
  TimeoutError,
  type GlideClient,
  type GlideClusterClient
} from "@valkey/valkey-glide"
import { VALKEY, TS_DASHBOARD_INFO_ARGS, hasTsModuleInfo } from "valkey-common"
import { parseInfo } from "../utils"
import { runIndexCommand, safeSend } from "./utils"

// Error handling shared by the valkey-timeseries query actions (PromQL, MRANGE).

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

// "ERR unknown command 'TS.QUERY', with args beginning with: 'up'" → "TS.QUERY"
export const unknownCommand = (error: string): string | null => {
  if (!/unknown command/i.test(error)) return null
  return /unknown command '([^']+)'/i.exec(error)?.[1].toUpperCase() ?? ""
}

// INFO ts_memory is filled in by any build of the module.
async function hasTimeseriesModule(client: GlideClient | GlideClusterClient): Promise<boolean> {
  try {
    const reply = await runIndexCommand(client, TS_DASHBOARD_INFO_ARGS.slice(0, 2))
    return hasTsModuleInfo(parseInfo(String(reply ?? "")))
  } catch {
    return false
  }
}

// Servers without valkey-timeseries are expected; the UI explains instead of erroring. So are
// builds of the module without a command: they answer "unknown command" too, and
// missingCommand names the command so the UI does not claim the module is absent.
export async function classifyError(client: GlideClient | GlideClusterClient, error: string) {
  const command = unknownCommand(error)
  if (command == null) return { unsupported: false, missingCommand: null }
  const moduleLoaded = await hasTimeseriesModule(client)
  return { unsupported: true, missingCommand: moduleLoaded ? command || null : null }
}

export function reportConnectionError(ws: WebSocket, connectionId: string, err: unknown, errorMessage: string) {
  if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
    console.error(`Valkey connection error for ${connectionId}:`, err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CONNECTION.connectRejected,
      payload: { connectionId, errorMessage, shouldRetry: true },
    }))
  }
}
```


```diff
diff --git a/apps/server/src/actions/promql.ts b/apps/server/src/actions/promql.ts
index dd341f8b..818eb6c9 100644
--- a/apps/server/src/actions/promql.ts
+++ b/apps/server/src/actions/promql.ts
@@ -1,24 +1,16 @@
 import { type WebSocket } from "ws"
-import {
-  ClosingError,
-  ConnectionError,
-  TimeoutError,
-  type GlideClient,
-  type GlideClusterClient
-} from "@valkey/valkey-glide"
+import { type GlideClient, type GlideClusterClient } from "@valkey/valkey-glide"
 import {
   VALKEY,
-  TS_DASHBOARD_INFO_ARGS,
   buildNameLookupArgs,
   buildPromqlQueryArgs,
-  hasTsModuleInfo,
   parseNameLookupReply,
   parsePromqlReply,
   type PromqlNameLookup,
   type PromqlQuery
 } from "valkey-common"
-import { parseInfo } from "../utils"
 import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"
+import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"
 
 // Every request carries an id chosen by the client, echoed in the reply so a panel can tell
 // its latest query's answer from an older one still in flight.
@@ -34,47 +26,7 @@ type PromqlNamesPayload = {
   lookup: PromqlNameLookup
 }
 
-const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))
-
-// "ERR unknown command 'TS.QUERY', with args beginning with: 'up'" → "TS.QUERY"
-const unknownCommand = (error: string): string | null => {
-  if (!/unknown command/i.test(error)) return null
-  return /unknown command '([^']+)'/i.exec(error)?.[1].toUpperCase() ?? ""
-}
-
-// INFO ts_memory is filled in by any build of the module, PromQL or not.
-async function hasTimeseriesModule(client: GlideClient | GlideClusterClient): Promise<boolean> {
-  try {
-    const reply = await runIndexCommand(client, TS_DASHBOARD_INFO_ARGS.slice(0, 2))
-    return hasTsModuleInfo(parseInfo(String(reply ?? "")))
-  } catch {
-    return false
-  }
-}
-
-// Servers without valkey-timeseries are expected; the UI explains instead of erroring. So are
-// builds of the module without PromQL: they answer TS.QUERY with "unknown command" too, and
-// missingCommand names the command so the UI does not claim the module is absent.
-async function classifyError(client: GlideClient | GlideClusterClient, error: string) {
-  const command = unknownCommand(error)
-  if (command == null) return { unsupported: false, missingCommand: null }
-  const moduleLoaded = await hasTimeseriesModule(client)
-  return { unsupported: true, missingCommand: moduleLoaded ? command || null : null }
-}
-
-function reportConnectionError(ws: WebSocket, connectionId: string, err: unknown) {
-  if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
-    console.error(`Valkey connection error for ${connectionId}:`, err)
-    safeSend(ws, JSON.stringify({
-      type: VALKEY.CONNECTION.connectRejected,
-      payload: {
-        connectionId,
-        errorMessage: "Error running PromQL query - Valkey instance could be down",
-        shouldRetry: true,
-      },
-    }))
-  }
-}
+const CONNECTION_ERROR = "Error running PromQL query - Valkey instance could be down"
 
 export async function runPromqlQuery(
   client: GlideClient | GlideClusterClient,
@@ -99,7 +51,7 @@ export async function runPromqlQuery(
       type: VALKEY.PROMQL.queryFailed,
       payload: { connectionId, requestId, error, ...await classifyError(client, error) },
     }))
-    reportConnectionError(ws, connectionId, err)
+    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
   }
 }
 
@@ -120,7 +72,7 @@ export async function lookupPromqlNames(
       type: VALKEY.PROMQL.namesFailed,
       payload: { connectionId, requestId, lookup, error, ...await classifyError(client, error) },
     }))
-    reportConnectionError(ws, connectionId, err)
+    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
   }
 }
```


Run: `npm --workspace apps/server exec tsx --test src/__tests__/promql.test.ts`
Expected: PASS, 6 tests (unchanged behaviour).

- [ ] **Step 4: Add the action and register it**

`apps/server/src/actions/mrange.ts`:

```ts
import { type WebSocket } from "ws"
import { GlideClusterClient, type GlideClient } from "@valkey/valkey-glide"
import {
  MRANGE,
  VALKEY,
  buildMrangeArgs,
  parseMrangeReply,
  type MrangeCommand,
  type MrangeWindow
} from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"
import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"

// One query of the MRANGE view. queryId names the row and requestId the run, so the view can
// drop a reply to a run it has since replaced. The command is built here from the query's
// fields, rather than accepted as raw arguments, so this action only ever runs TS.MRANGE.
type MrangePayload = {
  connectionId: string
  queryId: string
  requestId: string
  command: MrangeCommand
  window: MrangeWindow
}

const CONNECTION_ERROR = "Error running TS.MRANGE - Valkey instance could be down"

export async function runMrangeQuery(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, queryId, requestId, command, window }: MrangePayload,
) {
  const startedAt = performance.now()
  try {
    const args = buildMrangeArgs(command, window, { cluster: client instanceof GlideClusterClient })
    const series = parseMrangeReply(await runIndexCommand(client, args))
    safeSend(ws, JSON.stringify({
      type: VALKEY.MRANGE.queryFulfilled,
      payload: {
        connectionId,
        queryId,
        requestId,
        // A selector can match thousands of series; only the first few are sent and drawn.
        series: series.slice(0, MRANGE.MAX_SERIES_PER_QUERY),
        totalSeries: series.length,
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.MRANGE.queryFailed,
      payload: { connectionId, queryId, requestId, error, ...await classifyError(client, error) },
    }))
    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
  }
}

export const mrangeQueryRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as MrangePayload
    const connection = clients.get(connectionId)
    if (connection) {
      await runMrangeQuery(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.MRANGE.queryFailed,
        payload: {
          connectionId,
          queryId: payload.queryId,
          requestId: payload.requestId,
          error: "Invalid connection Id",
          unsupported: false,
          missingCommand: null,
        },
      }))
    }
  },
)
```


```diff
diff --git a/apps/server/src/index.ts b/apps/server/src/index.ts
index 6d03a328..9c58b665 100644
--- a/apps/server/src/index.ts
+++ b/apps/server/src/index.ts
@@ -30,6 +30,7 @@ import { hotKeysRequested } from "./actions/hotkeys"
 import { bigKeysRequested } from "./actions/bigkeys"
 import { cardinalityRequested } from "./actions/cardinality"
 import { promqlNamesRequested, promqlQueryRequested } from "./actions/promql"
+import { mrangeQueryRequested } from "./actions/mrange"
 import {
   timeSeriesDashboardStatsRequested,
   timeSeriesMetricsResetRequested,
@@ -313,6 +314,7 @@ wss.on("connection", (ws: AliveWebSocket) => {
     [VALKEY.CARDINALITY.cardinalityRequested]: cardinalityRequested,
     [VALKEY.PROMQL.queryRequested]: promqlQueryRequested,
     [VALKEY.PROMQL.namesRequested]: promqlNamesRequested,
+    [VALKEY.MRANGE.queryRequested]: mrangeQueryRequested,
     [VALKEY.TIMESERIES_DASHBOARD.statsRequested]: timeSeriesDashboardStatsRequested,
     [VALKEY.TIMESERIES_DASHBOARD.stringPoolRequested]: timeSeriesStringPoolRequested,
     [VALKEY.TIMESERIES_DASHBOARD.metricsResetRequested]: timeSeriesMetricsResetRequested,
```


- [ ] **Step 5: Run the tests to make sure they pass**

Run: `npm --workspace apps/server exec tsx --test src/__tests__/mrange.test.ts src/__tests__/promql.test.ts`
Expected: PASS, 12 tests. The console prints two expected "Valkey connection error" lines from the connection-loss tests. Then run `npm --workspace apps/server test`: all pass.

- [ ] **Step 6: Commit**

```bash
git add apps/server/src/actions/timeseries-errors.ts apps/server/src/actions/mrange.ts apps/server/src/actions/promql.ts apps/server/src/index.ts apps/server/src/__tests__/mrange.test.ts
git commit -s -m "feat: run TS.MRANGE queries from the server"
```

---

### Task 3: `lib/ts-filter`: split filter text without an editor

**Files:**
- Modify: `apps/frontend/src/lib/ts-filter/extension.ts`, `index.ts`, `extension.test.ts`

**Interfaces:** Produces `filterTextArgs(doc: string, multiline = false): string[]`, exported from `@/lib/ts-filter`. `filterArgs(state, multiline)` now delegates to it.

- [ ] **Step 1: Write the failing test**

Apply the test part of this diff (the `filterTextArgs` import and the new `describe` block):

```diff
diff --git a/apps/frontend/src/lib/ts-filter/extension.test.ts b/apps/frontend/src/lib/ts-filter/extension.test.ts
index 25fa473a..4fba804e 100644
--- a/apps/frontend/src/lib/ts-filter/extension.test.ts
+++ b/apps/frontend/src/lib/ts-filter/extension.test.ts
@@ -1,7 +1,7 @@
 import { describe, expect, it } from "vitest"
 import { EditorState } from "@codemirror/state"
 import { syntaxTree } from "@codemirror/language"
-import { seriesFilter, filterArgs } from "./extension"
+import { seriesFilter, filterArgs, filterTextArgs } from "./extension"
 
 const stateOf = (doc: string, multiline = false) => EditorState.create({ doc, extensions: seriesFilter({ multiline }) })
 
@@ -17,6 +17,14 @@ describe("filterArgs", () => {
   })
 })
 
+describe("filterTextArgs", () => {
+  it("splits filter text into FILTER arguments without an editor", () => {
+    expect(filterTextArgs("region=us\n\nfoo{a=\"b\",\n c=\"d\"}\n", true)).toEqual(["region=us", "foo{a=\"b\",\n c=\"d\"}"])
+    expect(filterTextArgs("  cpu{} or\nmem{} ")).toEqual(["cpu{} or\nmem{}"])
+    expect(filterTextArgs("\n", true)).toEqual([])
+  })
+})
+
 describe("seriesFilter", () => {
   it("parses newlines as whitespace in a single-selector editor and as separators when multiline", () => {
     const selectors = (state: EditorState) => syntaxTree(state).topNode.getChildren("Selector").length
```


- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter/extension.test.ts`
Expected: FAIL with `TypeError: filterTextArgs is not a function`.

- [ ] **Step 3: Implement**

```diff
diff --git a/apps/frontend/src/lib/ts-filter/extension.ts b/apps/frontend/src/lib/ts-filter/extension.ts
index da76aa03..a738450c 100644
--- a/apps/frontend/src/lib/ts-filter/extension.ts
+++ b/apps/frontend/src/lib/ts-filter/extension.ts
@@ -1,7 +1,7 @@
 import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
 import { linter } from "@codemirror/lint"
 import { filterCompletionSource, type FilterNameSource } from "./complete"
-import { seriesFilterLanguage } from "./language"
+import { filterParserFor, seriesFilterLanguage } from "./language"
 import { lintFilter } from "./lint"
 import { selectorsOf } from "./syntax"
 import type { EditorState, Extension } from "@codemirror/state"
@@ -29,10 +29,11 @@ export function seriesFilter({ multiline = false, names, lint = true }: SeriesFi
   return extensions
 }
 
-// The FILTER arguments an editor's text stands for: the whole text as one argument, or with
+// The FILTER arguments a filter's text stands for: the whole text as one argument, or with
 // `multiline` one per selector.
-export function filterArgs(state: EditorState, multiline = false): string[] {
-  const doc = state.doc.toString()
+export function filterTextArgs(doc: string, multiline = false): string[] {
   if (!multiline) return doc.trim() ? [doc.trim()] : []
-  return selectorsOf(treeOf(state)).map((node) => doc.slice(node.from, node.to))
+  return selectorsOf(filterParserFor(true).parse(doc)).map((node) => doc.slice(node.from, node.to))
 }
+
+export const filterArgs = (state: EditorState, multiline = false): string[] => filterTextArgs(state.doc.toString(), multiline)
diff --git a/apps/frontend/src/lib/ts-filter/index.ts b/apps/frontend/src/lib/ts-filter/index.ts
index c0fb8b00..402a6bf0 100644
--- a/apps/frontend/src/lib/ts-filter/index.ts
+++ b/apps/frontend/src/lib/ts-filter/index.ts
@@ -1,4 +1,4 @@
-export { seriesFilter, filterArgs, type SeriesFilterConfig } from "./extension"
+export { seriesFilter, filterArgs, filterTextArgs, type SeriesFilterConfig } from "./extension"
 export { seriesFilterLanguage, filterParser } from "./language"
 export { lintFilter, type FilterLintOptions } from "./lint"
 export { analyzeCompletion, filterCompletionSource, type FilterCompletionContext, type FilterNameSource } from "./complete"
```


- [ ] **Step 4: Run the module's tests**

Run: `npm --workspace apps/frontend exec vitest run src/lib/ts-filter`
Expected: PASS, 115 tests (the extension file has 5).

- [ ] **Step 5: Commit**

```bash
git add apps/frontend/src/lib/ts-filter
git commit -s -m "feat: split series filter text into FILTER arguments without an editor"
```

---

### Task 4: Shared chart, extracted from the PromQL page

**Files:**
- Move (`git mv`, then edit as shown):
  - `promql-query/promql-legend-data.ts` → `timeseries-chart/legend-data.ts`
  - `promql-query/promql-legend-data.test.ts` → `timeseries-chart/legend-data.test.ts`
  - `promql-query/promql-graph-legend.tsx` → `timeseries-chart/graph-legend.tsx`
  - `promql-query/copy-matcher.ts` → `timeseries-chart/copy-matcher.ts` (unchanged)
- Create: `timeseries-chart/chart-data.ts`, `chart-data.test.ts`, `legend-settings.ts`, `series-chart.tsx`
- Modify:
  - `promql-query/promql-graph-data.ts` and its test
  - `promql-query/promql-graph-tab.tsx`
  - `promql-query/promql-query-history.tsx` and `series-name.tsx` (import path only)
  - `state/valkey-features/promql/promqlSlice.ts` (legend types now come from `legend-settings.ts`)

All paths are under `apps/frontend/src/components/` except the slice.

**Interfaces (produced):**
- **Points and series:** `ChartPoint {t, v: number | null}`; `GraphSeries {key, name, labels, color, stats, points, group, legendName?}`; `GraphRow`.
- **Helpers:**
  - `seriesColor(i)`, `seriesStats(values)`
  - `buildChartRows(series)`, used only for stacked mode
  - `chartTimes(series)`, `seriesExtent(series)`, `typicalStep(points)`
  - `nearestPoint(points, t, maxDistance)`
  - `pointsAt(series, t, steps)`, returning `SeriesPoint[]` (`{series, point: {t, v}}`): each series' nearest non-gap sample, used by both the tooltip and the hover dots
- **Legend:**
  - `GraphLegendSettings`, `GraphLegendView`, `GraphDisplayMode`, `DEFAULT_LEGEND_SETTINGS` (in `legend-settings.ts`; `promqlSlice` re-exports the types)
  - `groupLegendSeries(series, groupBy)`, which groups by `s.group` when `groupBy` is empty
  - `GraphLegend` without the `expr` prop
- **Chart:** `<SeriesChart series domain displayMode? legend onChangeLegend hidden onHiddenChange />`, which renders the figure plus the legend. Hidden series are controlled by the caller. In lines mode it keeps the hovered time in state and draws a `<ReferenceDot>` per visible series at `pointsAt(...)`. The lines are memoized so hovering redraws only the dots.
- **PromQL adapter:** `buildGraphData(matrix, expr, maxSeries?)` returns `{series, totalSeries}`.

- [ ] **Step 1: Move the files**

```bash
cd apps/frontend/src/components
mkdir -p timeseries-chart
git mv promql-query/promql-legend-data.ts timeseries-chart/legend-data.ts
git mv promql-query/promql-legend-data.test.ts timeseries-chart/legend-data.test.ts
git mv promql-query/promql-graph-legend.tsx timeseries-chart/graph-legend.tsx
git mv promql-query/copy-matcher.ts timeseries-chart/copy-matcher.ts
cd -
```

- [ ] **Step 2: Write the failing tests**

`apps/frontend/src/components/timeseries-chart/chart-data.test.ts`:

```ts
import { describe, it, expect } from "vitest"
import { chartTimes, nearestPoint, pointsAt, seriesColor, seriesExtent, typicalStep, type ChartPoint, type GraphSeries } from "./chart-data"

const series = (key: string, points: ChartPoint[]): GraphSeries => ({
  key,
  name: key,
  labels: {},
  color: "red",
  stats: { min: null, median: null, max: null, range: null, last: null },
  points,
  group: "q",
})

describe("seriesColor", () => {
  it("uses the theme chart colors before generated ones", () => {
    expect(seriesColor(0)).toBe("var(--chart-1)")
    expect(seriesColor(6)).toBe("var(--chart-7)")
    expect(seriesColor(7)).toMatch(/^hsl\(/)
  })
})

describe("chartTimes", () => {
  it("lists every series' sample times once, in order", () => {
    const a = series("a", [{ t: 0, v: 1 }, { t: 1000, v: 2 }])
    const b = series("b", [{ t: 500, v: 3 }, { t: 1000, v: null }])
    expect(chartTimes([a, b])).toEqual([{ t: 0 }, { t: 500 }, { t: 1000 }])
  })
})

describe("seriesExtent", () => {
  it("spans the earliest to the latest sample", () => {
    expect(seriesExtent([series("a", [{ t: 5, v: 1 }, { t: 9, v: 1 }]), series("b", [{ t: 2, v: 1 }]), series("c", [])])).toEqual([2, 9])
    expect(seriesExtent([series("c", [])])).toBeNull()
  })
})

describe("typicalStep", () => {
  it("is the median spacing between samples", () => {
    expect(typicalStep([{ t: 0, v: 1 }, { t: 10, v: 1 }, { t: 20, v: 1 }, { t: 100, v: 1 }])).toBe(10)
    expect(typicalStep([{ t: 0, v: 1 }])).toBe(0)
  })
})

describe("pointsAt", () => {
  it("gives each series' nearest sample within its usual spacing, skipping gaps", () => {
    const a = series("a", [{ t: 0, v: 1 }, { t: 60, v: 2 }, { t: 120, v: 3 }])
    const b = series("b", [{ t: 0, v: 5 }, { t: 30, v: null }, { t: 90, v: 7 }])
    const c = series("c", [{ t: 500, v: 9 }])
    const steps = new Map([["a", 60], ["b", 30], ["c", 0]])
    expect(pointsAt([a, b, c], 30, steps).map((p) => [p.series.key, p.point])).toEqual([["a", { t: 0, v: 1 }]])
    expect(pointsAt([a, b, c], 90, steps).map((p) => [p.series.key, p.point])).toEqual([
      ["a", { t: 60, v: 2 }],
      ["b", { t: 90, v: 7 }],
    ])
  })
})

describe("nearestPoint", () => {
  const points = [{ t: 0, v: 1 }, { t: 60, v: 2 }, { t: 120, v: 3 }]

  it("finds the closest sample within the distance", () => {
    expect(nearestPoint(points, 70, 60)).toEqual({ t: 60, v: 2 })
    expect(nearestPoint(points, 100, 60)).toEqual({ t: 120, v: 3 })
    expect(nearestPoint(points, 120, 0)).toEqual({ t: 120, v: 3 })
  })

  it("finds nothing farther away than the distance", () => {
    expect(nearestPoint(points, 300, 60)).toBeNull()
    expect(nearestPoint(points, 30, 0)).toBeNull()
    expect(nearestPoint([], 30, 60)).toBeNull()
  })
})
```


The moved legend test, and the PromQL adapter test:

```diff
diff --git a/apps/frontend/src/components/promql-query/promql-legend-data.test.ts b/apps/frontend/src/components/timeseries-chart/legend-data.test.ts
similarity index 92%
rename from apps/frontend/src/components/promql-query/promql-legend-data.test.ts
rename to apps/frontend/src/components/timeseries-chart/legend-data.test.ts
index 92961274..16a0846c 100644
--- a/apps/frontend/src/components/promql-query/promql-legend-data.test.ts
+++ b/apps/frontend/src/components/timeseries-chart/legend-data.test.ts
@@ -1,5 +1,5 @@
 import { describe, it, expect } from "vitest"
-import { seriesStats, type GraphSeries } from "./promql-graph-data"
+import { seriesStats, type GraphSeries } from "./chart-data"
 import {
   applyLegendFormat,
   commonLabels,
@@ -7,10 +7,10 @@ import {
   groupLegendSeries,
   labelNames,
   nextHiddenSeries
-} from "./promql-legend-data"
+} from "./legend-data"
 
 const series = (key: string, labels: Record<string, string>, values: number[] = []): GraphSeries =>
-  ({ key, name: key, labels, color: "red", stats: seriesStats(values) })
+  ({ key, name: key, labels, color: "red", stats: seriesStats(values), points: [], group: "up" })
 
 describe("applyLegendFormat", () => {
   it("fills placeholders with label values and leaves missing labels empty", () => {
@@ -46,14 +46,14 @@ describe("groupLegendSeries", () => {
     series("mid", { zone: "x" }, [5]),
   ]
 
-  it("puts every series under the expression, largest median first", () => {
-    const groups = groupLegendSeries(s, "", "up")
+  it("puts every series under its query, largest median first", () => {
+    const groups = groupLegendSeries(s, "")
     expect(groups.map((g) => g.title)).toEqual(["up"])
     expect(groups[0].series.map((x) => x.key)).toEqual(["high", "mid", "low", "empty"])
   })
 
   it("groups by a label's value", () => {
-    const groups = groupLegendSeries(s, "zone", "up")
+    const groups = groupLegendSeries(s, "zone")
     expect(groups.map((g) => [g.title, g.series.map((x) => x.key)])).toEqual([
       ["zone=\"x\"", ["mid", "low", "empty"]],
       ["zone=\"y\"", ["high"]],
```


```diff
diff --git a/apps/frontend/src/components/promql-query/promql-graph-data.test.ts b/apps/frontend/src/components/promql-query/promql-graph-data.test.ts
index 104c321e..bd8bb0c1 100644
--- a/apps/frontend/src/components/promql-query/promql-graph-data.test.ts
+++ b/apps/frontend/src/components/promql-query/promql-graph-data.test.ts
@@ -1,14 +1,15 @@
 import { describe, it, expect } from "vitest"
-import { buildGraphData, seriesColor } from "./promql-graph-data"
+import { buildChartRows } from "../timeseries-chart/chart-data"
+import { buildGraphData } from "./promql-graph-data"
 
 describe("buildGraphData", () => {
-  it("aligns series on shared timestamps and leaves gaps where a series has no sample", () => {
+  it("names and groups series, keeping each one's samples", () => {
     const data = buildGraphData([
       { metric: { __name__: "a" }, values: [[1000, "1"], [2000, "2"]] },
       { metric: { __name__: "b", job: "x" }, values: [[2000, "5"], [3000, "6"]] },
-    ])
-    expect(data.series.map((s) => [s.key, s.name])).toEqual([["s0", "a{}"], ["s1", "b{job=\"x\"}"]])
-    expect(data.rows).toEqual([
+    ], "a or b")
+    expect(data.series.map((s) => [s.key, s.name, s.group])).toEqual([["s0", "a{}", "a or b"], ["s1", "b{job=\"x\"}", "a or b"]])
+    expect(buildChartRows(data.series)).toEqual([
       { t: 1000, s0: 1 },
       { t: 2000, s0: 2, s1: 5 },
       { t: 3000, s1: 6 },
@@ -16,22 +17,14 @@ describe("buildGraphData", () => {
   })
 
   it("turns NaN and infinite values into gaps", () => {
-    const data = buildGraphData([{ metric: {}, values: [[1000, "NaN"], [2000, "+Inf"], [3000, "3"]] }])
-    expect(data.rows.map((r) => r.s0)).toEqual([null, null, 3])
+    const data = buildGraphData([{ metric: {}, values: [[1000, "NaN"], [2000, "+Inf"], [3000, "3"]] }], "x")
+    expect(data.series[0].points.map((p) => p.v)).toEqual([null, null, 3])
   })
 
   it("draws at most the given number of series but counts them all", () => {
     const matrix = Array.from({ length: 5 }, (_, i) => ({ metric: { i: String(i) }, values: [[1000, "1"] as [number, string]] }))
-    const data = buildGraphData(matrix, 2)
+    const data = buildGraphData(matrix, "x", 2)
     expect(data.series).toHaveLength(2)
     expect(data.totalSeries).toBe(5)
   })
 })
-
-describe("seriesColor", () => {
-  it("uses the theme chart colors before generated ones", () => {
-    expect(seriesColor(0)).toBe("var(--chart-1)")
-    expect(seriesColor(6)).toBe("var(--chart-7)")
-    expect(seriesColor(7)).toMatch(/^hsl\(/)
-  })
-})
```


- [ ] **Step 3: Run them to make sure they fail**

Run: `npm --workspace apps/frontend exec vitest run src/components/timeseries-chart src/components/promql-query/promql-graph-data.test.ts`
Expected: FAIL. `./chart-data` cannot be resolved, and `buildGraphData` still returns `rows` with no `points` or `group`.

- [ ] **Step 4: Add the shared data and settings modules**

`apps/frontend/src/components/timeseries-chart/chart-data.ts`:

```ts
// Series as the shared chart draws them, for the PromQL page and the MRANGE view alike.

// Over the series' finite values; null when it has none.
export interface SeriesStats {
  min: number | null
  median: number | null
  max: number | null
  // max - min.
  range: number | null
  // The latest value.
  last: number | null
}

// A sample; null where the value is missing, NaN or infinite, which breaks the line.
export interface ChartPoint {
  t: number
  v: number | null
}

export interface GraphSeries {
  // Unique across the chart; also the field name in stacked rows.
  key: string
  // Shown in the tooltip.
  name: string
  labels: Record<string, string>
  color: string
  stats: SeriesStats
  // Sorted by time.
  points: ChartPoint[]
  // The legend group the series belongs to when not grouping by a label: the query.
  group: string
  // Replaces the label listing in the legend, e.g. a name from the query's own template.
  legendName?: string
}

// One row per timestamp; series without a sample there leave their field unset.
export type GraphRow = { t: number } & Record<string, number | null>

// The theme's seven chart colors first, then hues spread by the golden angle.
export const seriesColor = (idx: number): string =>
  idx < 7 ? `var(--chart-${idx + 1})` : `hsl(${Math.round((idx * 137.508) % 360)} 65% 55%)`

export function seriesStats(values: number[]): SeriesStats {
  const finite = values.filter(Number.isFinite)
  if (finite.length === 0) return { min: null, median: null, max: null, range: null, last: null }
  const last = finite[finite.length - 1]
  const sorted = finite.sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const min = sorted[0]
  const max = sorted[sorted.length - 1]
  return { min, median, max, range: max - min, last }
}

// Every series' values in one row per timestamp, for stacking, which needs them aligned.
export function buildChartRows(series: GraphSeries[]): GraphRow[] {
  const byTime = new Map<number, GraphRow>()
  for (const s of series) {
    for (const { t, v } of s.points) {
      let row = byTime.get(t)
      if (!row) {
        row = { t } as GraphRow
        byTime.set(t, row)
      }
      row[s.key] = v
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t)
}

// Every timestamp any series has a sample at, as rows without values. The chart's hover snaps to
// these, while each line draws from its own points, so series sampled at different times (such
// as queries with different buckets) each stay one unbroken line.
export const chartTimes = (series: GraphSeries[]): { t: number }[] =>
  [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b).map((t) => ({ t }))

// The time spanned by the series' samples; null without any.
export function seriesExtent(series: GraphSeries[]): [number, number] | null {
  let min = Infinity
  let max = -Infinity
  for (const s of series) {
    if (s.points.length === 0) continue
    min = Math.min(min, s.points[0].t)
    max = Math.max(max, s.points[s.points.length - 1].t)
  }
  return min <= max ? [min, max] : null
}

// The median spacing between samples; 0 with fewer than two.
export function typicalStep(points: ChartPoint[]): number {
  if (points.length < 2) return 0
  const gaps = points.slice(1).map((p, i) => p.t - points[i].t).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

// The sample closest to t, if no farther than maxDistance.
export function nearestPoint(points: ChartPoint[], t: number, maxDistance: number): ChartPoint | null {
  let lo = 0
  let hi = points.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t < t) lo = mid + 1
    else hi = mid
  }
  const candidates = [points[lo - 1], points[lo]].filter((p): p is ChartPoint => p !== undefined)
  let best: ChartPoint | null = null
  for (const p of candidates) {
    if (Math.abs(p.t - t) <= maxDistance && (best === null || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p
  }
  return best
}

export interface SeriesPoint {
  series: GraphSeries
  point: { t: number; v: number }
}

// Each series' sample nearest t, within its usual spacing, leaving out gaps: the values the
// tooltip lists and the hover dots mark.
export function pointsAt(series: GraphSeries[], t: number, steps: ReadonlyMap<string, number>): SeriesPoint[] {
  const found: SeriesPoint[] = []
  for (const s of series) {
    const point = nearestPoint(s.points, t, steps.get(s.key) ?? 0)
    if (point && point.v !== null) found.push({ series: s, point: { t: point.t, v: point.v } })
  }
  return found
}
```


`apps/frontend/src/components/timeseries-chart/legend-settings.ts`:

```ts
export type GraphDisplayMode = "lines" | "stacked"
export type GraphLegendView = "lines" | "table"

export interface GraphLegendSettings {
  view: GraphLegendView
  // Leaves out labels every series shares, listing them once in the group header instead.
  hideCommonLabels: boolean
  hideStats: boolean
  // Names series by a template such as "{{instance}}"; empty shows the full series name.
  format: string
  // Groups series by this label's value; empty puts them under their query.
  groupBy: string
}

export const DEFAULT_LEGEND_SETTINGS: GraphLegendSettings = {
  view: "lines",
  hideCommonLabels: false,
  hideStats: false,
  format: "",
  groupBy: "",
}
```


- [ ] **Step 5: Adapt the moved legend modules**

```diff
diff --git a/apps/frontend/src/components/promql-query/promql-legend-data.ts b/apps/frontend/src/components/timeseries-chart/legend-data.ts
similarity index 89%
rename from apps/frontend/src/components/promql-query/promql-legend-data.ts
rename to apps/frontend/src/components/timeseries-chart/legend-data.ts
index c98db19c..3ffa48ed 100644
--- a/apps/frontend/src/components/promql-query/promql-legend-data.ts
+++ b/apps/frontend/src/components/timeseries-chart/legend-data.ts
@@ -1,5 +1,4 @@
-import type { PromqlLabels } from "@common/src/timeseries-promql"
-import type { GraphSeries, SeriesStats } from "./promql-graph-data"
+import type { GraphSeries, SeriesStats } from "./chart-data"
 
 export const STATS_ORDER: (keyof SeriesStats)[] = ["min", "median", "max", "range", "last"]
 
@@ -7,13 +6,13 @@ export const STATS_ORDER: (keyof SeriesStats)[] = ["min", "median", "max", "rang
 export const LEGEND_COLLAPSE_SERIES_LIMIT = 50
 
 export interface LegendGroup {
-  // The label matcher shared by the group, or the expression when grouping by query.
+  // The label matcher shared by the group, or the series' query when not grouping by a label.
   title: string
   series: GraphSeries[]
 }
 
 // Fills "{{label}}" placeholders with the series' label values; missing labels become empty.
-export const applyLegendFormat = (labels: PromqlLabels, format: string): string =>
+export const applyLegendFormat = (labels: Record<string, string>, format: string): string =>
   format.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => labels[name] ?? "")
 
 // Labels whose value is the same on every series; none when there is only one series.
@@ -28,10 +27,10 @@ export const labelNames = (series: GraphSeries[]): string[] =>
   [...new Set(series.flatMap((s) => Object.keys(s.labels)))].sort()
 
 // Series in groups, each ordered by median with the largest first; series without values go last.
-export function groupLegendSeries(series: GraphSeries[], groupBy: string, expr: string): LegendGroup[] {
+export function groupLegendSeries(series: GraphSeries[], groupBy: string): LegendGroup[] {
   const groups = new Map<string, GraphSeries[]>()
   for (const s of series) {
-    const title = groupBy ? `${groupBy}="${s.labels[groupBy] ?? ""}"` : expr
+    const title = groupBy ? `${groupBy}="${s.labels[groupBy] ?? ""}"` : s.group
     const members = groups.get(title)
     if (members) members.push(s)
     else groups.set(title, [s])
```


```diff
diff --git a/apps/frontend/src/components/promql-query/promql-graph-legend.tsx b/apps/frontend/src/components/timeseries-chart/graph-legend.tsx
similarity index 96%
rename from apps/frontend/src/components/promql-query/promql-graph-legend.tsx
rename to apps/frontend/src/components/timeseries-chart/graph-legend.tsx
index e2e8c563..473af51e 100644
--- a/apps/frontend/src/components/promql-query/promql-graph-legend.tsx
+++ b/apps/frontend/src/components/timeseries-chart/graph-legend.tsx
@@ -17,9 +17,9 @@ import {
   groupLegendSeries,
   labelNames,
   type LegendGroup
-} from "./promql-legend-data"
-import type { GraphSeries } from "./promql-graph-data"
-import type { GraphLegendSettings } from "@/state/valkey-features/promql/promqlSlice"
+} from "./legend-data"
+import type { GraphSeries } from "./chart-data"
+import type { GraphLegendSettings } from "./legend-settings"
 import { cn } from "@/lib/utils"
 
 type OnClickSeries = (key: string, toggleOnly: boolean) => void
@@ -143,6 +143,7 @@ interface SeriesLabelProps {
 
 function SeriesLabel({ series, format, omitLabels }: SeriesLabelProps) {
   if (format) return <>{applyLegendFormat(series.labels, format) || series.name}</>
+  if (series.legendName) return <>{series.legendName}</>
 
   const fields = Object.entries(series.labels).filter(([name]) => name !== "__name__" && !omitLabels.includes(name))
   return (
@@ -316,8 +317,6 @@ function LegendGroupSection({ group, groupBy, hidden, settings, onClickSeries }:
 
 interface GraphLegendProps {
   series: GraphSeries[]
-  // The panel's expression, which names the group when not grouping by a label.
-  expr: string
   hidden: ReadonlySet<string>
   settings: GraphLegendSettings
   onChangeSettings: (changes: Partial<GraphLegendSettings>) => void
@@ -325,8 +324,8 @@ interface GraphLegendProps {
   onShowAll: () => void
 }
 
-export function GraphLegend({ series, expr, hidden, settings, onChangeSettings, onClickSeries, onShowAll }: GraphLegendProps) {
-  const groups = groupLegendSeries(series, settings.groupBy, expr)
+export function GraphLegend({ series, hidden, settings, onChangeSettings, onClickSeries, onShowAll }: GraphLegendProps) {
+  const groups = groupLegendSeries(series, settings.groupBy)
   // Keeps a label chosen for an earlier result selectable even when this result lacks it.
   const groupByOptions = [...new Set([...labelNames(series), settings.groupBy].filter(Boolean))]
```


- [ ] **Step 6: Add the shared chart component**

`apps/frontend/src/components/timeseries-chart/series-chart.tsx`:

```tsx
import { useMemo, useState } from "react"
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Typography } from "../ui/typography"
import { axisTimeFormatter, formatAxisValue, formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { buildChartRows, chartTimes, pointsAt, seriesExtent, typicalStep, type GraphSeries } from "./chart-data"
import { GraphLegend } from "./graph-legend"
import { nextHiddenSeries } from "./legend-data"
import type { GraphDisplayMode, GraphLegendSettings } from "./legend-settings"

const CHART_HEIGHT = 360
// Most series listed in the tooltip, highest values first.
const MAX_TOOLTIP_SERIES = 10
const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }

interface GraphTooltipProps {
  active?: boolean
  label?: string | number
  series: GraphSeries[]
  steps: Map<string, number>
}

// Lists each series' sample nearest the hovered time, within its usual spacing, so series
// sampled at different times still show up together.
function GraphTooltip({ active, label, series, steps }: GraphTooltipProps) {
  if (!active || label === undefined) return null
  const t = Number(label)
  const entries = pointsAt(series, t, steps).sort((a, b) => b.point.v - a.point.v)
  if (entries.length === 0) return null
  return (
    <div className="max-w-xl rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatSampleTime(t)}</Typography>
      {entries.slice(0, MAX_TOOLTIP_SERIES).map(({ series: s, point }) => (
        <div className="flex items-center gap-2" key={s.key}>
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
          <Typography className="truncate" variant="code">{s.name}</Typography>
          <Typography className="ml-auto pl-3 tabular-nums" variant="code">{formatSampleValue(point.v)}</Typography>
        </div>
      ))}
      {entries.length > MAX_TOOLTIP_SERIES && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          and {entries.length - MAX_TOOLTIP_SERIES} more
        </Typography>
      )}
    </div>
  )
}

interface SeriesChartProps {
  series: GraphSeries[]
  // The time axis; null fits it to the samples.
  domain: [number, number] | null
  displayMode?: GraphDisplayMode
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
  // Series left off the chart, by key; owned by the caller so other views can isolate series too.
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
}

export function SeriesChart({
  series,
  domain,
  displayMode = "lines",
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
}: SeriesChartProps) {
  const stacked = displayMode === "stacked"
  const visible = useMemo(() => series.filter((s) => !hidden.has(s.key)), [series, hidden])
  const steps = useMemo(() => new Map(series.map((s) => [s.key, typicalStep(s.points)])), [series])
  // Stacking needs every series' values aligned in one row per time; lines draw from their own
  // samples and hover over every series' sample times.
  const rows = useMemo(() => (stacked ? buildChartRows(visible) : chartTimes(visible)), [stacked, visible])
  // The time under the cursor, for the hover dots. Recharts' own active dot is placed by index into
  // the chart's rows, which do not line up with each line's points, so lines draw their own.
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const axis = domain ?? seriesExtent(series)
  const formatTick = axisTimeFormatter(axis ? axis[1] - axis[0] : 0)
  const Chart = stacked ? AreaChart : LineChart

  // The lines only change with the series, so hovering redraws just the dots.
  const lines = useMemo(
    () =>
      visible.map((s) =>
        stacked ? (
          <Area
            dataKey={s.key}
            fill={s.color}
            fillOpacity={0.25}
            isAnimationActive={false}
            key={s.key}
            name={s.name}
            stackId="stack"
            stroke={s.color}
            strokeWidth={1.5}
            type="linear"
          />
        ) : (
          <Line
            activeDot={false}
            connectNulls={false}
            data={s.points}
            dataKey="v"
            dot={false}
            isAnimationActive={false}
            key={s.key}
            name={s.name}
            stroke={s.color}
            strokeWidth={1.5}
            type="linear"
          />
        ),
      ),
    [visible, stacked],
  )
  const dots = !stacked && hoverTime !== null ? pointsAt(visible, hoverTime, steps) : []

  const allKeys = series.map((s) => s.key)
  const clickSeries = (key: string, toggleOnly: boolean) => onHiddenChange(nextHiddenSeries(hidden, key, allKeys, toggleOnly))

  return (
    <>
      {/* Keeps its height inside a height-limited flex column, such as the MRANGE view's pinned chart area. */}
      <figure aria-label={`Graph of ${series.length} series`} className="w-full shrink-0" style={{ height: CHART_HEIGHT }}>
        <ResponsiveContainer height="100%" width="100%">
          <Chart
            data={rows}
            margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
            onMouseLeave={() => setHoverTime(null)}
            onMouseMove={({ activeLabel }) => setHoverTime(activeLabel === undefined ? null : Number(activeLabel))}
          >
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              allowDataOverflow
              dataKey="t"
              domain={axis ?? ["auto", "auto"]}
              minTickGap={48}
              scale="time"
              stroke="var(--border)"
              tick={tickStyle}
              tickFormatter={formatTick}
              type="number"
            />
            <YAxis domain={["auto", "auto"]} stroke="var(--border)" tick={tickStyle} tickFormatter={formatAxisValue} width={64} />
            <Tooltip
              content={({ active, label }) => <GraphTooltip active={active} label={label} series={visible} steps={steps} />}
              cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
            />
            {lines}
            {dots.map(({ series: s, point }) => (
              <ReferenceDot
                fill={s.color}
                ifOverflow="discard"
                key={s.key}
                r={4}
                stroke="var(--background)"
                strokeWidth={2}
                x={point.t}
                y={point.v}
              />
            ))}
          </Chart>
        </ResponsiveContainer>
      </figure>
      <GraphLegend
        hidden={hidden}
        onChangeSettings={onChangeLegend}
        onClickSeries={clickSeries}
        onShowAll={() => onHiddenChange(new Set())}
        series={series}
        settings={legend}
      />
    </>
  )
}
```


- [ ] **Step 7: Point the PromQL page at the shared chart**

```diff
diff --git a/apps/frontend/src/components/promql-query/promql-graph-data.ts b/apps/frontend/src/components/promql-query/promql-graph-data.ts
index ace11eb1..d1649d33 100644
--- a/apps/frontend/src/components/promql-query/promql-graph-data.ts
+++ b/apps/frontend/src/components/promql-query/promql-graph-data.ts
@@ -1,78 +1,29 @@
-import { formatSeries, parsePromqlValue, type PromqlLabels, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
+import { formatSeries, parsePromqlValue, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
+import { seriesColor, seriesStats, type GraphSeries } from "../timeseries-chart/chart-data"
 
 // Beyond this many lines the chart is unreadable and slow; the rest are left out with a notice.
 export const MAX_GRAPH_SERIES = 100
 
-// Over the series' finite values; null when it has none.
-export interface SeriesStats {
-  min: number | null
-  median: number | null
-  max: number | null
-  // max - min.
-  range: number | null
-  // The latest value.
-  last: number | null
-}
-
-export interface GraphSeries {
-  // The row field holding this series' values.
-  key: string
-  name: string
-  labels: PromqlLabels
-  color: string
-  stats: SeriesStats
-}
-
-// One row per timestamp; series without a sample there leave their field unset, drawn as a gap.
-export type GraphRow = { t: number } & Record<string, number | null>
-
 export interface GraphData {
   series: GraphSeries[]
-  rows: GraphRow[]
   // Series in the result, drawn or not.
   totalSeries: number
 }
 
-// The theme's seven chart colors first, then hues spread by the golden angle.
-export const seriesColor = (idx: number): string =>
-  idx < 7 ? `var(--chart-${idx + 1})` : `hsl(${Math.round((idx * 137.508) % 360)} 65% 55%)`
-
-export function seriesStats(values: number[]): SeriesStats {
-  const finite = values.filter(Number.isFinite)
-  if (finite.length === 0) return { min: null, median: null, max: null, range: null, last: null }
-  const last = finite[finite.length - 1]
-  const sorted = finite.sort((a, b) => a - b)
-  const mid = Math.floor(sorted.length / 2)
-  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
-  const min = sorted[0]
-  const max = sorted[sorted.length - 1]
-  return { min, median, max, range: max - min, last }
-}
-
-export function buildGraphData(matrix: PromqlMatrixSeries[], maxSeries: number = MAX_GRAPH_SERIES): GraphData {
-  const shown = matrix.slice(0, maxSeries)
-  const byTime = new Map<number, GraphRow>()
-
-  const series = shown.map(({ metric, values }, idx) => {
-    const key = `s${idx}`
-    const parsed: number[] = []
-    for (const [t, raw] of values) {
-      const value = parsePromqlValue(raw)
-      parsed.push(value)
-      let row = byTime.get(t)
-      if (!row) {
-        row = { t } as GraphRow
-        byTime.set(t, row)
-      }
+// A range query's matrix as chart series, all in one legend group named after the expression.
+export function buildGraphData(matrix: PromqlMatrixSeries[], expr: string, maxSeries: number = MAX_GRAPH_SERIES): GraphData {
+  const series = matrix.slice(0, maxSeries).map(({ metric, values }, idx) => {
+    const parsed = values.map(([t, raw]) => [t, parsePromqlValue(raw)] as const)
+    return {
+      key: `s${idx}`,
+      name: formatSeries(metric),
+      labels: metric,
+      color: seriesColor(idx),
+      stats: seriesStats(parsed.map(([, v]) => v)),
       // NaN and ±Inf cannot be plotted; they break the line like a missing sample.
-      row[key] = Number.isFinite(value) ? value : null
+      points: parsed.map(([t, v]) => ({ t, v: Number.isFinite(v) ? v : null })),
+      group: expr,
     }
-    return { key, name: formatSeries(metric), labels: metric, color: seriesColor(idx), stats: seriesStats(parsed) }
   })
-
-  return {
-    series,
-    rows: [...byTime.values()].sort((a, b) => a.t - b.t),
-    totalSeries: matrix.length,
-  }
+  return { series, totalSeries: matrix.length }
 }
```


```diff
diff --git a/apps/frontend/src/components/promql-query/promql-graph-tab.tsx b/apps/frontend/src/components/promql-query/promql-graph-tab.tsx
index 08da2fc3..ba2accd0 100644
--- a/apps/frontend/src/components/promql-query/promql-graph-tab.tsx
+++ b/apps/frontend/src/components/promql-query/promql-graph-tab.tsx
@@ -1,76 +1,25 @@
 import { useMemo, useState } from "react"
 import { ChartArea, ChartLine } from "lucide-react"
-import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
-import { Typography } from "../ui/typography"
 import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
 import { ButtonGroup } from "../ui/button-group"
-import { axisTimeFormatter, formatAxisValue, formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
+import { SeriesChart } from "../timeseries-chart/series-chart"
 import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
 import { RangeInput, ResolutionInput, TimeInput } from "./promql-time-controls"
-import { buildGraphData, type GraphData, type GraphSeries } from "./promql-graph-data"
-import { GraphLegend } from "./promql-graph-legend"
-import { nextHiddenSeries } from "./promql-legend-data"
+import { buildGraphData } from "./promql-graph-data"
 import { usePanelQuery } from "./use-panel-query"
 import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
 import type { GraphDisplayMode, GraphLegendSettings, PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"
 
-const CHART_HEIGHT = 360
-// Most series listed in the tooltip, highest values first.
-const MAX_TOOLTIP_SERIES = 10
-const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }
-
-interface GraphTooltipProps {
-  active?: boolean
-  label?: string | number
-  payload?: ReadonlyArray<{ dataKey?: unknown; value?: unknown }>
-  seriesByKey: Map<string, GraphSeries>
-}
-
-function GraphTooltip({ active, label, payload, seriesByKey }: GraphTooltipProps) {
-  if (!active || !payload?.length) return null
-  const entries = payload
-    .filter((p) => typeof p.value === "number")
-    .map((p) => ({ series: seriesByKey.get(String(p.dataKey)), value: p.value as number }))
-    .filter((e): e is { series: GraphSeries; value: number } => e.series !== undefined)
-    .sort((a, b) => b.value - a.value)
-  return (
-    <div className="max-w-xl rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
-      <Typography variant="bodyXs">{formatSampleTime(Number(label))}</Typography>
-      {entries.slice(0, MAX_TOOLTIP_SERIES).map(({ series, value }) => (
-        <div className="flex items-center gap-2" key={series.key}>
-          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: series.color }} />
-          <Typography className="truncate" variant="code">{series.name}</Typography>
-          <Typography className="ml-auto pl-3 tabular-nums" variant="code">{formatSampleValue(value)}</Typography>
-        </div>
-      ))}
-      {entries.length > MAX_TOOLTIP_SERIES && (
-        <Typography className="text-muted-foreground" variant="bodyXs">
-          and {entries.length - MAX_TOOLTIP_SERIES} more
-        </Typography>
-      )}
-    </div>
-  )
-}
-
-interface PromqlGraphProps {
-  data: GraphData
+function GraphResult({ matrix, query, displayMode, legend, onChangeLegend }: {
+  matrix: PromqlMatrixSeries[]
   query: PromqlRangeQuery
   displayMode: GraphDisplayMode
   legend: GraphLegendSettings
   onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
-}
-
-function  PromqlGraph({ data, query, displayMode, legend, onChangeLegend }: PromqlGraphProps) {
+}) {
+  const data = useMemo(() => buildGraphData(matrix, query.expr), [matrix, query.expr])
   const [hidden, setHidden] = useState<Set<string>>(new Set())
-  const seriesByKey = useMemo(() => new Map(data.series.map((s) => [s.key, s])), [data.series])
-  const formatTick = axisTimeFormatter(query.end - query.start)
-  const visible = data.series.filter((s) => !hidden.has(s.key))
-  const stacked = displayMode === "stacked"
-  const Chart = stacked ? AreaChart : LineChart
-
-  const allKeys = data.series.map((s) => s.key)
-  const clickSeries = (key: string, toggleOnly: boolean) => setHidden((prev) => nextHiddenSeries(prev, key, allKeys, toggleOnly))
-
+  if (data.series.length === 0) return <EmptyResult />
   return (
     <>
       {data.totalSeries > data.series.length && (
@@ -81,96 +30,19 @@ function  PromqlGraph({ data, query, displayMode, legend, onChangeLegend }: Prom
           </AlertDescription>
         </Alert>
       )}
-      <figure aria-label={`Graph of ${data.series.length} series`} className="w-full" style={{ height: CHART_HEIGHT }}>
-        <ResponsiveContainer height="100%" width="100%">
-          <Chart data={data.rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
-            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
-            <XAxis
-              allowDataOverflow
-              dataKey="t"
-              domain={[query.start, query.end]}
-              minTickGap={48}
-              scale="time"
-              stroke="var(--border)"
-              tick={tickStyle}
-              tickFormatter={formatTick}
-              type="number"
-            />
-            <YAxis domain={["auto", "auto"]} stroke="var(--border)" tick={tickStyle} tickFormatter={formatAxisValue} width={64} />
-            <Tooltip
-              content={({ active, payload, label }) => (
-                <GraphTooltip active={active} label={label} payload={payload} seriesByKey={seriesByKey} />
-              )}
-              cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
-              isAnimationActive={false}
-            />
-            {visible.map((s) =>
-              stacked ? (
-                <Area
-                  dataKey={s.key}
-                  fill={s.color}
-                  fillOpacity={0.25}
-                  isAnimationActive={false}
-                  key={s.key}
-                  name={s.name}
-                  stackId="stack"
-                  stroke={s.color}
-                  strokeWidth={1.5}
-                  type="linear"
-                />
-              ) : (
-                <Line
-                  activeDot={{ r: 4, stroke: "var(--background)", strokeWidth: 2 }}
-                  connectNulls={false}
-                  dataKey={s.key}
-                  dot={false}
-                  isAnimationActive={false}
-                  key={s.key}
-                  name={s.name}
-                  stroke={s.color}
-                  strokeWidth={1.5}
-                  type="linear"
-                />
-              ),
-            )}
-          </Chart>
-        </ResponsiveContainer>
-      </figure>
-      <GraphLegend
-        expr={query.expr}
+      <SeriesChart
+        displayMode={displayMode}
+        domain={[query.start, query.end]}
         hidden={hidden}
-        onChangeSettings={onChangeLegend}
-        onClickSeries={clickSeries}
-        onShowAll={() => setHidden(new Set())}
+        legend={legend}
+        onChangeLegend={onChangeLegend}
+        onHiddenChange={setHidden}
         series={data.series}
-        settings={legend}
       />
     </>
   )
 }
 
-function GraphResult({ matrix, query, displayMode, legend, onChangeLegend }: {
-  matrix: PromqlMatrixSeries[]
-  query: PromqlRangeQuery
-  displayMode: GraphDisplayMode
-  legend: GraphLegendSettings
-  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
-}) {
-  const data = useMemo(() => buildGraphData(matrix), [matrix])
-  if (data.series.length === 0) return <EmptyResult />
-  // Remounts on a new result so hidden series do not carry over to unrelated lines.
-  return (
-    <PromqlGraph
-      data={data}
-      displayMode={displayMode}
-      key={JSON.stringify(query)}
-      legend={legend}
-      onChangeLegend={onChangeLegend}
-      query={query}
-    />
-  )
-}
-
 interface PromqlGraphTabProps {
   connectionId: string
   panel: PromqlPanel
@@ -207,6 +79,8 @@ export function PromqlGraphTab({ connectionId, panel, onChange }: PromqlGraphTab
           result.resultType === "matrix" && query?.query.kind === "range" ? (
             <GraphResult
               displayMode={panel.displayMode}
+              // Remounts on a new result so hidden series do not carry over to unrelated lines.
+              key={JSON.stringify(query.query)}
               legend={panel.legend}
               matrix={result.result}
               onChangeLegend={(changes) => onChange({ legend: { ...panel.legend, ...changes } })}
```


```diff
diff --git a/apps/frontend/src/components/promql-query/promql-query-history.tsx b/apps/frontend/src/components/promql-query/promql-query-history.tsx
index 8405b4ac..35ad65ca 100644
--- a/apps/frontend/src/components/promql-query/promql-query-history.tsx
+++ b/apps/frontend/src/components/promql-query/promql-query-history.tsx
@@ -7,7 +7,7 @@ import { HighlightSearchMatch } from "../ui/highlight-search-match"
 import { SearchInput } from "../ui/search-input"
 import { TabGroup } from "../ui/tab-group"
 import { Typography } from "../ui/typography"
-import { copyToClipboard } from "./copy-matcher"
+import { copyToClipboard } from "../timeseries-chart/copy-matcher"
 import { PromqlFavoriteButton } from "./promql-favorite-button"
 import { useAppDispatch } from "@/hooks/hooks"
 import { cn } from "@/lib/utils"
diff --git a/apps/frontend/src/components/promql-query/series-name.tsx b/apps/frontend/src/components/promql-query/series-name.tsx
index 5c6384d2..f0a28473 100644
--- a/apps/frontend/src/components/promql-query/series-name.tsx
+++ b/apps/frontend/src/components/promql-query/series-name.tsx
@@ -5,7 +5,7 @@ import {
   metricContainsExtendedCharset,
   type PromqlLabels
 } from "@common/src/timeseries-promql"
-import { copyMatcher } from "./copy-matcher"
+import { copyMatcher } from "../timeseries-chart/copy-matcher"
 
 interface SeriesNameProps {
   // null for a scalar.
```


```diff
diff --git a/apps/frontend/src/state/valkey-features/promql/promqlSlice.ts b/apps/frontend/src/state/valkey-features/promql/promqlSlice.ts
index 9d828ed4..52406c28 100644
--- a/apps/frontend/src/state/valkey-features/promql/promqlSlice.ts
+++ b/apps/frontend/src/state/valkey-features/promql/promqlSlice.ts
@@ -3,26 +3,15 @@ import * as R from "ramda"
 import { ERROR, FULFILLED, LOCAL_STORAGE, PENDING, SESSION_STORAGE, VALKEY } from "@common/src/constants.ts"
 import type { PromqlNameLookup, PromqlQuery, PromqlResult } from "@common/src/timeseries-promql"
 import type { RootState } from "@/store.ts"
+import type { GraphDisplayMode, GraphLegendSettings, GraphLegendView } from "@/components/timeseries-chart/legend-settings"
 import { connectPending, deleteConnection } from "@/state/valkey-features/connection/connectionSlice.ts"
 
 type PromqlStatus = typeof PENDING | typeof FULFILLED | typeof ERROR
 
 export type PromqlTab = "table" | "graph" | "json"
-export type GraphDisplayMode = "lines" | "stacked"
-export type GraphLegendView = "lines" | "table"
+export type { GraphDisplayMode, GraphLegendSettings, GraphLegendView }
 export type QueryKind = PromqlQuery["kind"]
 
-export interface GraphLegendSettings {
-  view: GraphLegendView
-  // Leaves out labels every series shares, listing them once in the group header instead.
-  hideCommonLabels: boolean
-  hideStats: boolean
-  // Names series by a template such as "{{instance}}"; empty shows the full series name.
-  format: string
-  // Groups series by this label's value; empty puts them all under the query.
-  groupBy: string
-}
-
 export type GraphResolution =
   | { type: "auto"; density: "low" | "medium" | "high" }
   // Steps in ms.
```


- [ ] **Step 8: Run the tests, typecheck, and lint**

Run: `npm --workspace apps/frontend exec vitest run src/components/timeseries-chart src/components/promql-query src/state/valkey-features/promql`
Expected: PASS (chart-data 7, legend-data 15, promql-graph-data 3, plus the existing PromQL tests). Re-run if the known `promql-tree` flake fails.

Run: `npx tsc -p apps/frontend/tsconfig.app.json --noEmit 2>&1 | grep -E "timeseries-chart|promql-query|promqlSlice"`
Expected: no output.

Run: `npx eslint apps/frontend/src/components/timeseries-chart apps/frontend/src/components/promql-query apps/frontend/src/state/valkey-features/promql`
Expected: no output.

- [ ] **Step 9: Commit**

```bash
git add apps/frontend/src/components/timeseries-chart apps/frontend/src/components/promql-query apps/frontend/src/state/valkey-features/promql
git commit -s -m "refactor: extract the PromQL chart into a shared series chart with per-series points"
```

---

### Task 5: MRANGE state: slice, store, epic

**Files:**
- Create: `apps/frontend/src/state/valkey-features/mrange/mrangeSlice.ts`, `mrangeSlice.test.ts`, `apps/frontend/src/state/epics/valkeyEpics.mrange.test.ts`
- Modify: `apps/frontend/src/store.ts`, `apps/frontend/src/state/epics/valkeyEpics.ts`, `apps/frontend/src/state/epics/rootEpic.ts`

**Interfaces:**
- Consumes: Task 1 types; `DEFAULT_LEGEND_SETTINGS`, `GraphLegendSettings` (Task 4).
- Produces:
  - **Types:**
    - `MrangeQuery {id, ref, enabled, collapsed, filter, legend, aggregation, empty, groupBy, advanced}`
    - `MrangeRun {requestId, status, commandKey, series, totalSeries, elapsedMs, error}`
    - `MrangeEntry {queries, refCount, range, legend, runs, window, lastRunAt, unsupported}`
    - `MrangeQueryChanges`
  - **Helpers:** `refFor(n)`, `newQuery(id, ref)`, `commandKey(query)`, `DEFAULT_MRANGE_RANGE`.
  - **Actions:** `pageOpened`, `queryAdded`, `queryDuplicated`, `queryRemoved`, `queryChanged`, `rangeChanged`, `legendChanged`, `queryRequested({connectionId, queryId, command, window, commandKey})` (adds `requestId` and `requestedAt`), `queryFulfilled`, `queryFailed`.
  - **Selector and epic:** `selectMrangeEntry(connectionId)`; `getMrangeEpic()`.

- [ ] **Step 1: Write the failing tests**

`apps/frontend/src/state/valkey-features/mrange/mrangeSlice.test.ts`:

```ts
import { describe, it, expect } from "vitest"
import { DEFAULT_MRANGE_ADVANCED, type MrangeCommand } from "@common/src/timeseries-mrange"
import reducer, {
  commandKey,
  legendChanged,
  newQuery,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryFailed,
  queryFulfilled,
  queryRemoved,
  queryRequested,
  rangeChanged,
  refFor
} from "./mrangeSlice"

const C = "c1"
const command: MrangeCommand = { filters: ["a=1"], aggregation: null, empty: false, groupBy: null, advanced: DEFAULT_MRANGE_ADVANCED }
const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }

const opened = () => reducer(undefined, pageOpened({ connectionId: C }))
const entryOf = (state: ReturnType<typeof reducer>) => state.connections[C]
const firstId = (state: ReturnType<typeof reducer>) => entryOf(state).queries[0].id

const request = (state: ReturnType<typeof reducer>, queryId: string) => {
  const action = queryRequested({ connectionId: C, queryId, command, window, commandKey: "k" })
  return { state: reducer(state, action), requestId: action.payload.requestId }
}

describe("refFor", () => {
  it("names queries A to Z, then AA onward", () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(refFor)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA"])
  })
})

describe("mrangeSlice", () => {
  it("starts the first visit with one empty query A, and keeps it on later visits", () => {
    const state = opened()
    expect(entryOf(state).queries.map((q) => q.ref)).toEqual(["A"])
    expect(entryOf(state).range).toEqual({ kind: "relative", durationMs: 3_600_000 })
    const again = reducer(state, pageOpened({ connectionId: C }))
    expect(entryOf(again)).toBe(entryOf(state))
  })

  it("hands out letters in sequence and never reuses a removed one", () => {
    let state = opened()
    state = reducer(state, queryAdded({ connectionId: C }))
    state = reducer(state, queryRemoved({ connectionId: C, queryId: entryOf(state).queries[1].id }))
    state = reducer(state, queryAdded({ connectionId: C }))
    expect(entryOf(state).queries.map((q) => q.ref)).toEqual(["A", "C"])
  })

  it("duplicates a query under the next letter, expanded", () => {
    let state = opened()
    state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { filter: "a=1", collapsed: true } }))
    state = reducer(state, queryDuplicated({ connectionId: C, queryId: firstId(state) }))
    const [a, b] = entryOf(state).queries
    expect([b.ref, b.filter, b.collapsed]).toEqual(["B", "a=1", false])
    expect(b.id).not.toBe(a.id)
  })

  it("changes a query's fields, the range, and the legend settings", () => {
    let state = opened()
    state = reducer(state, queryChanged({ connectionId: C, queryId: firstId(state), changes: { legend: "{{host}}", enabled: false } }))
    state = reducer(state, rangeChanged({ connectionId: C, range: { kind: "all" } }))
    state = reducer(state, legendChanged({ connectionId: C, changes: { view: "table" } }))
    expect(entryOf(state).queries[0]).toMatchObject({ legend: "{{host}}", enabled: false })
    expect(entryOf(state).range).toEqual({ kind: "all" })
    expect(entryOf(state).legend.view).toBe("table")
  })

  it("records a run's series once its reply arrives", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state, requestId } = request(base, queryId)
    expect(entryOf(state).runs[queryId].status).toBe("pending")
    expect(entryOf(state).window).toEqual(window)
    const series = [{ name: "s", labels: {}, samples: [[1, 2]] as [number, number][] }]
    const done = reducer(state, queryFulfilled({ connectionId: C, queryId, requestId, series, totalSeries: 3, elapsedMs: 12 }))
    expect(entryOf(done).runs[queryId]).toMatchObject({ status: "fulfilled", series, totalSeries: 3, elapsedMs: 12, commandKey: "k" })
  })

  it("drops a reply to a run that has been replaced", () => {
    const base = opened()
    const queryId = firstId(base)
    const first = request(base, queryId)
    const second = request(first.state, queryId)
    const reply = { connectionId: C, queryId, requestId: first.requestId, series: [], totalSeries: 0, elapsedMs: 1 }
    const stale = reducer(second.state, queryFulfilled(reply))
    expect(entryOf(stale).runs[queryId].status).toBe("pending")
  })

  it("records a failure, and a missing module for the whole page", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state, requestId } = request(base, queryId)
    const failed = reducer(state, queryFailed({ connectionId: C, queryId, requestId, error: "ERR bad", unsupported: false }))
    expect(entryOf(failed).runs[queryId]).toMatchObject({ status: "failed", error: "ERR bad" })
    expect(entryOf(failed).unsupported).toBe(false)
    const again = request(failed, queryId)
    const failure = { connectionId: C, queryId, requestId: again.requestId, error: "unknown command", unsupported: true }
    const missing = reducer(again.state, queryFailed(failure))
    expect(entryOf(missing).unsupported).toBe(true)
  })

  it("forgets a removed query's run", () => {
    const base = opened()
    const queryId = firstId(base)
    const { state } = request(base, queryId)
    expect(entryOf(reducer(state, queryRemoved({ connectionId: C, queryId }))).runs).toEqual({})
  })
})

describe("commandKey", () => {
  it("changes with the command fields but not with the legend or visibility", () => {
    const q = newQuery("q", "A")
    expect(commandKey({ ...q, legend: "{{x}}", enabled: false, collapsed: true })).toBe(commandKey(q))
    expect(commandKey({ ...q, filter: "a=1" })).not.toBe(commandKey(q))
  })
})
```


`apps/frontend/src/state/epics/valkeyEpics.mrange.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants"
import { DEFAULT_MRANGE_ADVANCED } from "@common/src/timeseries-mrange"
import { rxjsMiddleware } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import mrangeReducer, { pageOpened, queryRequested } from "../valkey-features/mrange/mrangeSlice"
import { getMrangeEpic } from "./valkeyEpics"
import type { Subscription } from "rxjs"

const next = vi.fn()
vi.mock("./wsEpics", () => ({ getSocket: () => ({ next }) }))

let subscription: Subscription | undefined
afterEach(() => subscription?.unsubscribe())

describe("getMrangeEpic", () => {
  it("sends the query's command and window to the server", () => {
    const store = configureStore({
      reducer: { [VALKEY.MRANGE.name]: mrangeReducer },
      middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false, serializableCheck: false }).concat(rxjsMiddleware),
    })
    subscription = getMrangeEpic().subscribe()
    store.dispatch(pageOpened({ connectionId: "c1" }))
    const command = { filters: ["a=1"], aggregation: null, empty: false, groupBy: null, advanced: DEFAULT_MRANGE_ADVANCED }
    const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }
    const action = queryRequested({ connectionId: "c1", queryId: "q1", command, window, commandKey: "k" })
    store.dispatch(action)

    expect(next).toHaveBeenCalledWith({
      type: VALKEY.MRANGE.queryRequested,
      payload: { connectionId: "c1", queryId: "q1", requestId: action.payload.requestId, command, window: { from: "1", to: "2" } },
    })
  })
})
```


- [ ] **Step 2: Run them to make sure they fail**

Run: `npm --workspace apps/frontend exec vitest run src/state/valkey-features/mrange src/state/epics/valkeyEpics.mrange.test.ts`
Expected: FAIL. `./mrangeSlice` cannot be resolved, and `getMrangeEpic` is not exported.

- [ ] **Step 3: Implement the slice**

`apps/frontend/src/state/valkey-features/mrange/mrangeSlice.ts`:

```ts
import { createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants.ts"
import {
  DEFAULT_MRANGE_ADVANCED,
  type MrangeAdvanced,
  type MrangeAggregation,
  type MrangeCommand,
  type MrangeGroupBy,
  type MrangeRange,
  type MrangeSeries,
  type ResolvedRange
} from "@common/src/timeseries-mrange"
import type { RootState } from "@/store.ts"
import { DEFAULT_LEGEND_SETTINGS, type GraphLegendSettings } from "@/components/timeseries-chart/legend-settings"

// The MRANGE view: queries kept for the session, each with its latest run. Nothing is persisted.

export interface MrangeQuery {
  id: string
  // "A", "B", … "Z", "AA", …: names the query in the legend; never reused while the page is open.
  ref: string
  // A disabled query is skipped by Run all and left off the chart.
  enabled: boolean
  collapsed: boolean
  // One selector per line, each sent as its own FILTER argument.
  filter: string
  // A "{{label}}" template naming the query's series; empty names them "<ref>: <series>".
  legend: string
  aggregation: MrangeAggregation | null
  empty: boolean
  groupBy: MrangeGroupBy | null
  advanced: MrangeAdvanced
}

export type MrangeRunStatus = "pending" | "fulfilled" | "failed"

export interface MrangeRun {
  requestId: string
  status: MrangeRunStatus
  // The command fields the run was made with, to tell when the query has been edited since.
  commandKey: string
  series: MrangeSeries[]
  totalSeries: number
  elapsedMs: number | null
  error: string | null
}

export interface MrangeEntry {
  queries: MrangeQuery[]
  // How many refs have been handed out, so removed letters are not reused.
  refCount: number
  range: MrangeRange
  legend: GraphLegendSettings
  runs: Record<string, MrangeRun>
  // The window of the latest run, which sets the chart's time axis.
  window: ResolvedRange | null
  lastRunAt: number | null
  // The server lacks the valkey-timeseries module.
  unsupported: boolean
}

interface MrangeState {
  connections: Record<string, MrangeEntry>
}

export const DEFAULT_MRANGE_RANGE: MrangeRange = { kind: "relative", durationMs: 60 * 60 * 1000 }

// 0 → "A", 25 → "Z", 26 → "AA".
export const refFor = (n: number): string =>
  (n >= 26 ? refFor(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26))

export const newQuery = (id: string, ref: string): MrangeQuery => ({
  id,
  ref,
  enabled: true,
  collapsed: false,
  filter: "",
  legend: "",
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
})

// The fields that go into the command; a change to any of them makes the last run stale.
export const commandKey = (q: MrangeQuery): string =>
  JSON.stringify([q.filter, q.aggregation, q.empty, q.groupBy, q.advanced])

const newEntry = (): MrangeEntry => ({
  queries: [],
  refCount: 0,
  range: DEFAULT_MRANGE_RANGE,
  legend: DEFAULT_LEGEND_SETTINGS,
  runs: {},
  window: null,
  lastRunAt: null,
  unsupported: false,
})

const addQuery = (entry: MrangeEntry, id: string, from?: MrangeQuery) => {
  const ref = refFor(entry.refCount++)
  entry.queries.push(from ? { ...from, id, ref, collapsed: false } : newQuery(id, ref))
}

type ConnectionPayload<T = object> = PayloadAction<{ connectionId: string } & T>

export type MrangeQueryChanges = Partial<Omit<MrangeQuery, "id" | "ref">>

const mrangeSlice = createSlice({
  name: VALKEY.MRANGE.name,
  initialState: { connections: {} } as MrangeState,
  reducers: {
    // The first visit starts with one empty query.
    pageOpened: {
      reducer: (state, action: ConnectionPayload<{ queryId: string }>) => {
        const { connectionId, queryId } = action.payload
        if (state.connections[connectionId]) return
        const entry = newEntry()
        addQuery(entry, queryId)
        state.connections[connectionId] = entry
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, queryId: nanoid() } }),
    },
    queryAdded: {
      reducer: (state, action: ConnectionPayload<{ queryId: string }>) => {
        const { connectionId, queryId } = action.payload
        addQuery((state.connections[connectionId] ??= newEntry()), queryId)
      },
      prepare: (payload: { connectionId: string }) => ({ payload: { ...payload, queryId: nanoid() } }),
    },
    queryDuplicated: {
      reducer: (state, action: ConnectionPayload<{ queryId: string; newQueryId: string }>) => {
        const { connectionId, queryId, newQueryId } = action.payload
        const entry = state.connections[connectionId]
        const source = entry?.queries.find((q) => q.id === queryId)
        if (entry && source) addQuery(entry, newQueryId, source)
      },
      prepare: (payload: { connectionId: string; queryId: string }) => ({ payload: { ...payload, newQueryId: nanoid() } }),
    },
    queryRemoved: (state, action: ConnectionPayload<{ queryId: string }>) => {
      const { connectionId, queryId } = action.payload
      const entry = state.connections[connectionId]
      if (!entry) return
      entry.queries = entry.queries.filter((q) => q.id !== queryId)
      delete entry.runs[queryId]
    },
    queryChanged: (state, action: ConnectionPayload<{ queryId: string; changes: MrangeQueryChanges }>) => {
      const { connectionId, queryId, changes } = action.payload
      const query = state.connections[connectionId]?.queries.find((q) => q.id === queryId)
      if (query) Object.assign(query, changes)
    },
    rangeChanged: (state, action: ConnectionPayload<{ range: MrangeRange }>) => {
      const { connectionId, range } = action.payload
      ;(state.connections[connectionId] ??= newEntry()).range = range
    },
    legendChanged: (state, action: ConnectionPayload<{ changes: Partial<GraphLegendSettings> }>) => {
      const entry = state.connections[action.payload.connectionId]
      if (entry) entry.legend = { ...entry.legend, ...action.payload.changes }
    },
    queryRequested: {
      reducer: (
        state,
        action: ConnectionPayload<{
          queryId: string
          requestId: string
          command: MrangeCommand
          window: ResolvedRange
          commandKey: string
          requestedAt: number
        }>,
      ) => {
        const { connectionId, queryId, requestId, window, commandKey, requestedAt } = action.payload
        const entry = state.connections[connectionId]
        if (!entry) return
        const previous = entry.runs[queryId]
        // Keeps the previous series on the chart until the new ones arrive.
        entry.runs[queryId] = {
          requestId,
          status: "pending",
          commandKey,
          series: previous?.series ?? [],
          totalSeries: previous?.totalSeries ?? 0,
          elapsedMs: null,
          error: null,
        }
        entry.window = window
        entry.lastRunAt = requestedAt
      },
      prepare: (payload: { connectionId: string; queryId: string; command: MrangeCommand; window: ResolvedRange; commandKey: string }) =>
        ({ payload: { ...payload, requestId: nanoid(), requestedAt: Date.now() } }),
    },
    queryFulfilled: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; series: MrangeSeries[]; totalSeries: number; elapsedMs: number }>,
    ) => {
      const { connectionId, queryId, requestId, series, totalSeries, elapsedMs } = action.payload
      const run = state.connections[connectionId]?.runs[queryId]
      // A reply to a run that has since been replaced is dropped.
      if (!run || run.requestId !== requestId) return
      Object.assign(run, { status: "fulfilled", series, totalSeries, elapsedMs, error: null })
    },
    queryFailed: (
      state,
      action: ConnectionPayload<{ queryId: string; requestId: string; error: string; unsupported: boolean; missingCommand?: string | null }>,
    ) => {
      const { connectionId, queryId, requestId, error, unsupported, missingCommand = null } = action.payload
      const entry = state.connections[connectionId]
      const run = entry?.runs[queryId]
      if (!entry || !run || run.requestId !== requestId) return
      Object.assign(run, { status: "failed", series: [], totalSeries: 0, elapsedMs: null, error })
      if (unsupported && !missingCommand) entry.unsupported = true
    },
  },
})

export const selectMrangeEntry = (connectionId: string) => (state: RootState): MrangeEntry | undefined =>
  state[VALKEY.MRANGE.name].connections[connectionId]

export const {
  pageOpened,
  queryAdded,
  queryDuplicated,
  queryRemoved,
  queryChanged,
  rangeChanged,
  legendChanged,
  queryRequested,
  queryFulfilled,
  queryFailed,
} = mrangeSlice.actions

export default mrangeSlice.reducer
```


- [ ] **Step 4: Register the slice and the epic**

```diff
diff --git a/apps/frontend/src/state/epics/rootEpic.ts b/apps/frontend/src/state/epics/rootEpic.ts
index 1be14dd9..bc3e0c23 100644
--- a/apps/frontend/src/state/epics/rootEpic.ts
+++ b/apps/frontend/src/state/epics/rootEpic.ts
@@ -14,6 +14,7 @@ import {
   getBigKeysEpic,
   getCardinalityEpic,
   getPromqlEpic,
+  getMrangeEpic,
   persistPromqlQueriesEpic,
   getTimeSeriesDashboardEpic,
   timeSeriesDashboardPollingEpic,
@@ -45,6 +46,7 @@ export const registerEpics = (store: Store) => {
     getBigKeysEpic(),
     getCardinalityEpic(),
     getPromqlEpic(),
+    getMrangeEpic(),
     persistPromqlQueriesEpic(store),
     getTimeSeriesDashboardEpic(),
     timeSeriesDashboardPollingEpic(),
diff --git a/apps/frontend/src/state/epics/valkeyEpics.ts b/apps/frontend/src/state/epics/valkeyEpics.ts
index 00dd10ff..71e860c7 100644
--- a/apps/frontend/src/state/epics/valkeyEpics.ts
+++ b/apps/frontend/src/state/epics/valkeyEpics.ts
@@ -48,6 +48,7 @@ import {
   selectPromqlSessionHistory,
   subexpressionQueryRequested as promqlSubexpressionQueryRequested
 } from "../valkey-features/promql/promqlSlice.ts"
+import { queryRequested as mrangeQueryRequested } from "../valkey-features/mrange/mrangeSlice.ts"
 import {
   metricsResetFulfilled as tsMetricsResetFulfilled,
   metricsResetRequested as tsMetricsResetRequested,
@@ -653,6 +654,20 @@ export const getPromqlEpic = () =>
     ),
   ).pipe(ignoreElements())
 
+// Sends what the server needs to run one MRANGE query; the chart's window stays in the store.
+export const getMrangeEpic = () =>
+  action$.pipe(
+    select(mrangeQueryRequested),
+    tap(({ type, payload: { connectionId, queryId, requestId, command, window } }) => {
+      try {
+        getSocket().next({ type, payload: { connectionId, queryId, requestId, command, window: { from: window.from, to: window.to } } })
+      } catch (error) {
+        console.error("[getMrangeEpic] Error sending action:", error)
+      }
+    }),
+    ignoreElements(),
+  )
+
 export const persistPromqlQueriesEpic = (store: Store) =>
   merge(
     action$.pipe(
diff --git a/apps/frontend/src/store.ts b/apps/frontend/src/store.ts
index 81e73c0f..c0b3913a 100644
--- a/apps/frontend/src/store.ts
+++ b/apps/frontend/src/store.ts
@@ -12,6 +12,7 @@ import hotKeysReducer from "@/state/valkey-features/hotkeys/hotKeysSlice.ts"
 import bigKeysReducer from "@/state/valkey-features/bigkeys/bigKeysSlice.ts"
 import cardinalityReducer from "@/state/valkey-features/cardinality/cardinalitySlice.ts"
 import promqlReducer from "@/state/valkey-features/promql/promqlSlice.ts"
+import mrangeReducer from "@/state/valkey-features/mrange/mrangeSlice.ts"
 import timeSeriesDashboardReducer from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice.ts"
 import commandLogsReducer from "@/state/valkey-features/commandlogs/commandLogsSlice"
 import configReducer from "@/state/valkey-features/config/configSlice"
@@ -32,6 +33,7 @@ export const store = configureStore({
     [VALKEY.BIGKEYS.name]: bigKeysReducer,
     [VALKEY.CARDINALITY.name]: cardinalityReducer,
     [VALKEY.PROMQL.name]: promqlReducer,
+    [VALKEY.MRANGE.name]: mrangeReducer,
     [VALKEY.TIMESERIES_DASHBOARD.name]: timeSeriesDashboardReducer,
     [VALKEY.COMMANDLOGS.name]: commandLogsReducer,
     [VALKEY.CONFIG.name]: configReducer,
```


- [ ] **Step 5: Run the tests to make sure they pass**

Run: `npm --workspace apps/frontend exec vitest run src/state/valkey-features/mrange src/state/epics/valkeyEpics.mrange.test.ts`
Expected: PASS, 11 tests (slice 10, epic 1).

- [ ] **Step 6: Commit**

```bash
git add apps/frontend/src/state/valkey-features/mrange apps/frontend/src/state/epics apps/frontend/src/store.ts
git commit -s -m "feat: keep MRANGE queries and runs in a session slice"
```

---

### Task 6: MRANGE chart composition and run helper

**Files:**
- Create: `apps/frontend/src/components/mrange-view/mrange-chart-data.ts`, `mrange-chart-data.test.ts`, `use-mrange-run.ts`

**Interfaces:**
- Produces:
  - `MAX_CHART_SERIES = 200`
  - `toMrangeCommand(query): MrangeCommand`
  - `describeQuery(query)`, giving e.g. `"countif>5 1m · by host (sum)"` or `"raw"`
  - `countSeries(run)`, giving `"12 series"` or `"100 of 340 series"`
  - `buildMrangeChart(queries, runs, max?)`, returning `{series: GraphSeries[], totalSeries}`. Series keys look like `"A:0"`, groups like `"A · raw · 2 series"`, and `legendName` is set only when the query has a template.
  - `useMrangeRun(connectionId)`, returning `{runQuery(query), runAll(), rerun(range)}`. It resolves the range once per run and skips queries that fail validation.

- [ ] **Step 1: Write the failing test**

`apps/frontend/src/components/mrange-view/mrange-chart-data.test.ts`:

```ts
import { describe, it, expect } from "vitest"
import { buildMrangeChart, countSeries, describeQuery, toMrangeCommand } from "./mrange-chart-data"
import { newQuery, type MrangeQuery, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"

const query = (id: string, ref: string, changes: Partial<MrangeQuery> = {}): MrangeQuery => ({ ...newQuery(id, ref), ...changes })

const run = (names: string[], totalSeries = names.length): MrangeRun => ({
  requestId: "r",
  status: "fulfilled",
  commandKey: "",
  series: names.map((name, i) => ({ name, labels: { host: `h${i}` }, samples: [[1000, i], [2000, null]] })),
  totalSeries,
  elapsedMs: 1,
  error: null,
})

describe("toMrangeCommand", () => {
  it("sends each line of the filter as its own selector", () => {
    const command = toMrangeCommand(query("a", "A", { filter: "region=us\n{env=\"prod\"}\n" }))
    expect(command.filters).toEqual(["region=us", "{env=\"prod\"}"])
  })
})

describe("describeQuery", () => {
  it("summarizes aggregation and grouping", () => {
    expect(describeQuery(query("a", "A"))).toBe("raw")
    expect(describeQuery(query("a", "A", {
      aggregation: { aggregator: "countif", condition: { op: ">", value: "5" }, bucket: " 1m " },
      groupBy: { label: "host", reducer: "sum", condition: null },
    }))).toBe("countif>5 1m · by host (sum)")
  })
})

describe("countSeries", () => {
  it("says when the server sent only some series", () => {
    expect(countSeries({ series: run(["a"]).series, totalSeries: 1 })).toBe("1 series")
    expect(countSeries({ series: run(["a"]).series, totalSeries: 1200 })).toBe("1 of 1,200 series")
  })
})

describe("buildMrangeChart", () => {
  it("keys, colors, and groups every query's series in row order", () => {
    const queries = [query("a", "A"), query("b", "B", { aggregation: { aggregator: "avg", condition: null, bucket: "1m" } })]
    const chart = buildMrangeChart(queries, { a: run(["s1", "s2"]), b: run(["s3"], 40) })
    expect(chart.series.map((s) => [s.key, s.name, s.group])).toEqual([
      ["A:0", "A: s1", "A · raw · 2 series"],
      ["A:1", "A: s2", "A · raw · 2 series"],
      ["B:0", "B: s3", "B · avg 1m · 1 of 40 series"],
    ])
    expect(chart.series.map((s) => s.color)).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"])
    expect(chart.series[0].points).toEqual([{ t: 1000, v: 0 }, { t: 2000, v: null }])
    expect(chart.series[0].legendName).toBeUndefined()
  })

  it("names series by the query's legend template", () => {
    const chart = buildMrangeChart([query("a", "A", { legend: "{{host}} cpu" })], { a: run(["s1"]) })
    expect(chart.series[0]).toMatchObject({ name: "h0 cpu", legendName: "h0 cpu" })
  })

  it("leaves out disabled queries and queries without results", () => {
    const queries = [query("a", "A", { enabled: false }), query("b", "B"), query("c", "C")]
    expect(buildMrangeChart(queries, { a: run(["s1"]), c: run(["s2"]) }).series.map((s) => s.key)).toEqual(["C:0"])
  })

  it("draws at most the given number of series and counts the rest", () => {
    const chart = buildMrangeChart([query("a", "A"), query("b", "B")], { a: run(["1", "2"]), b: run(["3", "4"]) }, 3)
    expect(chart.series.map((s) => s.key)).toEqual(["A:0", "A:1", "B:0"])
    expect(chart.totalSeries).toBe(4)
  })
})
```


- [ ] **Step 2: Run it to make sure it fails**

Run: `npm --workspace apps/frontend exec vitest run src/components/mrange-view/mrange-chart-data.test.ts`
Expected: FAIL. `./mrange-chart-data` cannot be resolved.

- [ ] **Step 3: Implement**

`apps/frontend/src/components/mrange-view/mrange-chart-data.ts`:

```ts
import { aggregatorToken, type MrangeCommand } from "@common/src/timeseries-mrange"
import { seriesColor, seriesStats, type GraphSeries } from "../timeseries-chart/chart-data"
import { applyLegendFormat } from "../timeseries-chart/legend-data"
import type { MrangeQuery, MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"
import { filterTextArgs } from "@/lib/ts-filter"

// Beyond this many lines the shared chart is unreadable and slow; the rest are held back with a notice.
export const MAX_CHART_SERIES = 200

// A query's command: its filter split into one FILTER argument per line.
export const toMrangeCommand = (query: MrangeQuery): MrangeCommand => ({
  filters: filterTextArgs(query.filter, true),
  aggregation: query.aggregation,
  empty: query.empty,
  groupBy: query.groupBy,
  advanced: query.advanced,
})

// "avg 1m · by host", or "raw" without aggregation or grouping.
export function describeQuery(query: MrangeQuery): string {
  const parts: string[] = []
  const { aggregation, groupBy } = query
  parts.push(aggregation ? `${aggregatorToken(aggregation.aggregator, aggregation.condition)} ${aggregation.bucket.trim()}` : "raw")
  if (groupBy) parts.push(`by ${groupBy.label.trim()} (${aggregatorToken(groupBy.reducer, groupBy.condition)})`)
  return parts.join(" · ")
}

// "12 series", or "100 of 340 series" when the server sent only some.
export const countSeries = (run: Pick<MrangeRun, "series" | "totalSeries">): string =>
  run.series.length === run.totalSeries
    ? `${run.totalSeries.toLocaleString()} series`
    : `${run.series.length.toLocaleString()} of ${run.totalSeries.toLocaleString()} series`

export interface MrangeChart {
  series: GraphSeries[]
  // Series the queries returned to the page, drawn or not.
  totalSeries: number
}

// Every enabled query's latest series on one chart, in row order. Series are keyed by query
// ("A:0"), grouped by query in the legend, and named by the query's template when it has one.
export function buildMrangeChart(queries: MrangeQuery[], runs: Record<string, MrangeRun>, maxSeries = MAX_CHART_SERIES): MrangeChart {
  const all: GraphSeries[] = []
  for (const query of queries) {
    const run = runs[query.id]
    if (!query.enabled || !run || run.series.length === 0) continue
    const group = `${query.ref} · ${describeQuery(query)} · ${countSeries(run)}`
    run.series.forEach((s, idx) => {
      const templated = query.legend ? applyLegendFormat(s.labels, query.legend) : ""
      all.push({
        key: `${query.ref}:${idx}`,
        name: templated || `${query.ref}: ${s.name}`,
        labels: s.labels,
        color: seriesColor(all.length),
        stats: seriesStats(s.samples.map(([, v]) => v ?? NaN)),
        points: s.samples.map(([t, v]) => ({ t, v })),
        group,
        legendName: templated || undefined,
      })
    })
  }
  return { series: all.slice(0, maxSeries), totalSeries: all.length }
}
```


`apps/frontend/src/components/mrange-view/use-mrange-run.ts`:

```ts
import { useSelector } from "react-redux"
import { resolveRange, validateMrangeCommand, type MrangeRange } from "@common/src/timeseries-mrange"
import { toMrangeCommand } from "./mrange-chart-data"
import { useAppDispatch } from "@/hooks/hooks"
import { commandKey, queryRequested, selectMrangeEntry, type MrangeQuery } from "@/state/valkey-features/mrange/mrangeSlice"

// Runs queries over the shared range, resolved once per run so they all cover the same window.
// Queries that fail validation are skipped; their rows already say why.
export function useMrangeRun(connectionId: string) {
  const dispatch = useAppDispatch()
  const entry = useSelector(selectMrangeEntry(connectionId))

  const run = (queries: MrangeQuery[], range: MrangeRange | undefined = entry?.range) => {
    if (!range) return
    const window = resolveRange(range, Date.now())
    for (const query of queries) {
      const command = toMrangeCommand(query)
      if (Object.keys(validateMrangeCommand(command, range)).length > 0) continue
      dispatch(queryRequested({ connectionId, queryId: query.id, command, window, commandKey: commandKey(query) }))
    }
  }

  return {
    runQuery: (query: MrangeQuery) => run([query]),
    runAll: () => run(entry?.queries.filter((q) => q.enabled) ?? []),
    // After the range changes, re-runs the queries that already have results.
    rerun: (range: MrangeRange) => run(entry?.queries.filter((q) => q.enabled && entry.runs[q.id]) ?? [], range),
  }
}
```


- [ ] **Step 4: Run it to make sure it passes**

Run: `npm --workspace apps/frontend exec vitest run src/components/mrange-view/mrange-chart-data.test.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add apps/frontend/src/components/mrange-view
git commit -s -m "feat: merge MRANGE query results into one chart"
```

---

### Task 7: MRANGE view UI, route, and dashboard button

**Files:**
- Create in `apps/frontend/src/components/mrange-view/`:
  - `mrange-range-picker.tsx`, `mrange-query-fields.tsx`, `mrange-series-table.tsx`
  - `mrange-query-row.tsx` and `mrange-query-row.test.tsx`
  - `mrange-chart-panel.tsx`
  - `MrangeView.tsx` and `MrangeView.test.tsx`
- Modify: `apps/frontend/src/main.tsx` (lazy route), `components/timeseries-dashboard/use-cardinality-path.ts` (`useMrangePath`), `components/timeseries-dashboard/TimeSeriesDashboard.tsx` (the button)

**Interfaces:**
- Consumes: everything above, plus `SeriesFilterInput` (multiline; Mod-Enter submits) and `requestPromqlNames` for completion.
- Produces:
  - routes `/:id/mrange` and `/:clusterId/:id/mrange`;
  - `useMrangePath()`;
  - an **MRANGE** button in the dashboard header, next to PromQL Query and Cardinality Explorer.

- [ ] **Step 1: Write the failing component tests**

`apps/frontend/src/components/mrange-view/mrange-query-row.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MrangeQueryRow } from "./mrange-query-row"
import { commandKey, newQuery, type MrangeQuery, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"

// The filter editor is covered by its own tests; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

const query = (changes: Partial<MrangeQuery> = {}): MrangeQuery => ({ ...newQuery("q1", "A"), filter: "a=1", ...changes })

const fulfilled = (q: MrangeQuery): MrangeRun => ({
  requestId: "r1",
  status: "fulfilled",
  commandKey: commandKey(q),
  series: [
    { name: "cpu:1", labels: { host: "a" }, samples: [[1000, 1], [2000, 2]] },
    { name: "cpu:2", labels: { host: "b" }, samples: [[1000, 3]] },
  ],
  totalSeries: 2,
  elapsedMs: 12,
  error: null,
})

const renderProps = (q: MrangeQuery, run?: MrangeRun) => ({
  query: q,
  run,
  range: { kind: "relative" as const, durationMs: 3_600_000 },
  cluster: false,
  onChange: vi.fn(),
  onRun: vi.fn(),
  onDuplicate: vi.fn(),
  onRemove: vi.fn(),
  onIsolate: vi.fn(),
  lookupNames: async () => [],
})

const renderRow = (q: MrangeQuery, run?: MrangeRun) => {
  const props = renderProps(q, run)
  const view = render(<MrangeQueryRow {...props} />)
  return { ...props, view, user: userEvent.setup() }
}

describe("MrangeQueryRow", () => {
  it("disables Run and explains what is missing", () => {
    renderRow(query({ aggregation: { aggregator: "avg", condition: null, bucket: "" } }))
    expect(screen.getByRole("button", { name: "Run query A" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a bucket such as 1m, 30s, or 60000")
  })

  it("runs a valid query", async () => {
    const { user, onRun } = renderRow(query())
    await user.click(screen.getByRole("button", { name: "Run query A" }))
    expect(onRun).toHaveBeenCalled()
  })

  it("shows the run's series count and time, and flags edits made since", () => {
    const q = query()
    const { view } = renderRow(q, fulfilled(q))
    expect(screen.getByText(/2 series · 12 ms/)).toBeInTheDocument()
    expect(screen.queryByText("Edited since the last run")).not.toBeInTheDocument()
    view.rerender(<MrangeQueryRow {...renderProps(query({ filter: "a=2" }), fulfilled(q))} />)
    expect(screen.getByText("Edited since the last run")).toBeInTheDocument()
  })

  it("shows the server's error", () => {
    const q = query()
    renderRow(q, { ...fulfilled(q), status: "failed", series: [], error: "ERR 1:15: parse error" })
    expect(screen.getByText("ERR 1:15: parse error")).toBeInTheDocument()
  })

  it("isolates a series on the chart from the series table", async () => {
    const q = query()
    const { user, onIsolate } = renderRow(q, fulfilled(q))
    await user.click(screen.getByRole("button", { name: "Show series" }))
    await user.click(screen.getByText("cpu:2"))
    expect(onIsolate).toHaveBeenCalledWith("A:1")
  })

  it("hides the body when collapsed and toggles visibility on the chart", async () => {
    const { user, onChange } = renderRow(query({ collapsed: true }))
    expect(screen.queryByRole("textbox", { name: "Filter for query A" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Hide query A" }))
    expect(onChange).toHaveBeenCalledWith({ enabled: false })
  })
})
```


`apps/frontend/src/components/mrange-view/MrangeView.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest"
import { combineReducers, configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { MemoryRouter, Route, Routes } from "react-router"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { MrangeView } from "./MrangeView"
import mrangeReducer from "@/state/valkey-features/mrange/mrangeSlice"

// The filter editor is covered by its own tests; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

// The header reads the connection's details, which these tests do not set up.
vi.mock("../ui/app-header", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

// The chart needs a laid-out DOM; what it is given is covered by mrange-chart-data.test.ts.
vi.mock("../timeseries-chart/series-chart", () => ({ SeriesChart: () => <div>chart</div> }))

const reducer = combineReducers({ [VALKEY.MRANGE.name]: mrangeReducer })

const renderView = (preloaded?: ReturnType<typeof reducer>) => {
  const store = configureStore({ reducer, preloadedState: preloaded })
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/c1/mrange"]}>
        <Routes>
          <Route element={<MrangeView />} path="/:id/mrange" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, user: userEvent.setup() }
}

const runs = (store: ReturnType<typeof renderView>["store"]) => {
  const entry = store.getState()[VALKEY.MRANGE.name].connections.c1
  return entry.queries.filter((q) => entry.runs[q.id]).map((q) => q.ref)
}

describe("MrangeView", () => {
  it("starts with query A and prompts to run it", () => {
    renderView()
    expect(screen.getByRole("region", { name: "Query A" })).toBeInTheDocument()
    expect(screen.getByText("Run a query to draw its series here.")).toBeInTheDocument()
  })

  it("runs every enabled, valid query with Run all", async () => {
    const { store, user } = renderView()
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query A" }), { target: { value: "region=us" } })
    await user.click(screen.getByRole("button", { name: "Add query" }))
    // B has no filter, so it is skipped.
    await user.click(screen.getByRole("button", { name: "Add query" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query C" }), { target: { value: "region=eu" } })
    await user.click(screen.getByRole("button", { name: "Hide query C" }))

    await user.click(screen.getByRole("button", { name: "Run all" }))

    expect(runs(store)).toEqual(["A"])
  })

  it("explains a server without the module", () => {
    renderView({
      [VALKEY.MRANGE.name]: {
        connections: {
          c1: {
            queries: [],
            refCount: 0,
            range: { kind: "all" },
            legend: { view: "lines", hideCommonLabels: false, hideStats: false, format: "", groupBy: "" },
            runs: {},
            window: null,
            lastRunAt: null,
            unsupported: true,
          },
        },
      },
    })
    expect(screen.getByText("TimeSeries module not available")).toBeInTheDocument()
  })
})
```


- [ ] **Step 2: Run them to make sure they fail**

Run: `npm --workspace apps/frontend exec vitest run src/components/mrange-view/mrange-query-row.test.tsx src/components/mrange-view/MrangeView.test.tsx`
Expected: FAIL. `./mrange-query-row` and `./MrangeView` cannot be resolved.

- [ ] **Step 3: Add the range picker, fields, and series table**

`apps/frontend/src/components/mrange-view/mrange-range-picker.tsx`:

```tsx
import { useState } from "react"
import { Input } from "../ui/input"
import { Select } from "../ui/select"
import type { MrangeRange } from "@common/src/timeseries-mrange"

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const RANGE_PRESETS: { label: string; durationMs: number }[] = [
  { label: "Last 15 minutes", durationMs: 15 * MINUTE },
  { label: "Last hour", durationMs: HOUR },
  { label: "Last 6 hours", durationMs: 6 * HOUR },
  { label: "Last 24 hours", durationMs: 24 * HOUR },
  { label: "Last 7 days", durationMs: 7 * 24 * HOUR },
]

// datetime-local works in local time without a zone: "2026-10-04T12:30".
const pad = (n: number) => String(n).padStart(2, "0")
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const optionValue = (range: MrangeRange): string =>
  range.kind === "relative" ? String(range.durationMs) : range.kind

interface MrangeRangePickerProps {
  range: MrangeRange
  onChange: (range: MrangeRange) => void
}

export function MrangeRangePicker({ range, onChange }: MrangeRangePickerProps) {
  // Custom keeps its own draft until both ends form a valid range.
  const [start, setStart] = useState(range.kind === "absolute" ? toLocalInput(range.start) : toLocalInput(Date.now() - HOUR))
  const [end, setEnd] = useState(range.kind === "absolute" ? toLocalInput(range.end) : toLocalInput(Date.now()))

  const applyCustom = (from: string, to: string) => {
    const s = new Date(from).getTime()
    const e = new Date(to).getTime()
    if (Number.isFinite(s) && Number.isFinite(e) && s < e) onChange({ kind: "absolute", start: s, end: e })
  }

  const select = (value: string) => {
    if (value === "all") onChange({ kind: "all" })
    else if (value === "absolute") applyCustom(start, end)
    else onChange({ kind: "relative", durationMs: Number(value) })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Time range" className="h-9" onChange={(e) => select(e.currentTarget.value)} value={optionValue(range)}>
        {RANGE_PRESETS.map((p) => <option key={p.durationMs} value={String(p.durationMs)}>{p.label}</option>)}
        <option value="absolute">Custom range</option>
        <option value="all">All data</option>
      </Select>
      {range.kind === "absolute" && (
        <>
          <Input
            aria-label="Start time"
            className="h-9 w-auto"
            onChange={(e) => {
              setStart(e.currentTarget.value)
              applyCustom(e.currentTarget.value, end)
            }}
            type="datetime-local"
            value={start}
          />
          <span className="text-muted-foreground">to</span>
          <Input
            aria-label="End time"
            className="h-9 w-auto"
            onChange={(e) => {
              setEnd(e.currentTarget.value)
              applyCustom(start, e.currentTarget.value)
            }}
            type="datetime-local"
            value={end}
          />
        </>
      )}
    </div>
  )
}
```


`apps/frontend/src/components/mrange-view/mrange-query-fields.tsx`:

```tsx
import { useState, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import {
  MRANGE,
  MRANGE_REDUCERS,
  conditionRule,
  type MrangeAggregator,
  type MrangeCondition,
  type MrangeConditionOp,
  type MrangeErrors
} from "@common/src/timeseries-mrange"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import type { MrangeQuery, MrangeQueryChanges } from "@/state/valkey-features/mrange/mrangeSlice"
import { cn } from "@/lib/utils"

function Field({ label, error, className, children }: { label: string; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-1.5">{children}</div>
      {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
    </div>
  )
}

interface ConditionInputProps {
  label: string
  aggregator: MrangeAggregator
  condition: MrangeCondition | null
  onChange: (condition: MrangeCondition | null) => void
}

// The inline condition of countif>5: required for some aggregators, optional for count and sum.
function ConditionInput({ label, aggregator, condition, onChange }: ConditionInputProps) {
  const rule = conditionRule(aggregator)
  if (rule === "none") return null
  return (
    <>
      <Select
        aria-label={`${label} condition operator`}
        className="h-9 w-20"
        onChange={(e) => {
          const op = e.currentTarget.value as MrangeConditionOp | ""
          onChange(op ? { op, value: condition?.value ?? "" } : null)
        }}
        value={condition?.op ?? ""}
      >
        {rule === "optional" && <option value="">—</option>}
        {MRANGE.CONDITION_OPS.map((op) => <option key={op} value={op}>{op}</option>)}
      </Select>
      <Input
        aria-label={`${label} condition value`}
        className="h-9 w-20 font-mono"
        disabled={!condition && rule === "optional"}
        onChange={(e) => onChange({ op: condition?.op ?? ">", value: e.currentTarget.value })}
        placeholder="5"
        value={condition?.value ?? ""}
      />
    </>
  )
}

// A new aggregator keeps the old condition only where it still applies.
const nextCondition = (aggregator: MrangeAggregator, condition: MrangeCondition | null): MrangeCondition | null => {
  const rule = conditionRule(aggregator)
  if (rule === "none") return null
  return condition ?? (rule === "required" ? { op: ">", value: "" } : null)
}

interface MrangeQueryFieldsProps {
  query: MrangeQuery
  errors: MrangeErrors
  cluster: boolean
  onChange: (changes: MrangeQueryChanges) => void
  lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
}

export function MrangeQueryFields({ query, errors, cluster, onChange, lookupNames }: MrangeQueryFieldsProps) {
  const { aggregation, groupBy, advanced } = query
  const [labelNames, setLabelNames] = useState<string[] | null>(null)
  const setAdvanced = (changes: Partial<MrangeQuery["advanced"]>) => onChange({ advanced: { ...advanced, ...changes } })
  // Label names for the Group by suggestions, fetched on first focus.
  const loadLabelNames = () => {
    if (labelNames !== null) return
    setLabelNames([])
    lookupNames({ kind: "labelNames" }).then(setLabelNames, () => setLabelNames([]))
  }
  const datalistId = `mrange-labels-${query.id}`

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field className="w-44" label="Legend">
          <Input
            aria-label="Legend"
            className="h-9 font-mono"
            onChange={(e) => onChange({ legend: e.currentTarget.value })}
            placeholder="{{label}}"
            title="Name this query's series with text and {{label}} placeholders"
            value={query.legend}
          />
        </Field>
        <Field error={errors.aggregationCondition ?? errors.bucket} label="Aggregation">
          <Select
            aria-label="Aggregator"
            className="h-9"
            onChange={(e) => {
              const aggregator = e.currentTarget.value as MrangeAggregator | ""
              onChange({
                aggregation: aggregator
                  ? { aggregator, condition: nextCondition(aggregator, aggregation?.condition ?? null), bucket: aggregation?.bucket ?? "1m" }
                  : null,
              })
            }}
            value={aggregation?.aggregator ?? ""}
          >
            <option value="">None (raw samples)</option>
            {MRANGE.AGGREGATORS.map((a) => <option key={a} value={a}>{a}</option>)}
          </Select>
          {aggregation && (
            <>
              <ConditionInput
                aggregator={aggregation.aggregator}
                condition={aggregation.condition}
                label="Aggregation"
                onChange={(condition) => onChange({ aggregation: { ...aggregation, condition } })}
              />
              <Input
                aria-label="Bucket"
                className="h-9 w-24 font-mono"
                onChange={(e) => onChange({ aggregation: { ...aggregation, bucket: e.currentTarget.value } })}
                placeholder="1m"
                title="Bucket size: a duration such as 30s, 5m, 1h, or milliseconds"
                value={aggregation.bucket}
              />
              <Label className="cursor-pointer font-normal" title="Report empty buckets too (EMPTY)">
                <Switch checked={query.empty} onCheckedChange={(empty) => onChange({ empty })} />
                Fill missing
              </Label>
            </>
          )}
        </Field>
        <Field error={errors.groupByLabel ?? errors.reducerCondition} label="Group by">
          <Input
            aria-label="Group by label"
            className="h-9 w-36 font-mono"
            list={datalistId}
            onChange={(e) => {
              const label = e.currentTarget.value
              // An empty label turns grouping off.
              onChange({ groupBy: label ? { label, reducer: groupBy?.reducer ?? "sum", condition: groupBy?.condition ?? null } : null })
            }}
            onFocus={loadLabelNames}
            placeholder="label"
            value={groupBy?.label ?? ""}
          />
          <datalist id={datalistId}>{labelNames?.map((name) => <option key={name} value={name} />)}</datalist>
          {groupBy && (
            <>
              <Select
                aria-label="Reducer"
                className="h-9"
                onChange={(e) => {
                  const reducer = e.currentTarget.value as MrangeAggregator
                  onChange({ groupBy: { ...groupBy, reducer, condition: nextCondition(reducer, groupBy.condition) } })
                }}
                value={groupBy.reducer}
              >
                {MRANGE_REDUCERS.map((r) => <option key={r} value={r}>{r}</option>)}
              </Select>
              <ConditionInput
                aggregator={groupBy.reducer}
                condition={groupBy.condition}
                label="Reducer"
                onChange={(condition) => onChange({ groupBy: { ...groupBy, condition } })}
              />
            </>
          )}
        </Field>
      </div>

      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="transition-transform group-open:rotate-90" size={14} />
          Advanced
        </summary>
        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-3">
          <Field error={errors.filterByValue} label="Filter by value">
            <Input
              aria-label="Minimum value"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ filterByValue: valueRange(e.currentTarget.value, advanced.filterByValue?.max ?? "") })}
              placeholder="min"
              value={advanced.filterByValue?.min ?? ""}
            />
            <Input
              aria-label="Maximum value"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ filterByValue: valueRange(advanced.filterByValue?.min ?? "", e.currentTarget.value) })}
              placeholder="max"
              value={advanced.filterByValue?.max ?? ""}
            />
          </Field>
          <Field error={errors.filterByTs} label="Filter by timestamps">
            <Input
              aria-label="Filter by timestamps"
              className="h-9 w-56 font-mono"
              onChange={(e) => setAdvanced({ filterByTs: e.currentTarget.value })}
              placeholder="ms, comma-separated"
              value={advanced.filterByTs}
            />
          </Field>
          <Field error={errors.count} label="Count">
            <Input
              aria-label="Count"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ count: e.currentTarget.value })}
              placeholder="all"
              title="Most samples per series"
              value={advanced.count}
            />
          </Field>
          <Field error={errors.align} label="Align">
            <Input
              aria-label="Align"
              className="h-9 w-28 font-mono"
              disabled={!aggregation}
              onChange={(e) => setAdvanced({ align: e.currentTarget.value })}
              placeholder="start, end, ms"
              value={advanced.align}
            />
          </Field>
          <Field label="Bucket timestamp">
            <Select
              aria-label="Bucket timestamp"
              className="h-9"
              disabled={!aggregation}
              onChange={(e) => setAdvanced({ bucketTimestamp: e.currentTarget.value as MrangeQuery["advanced"]["bucketTimestamp"] })}
              value={advanced.bucketTimestamp}
            >
              <option value="">Default (start)</option>
              {MRANGE.BUCKET_TIMESTAMPS.map((bt) => <option key={bt} value={bt}>{bt}</option>)}
            </Select>
          </Field>
          <Field label="Options">
            <Label className="cursor-pointer font-normal" title="Report the latest, possibly partial, compacted bucket (LATEST)">
              <Switch checked={advanced.latest} onCheckedChange={(latest) => setAdvanced({ latest })} />
              Latest
            </Label>
            <Label
              className="cursor-pointer font-normal"
              title={groupBy ? "Not available with Group by" : "Leave out series without samples (EXCLUDEEMPTY)"}
            >
              <Switch
                checked={advanced.excludeEmpty && !groupBy}
                disabled={!!groupBy}
                onCheckedChange={(excludeEmpty) => setAdvanced({ excludeEmpty })}
              />
              Exclude empty
            </Label>
          </Field>
          {cluster && (
            <Field label="Hashtags">
              <Input
                aria-label="Hashtags"
                className="h-9 w-40 font-mono"
                onChange={(e) => setAdvanced({ hashtag: e.currentTarget.value })}
                placeholder="tag-a,tag-b"
                title="Query only the nodes that own these hash tags"
                value={advanced.hashtag}
              />
            </Field>
          )}
        </div>
      </details>
    </div>
  )
}

// Both bounds empty turns the filter off.
const valueRange = (min: string, max: string) => (min.trim() || max.trim() ? { min, max } : null)
```


`apps/frontend/src/components/mrange-view/mrange-series-table.tsx`:

```tsx
import { formatSampleValue } from "../key-browser/key-details/timeseries/format"
import type { MrangeSeries } from "@common/src/timeseries-mrange"

// The latest value that is a number.
const lastValue = (s: MrangeSeries): number | null => {
  for (let i = s.samples.length - 1; i >= 0; i--) {
    const v = s.samples[i][1]
    if (v !== null) return v
  }
  return null
}

const formatLabels = (labels: Record<string, string>) =>
  Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(", ")

interface MrangeSeriesTableProps {
  // The query's letter; series keys on the chart are "<ref>:<index>".
  queryRef: string
  series: MrangeSeries[]
  onIsolate: (key: string) => void
}

export function MrangeSeriesTable({ queryRef, series, onIsolate }: MrangeSeriesTableProps) {
  const headerClass = "sticky top-0 bg-background px-2 py-1 text-left font-semibold whitespace-nowrap"
  return (
    <div className="max-h-64 overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            <th className={headerClass}>Series</th>
            <th className={headerClass}>Labels</th>
            <th className={`${headerClass} text-right`}>Samples</th>
            <th className={`${headerClass} text-right`}>Last value</th>
          </tr>
        </thead>
        <tbody>
          {series.map((s, idx) => {
            const last = lastValue(s)
            return (
              <tr
                className="cursor-pointer hover:bg-muted"
                key={`${s.name}-${idx}`}
                onClick={() => onIsolate(`${queryRef}:${idx}`)}
                title="Click to show only this series on the chart"
              >
                <td className="px-2 py-1 font-mono whitespace-nowrap">{s.name}</td>
                <td className="px-2 py-1 font-mono">
                  <span className="block max-w-xl truncate" title={formatLabels(s.labels)}>{formatLabels(s.labels)}</span>
                </td>
                <td className="px-2 py-1 text-right tabular-nums">{s.samples.length.toLocaleString()}</td>
                <td className="px-2 py-1 text-right font-mono tabular-nums">{last === null ? "—" : formatSampleValue(last)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
```


- [ ] **Step 4: Add the query row**

`apps/frontend/src/components/mrange-view/mrange-query-row.tsx`:

```tsx
import { useState } from "react"
import { ChevronDown, ChevronRight, Copy, Ellipsis, Eye, EyeOff, LoaderCircle, Play, Trash2 } from "lucide-react"
import { validateMrangeCommand, type MrangeRange } from "@common/src/timeseries-mrange"
import { Button } from "../ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu"
import { SeriesFilterInput } from "../series-filter/series-filter-input"
import { MrangeQueryFields } from "./mrange-query-fields"
import { MrangeSeriesTable } from "./mrange-series-table"
import { countSeries, describeQuery, toMrangeCommand } from "./mrange-chart-data"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import { commandKey, type MrangeQuery, type MrangeQueryChanges, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"
import { cn } from "@/lib/utils"

interface MrangeQueryRowProps {
  query: MrangeQuery
  run: MrangeRun | undefined
  range: MrangeRange
  cluster: boolean
  onChange: (changes: MrangeQueryChanges) => void
  onRun: () => void
  onDuplicate: () => void
  onRemove: () => void
  onIsolate: (key: string) => void
  lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
}

function RunStatus({ query, run }: { query: MrangeQuery; run: MrangeRun | undefined }) {
  if (!run) return <span className="text-muted-foreground">Not run yet</span>
  if (run.status === "pending") {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <LoaderCircle className="animate-spin" size={12} /> Running…
      </span>
    )
  }
  if (run.status === "failed") return <span className="break-all text-destructive">{run.error}</span>
  const stale = commandKey(query) !== run.commandKey
  return (
    <span className="text-muted-foreground">
      {countSeries(run)} · {run.elapsedMs} ms
      {run.series.length < run.totalSeries && " · narrow the filter or use Group by to see the rest"}
      {stale && <span className="ml-2 text-amber-600 dark:text-amber-400">Edited since the last run</span>}
    </span>
  )
}

export function MrangeQueryRow({
  query,
  run,
  range,
  cluster,
  onChange,
  onRun,
  onDuplicate,
  onRemove,
  onIsolate,
  lookupNames,
}: MrangeQueryRowProps) {
  const [showSeries, setShowSeries] = useState(false)
  const errors = validateMrangeCommand(toMrangeCommand(query), range)
  const invalid = Object.keys(errors).length > 0
  const firstSelector = query.filter.trim().split("\n")[0] || "no filter"
  const iconButton = "size-8 text-muted-foreground hover:text-primary"

  return (
    <section
      aria-label={`Query ${query.ref}`}
      className={cn("flex flex-col gap-3 rounded-md border border-border p-3", !query.enabled && "opacity-60")}
    >
      <header className="flex items-center gap-2">
        <Button
          aria-label={query.collapsed ? `Expand query ${query.ref}` : `Collapse query ${query.ref}`}
          className={iconButton}
          onClick={() => onChange({ collapsed: !query.collapsed })}
          size="icon"
          variant="ghost"
        >
          {query.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        </Button>
        <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold">{query.ref}</span>
        <Button
          aria-label={query.enabled ? `Hide query ${query.ref}` : `Show query ${query.ref}`}
          aria-pressed={!query.enabled}
          className={iconButton}
          onClick={() => onChange({ enabled: !query.enabled })}
          size="icon"
          title={query.enabled ? "Hide from the chart and skip in Run all" : "Show on the chart"}
          variant="ghost"
        >
          {query.enabled ? <Eye size={16} /> : <EyeOff size={16} />}
        </Button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={query.filter}>
          {firstSelector} · {describeQuery(query)}
        </span>
        <Button aria-label={`Run query ${query.ref}`} disabled={invalid} onClick={onRun} size="sm" title="Run (Mod-Enter in the filter)">
          {run?.status === "pending" ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
          Run
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label={`More actions for query ${query.ref}`} className={iconButton} size="icon" variant="ghost">
              <Ellipsis size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onDuplicate}>
              <Copy size={14} /> Duplicate query
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onRemove} variant="destructive">
              <Trash2 size={14} /> Remove query
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {!query.collapsed && (
        <>
          <div className="flex flex-col gap-1">
            <SeriesFilterInput
              aria-label={`Filter for query ${query.ref}`}
              lookupNames={lookupNames}
              multiline
              onChange={(filter) => onChange({ filter })}
              onSubmit={() => !invalid && onRun()}
              placeholder={"One selector per line, e.g. region=us-east-1 or cpu{host=\"a\"} (Mod-Enter runs)"}
              value={query.filter}
            />
            {errors.filter && query.filter.trim() !== "" && <span className="text-xs text-destructive" role="alert">{errors.filter}</span>}
          </div>
          <MrangeQueryFields cluster={cluster} errors={errors} lookupNames={lookupNames} onChange={onChange} query={query} />
        </>
      )}

      <footer className="flex flex-col gap-2 text-xs">
        <div className="flex items-start gap-3">
          <RunStatus query={query} run={run} />
          {run?.status === "fulfilled" && run.series.length > 0 && (
            <button className="ml-auto shrink-0 text-primary hover:underline" onClick={() => setShowSeries((s) => !s)} type="button">
              {showSeries ? "Hide series" : "Show series"}
            </button>
          )}
        </div>
        {showSeries && run?.status === "fulfilled" && (
          <MrangeSeriesTable onIsolate={onIsolate} queryRef={query.ref} series={run.series} />
        )}
      </footer>
    </section>
  )
}
```


- [ ] **Step 5: Add the chart panel and the page**

`apps/frontend/src/components/mrange-view/mrange-chart-panel.tsx`:

```tsx
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Typography } from "../ui/typography"
import { SeriesChart } from "../timeseries-chart/series-chart"
import { formatSampleTime } from "../key-browser/key-details/timeseries/format"
import type { MrangeChart } from "./mrange-chart-data"
import type { ResolvedRange } from "@common/src/timeseries-mrange"
import type { GraphLegendSettings } from "../timeseries-chart/legend-settings"

interface MrangeChartPanelProps {
  chart: MrangeChart
  // Whether any query has run, so an empty chart can say why it is empty.
  hasRuns: boolean
  window: ResolvedRange | null
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
  onShowAllData: () => void
}

export function MrangeChartPanel({
  chart,
  hasRuns,
  window,
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
  onShowAllData,
}: MrangeChartPanelProps) {
  if (!hasRuns) {
    return <Typography className="py-8 text-center text-muted-foreground" variant="bodySm">Run a query to draw its series here.</Typography>
  }

  if (!chart.series.some((s) => s.points.length > 0)) {
    const between = window?.domain ? ` between ${formatSampleTime(window.domain[0])} and ${formatSampleTime(window.domain[1])}` : ""
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Typography className="text-muted-foreground" variant="bodySm">
          {chart.series.length === 0 ? "No series matched" : `No samples${between}`}.
        </Typography>
        {window?.domain && <Button onClick={onShowAllData} size="sm" variant="outline">Show all data</Button>}
      </div>
    )
  }

  return (
    <>
      {chart.totalSeries > chart.series.length && (
        <Alert>
          <AlertTitle>Showing limited results</AlertTitle>
          <AlertDescription>
            The queries returned {chart.totalSeries.toLocaleString()} series; only the first {chart.series.length} are graphed.
          </AlertDescription>
        </Alert>
      )}
      <SeriesChart
        domain={window?.domain ?? null}
        hidden={hidden}
        legend={legend}
        onChangeLegend={onChangeLegend}
        onHiddenChange={onHiddenChange}
        series={chart.series}
      />
    </>
  )
}
```


`apps/frontend/src/components/mrange-view/MrangeView.tsx`:

```tsx
import { useCallback, useEffect, useMemo, useState } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartSpline, ChartNoAxesCombined, Play, Plus } from "lucide-react"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Button } from "../ui/button"
import { EmptyState } from "../ui/empty-state"
import { Typography } from "../ui/typography"
import { nextHiddenSeries } from "../timeseries-chart/legend-data"
import { useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { MrangeChartPanel } from "./mrange-chart-panel"
import { MrangeQueryRow } from "./mrange-query-row"
import { MrangeRangePicker } from "./mrange-range-picker"
import { buildMrangeChart } from "./mrange-chart-data"
import { useMrangeRun } from "./use-mrange-run"
import type { MrangeRange } from "@common/src/timeseries-mrange"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import { useAppDispatch } from "@/hooks/hooks"
import {
  legendChanged,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryRemoved,
  rangeChanged,
  selectMrangeEntry
} from "@/state/valkey-features/mrange/mrangeSlice"
import { requestPromqlNames } from "@/state/valkey-features/promql/promqlRequests"

export const MrangeView = () => {
  const dispatch = useAppDispatch()
  const { id, clusterId } = useParams()
  const connectionId = id!
  const entry = useSelector(selectMrangeEntry(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const { runQuery, runAll, rerun } = useMrangeRun(connectionId)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  // Completion for the filter editors, answered by TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES.
  const lookupNames = useCallback(
    (lookup: PromqlNameLookup) => requestPromqlNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  const queries = entry?.queries
  const runs = entry?.runs
  const chart = useMemo(() => buildMrangeChart(queries ?? [], runs ?? {}), [queries, runs])

  if (!entry) return null

  const changeRange = (range: MrangeRange) => {
    dispatch(rangeChanged({ connectionId, range }))
    rerun(range)
  }
  const isolate = (key: string) => setHidden(nextHiddenSeries(hidden, key, chart.series.map((s) => s.key), false))

  if (entry.unsupported) {
    return (
      <RouteContainer>
        <AppHeader icon={<ChartNoAxesCombined size={20} />} title="MRANGE" />
        <EmptyState
          description={
            "TS.MRANGE is provided by the valkey-timeseries module. Load the module on this server to query its time series."
          }
          icon={<ChartNoAxesCombined size={48} />}
          title="TimeSeries module not available"
        />
      </RouteContainer>
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description="Query several sets of time series with TS.MRANGE and compare them on one chart"
        icon={<ChartNoAxesCombined size={20} />}
        title="MRANGE"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MrangeRangePicker onChange={changeRange} range={entry.range} />
          <Button disabled={!entry.queries.some((q) => q.enabled)} onClick={runAll} size="sm">
            <Play size={14} />
            Run all
          </Button>
          <Button onClick={() => dispatch(queryAdded({ connectionId }))} size="sm" variant="outline">
            <Plus size={14} />
            Add query
          </Button>
          {entry.lastRunAt && (
            <Typography variant="bodyXs">Last run at {new Date(entry.lastRunAt).toLocaleTimeString()}</Typography>
          )}
        </div>
        <Button asChild size="sm" variant="outline">
          <Link title="Back to the TimeSeries dashboard" to={timeSeriesPath}>
            <ChartSpline size={15} />
            TimeSeries
          </Link>
        </Button>
      </div>
      {/* The chart stays in view; only the query list below it scrolls. */}
      <div className="flex max-h-[60vh] shrink-0 flex-col gap-2 overflow-y-auto">
        <MrangeChartPanel
          chart={chart}
          hasRuns={Object.keys(entry.runs).length > 0}
          hidden={hidden}
          legend={entry.legend}
          onChangeLegend={(changes) => dispatch(legendChanged({ connectionId, changes }))}
          onHiddenChange={setHidden}
          onShowAllData={() => changeRange({ kind: "all" })}
          window={entry.window}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4">
        {entry.queries.length === 0 ? (
          <EmptyState
            description="Each query runs TS.MRANGE and adds its series to the chart."
            icon={<ChartNoAxesCombined size={48} />}
            title="Add a query"
          />
        ) : (
          entry.queries.map((query) => (
            <MrangeQueryRow
              cluster={clusterId !== undefined}
              key={query.id}
              lookupNames={lookupNames}
              onChange={(changes) => dispatch(queryChanged({ connectionId, queryId: query.id, changes }))}
              onDuplicate={() => dispatch(queryDuplicated({ connectionId, queryId: query.id }))}
              onIsolate={isolate}
              onRemove={() => dispatch(queryRemoved({ connectionId, queryId: query.id }))}
              onRun={() => runQuery(query)}
              query={query}
              range={entry.range}
              run={entry.runs[query.id]}
            />
          ))
        )}
      </div>
    </RouteContainer>
  )
}
```


- [ ] **Step 6: Add the route, the path helper, and the dashboard button**

```diff
diff --git a/apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx b/apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx
index 683659bd..0704ce4f 100644
--- a/apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx
+++ b/apps/frontend/src/components/timeseries-dashboard/TimeSeriesDashboard.tsx
@@ -1,7 +1,7 @@
 import { useEffect } from "react"
 import { useSelector } from "react-redux"
 import { Link, useParams } from "react-router"
-import { ChartBarDecreasing, ChartSpline, RefreshCcw, SquareFunction } from "lucide-react"
+import { ChartBarDecreasing, ChartNoAxesCombined, ChartSpline, RefreshCcw, SquareFunction } from "lucide-react"
 import { formatBytes } from "@common/src/bytes-conversion"
 import { PENDING } from "@common/src/constants"
 import { TS_CONFIG, TS_DASHBOARD } from "@common/src/timeseries-dashboard"
@@ -22,7 +22,7 @@ import { TsNodeTable } from "./ts-node-table"
 import { TsConfigTable } from "./ts-config-table"
 import { TsMetrics } from "./ts-metrics"
 import { TsInflight } from "./ts-inflight"
-import { useCardinalityPath, usePromqlPath } from "./use-cardinality-path"
+import { useCardinalityPath, useMrangePath, usePromqlPath } from "./use-cardinality-path"
 import { formatBytesShort, formatCompact, formatCount, formatRate, moduleHeapBytes } from "./ts-dashboard-utils"
 import { useAppDispatch } from "@/hooks/hooks"
 import {
@@ -60,6 +60,7 @@ export const TimeSeriesDashboard = () => {
   const pending = status === PENDING
   const cardinalityPath = useCardinalityPath()
   const promqlPath = usePromqlPath()
+  const mrangePath = useMrangePath()
 
   // Refreshes while the page is open; history survives navigating away and back.
   useEffect(() => {
@@ -184,6 +185,12 @@ export const TimeSeriesDashboard = () => {
               PromQL Query
             </Link>
           </Button>
+          <Button asChild size="sm" variant="outline">
+            <Link title="Query several sets of series with TS.MRANGE and compare them on one chart" to={mrangePath}>
+              <ChartNoAxesCombined size={15} />
+              MRANGE
+            </Link>
+          </Button>
           <Button asChild size="sm" variant="outline">
             <Link title="Find the metric names and labels that create the most series" to={cardinalityPath}>
               <ChartBarDecreasing size={15} />
diff --git a/apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts b/apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts
index c12f46d7..99dffe6c 100644
--- a/apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts
+++ b/apps/frontend/src/components/timeseries-dashboard/use-cardinality-path.ts
@@ -5,7 +5,8 @@ const useConnectionPath = (page: string): string => {
   return clusterId ? `/${clusterId}/${id}/${page}` : `/${id}/${page}`
 }
 
-// The Cardinality Explorer and PromQL Query have no sidebar entries; the TimeSeries page links to them.
+// The Cardinality Explorer, PromQL Query, and MRANGE view have no sidebar entries; the TimeSeries page links to them.
 export const useCardinalityPath = (): string => useConnectionPath("cardinality")
 export const usePromqlPath = (): string => useConnectionPath("promql")
+export const useMrangePath = (): string => useConnectionPath("mrange")
 export const useTimeSeriesPath = (): string => useConnectionPath("timeseries")
diff --git a/apps/frontend/src/main.tsx b/apps/frontend/src/main.tsx
index 7da8fe68..36b4fb7f 100644
--- a/apps/frontend/src/main.tsx
+++ b/apps/frontend/src/main.tsx
@@ -30,6 +30,14 @@ const promqlQuery = (
   </Suspense>
 )
 
+// The MRANGE view uses the same editor and charting, so it also loads on first visit.
+const MrangeView = lazy(() => import("@/components/mrange-view/MrangeView.tsx").then((m) => ({ default: m.MrangeView })))
+const mrangeView = (
+  <Suspense fallback={<LoadingState message="Loading MRANGE view..." />}>
+    <MrangeView />
+  </Suspense>
+)
+
 // eslint-disable-next-line react-refresh/only-export-components
 const AppWithHistory = () => {
   const location = useLocation()
@@ -63,6 +71,7 @@ const AppWithHistory = () => {
           <Route element={<TimeSeriesDashboard />} path="/:clusterId/:id/timeseries" />
           <Route element={<CardinalityExplorer />} path="/:clusterId/:id/cardinality" />
           <Route element={promqlQuery} path="/:clusterId/:id/promql" />
+          <Route element={mrangeView} path="/:clusterId/:id/mrange" />
           <Route element={<Settings />} path="/:clusterId/:id/settings" />
           <Route element={<LearnMore />} path="/:clusterId/:id/learnmore" />
         </Route>
@@ -77,6 +86,7 @@ const AppWithHistory = () => {
           <Route element={<TimeSeriesDashboard />} path="/:id/timeseries" />
           <Route element={<CardinalityExplorer />} path="/:id/cardinality" />
           <Route element={promqlQuery} path="/:id/promql" />
+          <Route element={mrangeView} path="/:id/mrange" />
           <Route element={<Settings />} path="/:id/settings" />
           <Route element={<LearnMore />} path="/:id/learnmore" />
         </Route>
```


- [ ] **Step 7: Run the tests, typecheck, and lint**

Run: `npm --workspace apps/frontend exec vitest run src/components/mrange-view`
Expected: PASS, 16 tests (chart data 7, query row 6, view 3).

Run: `npx tsc -p apps/frontend/tsconfig.app.json --noEmit 2>&1 | grep -E "mrange|main.tsx|TimeSeriesDashboard|use-cardinality-path"`
Expected: no output.

Run: `npx eslint apps/frontend/src/components/mrange-view apps/frontend/src/components/timeseries-dashboard apps/frontend/src/main.tsx`
Expected: no output.

- [ ] **Step 8: Commit**

```bash
git add apps/frontend/src/components/mrange-view apps/frontend/src/components/timeseries-dashboard apps/frontend/src/main.tsx
git commit -s -m "feat: add the MRANGE view, opened from the TimeSeries dashboard"
```

---

### Task 8: Documentation

**Files:**
- Create: `docs-site/src/content/docs/features/mrange.md`
- Modify: `docs-site/astro.config.mjs`, `docs-site/src/content/docs/features/timeseries.md`, `README.md`

- [ ] **Step 1: Add the feature page**

`docs-site/src/content/docs/features/mrange.md`:

```markdown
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

Queries are listed below the chart and named A, B, C, and so on. Add one with **Add query**; duplicate or remove one from its **⋯** menu. The eye button hides a query from the chart and skips it in **Run all**.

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
```

- [ ] **Step 2: Add the sidebar entry**

In `docs-site/astro.config.mjs`, after `{ label: 'PromQL Query', slug: 'features/promql-query' },`, add a line with the same tab indentation:

```js
						{ label: 'MRANGE', slug: 'features/mrange' },
```

- [ ] **Step 3: Mention the button on the TimeSeries page**

In `docs-site/src/content/docs/features/timeseries.md`, change the end of the first paragraph:

```diff
-open the [Cardinality Explorer](/features/cardinality-explorer/) with the button at the top of the page; to run PromQL expressions against the series, open [PromQL Query](/features/promql-query/).
+open the [Cardinality Explorer](/features/cardinality-explorer/) with the button at the top of the page; to run PromQL expressions against the series, open [PromQL Query](/features/promql-query/); to compare several sets of series on one chart, open [MRANGE](/features/mrange/).
```

- [ ] **Step 4: Add the README feature line**

In `README.md`, after the **PromQL Query** bullet, add:

```markdown
- **[MRANGE](https://valkey-admin.valkey.io/features/mrange/)** — Run several `TS.MRANGE` queries over one time range and compare their series on one chart, with aggregation, grouping, and per-query legends (requires the valkey-timeseries module).
```

- [ ] **Step 5: Commit**

```bash
git add docs-site README.md
git commit -s -m "docs: document the MRANGE view"
```

---

### Task 9: Final verification

- [ ] **Step 1: Full suites, lint, and build**

```bash
npm run build:common
npm --workspace common test
npm --workspace apps/server test
npm --workspace apps/frontend test
npx eslint .
npm run build:frontend
```

Expected:
- common 205 tests pass;
- server 317 pass;
- frontend 508 pass (re-run once if the known `promql-tree` flake fails);
- eslint prints nothing;
- the build succeeds.

- [ ] **Step 2: Live check**

The running dev server may predate this branch: `apps/server` runs `tsx` without watch mode. Start a fresh server and Vite on spare ports, connect to a Valkey with valkey-timeseries loaded (TLS off for a local server), then check each item below.

1. **TimeSeries → MRANGE** opens the view with query A.
2. A two-line filter (e.g. `__name__=go_goroutines` and `job=…`) **Run**s and reports "N series · M ms".
3. With "Last hour" on old data, the chart says "No samples between …". **Show all data** switches the range and draws the lines.
4. The chart area keeps a 360px figure. Check that `document.querySelector('figure').getBoundingClientRect().height` is 360.
5. Add query B with `avg 1h`, grouped by `job` with `sum`. **Run all** draws both queries. Each line is a single SVG path (`.recharts-line-curve` `d` has one `M`), and the legend shows two query groups.
6. Query C with `instance=10.1.2.3` shows the server's parse error in its footer, and A and B stay drawn. Mod-Enter in its filter runs it.
7. Hovering the MRANGE chart draws one dot per series. Each `.recharts-reference-dot circle` sits on a vertex of its series' path, its values match the tooltip, and the dots disappear when the mouse leaves.
8. On **PromQL Query**, run a range query. Lines, stacked mode, legend isolate and toggle, the tooltip, and the hover dots all still work.

- [ ] **Step 3: Note any differences** from the expected behaviour in the ledger, and fix them before finishing.
