import { describe, it } from "node:test"
import assert from "node:assert"
import { validators } from "../key-validators"

describe("TimeSeries validator", () => {
  const validate = (fields: { tsRetention?: string; tsLabels?: string } = {}) =>
    validators.TimeSeries({ keyName: "temp", keyType: "TimeSeries", ...fields })

  it("accepts a key with no options", () => {
    assert.strictEqual(validate(), "")
  })

  it("accepts a retention and labels", () => {
    assert.strictEqual(validate({ tsRetention: "0", tsLabels: "sensor=1\nroom=kitchen" }), "")
  })

  it("requires a key name", () => {
    assert.strictEqual(validators.TimeSeries({ keyName: " ", keyType: "TimeSeries" }), "Key name is required;")
  })

  it("rejects a negative or fractional retention", () => {
    const error = "Retention must be a whole number of milliseconds (0 for no expiry);"
    assert.strictEqual(validate({ tsRetention: "-1" }), error)
    assert.strictEqual(validate({ tsRetention: "1.5" }), error)
    assert.strictEqual(validate({ tsRetention: "1h" }), error)
  })

  it("rejects malformed labels and labels without a value", () => {
    assert.strictEqual(validate({ tsLabels: "sensor" }), "Labels must be one name=value per line;")
    assert.strictEqual(validate({ tsLabels: "sensor=" }), "Label values cannot be empty;")
  })
})
