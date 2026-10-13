import { useParams } from "react-router"

const useConnectionPath = (page: string): string => {
  const { id, clusterId } = useParams()
  return clusterId ? `/${clusterId}/${id}/${page}` : `/${id}/${page}`
}

// The Cardinality Explorer, PromQL Query, and MRANGE view have no sidebar entries; the TimeSeries page links to them.
export const useCardinalityPath = (): string => useConnectionPath("cardinality")
export const usePromqlPath = (): string => useConnectionPath("promql")
export const useMrangePath = (): string => useConnectionPath("mrange")
export const useTimeSeriesPath = (): string => useConnectionPath("timeseries")
