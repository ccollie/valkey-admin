import { describe, expect, it } from "vitest"
import {
  CALENDAR_PRESETS,
  describeRange,
  formatDateTime,
  localTimeZone,
  monthGrid,
  parseDateTime,
  presetLabel,
  shiftRange,
  withDate
} from "./dateRange"

const HOUR = 3_600_000
// Instants built from local-time parts, so they read the same in any time zone.
const local = (day: number, hour: number, minute = 0, second = 0) => new Date(2026, 10, day, hour, minute, second).getTime()
const NOW = local(23, 22, 39, 38)

describe("formatDateTime and parseDateTime", () => {
  it("write and read local time with seconds", () => {
    expect(formatDateTime(NOW)).toBe("2026-11-23 22:39:38")
    expect(parseDateTime("2026-11-23 22:39:38")).toBe(NOW)
  })

  it("read an ISO-style T separator and a time without seconds", () => {
    expect(parseDateTime("2026-11-23T22:39:38")).toBe(NOW)
    expect(parseDateTime("2026-11-23 22:39")).toBe(local(23, 22, 39))
  })

  it.each([
    ["an empty field", ""],
    ["a partial date", "2026-11-23"],
    ["a month 13", "2026-13-01 00:00:00"],
    ["a day past the month's end", "2026-11-31 00:00:00"],
    ["an hour 24", "2026-11-23 24:00:00"],
    ["words", "yesterday"],
  ])("refuse %s", (_name, text) => {
    expect(parseDateTime(text)).toBeNull()
  })
})

describe("describeRange", () => {
  it("names a preset duration by its label", () => {
    expect(describeRange({ kind: "relative", durationMs: 30 * 60_000 }, NOW)).toBe("Last 30 minutes")
    expect(describeRange({ kind: "relative", durationMs: 7 * 24 * HOUR }, NOW)).toBe("Last 7 days")
  })

  it("writes any other duration as a Prometheus duration", () => {
    expect(describeRange({ kind: "relative", durationMs: 90 * 60_000 }, NOW)).toBe("Last 1h30m")
  })

  it("names today and yesterday", () => {
    for (const preset of CALENDAR_PRESETS) {
      expect(describeRange(preset.range(NOW), NOW)).toBe(preset.label)
    }
  })

  it("shows both ends of an absolute range", () => {
    expect(describeRange({ kind: "absolute", start: local(23, 22, 9, 38), end: NOW }, NOW))
      .toBe("2026-11-23 22:09:38 – 2026-11-23 22:39:38")
  })

  it("names all data", () => {
    expect(describeRange({ kind: "all" }, NOW)).toBe("All data")
  })
})

describe("CALENDAR_PRESETS", () => {
  it("covers whole local days", () => {
    const [today, yesterday] = CALENDAR_PRESETS.map((p) => p.range(NOW))
    expect(today).toEqual({ kind: "absolute", start: local(23, 0), end: local(24, 0) - 1 })
    expect(yesterday).toEqual({ kind: "absolute", start: local(22, 0), end: local(23, 0) - 1 })
  })

  it("is no longer today the next day", () => {
    const today = CALENDAR_PRESETS[0].range(NOW)
    expect(presetLabel(today, local(24, 9))).toBe("Yesterday")
  })
})

describe("shiftRange", () => {
  it("moves an absolute range by half its length", () => {
    const range = { kind: "absolute" as const, start: local(23, 10), end: local(23, 12) }
    expect(shiftRange(range, -1, NOW)).toEqual({ kind: "absolute", start: local(23, 9), end: local(23, 11) })
    expect(shiftRange(range, 1, NOW)).toEqual({ kind: "absolute", start: local(23, 11), end: local(23, 13) })
  })

  it("fixes a relative range at now before moving it", () => {
    expect(shiftRange({ kind: "relative", durationMs: 2 * HOUR }, -1, NOW))
      .toEqual({ kind: "absolute", start: NOW - 3 * HOUR, end: NOW - HOUR })
  })

  it("leaves all data alone", () => {
    expect(shiftRange({ kind: "all" }, 1, NOW)).toEqual({ kind: "all" })
  })
})

describe("monthGrid", () => {
  it("lays November 2026 out from Sunday, with the 1st on a Sunday", () => {
    const cells = monthGrid(2026, 10)
    expect(cells).toHaveLength(42)
    expect(cells[0]).toBe(local(1, 0))
    expect(cells[29]).toBe(local(30, 0))
    expect(cells[30]).toBeNull()
  })

  it("leaves the days before the 1st empty", () => {
    // October 2026 starts on a Thursday.
    const cells = monthGrid(2026, 9)
    expect(cells.slice(0, 4)).toEqual([null, null, null, null])
    expect(cells[4]).toBe(new Date(2026, 9, 1).getTime())
  })
})

describe("withDate", () => {
  it("keeps the time of day on the new date", () => {
    expect(withDate(NOW, local(2, 0))).toBe(local(2, 22, 39, 38))
  })
})

describe("localTimeZone", () => {
  it("gives an offset from UTC", () => {
    expect(localTimeZone(NOW).offset).toMatch(/^UTC[+-]\d{2}:\d{2}$/)
    expect(localTimeZone(NOW).name).not.toBe("")
  })
})
