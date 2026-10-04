import { useParams } from "react-router"

// The Cardinality Explorer has no sidebar entry; the TimeSeries page links to it.
export function useCardinalityPath(): string {
  const { id, clusterId } = useParams()
  return clusterId ? `/${clusterId}/${id}/cardinality` : `/${id}/cardinality`
}
