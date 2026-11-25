import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { DateRangePicker } from "./date-range-picker"
import type { DateRange, PickerRange } from "@/utils/dateRange"

const HOUR = 3_600_000
// Instants built from local-time parts, so the fields read the same in any time zone.
const local = (day: number, hour: number, minute = 0, second = 0) => new Date(2026, 10, day, hour, minute, second).getTime()
const NOW = local(23, 22, 39, 38)
const LAST_HOUR: DateRange = { kind: "relative", durationMs: HOUR }

beforeEach(() => {
  // Only the clock: user-event's own timers keep running.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

interface PickerProps { allowAll?: boolean; shiftable?: boolean; stacked?: boolean; onLatest?: () => void }

function renderPicker(value: PickerRange, props: PickerProps = {}) {
  const onChange = vi.fn()
  const view = render(<DateRangePicker onChange={onChange} value={value} {...props} />)
  return {
    onChange,
    user: userEvent.setup(),
    rerender: (next: PickerRange) => view.rerender(<DateRangePicker onChange={onChange} value={next} {...props} />),
  }
}

const trigger = () => screen.getByRole("button", { name: /^Time range:/ })
const panel = () => screen.getByRole("dialog", { name: "Time range" })
const field = (name: "From" | "To") => screen.getByRole<HTMLInputElement>("textbox", { name })

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(trigger())
  return panel()
}

async function retype(user: ReturnType<typeof userEvent.setup>, name: "From" | "To", text: string) {
  await user.clear(field(name))
  await user.type(field(name), text)
}

describe("DateRangePicker trigger", () => {
  it.each<[string, DateRange, string]>([
    ["a preset", LAST_HOUR, "Last 1 hour"],
    ["another duration", { kind: "relative", durationMs: 45 * 60_000 }, "Last 45m"],
    ["an absolute range", { kind: "absolute", start: local(23, 21), end: local(23, 22) }, "2026-11-23 21:00:00 – 2026-11-23 22:00:00"],
    ["all data", { kind: "all" }, "All data"],
  ])("shows %s", (_name, value, shown) => {
    renderPicker(value)
    expect(trigger()).toHaveTextContent(shown)
    expect(trigger()).toHaveAttribute("aria-expanded", "false")
  })

  it("opens and closes the panel", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(trigger()).toHaveAttribute("aria-expanded", "true")
    await user.click(trigger())
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

describe("DateRangePicker panel", () => {
  it("fills From and To with the range ending now, and marks its preset", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(field("From")).toHaveValue("2026-11-23 21:39:38")
    expect(field("To")).toHaveValue("2026-11-23 22:39:38")
    expect(screen.getByRole("button", { name: "Last 1 hour" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Last 5 minutes" })).toHaveAttribute("aria-pressed", "false")
  })

  it("picks a relative preset and closes", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Last 7 days" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "relative", durationMs: 7 * 24 * HOUR })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(trigger()).toHaveFocus()
  })

  it("picks today as the whole local day", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Today" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "absolute", start: local(23, 0), end: local(24, 0) - 1 })
  })

  it("offers All data only where allowed", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(within(panel()).queryByRole("button", { name: "All data" })).toBeNull()
  })

  it("picks All data", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR, { allowAll: true })
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "All data" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "all" })
  })

  it("applies typed From and To as an absolute range", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await retype(user, "From", "2026-11-20 08:00:00")
    await retype(user, "To", "2026-11-21 08:30:15")
    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "absolute", start: local(20, 8), end: local(21, 8, 30, 15) })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("applies with Enter in a field", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await retype(user, "From", "2026-11-23 20:00:00{Enter}")
    expect(onChange).toHaveBeenCalledWith({ kind: "absolute", start: local(23, 20), end: NOW })
  })

  it("keeps a relative range when Apply is pressed with the fields untouched", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("refuses a date it cannot read", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await retype(user, "To", "2026-11-31 10:00:00")
    expect(field("To")).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByText("Enter a date and time as YYYY-MM-DD HH:mm:ss")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled()
  })

  it("refuses a From after To", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await retype(user, "From", "2026-11-24 00:00:00{Enter}")
    expect(screen.getByRole("alert")).toHaveTextContent("From must be before To")
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("discards the draft on Cancel, Escape and a click outside", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await retype(user, "From", "2026-11-20 08:00:00")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).toBeNull()

    await openPanel(user)
    expect(field("From")).toHaveValue("2026-11-23 21:39:38")
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(trigger()).toHaveFocus()

    await openPanel(user)
    await user.click(document.body)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("switches an absolute range to the same length ending now", async () => {
    const { onChange, user } = renderPicker({ kind: "absolute", start: local(20, 8), end: local(20, 11) })
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Switch to now" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "relative", durationMs: 3 * HOUR })
  })

  it("has no Switch to now for a range that already ends now", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(screen.queryByRole("button", { name: "Switch to now" })).toBeNull()
  })

  it("shows the browser's time zone", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(within(panel()).getByText(/^UTC[+-]\d{2}:\d{2}$/)).toBeInTheDocument()
  })
})

describe("DateRangePicker calendar", () => {
  it("sets a field's date from a day picked, keeping its time", async () => {
    const { onChange, user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Show From calendar" }))
    expect(screen.getByRole("button", { name: /November 23, 2026/ })).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: /November 2, 2026/ }))
    expect(field("From")).toHaveValue("2026-11-02 21:39:38")
    expect(screen.queryByRole("button", { name: /November 2, 2026/ })).toBeNull()
    expect(field("From")).toHaveFocus()

    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "absolute", start: local(2, 21, 39, 38), end: NOW })
  })

  it("moves between months", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Show To calendar" }))
    expect(screen.queryByRole("button", { name: "Show today" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Previous month" }))
    expect(screen.getByRole("button", { name: /October 31, 2026/ })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show today" }))
    expect(screen.getByRole("button", { name: /November 30, 2026/ })).toBeInTheDocument()
  })
})

describe("DateRangePicker shift buttons", () => {
  it("are left out unless asked for", () => {
    renderPicker(LAST_HOUR)
    expect(screen.queryByRole("button", { name: "Move time range back" })).toBeNull()
  })

  it("move the range by half its length", async () => {
    const range: DateRange = { kind: "absolute", start: local(23, 10), end: local(23, 12) }
    const { onChange, user } = renderPicker(range, { shiftable: true })
    await user.click(screen.getByRole("button", { name: "Move time range back" }))
    expect(onChange).toHaveBeenLastCalledWith({ kind: "absolute", start: local(23, 9), end: local(23, 11) })
    await user.click(screen.getByRole("button", { name: "Move time range forward" }))
    expect(onChange).toHaveBeenLastCalledWith({ kind: "absolute", start: local(23, 11), end: local(23, 13) })
  })

  it("are disabled for all data", () => {
    renderPicker({ kind: "all" }, { shiftable: true, allowAll: true })
    expect(screen.getByRole("button", { name: "Move time range back" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Move time range forward" })).toBeDisabled()
  })
})

describe("DateRangePicker Latest samples", () => {
  const LATEST: PickerRange = { kind: "latest" }

  it("is offered only where the page handles it", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(within(panel()).queryByRole("button", { name: "Latest samples" })).toBeNull()
  })

  it("is listed first, and picking it closes the panel without a range", async () => {
    const onLatest = vi.fn()
    const { onChange, user } = renderPicker(LAST_HOUR, { onLatest, allowAll: true })
    await openPanel(user)
    const quick = within(screen.getByRole("list", { name: "Quick ranges" })).getAllByRole("button")
    expect(quick[0]).toHaveAccessibleName("Latest samples")
    await user.click(quick[0])
    expect(onLatest).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("names the trigger and marks its entry while chosen", async () => {
    const { user } = renderPicker(LATEST, { onLatest: vi.fn() })
    expect(trigger()).toHaveAccessibleName("Time range: Latest samples")
    await openPanel(user)
    expect(screen.getByRole("button", { name: "Latest samples" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Last 1 hour" })).toHaveAttribute("aria-pressed", "false")
  })

  it("applies the untouched fields as the last hour's bounds", async () => {
    const { onChange, user } = renderPicker(LATEST, { onLatest: vi.fn() })
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Apply" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "absolute", start: NOW - HOUR, end: NOW })
  })

  it("disables the shift buttons", () => {
    renderPicker(LATEST, { onLatest: vi.fn(), shiftable: true })
    expect(screen.getByRole("button", { name: "Move time range back" })).toBeDisabled()
  })
})

describe("DateRangePicker stacked panel", () => {
  it("sits beside the quick ranges by default", async () => {
    const { user } = renderPicker(LAST_HOUR)
    await openPanel(user)
    expect(panel()).toHaveClass("sm:flex-row")
  })

  it("keeps to one column for a narrow column of the page", async () => {
    const { user } = renderPicker(LAST_HOUR, { stacked: true })
    await openPanel(user)
    expect(panel()).not.toHaveClass("sm:flex-row")
    expect(screen.getByRole("list", { name: "Quick ranges" })).not.toHaveClass("sm:w-44")
  })
})
