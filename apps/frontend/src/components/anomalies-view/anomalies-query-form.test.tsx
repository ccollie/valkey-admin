import { describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { formatCommandLine } from "@common/src/command-restrictions"
import { resolveRange } from "@common/src/timeseries-mrange"
import { DEFAULT_OUTLIER_PARAMS, buildOutliersArgs, type OutliersPayload } from "@common/src/timeseries-outliers"
import { AnomaliesQueryForm } from "./anomalies-query-form"
import {
  anomaliesCommandKey,
  toOutliersCommand,
  type AnomaliesQuery,
  type AnomaliesRun
} from "@/state/valkey-features/anomalies/anomaliesSlice"

// The picker itself is covered by key-picker-dialog.test.tsx.
vi.mock("../range-view/key-picker-dialog", () => ({ KeyPickerDialog: () => null }))

const query = (changes: Partial<AnomaliesQuery> = {}): AnomaliesQuery => ({
  key: "cpu:1",
  method: "zscore",
  params: DEFAULT_OUTLIER_PARAMS,
  direction: "both",
  ...changes,
})

const result: OutliersPayload = {
  method: "zscore",
  direction: "both",
  parameters: {},
  fences: null,
  controlLimits: null,
  points: [],
  anomalies: [],
  sampleCount: 0,
  anomalyCount: 0,
  decimated: false,
  anomaliesTruncated: false,
}

const fulfilled = (q: AnomaliesQuery, changes: Partial<AnomaliesRun> = {}): AnomaliesRun => ({
  command: toOutliersCommand(q),
  requestId: "r1",
  status: "fulfilled",
  commandKey: anomaliesCommandKey(q),
  result,
  resultCommand: toOutliersCommand(q),
  elapsedMs: 12,
  error: null,
  reason: null,
  ...changes,
})

const renderForm = (q: AnomaliesQuery, run: AnomaliesRun | null = null, missingCommand: string | null = null) => {
  const props = {
    query: q,
    run,
    missingCommand,
    range: { kind: "all" as const },
    onChange: vi.fn(),
    onRun: vi.fn(),
    suggestKeys: vi.fn(async () => [] as string[]),
    keyPicker: {
      findSeries: vi.fn(),
      lookupNames: vi.fn(async () => [] as string[]),
      labelStats: vi.fn(),
      selector: "",
      onSelectorChange: vi.fn(),
    },
  }
  render(<AnomaliesQueryForm {...props} />)
  return { ...props, user: userEvent.setup() }
}

describe("AnomaliesQueryForm", () => {
  it("shows the threshold field with the method's default as placeholder", () => {
    const { onChange } = renderForm(query())
    expect(screen.getByRole("textbox", { name: "Threshold" })).toHaveAttribute("placeholder", "3")
    expect(screen.queryByRole("textbox", { name: "Alpha" })).toBeNull()

    // The method changes on its own; the slice clears the threshold.
    fireEvent.change(screen.getByRole("combobox", { name: "Method" }), { target: { value: "iqr" } })
    expect(onChange).toHaveBeenCalledWith({ method: "iqr" })
  })

  it.each([["modified-zscore", "3.5"], ["iqr", "1.5"], ["mad", "3"], ["double-mad", "3"]] as const)(
    "uses %s's default threshold %s", (method, placeholder) => {
      renderForm(query({ method }))
      expect(screen.getByRole("textbox", { name: "Threshold" })).toHaveAttribute("placeholder", placeholder)
    })

  it("lists the methods in order", () => {
    renderForm(query())
    const options = within(screen.getByRole("combobox", { name: "Method" })).getAllByRole("option")
    expect(options.map((o) => [o.getAttribute("value"), o.textContent])).toEqual([
      ["zscore", "Z-score"],
      ["modified-zscore", "Modified Z-score"],
      ["iqr", "IQR"],
      ["mad", "MAD"],
      ["double-mad", "Double MAD"],
      ["esd", "ESD"],
      ["ewma", "EWMA"],
    ])
  })

  it.each(["mad", "double-mad"] as const)("shows Threshold and Estimator for %s", (method) => {
    const { onChange } = renderForm(query({ method }))
    expect(screen.getByRole("textbox", { name: "Threshold" })).toBeInTheDocument()
    expect(screen.queryByRole("textbox", { name: "Alpha" })).toBeNull()
    const estimator = screen.getByRole("combobox", { name: "Estimator" })
    expect(estimator).toHaveValue("invariant")
    expect(within(estimator).getAllByRole("option").map((o) => [o.getAttribute("value"), o.textContent])).toEqual([
      ["invariant", "Invariant"],
      ["simple", "Simple"],
      ["harrell-davis", "Harrell-Davis"],
    ])

    fireEvent.change(estimator, { target: { value: "harrell-davis" } })
    expect(onChange).toHaveBeenCalledWith({ params: { ...DEFAULT_OUTLIER_PARAMS, estimator: "harrell-davis" } })
  })

  it("shows no Estimator for the methods that do not take one", () => {
    renderForm(query({ method: "iqr" }))
    expect(screen.queryByRole("combobox", { name: "Estimator" })).toBeNull()
  })

  it("shows only Alpha for EWMA, with its default as placeholder", () => {
    const { onChange } = renderForm(query({ method: "ewma" }))
    expect(screen.queryByRole("textbox", { name: "Threshold" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Max outliers" })).toBeNull()
    expect(screen.queryByRole("combobox", { name: "ESD variant" })).toBeNull()
    expect(screen.queryByRole("combobox", { name: "Estimator" })).toBeNull()
    const alpha = screen.getByRole("textbox", { name: "Alpha" })
    expect(alpha).toHaveAttribute("placeholder", "0.3")

    fireEvent.change(alpha, { target: { value: "1" } })
    expect(onChange).toHaveBeenCalledWith({ params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "1" } })
  })

  it("marks an EWMA alpha outside (0, 1] and accepts 1", () => {
    renderForm(query({ method: "ewma", params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "0" } }))
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a value above 0, up to 1")
    expect(screen.getByRole("textbox", { name: "Alpha" })).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled()

    cleanup()
    renderForm(query({ method: "ewma", params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "1" } }))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByRole("button", { name: "Run" })).toBeEnabled()
  })

  it("shows ALPHA, MAX_OUTLIERS and Hybrid/Classic for ESD instead of threshold", () => {
    const { onChange } = renderForm(query({ method: "esd" }))
    expect(screen.queryByRole("textbox", { name: "Threshold" })).toBeNull()
    expect(screen.getByRole("textbox", { name: "Alpha" })).toHaveAttribute("placeholder", "0.05")
    expect(screen.getByRole("textbox", { name: "Max outliers" })).toBeInTheDocument()
    const variant = screen.getByRole("combobox", { name: "ESD variant" })
    expect(variant).toHaveValue("hybrid")

    fireEvent.change(variant, { target: { value: "classic" } })
    expect(onChange).toHaveBeenCalledWith({ params: { ...DEFAULT_OUTLIER_PARAMS, esdVariant: "classic" } })
    fireEvent.change(screen.getByRole("textbox", { name: "Alpha" }), { target: { value: "0.1" } })
    expect(onChange).toHaveBeenCalledWith({ params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "0.1" } })
  })

  it("changes the direction", () => {
    const { onChange } = renderForm(query())
    fireEvent.change(screen.getByRole("combobox", { name: "Direction" }), { target: { value: "negative" } })
    expect(onChange).toHaveBeenCalledWith({ direction: "negative" })
  })

  it("disables Run while a field is invalid and marks the field", () => {
    renderForm(query({ params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "abc" } }))
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Copy as a TS.OUTLIERS command" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number greater than 0")
    expect(screen.getByRole("textbox", { name: "Threshold" })).toHaveAttribute("aria-invalid", "true")
  })

  it("disables Run without a key, with no message", () => {
    renderForm(query({ key: "" }))
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("runs a valid query, also on Mod-Enter in the key", async () => {
    const { onRun, user } = renderForm(query())
    await user.click(screen.getByRole("button", { name: "Run" }))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Key" }), { key: "Enter", ctrlKey: true })
    expect(onRun).toHaveBeenCalledTimes(2)
  })

  it("copies the exact TS.OUTLIERS command", async () => {
    const q = query({ key: "my key", method: "esd", params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "0.1" }, direction: "positive" })
    const { user } = renderForm(q)
    await user.click(screen.getByRole("button", { name: "Copy as a TS.OUTLIERS command" }))
    const expected = formatCommandLine(buildOutliersArgs(toOutliersCommand(q), resolveRange({ kind: "all" }, Date.now())))
    expect(expected).toBe("TS.OUTLIERS \"my key\" - + METHOD ESD ALPHA 0.1 HYBRID DIRECTION POSITIVE OUTPUT FULL")
    await expect(navigator.clipboard.readText()).resolves.toBe(expected)
  })

  it("copies a MAD command with its estimator and threshold", async () => {
    const q = query({ method: "mad", params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "2.5", estimator: "simple" } })
    const { user } = renderForm(q)
    await user.click(screen.getByRole("button", { name: "Copy as a TS.OUTLIERS command" }))
    const expected = formatCommandLine(buildOutliersArgs(toOutliersCommand(q), resolveRange({ kind: "all" }, Date.now())))
    expect(expected).toBe("TS.OUTLIERS cpu:1 - + METHOD MAD ESTIMATOR SIMPLE THRESHOLD 2.5 DIRECTION BOTH OUTPUT FULL")
    await expect(navigator.clipboard.readText()).resolves.toBe(expected)
  })

  it("says the result is stale after an edit", () => {
    const q = query()
    renderForm({ ...q, direction: "positive" }, fulfilled(q))
    expect(screen.getByText("Edited since the last run")).toBeInTheDocument()
  })

  it("is not stale after an edit that leaves the command as it was", () => {
    const q = query()
    // ALPHA is not sent under Z-score.
    renderForm({ ...q, params: { ...q.params, alpha: "0.1" } }, fulfilled(q))
    expect(screen.queryByText("Edited since the last run")).toBeNull()
  })

  it("says when it has not run", () => {
    renderForm(query())
    expect(screen.getByText("Not run yet")).toBeInTheDocument()
  })

  it("shows a running state", () => {
    const q = query()
    renderForm(q, fulfilled(q, { status: "pending" }))
    expect(screen.getByText("Running…")).toBeInTheDocument()
  })

  it("shows an unexplained run error", () => {
    const q = query()
    renderForm(q, fulfilled(q, { status: "failed", result: null, error: "ERR something broke" }))
    expect(screen.getByText("ERR something broke")).toBeInTheDocument()
  })

  it("leaves out the raw error when the page explains the missing command", () => {
    const q = query()
    renderForm(q, fulfilled(q, { status: "failed", result: null, resultCommand: null, error: "ERR unknown command" }), "TS.OUTLIERS")
    expect(screen.queryByText("ERR unknown command")).toBeNull()
  })
})
