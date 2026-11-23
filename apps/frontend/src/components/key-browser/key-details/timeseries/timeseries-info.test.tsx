import { describe, it, expect, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { TimeSeriesInfoPanel } from "./timeseries-info"
import type { TimeSeriesInfo } from "@common/src/timeseries"

const buildInfo = (overrides: Partial<TimeSeriesInfo> = {}): TimeSeriesInfo => ({
  totalSamples: 240,
  memoryUsage: 1123,
  firstTimestamp: 1792458651564,
  lastTimestamp: 1792462236551,
  retentionTime: 0,
  chunkCount: 1,
  chunkSize: 4096,
  chunkType: "compressed",
  encoding: "chimp",
  duplicatePolicy: "block",
  labels: { __name__: "up", env: "prod", region: "eu-west-1" },
  sourceKey: null,
  rules: [],
  ...overrides,
})

const labelsDetails = () => screen.getByText(/^Labels/, { selector: "summary" }).closest("details") as HTMLDetailsElement

describe("TimeSeriesInfoPanel labels section", () => {
  it("shows the labels, open by default, with a count in the summary", () => {
    render(<TimeSeriesInfoPanel info={buildInfo()} onSave={vi.fn()} readOnly={false} />)

    expect(screen.getByText("Labels (3)")).toBeInTheDocument()
    expect(labelsDetails().open).toBe(true)
    expect(screen.getByText("env=prod")).toBeInTheDocument()
  })

  it("collapses and expands from the summary", () => {
    render(<TimeSeriesInfoPanel info={buildInfo()} onSave={vi.fn()} readOnly={false} />)

    fireEvent.click(screen.getByText("Labels (3)"))
    expect(labelsDetails().open).toBe(false)

    fireEvent.click(screen.getByText("Labels (3)"))
    expect(labelsDetails().open).toBe(true)
  })

  it("keeps the 'No labels' message inside the collapsible section", () => {
    render(<TimeSeriesInfoPanel info={buildInfo({ labels: {} })} onSave={vi.fn()} readOnly={false} />)

    expect(screen.getByText("Labels (0)")).toBeInTheDocument()
    expect(labelsDetails()).toContainElement(screen.getByText("No labels"))
  })

  it("saves edited labels even when the section is collapsed", () => {
    const onSave = vi.fn()
    render(<TimeSeriesInfoPanel info={buildInfo({ labels: { env: "prod" } })} onSave={onSave} readOnly={false} />)

    fireEvent.click(screen.getByRole("button", { name: /edit/i }))
    fireEvent.change(screen.getByLabelText("Labels (one name=value per line)"), { target: { value: "env=staging" } })
    fireEvent.click(screen.getByText("Labels"))
    expect(labelsDetails().open).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: /save/i }))
    expect(onSave).toHaveBeenCalledWith({ labels: { env: "staging" } })
  })
})

describe("TimeSeriesInfoPanel encoding", () => {
  it("shows the series encoding", () => {
    render(<TimeSeriesInfoPanel info={buildInfo({ encoding: "gorilla" })} onSave={vi.fn()} readOnly={false} />)

    expect(screen.getByText("Encoding").nextElementSibling).toHaveTextContent("Gorilla")
  })

  it("shows a dash when the module does not report one", () => {
    render(<TimeSeriesInfoPanel info={buildInfo({ encoding: null })} onSave={vi.fn()} readOnly={false} />)

    expect(screen.getByText("Encoding").nextElementSibling).toHaveTextContent("—")
  })
})
