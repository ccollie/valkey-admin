---
title: Anomalies
description: Find anomalies in one time-series key with TS.OUTLIERS and mark them on its chart
---

The ANOMALIES view runs `TS.OUTLIERS` on one time-series key over a time range, scores every sample, and marks the ones that stand out on the key's chart. A table below the chart lists them. Use it to find the spikes and dips in a metric without reading it sample by sample. To chart several keys side by side instead, use [RANGE](/features/range/).

Open it with the **Anomalies** button on the [TimeSeries](/features/timeseries/) page, or with **Find anomalies** in a [RANGE](/features/range/) query's **⋯** menu, which fills in the query's key and the RANGE page's time range. The method and its options stay as you last set them, and the query does not run until you press **Run**.

## Requirements

- A [valkey-timeseries](https://github.com/valkey-io/valkey-timeseries) build that includes `TS.OUTLIERS`. Upstream valkey-timeseries and the valkey-bundle image do not have the command yet. Each run sends `TS.OUTLIERS … OUTPUT FULL`, key completion runs `SCAN … TYPE TSDB-TYPE`, and the key picker runs `TS.MGET WITHLABELS`.
- In cluster mode the command goes to the node that owns the key, key completion scans every primary, and the key picker's search is answered by every shard.

If the module is not loaded, the page explains that instead of showing an error. If the module is loaded but has no `TS.OUTLIERS`, the chart area says so (**TS.OUTLIERS not available**) and the query form stays usable, so you can run it again once the server has a build that includes the command.

## Query

The query sits below the chart. Choose a key, a method, and a direction, then select **Run**.

| Field | What it does |
| --- | --- |
| Key | The time-series key to score, exactly as typed (spaces included). Suggestions and glob patterns work as in the [RANGE view's Key field](/features/range/#queries). **Cmd/Ctrl+Enter** runs the query. To find a key by its labels, use the filter button at the right of the field; see [Pick a key by labels](/features/range/#pick-a-key-by-labels). |
| Method | How each sample is scored: **Z-score** (the default), **Modified Z-score**, **Smoothed Z-score**, **IQR**, **MAD**, **Double MAD**, **ESD**, **EWMA**, **CUSUM**, or **Random Cut Forest**. See [Methods](#methods). Changing the method clears **Threshold** and **Alpha**, since the same number means something different to each method. **CUSUM** takes no options, so it shows no fields. |
| Threshold | **Z-score**, **Modified Z-score**, **Smoothed Z-score**, **IQR**, **MAD**, **Double MAD**, and **Random Cut Forest** (under the **Threshold** cutoff) only. How far from normal a sample must be to count. Any number above 0. A blank field uses the module's default, shown in the field: 3 for Z-score, 3.5 for Modified Z-score and Smoothed Z-score, 1.5 for IQR, 3 for MAD, Double MAD, and Random Cut Forest. For Random Cut Forest it is a number of standard deviations above the mean forest score. |
| Lag | **Smoothed Z-score** only. How many samples the moving mean and standard deviation are taken over, a whole number of 1 or more. A blank field uses the module's default, 10. |
| Influence | **Smoothed Z-score** only. How much an anomaly moves the moving mean and standard deviation, from 0 to 1. At 0 an anomaly leaves them untouched. A blank field uses the module's default, 0. |
| Estimator | **MAD** and **Double MAD** only. How the median and the median absolute deviation are estimated from the samples: **Invariant** (the default), **Simple**, or **Harrell-Davis**. It is always sent. |
| Alpha | **ESD** and **EWMA** only. For **ESD**, the significance level of the test, a number between 0 and 1; a blank field uses the module's default, 0.05. For **EWMA**, the smoothing factor of the moving average, a number above 0 and up to 1, where a higher value follows recent samples more closely; a blank field uses the module's default, 0.3. |
| Max outliers | **ESD** only. The most anomalies the test looks for, a whole number from 1 to 1,000. A blank field uses the module's default. |
| Trees | **Random Cut Forest** only. The number of trees in the forest, a whole number from 1 to 512. A blank field uses the module's default, 100. |
| Sample size | **Random Cut Forest** only. How many samples each tree keeps, a whole number from 2 to 4,096. A blank field uses the module's default, 256. |
| Cutoff | **Random Cut Forest** only. How forest scores become anomalies: **Threshold** (the default) flags a sample whose score is **Threshold** standard deviations above the mean; **Contamination** flags the top share of samples given in **Contamination**. Only the chosen one is sent. |
| Contamination | **Random Cut Forest** under the **Contamination** cutoff only. The share of samples expected to be anomalies, above 0 and up to 0.5. Required under that cutoff. |
| Shingle size | **Random Cut Forest** only. How many consecutive samples are scored together, a whole number from 1 to 128. Above 1, the forest finds samples whose pattern is unusual rather than their value. It cannot exceed the number of samples in the range, and **Trees** × **Sample size** × **Shingle size** (blanks counted at their defaults) must be at most 16,777,216. A blank field uses the module's default, 1. |
| Warm-up | **Random Cut Forest** only. How many samples the forest learns from before it flags any, a whole number of 1 or more. A blank field uses the module's default. |
| Decay | **Random Cut Forest** only. How quickly the forest forgets old samples, from 0 to 1. A blank field uses the module's default. |
| Direction | Which side of normal counts. **Both** (the default), **Above (positive)**, or **Below (negative)**. |

A blank field is not sent, so the module's own default applies. A field the server would reject is marked, and **Run** stays disabled until it is fixed. The clipboard button next to **Run** copies the query as the exact `TS.OUTLIERS` command it runs, on one line, ready to paste into [Send Command](/features/send-command/). For example, with **All data** selected:

```
TS.OUTLIERS cpu:host1 - + METHOD ZSCORE DIRECTION BOTH OUTPUT FULL
```

With **MAD** and a **Threshold** of 2.5, the estimator comes first:

```
TS.OUTLIERS cpu:host1 - + METHOD MAD ESTIMATOR INVARIANT THRESHOLD 2.5 DIRECTION BOTH OUTPUT FULL
```

With **Random Cut Forest**, the **Contamination** cutoff at 0.05, and a **Shingle size** of 8:

```
TS.OUTLIERS cpu:host1 - + METHOD RCF CONTAMINATION 0.05 SHINGLE_SIZE 8 DIRECTION BOTH OUTPUT FULL
```

Under the form, a status line says **Not run yet**, **Running…**, or, once you change the command after a run, **Edited since the last run**. A field the command does not send, such as **Alpha** under **Z-score**, does not count. The chart keeps showing the last result until you run again. When a run fails for a reason the page does not explain in place of the chart, the server's error shows in red in the status line.

### Methods

| Method | Command argument | How a sample is scored |
| --- | --- | --- |
| Z-score | `ZSCORE` | How many standard deviations the sample is from the mean. |
| Modified Z-score | `MODIFIED-ZSCORE` | The same with the median and the median absolute deviation, so a few extreme samples distort the result less. |
| Smoothed Z-score | `SMOOTHED-ZSCORE` | How many standard deviations the sample is from the mean of the **Lag** samples before it, with **Influence** setting how much anomalies feed back into that moving window. Suits a series whose level drifts. |
| IQR | `IQR` | How far the sample lies outside the middle half of the data: the fences sit **Threshold** interquartile ranges beyond the first and third quartiles. |
| MAD | `MAD` | How many median absolute deviations the sample is from the median, with the median and the deviation estimated by **Estimator**. |
| Double MAD | `DOUBLE-MAD` | The same, with a separate median absolute deviation for the samples below the median and for those above it, which suits a skewed series. |
| ESD | `ESD` | The generalized extreme studentized deviate test, which finds up to **Max outliers** anomalies at the significance level **Alpha**. It takes no threshold: the test decides how many anomalies there are. |
| EWMA | `EWMA` | An exponentially weighted moving average control chart: each sample updates a smoothed value, with **Alpha** as the weight of the newest sample, and a sample is flagged when the smoothed value crosses the control limits. |
| CUSUM | `CUSUM` | A cumulative sum control chart: small deviations from the baseline mean add up, and a sample is flagged once the running sum passes the decision interval, so it catches a sustained shift rather than a lone spike. It takes no options. |
| Random Cut Forest | `RCF` | A forest of random trees scores how easily the sample, or with **Shingle size** above 1 the run of samples ending at it, is isolated from the rest. The forest is built with a fixed seed, so the same query over the same data scores the same. It is slower than the other methods. |

Z-score, Modified Z-score, IQR, MAD, and Double MAD have a lower and an upper fence, which the [chart](#chart) can draw. Modified Z-score, IQR, and Double MAD also report a center line; Z-score and MAD do not. ESD, Smoothed Z-score, and Random Cut Forest have none of these.

EWMA reports control limits and a center line instead of fences. They bound the smoothed value, not the samples themselves, so a raw sample can sit outside them without being an anomaly. The [summary](#results) lists them, but the chart draws no band for them. The listed limits are the steady-state values: the first samples after the baseline are tested against narrower limits that widen toward them. EWMA fits its baseline on the first `min(n/2, 100)` samples of the range, where `n` is the number of samples, and tests the rest against it.

CUSUM fits its baseline the same way and reports its control limits as an offset either side of the center line: the decision interval that the cumulative sum must pass. The [summary](#results) gives it as **decision interval ±N**, and the chart draws no band for it.

For every method, a sample is an anomaly when the module flags it in the chosen **Direction**: `POSITIVE` for samples above normal, `NEGATIVE` for samples below, `BOTH` for either. A score above 0.5 is past the method's boundary, but a sample on the other side of normal from the chosen direction is not flagged, whatever its score, so it is neither marked nor counted.

## Time range

The query runs over one range, set with the same time range picker as the [MRANGE view](/features/mrange/#time-range), including **All data**. The page opens on **Last 1 hour**. Changing the range, or zooming the chart, runs the query again once it has run.

## Chart

The key is drawn as one line, with a marker on each anomaly: ▲ for a sample above normal and ▼ for one below. By default the line is plain, not filled; the **Line** and **Area** buttons at the top right of the page switch between plain lines and a filled area, and the choice is kept while the app is open. A simple legend under the chart names the line by its key. Ctrl or Cmd click it to hide the line together with its markers.

The **Fences** switch (on by default) shades the normal band for **Z-score**, **Modified Z-score**, **IQR**, **MAD**, and **Double MAD**: the area between the lower and upper fence, with a dashed line at each fence, and a dotted line at the center for **Modified Z-score**, **IQR**, and **Double MAD**, the methods that report one. A fence the module does not report leaves that side of the band open. **Smoothed Z-score**, **ESD**, **EWMA**, **CUSUM**, and **Random Cut Forest** draw no band, so the switch has no effect on them. While the band is shown, the y axis widens to include the fences, even when they lie beyond every sample; switch **Fences** off to fit the axis to the samples alone.

[Zoom and pan](/features/mrange/#zoom-and-pan) work as on RANGE, with **Reset zoom** next to the range picker. A zoom or pan sets the range to a custom range and, once the query has run, runs it again.

If the run found nothing to chart, the chart area says why instead:

| Message | When |
| --- | --- |
| Enter a key and run it to mark its anomalies here. | Before the first run. |
| Running TS.OUTLIERS… | The first run is waiting for the server. |
| No time series named `<key>` | The key does not exist. |
| Not enough samples in this range to detect anomalies (needs at least 3) | The range holds fewer than 3 samples. **Show all data** widens the range, unless it is already **All data**. |
| No result: the run failed. | Any other failure, such as a timeout. The server's error is in the status line of the form. |

## Results

Below the form, a summary line reads like this:

```
2 anomalies in 1,440 samples · zscore · fences -1.2 to 8.4 · 12 ms
```

It gives the number of anomalies and samples scored, the method, the fences (left out for the methods without them, and shown as `-∞` or `∞` for a missing fence), and how long the run took. The time is left out while a re-run is waiting.

For **EWMA**, the control limits take the place of the fences:

```
0 anomalies in 240 samples · ewma · control limits 202.86M to 339.47M · 5 ms
```

For **CUSUM**, the decision interval takes their place:

```
1 anomaly in 240 samples · cusum · decision interval ±12.5 · 4 ms
```

The table lists the anomalies in time order:

| Column | What it shows |
| --- | --- |
| Time | The sample's timestamp. |
| Epoch (ms) | The same timestamp in milliseconds since the Unix epoch, as the module stores it, ready to paste into a command such as `TS.RANGE`. |
| Value | The sample's value. |
| Direction | **▲ above** or **▼ below** normal. |
| Score | The module's score for the sample, to three decimals. |

With no anomalies, the table is replaced by **No anomalies found.**

## Limits

- The chart line holds at most 100,000 samples. A longer series is thinned: it is split into equal buckets, and each keeps its first, lowest, highest, and last sample. The summary then says **Showing N of M samples on the chart; every anomaly is marked.** because anomalies are taken from every sample, not from the thinned line. Thinning can bridge a short gap, since it keeps only the lowest and highest finite values of a bucket, so a NaN or infinite sample inside one may no longer show as a gap in the line. Shorten the range to see the line as it is.
- At most 10,000 anomalies are sent to the page, and only those are marked and listed. When there are more, the summary still counts them all and adds **First 10,000 of 12,345 anomalies marked.**, and the sentence about the thinned line no longer claims that every anomaly is marked.
- The table shows the first 500 anomalies, in time order, and says **Showing the first 500 of 600 anomalies.** when there are more. The chart still marks every anomaly that was sent.
- A sample whose value is NaN or infinite is not marked, listed, or counted as an anomaly.
- A run needs at least 3 samples in the range. The module also limits how many samples one run may score, with its `ts.ts-outliers-max-samples` setting (1,000,000 by default). If a range is over it, shorten the range.
- A run over a very long range can time out. The status line then reads **The detection timed out: shorten the range**.
- Key completion and the key picker have the [limits they have on RANGE](/features/range/#limits).
- The query, its last result, and the range are kept while the app is open and reset when it reloads.
