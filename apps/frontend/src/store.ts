import { configureStore } from "@reduxjs/toolkit"
import { VALKEY } from "@common/src/constants.ts"
import { rxjsMiddleware } from "./state/middleware/rxjsMiddleware/rxjsMiddleware"
import { registerEpics } from "./state/epics/rootEpic"
import { purgeUnencryptedPasswords } from "./state/purgeUnencryptedPasswords"
import wsConnectionReducer from "@/state/wsconnection/wsConnectionSlice"
import valkeyConnectionReducer from "@/state/valkey-features/connection/connectionSlice.ts"
import clusterReducer from "@/state/valkey-features/cluster/clusterSlice"
import valkeyCommandReducer from "@/state/valkey-features/command/commandSlice.ts"
import valkeyInfoReducer from "@/state/valkey-features/info/infoSlice.ts"
import keyBrowserReducer from "@/state/valkey-features/keys/keyBrowserSlice.ts"
import hotKeysReducer from "@/state/valkey-features/hotkeys/hotKeysSlice.ts"
import bigKeysReducer from "@/state/valkey-features/bigkeys/bigKeysSlice.ts"
import cardinalityReducer from "@/state/valkey-features/cardinality/cardinalitySlice.ts"
import promqlReducer from "@/state/valkey-features/promql/promqlSlice.ts"
import mrangeReducer from "@/state/valkey-features/mrange/mrangeSlice.ts"
import rangeReducer from "@/state/valkey-features/range/rangeSlice.ts"
import anomaliesReducer from "@/state/valkey-features/anomalies/anomaliesSlice.ts"
import timeSeriesDashboardReducer from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice.ts"
import commandLogsReducer from "@/state/valkey-features/commandlogs/commandLogsSlice"
import configReducer from "@/state/valkey-features/config/configSlice"
import cpuReducer from "@/state/valkey-features/cpu/cpuSlice.ts"
import memoryReducer from "@/state/valkey-features/memory/memorySlice.ts"
import monitorReducer from "@/state/valkey-features/monitor/monitorSlice.ts"
import topologyReducer from "@/state/valkey-features/topology/topologySlice.ts"

export const store = configureStore({
  reducer: {
    websocket: wsConnectionReducer,
    [VALKEY.CONNECTION.name]: valkeyConnectionReducer,
    [VALKEY.COMMAND.name]: valkeyCommandReducer,
    [VALKEY.STATS.name]: valkeyInfoReducer,
    [VALKEY.KEYS.name]: keyBrowserReducer,
    [VALKEY.CLUSTER.name]: clusterReducer,
    [VALKEY.HOTKEYS.name]: hotKeysReducer,
    [VALKEY.BIGKEYS.name]: bigKeysReducer,
    [VALKEY.CARDINALITY.name]: cardinalityReducer,
    [VALKEY.PROMQL.name]: promqlReducer,
    [VALKEY.MRANGE.name]: mrangeReducer,
    [VALKEY.RANGE.name]: rangeReducer,
    [VALKEY.ANOMALIES.name]: anomaliesReducer,
    [VALKEY.TIMESERIES_DASHBOARD.name]: timeSeriesDashboardReducer,
    [VALKEY.COMMANDLOGS.name]: commandLogsReducer,
    [VALKEY.CONFIG.name]: configReducer,
    [VALKEY.CPU.name]: cpuReducer,
    [VALKEY.MEMORY.name]: memoryReducer,
    [VALKEY.MONITOR.name]: monitorReducer,
    [VALKEY.TOPOLOGY.name]: topologyReducer,
  },
  middleware: (getDefaultMiddleware) => {
    return getDefaultMiddleware({
      thunk: false,
    }).concat(rxjsMiddleware)
  },
  devTools: true,
})

registerEpics(store)
void purgeUnencryptedPasswords(store)

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
