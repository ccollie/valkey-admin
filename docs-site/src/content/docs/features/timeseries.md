---
title: TimeSeries
description: Series count, module memory, ingestion, and query load for the valkey-timeseries module
---

The TimeSeries page is a dashboard for the valkey-timeseries module as a whole: how many series it holds, how much memory it uses outside your keys, how fast data is arriving, and whether the PromQL query pool is keeping up. To see which metrics and labels create the series, open the [Cardinality Explorer](/features/cardinality-explorer/) with the button at the top of the page; to run PromQL expressions against the series, open [PromQL Query](/features/promql-query/).

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Figures come from the module's `INFO ts_memory` and `INFO ts_promql` sections, plus the `ts.*` entries of `INFO commandstats`.
- In a cluster, every primary is queried and the figures are summed. A **Primaries** table shows each node's share.
- The **Configuration** section uses `CONFIG GET ts.*`. If `CONFIG` is disabled or not permitted, the rest of the page still works.
- **String interning** analysis uses `TS._DEBUG STRINGPOOLSTATS`, which is in the `admin` ACL category and is disabled until `ts.debug-mode` is enabled. See [String interning](#string-interning).

If the module is not loaded, the page explains that instead of showing an error.

## Refreshing

The page refreshes every 10 seconds while it is open, and the refresh button reads immediately. Rates (calls per second, rejections per second) are computed between consecutive refreshes, so they appear from the second refresh onwards. A rate is left blank for an interval in which a counter went backwards (a node restarted or `CONFIG RESETSTAT` ran) or the set of primaries changed.

The trend charts keep the last 60 refreshes (10 minutes), including after you navigate away and back. If a refresh fails, the last figures stay on screen with the error above them.

## Overview

| Figure | What it shows |
| --- | --- |
| Series | Series in the label index |
| Label terms | Distinct label names and label=value pairs in the index |
| Module heap | Label index plus string pool: memory the module holds outside any key |
| Interned strings | Distinct label strings, each stored once and shared |
| Ingest calls | `TS.ADD`, `TS.MADD`, `TS.INCRBY`, `TS.DECRBY`, and `TS.ADDBULK` calls per second. This counts calls, not samples: one `TS.MADD` can carry many samples. |
| PromQL queued | `TS.QUERY` / `TS.QUERYRANGE` queries waiting for a worker |

Trend charts show series, module heap, ingest calls per second, and read calls per second over the retained history.

## Module Memory

`MEMORY USAGE` on a key and `TS.INFO`'s `memoryUsage` cover a single series: its chunks, its share of the string pool, and its own structure. The label index is not attached to any key, so neither can show it, and on a high-cardinality keyspace it is often the larger part of what the module holds. This table breaks it down:

| Component | What it holds |
| --- | --- |
| Postings | Compressed bitmaps listing the series that carry each label term |
| Term dictionary | One key per label name and per label=value pair |
| Series ID → key | The map from internal series IDs back to key names |
| Index bookkeeping | The every-series posting list and tombstones for deleted series |
| String pool | Interned label names and values |

The term dictionary and series ID map exclude their internal node overhead, so the totals are a lower bound. Every row except the string pool is *in addition to* your keys' `MEMORY USAGE`. Each series' `MEMORY USAGE` already includes its share of the string pool, so adding the pool to summed key memory counts it twice.

**Unique terms per series** close to 1 means nearly every series adds a new label value, usually an unbounded label such as an ID or path.

## PromQL Query Pool

- **Running** compared with `ts.ts-promql-max-concurrent-queries`.
- **Queued** compared with `ts.ts-promql-max-queued-queries`.
- **Rejected**: queries refused because the queue was full, per second and since startup.

In a cluster, the limits shown are the per-node configuration multiplied by the number of primaries. A growing queue with rejections climbing means the pool is overrun: the queries are too slow, or there are too few workers for the load.

## Commands

Every `ts.*` command from `INFO commandstats`, with calls per second, average latency, and failures per second for the last interval, plus total calls. Filter by ingest, read, or other write commands. For a command not called during the last interval, latency shows the lifetime average.

## String Interning

Label names and values are interned: each distinct string is stored once and shared by every series that uses it. Analysis walks the whole pool on every primary, so it runs only when you select **Analyze**.

`TS._DEBUG` is disabled by default. Enable it on every primary first, for example from [Send Command](/features/send-command/):

```
CONFIG SET ts.debug-mode yes
```

The results show:

- **Storage saved**: the share of total label string storage that interning avoids, counting each reference's slot. (The module also reports a pool-only figure, shown in the tooltip, which leaves slots out and always reads close to 100%.)
- **Bytes saved**, **Total string storage**, and **Label occurrences** (references across all series).
- **Distribution** of strings by reference count or by size, grouped into ranges.
- **Top strings**, either the most referenced or the largest. **Top** sets how many are listed.

When most strings have a single reference, they are label values unique to one series, which interning cannot share. The Cardinality Explorer shows which labels carry them.

In a cluster, pick a primary to view its pool; each node interns only its own series.

## Configuration

The module's `ts.*` configuration from one node, grouped into general series defaults, PromQL, cluster fan-out, and index settings. The section is collapsed by default. Change values with `CONFIG SET` from Send Command.
