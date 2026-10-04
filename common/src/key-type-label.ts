// Module types report their internal TYPE names; show the name users know instead.
const MODULE_TYPE_LABELS: Record<string, string> = {
  "rejson-rl": "json",
  "tsdb-type": "timeseries",
}

export const keyTypeLabel = (type: string): string => MODULE_TYPE_LABELS[type.toLowerCase()] ?? type
