import { describe, it } from "node:test"
import assert from "node:assert"
import { formatPrometheusDuration, parsePrometheusDuration } from "../timeseries-duration"

describe("Prometheus durations", () => {
  it("parses and formats durations", () => {
    assert.strictEqual(parsePrometheusDuration("1h30m"), 5_400_000)
    assert.strictEqual(parsePrometheusDuration("0"), 0)
    assert.strictEqual(parsePrometheusDuration("1x"), null)
    assert.strictEqual(formatPrometheusDuration(5_400_000), "1h30m")
    assert.strictEqual(formatPrometheusDuration(90 * 86_400_000), "90d")
    assert.strictEqual(formatPrometheusDuration(14 * 86_400_000), "2w")
  })
})
