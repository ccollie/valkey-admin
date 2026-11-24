import { aggregatorToken, type MrangeAggregation } from "@common/src/timeseries-mrange"

// "avg 1m", "countif>5 30s", or "raw" without aggregation.
export const describeAggregation = (aggregation: MrangeAggregation | null): string =>
  aggregation ? `${aggregatorToken(aggregation.aggregator, aggregation.condition)} ${aggregation.bucket.trim()}` : "raw"
