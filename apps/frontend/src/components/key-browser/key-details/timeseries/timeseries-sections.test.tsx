import { beforeEach, describe, it, expect, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { TimeSeriesInfoPanel } from "./timeseries-info"
import { TimeSeriesSamplesTable } from "./timeseries-samples-table"
import { TimeSeriesRules } from "./timeseries-rules"
import type { TimeSeriesInfo } from "@common/src/timeseries"

const info: TimeSeriesInfo = {
  totalSamples: 2,
  memoryUsage: 1123,
  firstTimestamp: 1792458651564,
  lastTimestamp: 1792462236551,
  retentionTime: 0,
  chunkCount: 1,
  chunkSize: 4096,
  chunkType: "compressed",
  encoding: "chimp",
  duplicatePolicy: "block",
  labels: { env: "prod" },
  sourceKey: null,
  rules: [],
}

const sectionOf = (title: string) => screen.getByRole("heading", { name: title }).closest("section") as HTMLElement

describe("time series key sections", () => {
  // Expanding scrolls the section into view, which jsdom does not implement.
  beforeEach(() => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
    Element.prototype.scrollIntoView = vi.fn()
  })

  it("titles the series details Info and collapses them, edit button included", () => {
    render(<TimeSeriesInfoPanel info={info} onSave={vi.fn()} readOnly={false} />)

    const section = sectionOf("Info")
    expect(within(section).getByText("env=prod")).toBeInTheDocument()
    expect(within(section).getByRole("button", { name: "Edit" })).toBeInTheDocument()
    fireEvent.click(within(section).getByRole("button", { name: "Collapse section" }))
    expect(screen.queryByText("env=prod")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument()

    fireEvent.click(within(section).getByRole("button", { name: "Expand section" }))
    expect(screen.getByText("env=prod")).toBeInTheDocument()
  })

  it("lists the labels by name", () => {
    render(
      <TimeSeriesInfoPanel
        info={{ ...info, labels: { region: "eu", __name__: "up", env: "prod", cluster: "a" } }}
        onSave={vi.fn()}
        readOnly={false}
      />,
    )

    const labels = within(sectionOf("Info")).getAllByRole("listitem").map((item) => item.textContent)
    expect(labels).toEqual(["__name__=up", "cluster=a", "env=prod", "region=eu"])
  })

  it("tables the compaction rules, one row per destination key", () => {
    render(
      <TimeSeriesRules
        rules={[
          { destKey: "cpu:1m", bucketDuration: 60_000, aggregator: "avg", alignTimestamp: 0 },
          { destKey: "cpu:1h", bucketDuration: 3_600_000, aggregator: "max", alignTimestamp: 1_800_000 },
        ]}
      />,
    )

    const section = sectionOf("Rules")
    expect(within(section).getByText("2 rules")).toBeInTheDocument()
    const rows = within(within(section).getByRole("table", { name: "Compaction rules" })).getAllByRole("row")
    expect(within(rows[0]).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["Destination key", "Aggregator", "Bucket", "Alignment"])
    const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent)
    expect(cells(rows[1])).toEqual(["cpu:1m", "AVG", "1m60000 ms", "0"])
    expect(cells(rows[2])).toEqual(["cpu:1h", "MAX", "1h3600000 ms", "1800000"])

    fireEvent.click(within(section).getByRole("button", { name: "Collapse section" }))
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("says when the series has no compaction rules", () => {
    render(<TimeSeriesRules rules={[]} />)

    const section = sectionOf("Rules")
    expect(within(section).getByText("0 rules")).toBeInTheDocument()
    expect(within(section).getByText(/No compaction rules/)).toBeInTheDocument()
    expect(within(section).queryByRole("table")).not.toBeInTheDocument()
  })

  it("keeps the source key in Info and leaves the rules to the Rules section", () => {
    const rules = [{ destKey: "cpu:1m", bucketDuration: 60_000, aggregator: "avg", alignTimestamp: 0 }]
    render(<TimeSeriesInfoPanel info={{ ...info, sourceKey: "cpu:raw", rules }} onSave={vi.fn()} readOnly={false} />)

    const section = sectionOf("Info")
    expect(within(section).getByText("cpu:raw")).toBeInTheDocument()
    expect(within(section).queryByText("cpu:1m")).not.toBeInTheDocument()
  })

  it("collapses the samples, keeping the title", () => {
    render(
      <TimeSeriesSamplesTable
        aggregated={false}
        onAdd={vi.fn()}
        onDelete={vi.fn()}
        readOnly={false}
        samples={[[1792458651564, 1], [1792458666564, 2]]}
        valueLabel="value"
      />,
    )

    const section = sectionOf("Samples")
    expect(within(section).getByText("2 rows")).toBeInTheDocument()
    expect(within(section).getByRole("table")).toBeInTheDocument()
    fireEvent.click(within(section).getByRole("button", { name: "Collapse section" }))
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Samples" })).toBeInTheDocument()
  })
})
