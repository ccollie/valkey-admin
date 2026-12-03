---
title: Key Browser
description: Browse, search, and manage keys in your Valkey cluster
---

The Key Browser provides a powerful interface for exploring and managing keys stored in your Valkey cluster.

## Overview

Navigate through your keyspace with an intuitive interface that supports filtering, searching, and adding.

![Key Browser Interface](../../../assets/key_browser.png)

## Key Features

### Browsing Keys

- **Tree View**: Navigate keys organized by namespace separators (`:`)
- **Pagination**: Handle large keyspaces efficiently

### Search and Filter

#### Pattern Matching

Use Redis/Valkey pattern matching syntax:
```
user:*          # All keys starting with "user:"
*:session       # All keys ending with ":session"
user:*:cache    # Keys matching the pattern
```

#### Type Filtering

Filter keys by data type:
- **String**: Simple key-value pairs
- **Hash**: Field-value maps
- **List**: Ordered collections
- **Set**: Unordered unique collections
- **Sorted Set**: Scored, ordered sets
- **Stream**: Append-only logs
- **JSON**: ReJSON-style document values (requires the JSON module)
- **TimeSeries**: Timestamped numeric samples (requires a RedisTimeSeries-compatible module such as [valkey-timeseries](https://github.com/ccollie/valkey-timeseries))

## Key Operations

### Viewing Keys

#### String Values
View string values with syntax highlighting for JSON, XML, and other formats.

#### Hash Fields
Display fields and values in a paginated table format.

#### List Elements
Browse list elements with pagination.

#### Set Members
View members of a set with pagination.

#### Sorted Set Entries
Display entries with their scores, paginated for large collections.

Hash, list, set and sorted set keys load their first 50 elements when opened. Use **Load more** at the bottom of the table to fetch the next page; the footer shows how many elements are loaded out of the total. Because only a page is loaded at a time, these keys are not subject to `KEY_VALUE_SIZE_LIMIT_BYTES`, and the browser does not block on keys with millions of members. Saving an edit keeps the elements you have already loaded.

#### TimeSeries
A TimeSeries key opens with:

- **Series summary**: sample count, first and last sample, retention, duplicate policy, sample encoding (Gorilla, Chimp, or uncompressed), chunk usage, memory, labels, and, for a compaction target, the source key it is compacted from.
- **Rules**: a table of the series' compaction rules (`TS.CREATERULE`), one row per destination key, with the aggregator, the bucket duration (and its milliseconds), and the alignment timestamp. A series without rules says so.
- **Time range and aggregation**: above the chart, and kept in reach when the Chart section is collapsed, since they set the samples table too. The time range uses the same picker as the [MRANGE view](/features/mrange/#time-range), with **All data**, plus **Latest samples**, which the key opens on: the newest 500 samples, whatever time they cover. Relative ranges such as **Last 1 hour** end now, so a series with no recent samples shows none for them. Pick an aggregation (`avg`, `min`, `max`, `sum`, `count`, `first`, `last`, `range`, `std.p`, `std.s`, `var.p`, `var.s`, `twa`) and a bucket size (or **Auto bucket**, which targets about 500 points); the two menus have no labels above them, and their names show on hover. Anything but raw **Latest samples** runs `TS.RANGE` on demand and returns at most 5,000 points.
- **Chart**: an area chart of the chosen samples; drag the brush under the chart to zoom.
- **Samples table**: raw samples or aggregated buckets, newest first.

Unlike other types, a TimeSeries key is not hidden behind the size warning when it is large, because only a bounded number of samples is ever read.

### Adding Keys

**Add Key** creates a key of any of the types above, with an optional TTL. A key that already exists is not overwritten.

A TimeSeries key is created empty with `TS.CREATE`; add samples from its details afterwards. The form sets:

- **Retention (ms)**: how long samples are kept; `0` keeps them forever.
- **Duplicate policy**: what happens when a sample arrives for a timestamp that already has one.
- **Labels**: one `name=value` per line; values cannot be empty.

Any option left empty takes the module's configured default. The form warns, and Submit is disabled, when the connection has no TimeSeries module (detected on connect by probing `TS.CREATE`).

### Editing Keys

- **Update Value**: Modify existing key values
- **Add Fields**: Insert new hash fields or list elements
- **TimeSeries samples**: Add a sample (`TS.ADD`; leave the timestamp blank for the current time) or delete a single sample (`TS.DEL`)
- **TimeSeries settings**: Change retention, duplicate policy, and labels (`TS.ALTER`)

## Key Details Panel

Click any key to view detailed information:

- **Name**: Key Name
- **Type**: Data structure type
- **Size**: Actual size in bytes
- **TTL**: Time to live (if set)

### Value Viewer

- **Raw View**: Display raw value for String types
- **Table View**: Hash, List, Set, Stream, and Zset types
- **Json View**: JSON data
- **Chart View**: TimeSeries data

## Switching Databases

Each `(host, port, db)` triple maps to its own client connection on the server, so the Key Browser is always scoped to the database you connected to. Switching to a different `db` opens a new client side-by-side with the existing one rather than issuing `SELECT` against an existing client, so operations like `KEYS`, `SET`, and `DEL` against one database never affect keys in another database on the same node. For cluster connections this only applies when the Valkey server is at version `9.0.0` or higher; earlier cluster servers always operate on `db` `0` and a non-zero `db` is rejected at connect time.

## Next Steps

- Execute commands with the [Send Command interface](/features/send-command/)
- Monitor key access with [Activity](/features/activity/)
- Visualize data distribution in [Cluster Topology](/features/cluster-topology/)
