---
title: Series Selectors
description: The FILTER syntax valkey-timeseries accepts, and how the selector editor helps write it.
---

Commands such as `TS.MRANGE`, `TS.QUERYINDEX` and `TS.LABELSTATS` pick series with a `FILTER` list of series selectors. Valkey Admin's selector editor (used by the [Cardinality Explorer](/features/cardinality-explorer/), the [MRANGE view](/features/mrange/), and the key picker of the [Range](/features/range/#pick-a-key-by-labels) and [ANOMALIES](/features/anomalies/) views, which runs `TS.MGET`) understands the same syntax as the valkey-timeseries parser.

## Forms

| Form | Example |
| --- | --- |
| Label matcher (RedisTimeSeries style) | `region=us-east-1`, `region!=(us-east-1,us-west-2)` |
| Metric name | `temperature`, `"my.metric"` |
| Metric name with label matchers | `temperature{city="NYC", sensor!="outdoor"}` |
| Label matchers only | `{city=~"NY.*", sensor_type="temp"}` |

Inside braces, a bare name is shorthand for the metric name: `{"my.metric", env="prod"}`.

## Operators

| Operator | Meaning |
| --- | --- |
| `=` | Equals (or any of a list) |
| `!=` | Not equal (to any of a list) |
| `=~` | Matches a regular expression (quoted) |
| `!~` | Does not match a regular expression (quoted) |

## Values

- Quote with `"…"`, `'…'` or `` `…` ``. Double and single quotes take backslash escapes, and backticks are raw.
- Only standard escapes are allowed (`\n`, `\t`, `\\`, `\"`, `\'`, `\xHH`, `\uHHHH`, …), so `"\d+"` or `"web\.example"` is an error. Write `"\\d+"`, or use a raw string: `` `\d+` ``.
- Unquoted values must be a single word (`[_a-zA-Z][_a-zA-Z0-9:.-]*`) or a number. Quote anything else, such as `"10.0.0.1"`, `"5m"` or `"1.2.3"`.
- Lists match any member: `env=(prod,staging)`, `{env=("prod","staging")}`.
- In the label-matcher form, leaving the value off at the end tests presence: `region=` matches series without `region`, and `region!=` matches series that have it.

## Combining

- Commas inside braces **AND** matchers: `{env="prod", region="us"}`.
- `or` (any letter case) **ORs** alternatives within one selector: `{status="500" or status="503"}`, `cpu{} or mem{}`.
- Separate `FILTER` arguments are **ANDed**, as in RedisTimeSeries. In editors that accept several selectors, each line is one argument.
- The redis-cli habit of writing `type=temperature room=study` on one line is flagged. Put each filter on its own line, or AND them in one selector with braces: `{type="temperature", room="study"}`.

## Rules the server enforces

- At least one selector must include a matcher that selects a non-empty value, such as `env="prod"` or a metric name. Filters made only of `!=`, `!~`, or matchers that also match an empty value (`=~".*"`, `=""`) are rejected.
- A bare metric name followed by `or` needs braces: `cpu{} or mem{}`.
- Each brace group may name the metric only once.

## Editor

- **Completion** offers metric names, label names (for the metric being filtered) and label values, fetched from the server. It opens as you type after `{`, `,`, an operator or `(`. Press Ctrl-Space to open it anywhere.
- **Long lists:** the server sends at most 1,000 names for one list. When it has more, each keystroke asks it for the names that match what you have typed (its `SEARCH` option, ignoring case, best matches first), so a name past the first 1,000 is still offered once you start typing it. Text in a regex value is searched only while it has no regex characters, and a value with an escape is not searched.
- **Inline errors** underline what the server would reject, with a fix in the tooltip. Regex checks are a best effort, since the server uses Rust's regex dialect.
- **Enter** runs the query (it picks the highlighted completion when the list is open), and **Shift+Enter** inserts a line break, which counts as a space.
- **Metrics explorer:** the book icon at the right of the editor builds a selector by picking a metric and then label values, with series counts from `TS.LABELSTATS`. See the [MRANGE](/features/mrange/#metrics-explorer), [Cardinality Explorer](/features/cardinality-explorer/#metrics-explorer), and [PromQL](/features/promql-query/#metrics-explorer) pages.
