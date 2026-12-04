import { describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MAX_SAMPLE_ROWS, RangeSamplesTable } from "./range-samples-table"
import type { MrangeSample } from "@common/src/timeseries-mrange"
import { newRangeQuery, rangeCommandKey, toRangeCommand, type RangeQuery, type RangeRun } from "@/state/valkey-features/range/rangeSlice"

const T = Date.UTC(2026, 9, 20, 1, 10)

const runOf = (samples: MrangeSample[], changes: Partial<RangeQuery> = {}): RangeRun => {
  const q = { ...newRangeQuery("q1", "A"), key: "cpu:1", ...changes }
  return {
    command: toRangeCommand(q), requestId: "r1", status: "fulfilled", commandKey: rangeCommandKey(q),
    samples, truncated: false, elapsedMs: 3, error: null,
  }
}

const open = async () => {
  const user = userEvent.setup()
  await user.click(screen.getByText("Samples"))
}

describe("RangeSamplesTable", () => {
  it("starts closed, with the count in its summary", () => {
    render(<RangeSamplesTable queryRef="A" run={runOf([[T, 1], [T + 1000, 2]])} />)
    expect(screen.getByText("(2)")).toBeInTheDocument()
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("lists the samples newest first when opened", async () => {
    render(<RangeSamplesTable queryRef="A" run={runOf([[T, 1.5], [T + 1000, 2]])} />)
    await open()
    const table = screen.getByRole("table", { name: "Samples for query A" })
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Time", "Timestamp", "Value"])
    const rows = within(table).getAllByRole("row").slice(1)
    // The epoch milliseconds have a column of their own.
    expect(rows.map((r) => within(r).getAllByRole("cell")[1].textContent)).toEqual([String(T + 1000), String(T)])
    expect(within(rows[1]).getAllByRole("cell")[0]).not.toHaveTextContent(String(T))
    expect(within(rows[1]).getAllByRole("cell")[2]).toHaveTextContent("1.5")
  })

  it("names the bucket and aggregator columns, and marks empty buckets", async () => {
    const run = runOf([[T, null]], { aggregation: { aggregator: "avg", condition: null, bucket: "1m" } })
    render(<RangeSamplesTable queryRef="A" run={run} />)
    await open()
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Bucket start", "Timestamp", "avg"])
    expect(screen.getByText("empty")).toBeInTheDocument()
  })

  it(`shows only the newest ${MAX_SAMPLE_ROWS} rows`, async () => {
    const samples = Array.from({ length: MAX_SAMPLE_ROWS + 5 }, (_, i): MrangeSample => [T + i, i])
    render(<RangeSamplesTable queryRef="A" run={runOf(samples)} />)
    expect(screen.getByText("(newest 1,000 of 1,005)")).toBeInTheDocument()
    await open()
    expect(screen.getAllByRole("row")).toHaveLength(MAX_SAMPLE_ROWS + 1)
    expect(screen.queryByText(String(T + 4))).toBeNull()
  })

  it("says when the range has no samples", async () => {
    render(<RangeSamplesTable queryRef="A" run={runOf([])} />)
    await open()
    expect(screen.getByText("No samples in the range.")).toBeInTheDocument()
  })
})
