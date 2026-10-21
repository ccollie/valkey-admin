import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { MrangeRangePicker } from "./mrange-range-picker"
import type { MrangeRange } from "@common/src/timeseries-mrange"

const HOUR = 3_600_000
const LAST_HOUR: MrangeRange = { kind: "relative", durationMs: HOUR }

// Instants built from local-time parts, so each reads as the same datetime-local text in any timezone.
// Every second is non-zero: an input normalizes ":00" seconds away.
const local = (minute: number, second: number) => new Date(2026, 9, 20, 1, minute, second).getTime()
const absolute = (start: number, end: number): MrangeRange => ({ kind: "absolute", start, end })

function renderPicker(range: MrangeRange) {
  const onChange = vi.fn()
  const view = render(<MrangeRangePicker onChange={onChange} range={range} />)
  return { onChange, rerender: (next: MrangeRange) => view.rerender(<MrangeRangePicker onChange={onChange} range={next} />) }
}

// What each input reads. jsdom writes a value with seconds as "…:50.000", where a browser leaves the
// milliseconds off, so they are dropped here.
const shown = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value.replace(/\.000$/, "")
const startInput = () => screen.getByLabelText<HTMLInputElement>("Start time")
const endInput = () => screen.getByLabelText<HTMLInputElement>("End time")
const start = () => shown("Start time")
const end = () => shown("End time")

describe("MrangeRangePicker", () => {
  it("shows an absolute range set from outside, with seconds", () => {
    const { rerender } = renderPicker(LAST_HOUR)
    rerender(absolute(local(10, 50), local(20, 50)))
    expect(screen.getByRole("combobox", { name: "Time range" })).toHaveValue("absolute")
    expect(start()).toBe("2026-10-20T01:10:50")
    expect(end()).toBe("2026-10-20T01:20:50")
  })

  it("lets both inputs step by the second", () => {
    renderPicker(absolute(local(10, 10), local(20, 20)))
    expect(startInput()).toHaveAttribute("step", "1")
    expect(endInput()).toHaveAttribute("step", "1")
  })

  it("follows one absolute range replaced by another from outside", () => {
    const { rerender } = renderPicker(absolute(local(10, 10), local(20, 20)))
    rerender(absolute(local(12, 5), local(13, 7)))
    expect(start()).toBe("2026-10-20T01:12:05")
    expect(end()).toBe("2026-10-20T01:13:07")
  })

  it("follows an absolute range set again after a relative one", () => {
    const range = absolute(local(10, 10), local(20, 20))
    const { rerender } = renderPicker(range)
    // A draft that does not apply: the start is after the end.
    fireEvent.change(startInput(), { target: { value: "2026-10-20T01:30:15" } })
    rerender(LAST_HOUR)
    rerender(range)
    expect(start()).toBe("2026-10-20T01:10:10")
  })

  it("keeps a draft that does not form a range yet", () => {
    const range = absolute(local(10, 10), local(20, 20))
    const { onChange, rerender } = renderPicker(range)
    fireEvent.change(startInput(), { target: { value: "2026-10-20T01:30:15" } })
    expect(onChange).not.toHaveBeenCalled()
    // The parent renders again with the range it already had.
    rerender({ ...range })
    expect(start()).toBe("2026-10-20T01:30:15")
  })

  it("applies a typed end and keeps it once the range comes back", () => {
    const { onChange, rerender } = renderPicker(absolute(local(10, 10), local(20, 20)))
    fireEvent.change(endInput(), { target: { value: "2026-10-20T01:25:30" } })
    expect(onChange).toHaveBeenCalledWith(absolute(local(10, 10), local(25, 30)))
    rerender(onChange.mock.calls[0][0])
    expect(start()).toBe("2026-10-20T01:10:10")
    expect(end()).toBe("2026-10-20T01:25:30")
  })

  it("leaves the input alone while the user's own edit comes back as the range", () => {
    // Records every value written to an input. Installed before the render, which captures the setter.
    const writes: [HTMLInputElement, string][] = []
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    vi.spyOn(HTMLInputElement.prototype, "value", "set").mockImplementation(function (this: HTMLInputElement, value: string) {
      writes.push([this, value])
      setter.call(this, value)
    })
    const { onChange, rerender } = renderPicker(absolute(local(10, 10), local(20, 20)))
    // An input omits zero seconds from its value.
    fireEvent.change(endInput(), { target: { value: "2026-10-20T01:25" } })
    expect(onChange).toHaveBeenCalledWith(absolute(local(10, 10), new Date(2026, 9, 20, 1, 25).getTime()))
    writes.length = 0
    rerender(onChange.mock.calls[0][0])
    // Writing the same time back with ":00" added would reset a field the user is still typing in.
    expect(writes.filter(([input]) => input === endInput())).toEqual([])
  })

  it.each([
    ["a relative range", LAST_HOUR],
    ["all data", { kind: "all" } as const],
  ])("shows no time inputs for %s", (_name, range) => {
    renderPicker(range)
    expect(screen.queryByLabelText("Start time")).toBeNull()
  })
})
