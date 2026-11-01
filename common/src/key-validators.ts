import { KEY_TYPES } from "./constants.js"
import { parseTimeSeriesLabels } from "./timeseries.js"
interface ValidationData {
  keyName: string
  keyType: string
  value?: string
  ttl?: number
  hashFields?: Array<{ field: string; value: string }>
  listFields?: string[]
  setFields?: string[]
  zsetFields?: Array<{ key: string; value: string }>
  streamFields?: Array<{ field: string; value: string }>
  tsRetention?: string
  tsLabels?: string
}

interface ValidationRule {
  validatorFn: (key: ValidationData) => boolean
  error: string
}

const isBlank = (value: string | undefined | null): boolean =>
  !value || value.trim().length === 0

const isNotBlank = (value: string | undefined | null): boolean =>
  !isBlank(value)

const TtlSpec: ValidationRule[] = [
  {
    validatorFn: (key) => isNotBlank(key.ttl?.toString()) && (isNaN(key.ttl!) || key.ttl! < -1),
    error: "TTL is not a valid number (-1 for no expiration, or a positive number)",
  },
]

const BaseSpec: ValidationRule[] = [
  ...TtlSpec,
  { validatorFn: (key) => isBlank(key.keyName?.trim()), error: "Key name is required" },
]

export const StringSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.STRING && isBlank(key.value),
    error: "Value is required for string type",
  },
]

export const HashSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.HASH &&
      (!key.hashFields || key.hashFields.filter((field) =>
        isNotBlank(field.field) && isNotBlank(field.value),
      ).length === 0),
    error: "At least one field-value pair is required for hash type",
  },
]

export const ListSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.LIST &&
      (!key.listFields || key.listFields.filter((field) =>
        isNotBlank(field),
      ).length === 0),
    error: "At least one value is required for list type",
  },
]

export const SetSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.SET &&
      (!key.setFields || key.setFields.filter((field) =>
        isNotBlank(field),
      ).length === 0),
    error: "At least one value is required for set type",
  },
]

export const ZSetSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.ZSET &&
      (!key.zsetFields || key.zsetFields.filter((field) =>
        isNotBlank(field.key) && isNotBlank(field.value),
      ).length === 0),
    error: "At least one key-value (member-score) pair is required for zset type",
  },
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.ZSET && key.zsetFields ?
      key.zsetFields.some((field) =>
        isNotBlank(field.key) && isNotBlank(field.value) && isNaN(parseFloat(field.value)),
      ) : false,
    error: "All score values must be valid numbers for zset type",
  },
]

export const StreamSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.STREAM &&
      (!key.streamFields || key.streamFields.filter((field) =>
        isNotBlank(field.field) && isNotBlank(field.value),
      ).length === 0),
    error: "At least one field-value pair is required for stream type",
  },
]

export const JsonSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.JSON && isBlank(key.value),
    error: "JSON value is required",
  },
  {
    // Returns true if validation fails (i.e., JSON is invalid or can not be parsed)
    validatorFn: (key) => {
      if (key.keyType === KEY_TYPES.JSON && isNotBlank(key.value)) {
        try {
          JSON.parse(key.value!)
          return false // JSON is valid, no error
        } catch {
          return true // JSON is invalid, has error
        }
      }
      return false
    },
    error: "Invalid JSON format. Please enter valid JSON data",
  },
]

const tsLabels = (key: ValidationData) => parseTimeSeriesLabels(key.tsLabels ?? "")

export const TimeSeriesSpec: ValidationRule[] = [
  ...BaseSpec,
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.TIMESERIES && isNotBlank(key.tsRetention) &&
      !(Number.isInteger(Number(key.tsRetention)) && Number(key.tsRetention) >= 0),
    error: "Retention must be a whole number of milliseconds (0 for no expiry)",
  },
  {
    validatorFn: (key) => key.keyType === KEY_TYPES.TIMESERIES && "error" in tsLabels(key),
    error: "Labels must be one name=value per line",
  },
  {
    // The module rejects a label with an empty value
    validatorFn: (key) => {
      if (key.keyType !== KEY_TYPES.TIMESERIES) return false
      const parsed = tsLabels(key)
      return "labels" in parsed && Object.values(parsed.labels).some(isBlank)
    },
    error: "Label values cannot be empty",
  },
]

export const validate = (spec: ValidationRule[]) => (key: ValidationData): string =>
  spec
    .filter(({ validatorFn }) => validatorFn(key))
    .reduce((acc, { error }) => acc ? `${acc}${error}; ` : `${error}; `, "")
    .trim()

// main validators
export const validators = {
  "String": validate(StringSpec),
  "Hash": validate(HashSpec),
  "List": validate(ListSpec),
  "Set": validate(SetSpec),
  "ZSet": validate(ZSetSpec),
  "Stream": validate(StreamSpec),
  "JSON": validate(JsonSpec),
  "TimeSeries": validate(TimeSeriesSpec),
  "undefined": () => "Key type is required",
  "Select key type": () => "Please select a key type",
}
