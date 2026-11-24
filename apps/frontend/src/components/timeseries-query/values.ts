import { conditionRule, type MrangeAggregator, type MrangeCondition } from "@common/src/timeseries-mrange"

// Field value helpers for the query field components, kept apart so those files export only components.

// A new aggregator keeps the old condition only where it still applies.
export const nextCondition = (aggregator: MrangeAggregator, condition: MrangeCondition | null): MrangeCondition | null => {
  const rule = conditionRule(aggregator)
  if (rule === "none") return null
  return condition ?? (rule === "required" ? { op: ">", value: "" } : null)
}

// Both bounds empty turns the filter off.
export const valueRange = (min: string, max: string): { min: string; max: string } | null =>
  (min.trim() || max.trim() ? { min, max } : null)
