---
title: TimeSeries
description: Series in the connection's database, plus module memory, ingestion, and query load for the valkey-timeseries module
---

The TimeSeries page is a dashboard for the valkey-timeseries module: how many series the connection's database holds, and, for the module as a whole, how much memory it uses outside your keys, how fast data is arriving, and whether the PromQL query pool is keeping up. To see which metrics and labels create the series, open the [Cardinality Explorer](/features/cardinality-explorer/) with the button at the top of the page; to chart particular keys, open [Range](/features/range/); to find anomalies in one key, open [Anomalies](/features/anomalies/); to compare several sets of series on one chart, open [MRANGE](/features/mrange/); to run PromQL expressions against the series, open [PromQL](/features/promql-query/).

## Requirements

- The [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) module must be loaded. Figures come from the module's `INFO ts_index`, `INFO ts_string_interning`, and `INFO ts_promql` sections, plus the `ts.*` entries of `INFO commandstats`.
- The figures for the connection's database come from the `ts_index_db<N>` lines of `INFO ts_index`, which a recent valkey-timeseries writes. An older module shows them as `—`, with a note to upgrade; the rest of the page works as before.
- In a cluster, every primary is queried and the figures are summed. A **Primaries** table shows each node's share of the database's series, with its index size, string pool, and PromQL load for every database.
- The **Configuration** section uses `CONFIG GET ts.*`. If `CONFIG` is disabled or not permitted, the rest of the page still works.
- **Module metrics**, **In-flight fan-outs**, **String interning**, and the descriptions in **Configuration** use `TS._DEBUG`, which is in the `admin` ACL category and is disabled until `ts.debug-mode` is enabled. See [Enabling TS._DEBUG](#enabling-ts_debug). Without it, those sections explain what is missing and the rest of the page works as before. **Module metrics** still lists most metrics, read from `INFO` instead (see [Without TS._DEBUG](#without-ts_debug)).

If the module is not loaded, the page explains that instead of showing an error.

## Refreshing

The page refreshes every 10 seconds while it is open, and the refresh button reads immediately. Rates (calls per second, rejections per second) are computed between consecutive refreshes, so they appear from the second refresh onwards. In a cluster each primary's rate is computed on its own and the rates are added up. When a node's counters went backwards (it restarted, or `CONFIG RESETSTAT` ran on it), that node's counts start again from zero for the interval and the other nodes are unaffected. A rate is left blank only for an interval in which the set of primaries changed, such as after a failover.

The trend charts keep the last 60 refreshes (10 minutes), including after you navigate away and back. If a refresh fails, the last figures stay on screen with the error above them.

## Enabling TS._DEBUG

`TS._DEBUG` is disabled by default. Enable it on every node (replicas included, since cluster-wide metrics fan out to them), for example from [Send Command](/features/send-command/):

```
CONFIG SET ts.debug-mode yes
```

or at startup with the module load argument `debug-mode yes`. When `CONFIG GET` reports `ts.debug-mode` as `no`, the dashboard skips its `TS._DEBUG` reads instead of sending commands the module would refuse.

## Overview

A connection is bound to one database. The series figures describe that database; everything else on the page covers every database on the server, because the module keeps one heap, one string pool, one PromQL pool, and one set of command counters for all of them. Labels that cover every database say so ("all databases", "all dbs").

| Figure | What it shows |
| --- | --- |
| Series in db N | Series in the connection's database, as `TS.CARD` counts them. In a cluster, summed over the primaries, which is exact: each series lives on one shard. |
| Label=value pairs in db N | label=value pairs in the database's label index. In a cluster each shard keeps its own dictionary, so a pair stored on several shards counts once on each; the figure is shown as an upper bound (`≤`). See [Distinct label counts in a cluster](#distinct-label-counts-in-a-cluster). |
| Module heap, all databases | Label index, string pool, and PromQL query cache: memory the module holds outside any key |

A database that holds no series shows `0`. The figures need no `TS._DEBUG` and no read permission on keys: `INFO` reads them in constant time. Only **Count distinct** (below) needs more.

Trend charts show the database's series, and for all databases the module heap, ingest calls per second, and read calls per second, over the retained history. The history belongs to the connection, so connections to different databases of one server each keep their own. The ingest chart counts `TS.ADD`, `TS.MADD`, `TS.INCRBY`, `TS.DECRBY`, and `TS.ADDBULK` calls, not samples: one `TS.MADD` can carry many samples.

### Distinct label counts in a cluster

In a cluster, **Count distinct** under the label pairs runs `TS.LABELSTATS TOTALS` on the database. The module merges every shard's labels before counting, so a pair stored on several shards counts once. The card then shows the number of distinct label=value pairs, with the number of distinct label names, the time of the count, and the live upper bound beside it. The count does not refresh with the page; **Recount** runs it again. Switching to another connection clears it.

Each shard sends its label names and a small fixed-size sketch of its label=value pairs (about 1.3 KiB) rather than every pair. The label names are exact. The pair count is exact when no pair could be on more than one shard; otherwise it is an estimate, shown with `≈` ("estimated at"), typically within 1% and never below the largest shard's count or above the upper bound. For an exact count across the cluster, open the [Cardinality Explorer](/features/cardinality-explorer/), whose full `TS.LABELSTATS` report merges every pair.

Every shard still reads its whole label index to build the sketch, so the count runs only when you ask. It needs read permission on every key; without it, the module reports only the series count, and the card says counting needs that permission and keeps the upper bound. A standalone server's count is already exact, so the button is not shown there.

## Module Memory

`MEMORY USAGE` on a key and `TS.INFO`'s `memoryUsage` cover a single series: its chunks, its share of the string pool, and its own structure. The label index is not attached to any key, so neither can show it, and on a high-cardinality keyspace it is often the larger part of what the module holds. This table breaks it down for every database together:

| Component | What it holds |
| --- | --- |
| Postings | Compressed bitmaps listing the series that carry each label term |
| Term dictionary | One key per label name and per label=value pair |
| Series ID → key | The map from internal series IDs back to key names |
| Index bookkeeping | The every-series posting list and tombstones for deleted series |
| String pool | Interned label names and values |
| PromQL query cache | Parsed `TS.QUERY` / `TS.QUERYRANGE` expressions kept for reuse (only on a build with PromQL) |

The index figures are estimates. The term dictionary and series ID map exclude their internal node overhead, which reads low; the postings are estimated from each bitmap's shape. Every row except the string pool is *in addition to* your keys' `MEMORY USAGE`. Each series' `MEMORY USAGE` already includes its share of the string pool, so adding the pool to summed key memory counts it twice.

A recent valkey-timeseries measures the index in the background every 30 seconds, so reading it costs the server nothing on each refresh; **Index measured … ago** says how old the figures are (in a cluster, the oldest primary's). Older modules measure on every `INFO ts_index`, walking every database's index while the node runs no other command, and show no time.

Below the table:

- **Database N index**: the connection's database's part of the index rows, and its share of the index, from the same background measurement (the `bytes` on its `ts_index_db<N>` line). In a cluster, summed over the primaries, which is exact: each shard measures its own index. It reads **not measured yet** for a database that holds series but has not been measured since it was created, flushed, or swapped; the next measurement fills it in. The string pool and query cache serve every database and are not split.
- **Bitmap allocator heap**: CRoaring's whole heap, counted by its allocator. It is exact and process-wide, and includes bitmaps that running queries hold, so compare it with **Postings** to check that estimate.
- **Heap per series**: the module heap divided by the series in every database.
- **Unique terms per series** (standalone only): close to 1 means nearly every series adds a new label value, usually an unbounded label such as an ID or path. In a cluster a term stored on several shards counts once on each, so the ratio is not shown.
- **Databases indexed**: databases holding at least one series. In a cluster, the databases that hold series on any primary.

## PromQL Query Pool

- **Running** compared with `ts.ts-promql-max-concurrent-queries`.
- **Queued** compared with `ts.ts-promql-max-queued-queries`.
- **Rejected**: queries refused because the queue was full, per second and since startup.
- **Samples in flight** compared with `ts.ts-promql-max-samples-in-flight`: what running queries, and the shard reads served for them, have charged against the limit. These are running totals, not samples held in memory now. With the limit at `0` (unlimited) there is no meter.
- **Cancelled by disconnect**: queries abandoned, queued or running, because their client disconnected, per second and since startup.
- **Finished**: queries that succeeded and failed since startup. Below it, the failure reasons that occurred, most frequent first: timed out, overloaded (a node refused PromQL work for memory or samples in flight), invalid (did not parse, or refused before evaluation), and over the samples, series, or reply limit. A failure without one of these reasons counts only in the failed total.

**Query Cache** shows the cache of parsed expressions: entries compared with `ts.ts-promql-query-cache-max-entries`, the hit ratio and number of lookups since startup, evictions that kept the cache within its limits, and its estimated memory. When `ts.ts-promql-query-cache-max-entries` is `0`, the cache is disabled and the section says so.

A build of the module without PromQL leaves `INFO ts_promql` empty. The section then says the build has no query pool.

Each node runs its own pool against its own limits, so in a cluster the meters show the busiest primary ("busiest primary") against one node's limit, read from one node's `CONFIG GET`. Rejections, cancellations, outcomes, and the cache's hits and memory are summed over the primaries. The pool serves every database. A growing queue with rejections climbing means the pool is overrun: the queries are too slow, or there are too few workers for the load.

## Commands

Every `ts.*` command from `INFO commandstats`, with calls per second, average latency, and failures per second for the last interval, plus total calls. Filter by ingest, read, or other write commands. For a command not called during the last interval, latency shows the lifetime average.

The counts cover every database and every client, including this app: the Cardinality Explorer, PromQL, Range, and MRANGE pages send `TS.LABELSTATS`, `TS.QUERYRANGE`, `TS.RANGE`, and `TS.MRANGE`, which add to the read calls while you use them.

## Module Metrics

Events inside commands and background work that `INFO commandstats` cannot see, from `TS._DEBUG METRICS VERBOSE`. Metrics are grouped by the module's sections. Some sections are shown under a display name; the table gives the module's name for each in parentheses:

| Section | What it covers |
| --- | --- |
| `asm` | Cluster only: work around atomic slot migration (Valkey 9.0+), indexing imported keys and cleaning up after exported slots |
| Blocked Reads (`blocked_read`) | Blocking reads (`TS.READ ... BLOCK`): reads blocked, served at once, refused, timed out, or released by a deletion |
| Chunks (`chunk`) | Stored chunks that could not be read back, a sign of corrupted data |
| Cluster Map (`clustermap`) | Cluster only: rebuilds of the cluster map that fan-outs choose their targets from, and its age and refresh interval |
| Compaction (`compaction`) | Compaction rule applications that failed (the destination may be missing a bucket), rule state rebuilt from the source, and `ts-compaction-policy` destinations skipped in a cluster because they would hash to another slot. |
| Queued Commands (`exec`) | Jobs queued, running, and rejected on the worker lanes: analysis, fan-out (cluster only), and `TS.MRANGE` (standalone only) |
| Cluster Fan-out (`fanout`) | Cluster only: fan-out operations as coordinator, requests served as a peer, errors by kind, timeouts, and bytes sent |
| PromQL Queries (`promql`) | How `TS.QUERY` and `TS.QUERYRANGE` queries ended, and how long they waited, parsed, and evaluated |
| Index Reconciliation (`index_reconciliation`) | The pass that checks a preloaded label index against the keys after an RDB load |
| Replication & Persistence Metrics (`rdb`) | Saves and loads of the label index carried in the RDB, and their failures |
| String Interning (`string_interning`) | Size and string count of the label string pool |
| Background Tasks (`task`) | Background maintenance (retention trimming, tombstone cleanup, index optimization): runs started, completed, and skipped, run times, and work done |

Each row shows the metric's OpenMetrics name (hover the help icon for its description) and its value, which depends on its kind:

- **Counters** show their total since startup or the last `TS._DEBUG METRICS RESET`, then their rate over the last refresh interval (`1,200 · 2.5/s`; byte counters in bytes per second). The rate appears from the second refresh on, and is left out for an interval in which the counter went backwards or the nodes changed.
- **Gauges** show their current value. In a cluster, a gauge shows `all N nodes` and the value when every node reports the same, or else the highest value and its node (`highest, 10.0.0.2:6379`; for a timestamp, `latest`). The highest is the busiest queue, the stalest cluster map, or the most recent run. **Show N nodes** lists every node's value, with replicas marked `(replica)`. A timestamp, such as when a task last completed, shows how long ago it was, or `never`.
- **Histograms** show the average, p50, and p99 for the last interval (or since startup or the last `TS._DEBUG METRICS RESET` when the interval had none), followed by their observation count in parentheses, abbreviated (`11.8K`). Percentiles are bucket bounds, so they are accurate to within a factor of two.

Each section is a collapsible group, closed by default, whose header shows how many metrics it lists. Open a group to see its metrics. Groups stay open or closed across refreshes.

**Search metrics** narrows the groups to metrics whose name contains the search text (ignoring case), as the search on the main Dashboard does. Groups with a match open and show how many of their metrics match, and the rest are hidden. Clearing the search closes the groups again.

**Hide unused** (on by default) hides counters and histograms that have not moved since startup or the last reset. A counter that has moved stays listed while it is still, so rows don't come and go between refreshes; its rate says whether it is moving now. A section whose metrics are all unused has no group, and a note below the groups counts the hidden metrics.

In a cluster, the dashboard reads with `CLUSTER`: counters and histograms are summed over every node, replicas included, and every node must have debug mode enabled. That read is itself a fan-out, so each refresh adds a little to the `fanout` counters and shows as one running fan-out (`exec_fanout_running`) on every node. On a standalone server, the cluster map, fan-out, and slot migration metrics (the `asm`, `clustermap`, and `fanout` sections and the `exec_fanout_*` lane metrics) are not listed, since a standalone server has no cluster map, never fans out, and owns every slot. In a cluster, the `TS.MRANGE` lane metrics (`exec_mrange_*`) are not listed, since a cluster's `TS.MRANGE` fans out and runs on the fan-out lane instead.

### Without TS._DEBUG

When `TS._DEBUG METRICS` is refused (debug mode off, no `admin` ACL permission, or an older module), the section reads the `INFO` sections that mirror it instead: `ts_asm`, `ts_blocked_read`, `ts_chunk`, `ts_compaction`, `ts_fanout`, `ts_index_reconciliation`, `ts_rdb`, `ts_string_interning`, and `ts_task`. These need neither debug mode nor the `admin` category. A note at the top of the section says why `TS._DEBUG` was refused and what is missing:

- No histograms (durations), no descriptions, and no `exec` (worker lanes), `clustermap`, or `promql` sections, which `INFO` does not carry as metrics. The PromQL Query Pool section still shows how queries ended, from `INFO ts_promql`.
- Counters run since startup: `INFO` ignores `TS._DEBUG METRICS RESET`.
- In a cluster, the primaries are read (not the replicas). Counters are summed over them, and gauges show the highest primary, with every primary's value under **Show N nodes**.

## In-flight Fan-outs

Cluster only. `TS._DEBUG INFLIGHT` from every node lists the fan-out requests each node is coordinating that still wait on peers, oldest first: the operation, the database it was issued in, its age, and how many peers have yet to answer. The list covers every database; requests in the connection's database are marked **this connection**. Requests normally finish within one refresh, so an entry that stays points at a slow or unreachable peer. A request leaves the list once its timeout fires.

## String Interning

Label names and values are interned: each distinct string is stored once and shared by every series that uses it. Analysis walks the whole pool, so it runs only when you select **Analyze**. It needs [TS._DEBUG enabled](#enabling-ts_debug).

The results show:

- **Interned strings**: the number of distinct label strings, each stored once and shared. It comes from `INFO`, so in a cluster it is summed over the primaries even when you analyze one.
- **Storage saved**: the share of total label string storage that interning avoids, counting each reference's slot. (The module also reports a pool-only figure, shown in the tooltip, which leaves slots out and always reads close to 100%.)
- **Bytes saved**, **Total string storage**, and **Label occurrences** (references across all series).
- **Distribution** of strings by reference count or by size, grouped into ranges.
- **Top strings**, either the most referenced or the largest. **Top** sets how many are listed.

When most strings have a single reference, they are label values unique to one series, which interning cannot share. The Cardinality Explorer shows which labels carry them.

In a cluster, choose what to analyze before selecting **Analyze**:

- **All primaries** runs `TS._DEBUG STRINGPOOLSTATS <k> CLUSTER`, which sums every primary's pool. A string interned on three primaries counts three times, reference counts are per node, and **Most referenced** is approximate: a string just below the cut on every primary can be missing. **Largest** is exact.
- A primary's address analyzes that node's pool alone. Each primary interns only its own series.

Each choice keeps its last result, so you can switch between them without analyzing again. Changing **Top** clears the kept results.

## Configuration

The module's `ts.*` configuration from one node, grouped into general series defaults, PromQL, cluster fan-out, and index settings. The section is collapsed by default. Change values with `CONFIG SET` from Send Command.

With debug mode on, `TS._DEBUG LIST_CONFIGS VERBOSE` adds detail to each parameter: a help icon with its description, type, default, and allowed range; values that differ from the default in bold, with the default beside them; and a lock on parameters that `CONFIG SET` cannot change at runtime. If `CONFIG GET` is unavailable, the values come from this listing instead.
