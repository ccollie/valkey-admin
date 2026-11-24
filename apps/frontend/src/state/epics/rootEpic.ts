import { merge } from "rxjs"
import { wsConnectionEpic } from "./wsEpics"
import {
  connectionEpic,
  sendRequestEpic,
  persistCommandsEpic,
  setDataEpic,
  deleteConnectionEpic,
  updateConnectionDetailsEpic,
  autoReconnectEpic,
  autoResumeEpic,
  valkeyRetryEpic,
  getHotKeysEpic,
  getBigKeysEpic,
  getCardinalityEpic,
  getPromqlEpic,
  getMrangeEpic,
  getRangeEpic,
  persistPromqlQueriesEpic,
  getTimeSeriesDashboardEpic,
  timeSeriesDashboardPollingEpic,
  timeSeriesMetricsResetEpic,
  getCommandLogsEpic,
  updateConfigEpic,
  getCpuUsageEpic,
  getMemoryUsageEpic,
  monitorEpic,
  metricsReadinessRetryEpic,
  clusterDataPollingEpic
} from "./valkeyEpics"
import { keyBrowserEpic, timeSeriesRangeEpic } from "./keyBrowserEpic"
import type { Store } from "@reduxjs/toolkit"

export const registerEpics = (store: Store) => {
  merge(
    wsConnectionEpic(store),
    connectionEpic(store),
    autoReconnectEpic(store),
    autoResumeEpic(store),
    valkeyRetryEpic(store),
    deleteConnectionEpic(),
    updateConnectionDetailsEpic(store),
    sendRequestEpic(),
    persistCommandsEpic(store),
    setDataEpic(store),
    getHotKeysEpic(store),
    getBigKeysEpic(),
    getCardinalityEpic(),
    getPromqlEpic(),
    getMrangeEpic(),
    getRangeEpic(),
    persistPromqlQueriesEpic(store),
    getTimeSeriesDashboardEpic(),
    timeSeriesDashboardPollingEpic(),
    timeSeriesMetricsResetEpic(),
    getCommandLogsEpic(),
    updateConfigEpic(),
    keyBrowserEpic(),
    timeSeriesRangeEpic(store),
    getCpuUsageEpic(),
    getMemoryUsageEpic(),
    monitorEpic(),
    metricsReadinessRetryEpic(store),
    clusterDataPollingEpic(),
  ).subscribe({
    error: (err) => console.error("Epic error:", err),
  })
}
