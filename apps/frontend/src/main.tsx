import { createRoot } from "react-dom/client"
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router"
import { Provider } from "react-redux"
import { lazy, Suspense, useEffect } from "react"
import App from "./App.tsx"
import { Dashboard } from "./components/dashboard/Dashboard.tsx"
import { store } from "./store.ts"
import history from "./history.ts"
import RequireConnection from "./components/RequireConnection.tsx"
import Settings from "./components/settings/Settings.tsx"
import LearnMore from "./components/learn-more/LearnMore.tsx"
import NotFound from "./components/not-found/NotFound.tsx"
import { KeyBrowser } from "./components/key-browser/KeyBrowser.tsx"
import { Cluster } from "./components/cluster-topology/Cluster.tsx"
import { WebSocketReconnect } from "./components/WebSocketReconnect.tsx"
import { ValkeyReconnect } from "./components/ValkeyReconnect.tsx"
import { SendCommand } from "@/components/send-command/SendCommand.tsx"
import { ActivityView } from "@/components/activity-view/ActivityView.tsx"
import { CardinalityExplorer } from "@/components/cardinality-explorer/CardinalityExplorer.tsx"
import { LoadingState } from "@/components/ui/loading-state.tsx"
import { TimeSeriesDashboard } from "@/components/timeseries-dashboard/TimeSeriesDashboard.tsx"
import { Connection } from "@/components/connection/Connection.tsx"
import "./css/index.css"

// The PromQL editor (CodeMirror) is large and only this page uses it, so it loads on first visit.
const PromqlQuery = lazy(() => import("@/components/promql-query/PromqlQuery.tsx").then((m) => ({ default: m.PromqlQuery })))
const promqlQuery = (
  <Suspense fallback={<LoadingState message="Loading PromQL editor..." />}>
    <PromqlQuery />
  </Suspense>
)

// The MRANGE view uses the same editor and charting, so it also loads on first visit.
const MrangeView = lazy(() => import("@/components/mrange-view/MrangeView.tsx").then((m) => ({ default: m.MrangeView })))
const mrangeView = (
  <Suspense fallback={<LoadingState message="Loading MRANGE view..." />}>
    <MrangeView />
  </Suspense>
)

// The RANGE view shares MRANGE's charting and query fields.
const RangeView = lazy(() => import("@/components/range-view/RangeView.tsx").then((m) => ({ default: m.RangeView })))
const rangeView = (
  <Suspense fallback={<LoadingState message="Loading RANGE view..." />}>
    <RangeView />
  </Suspense>
)

// The ANOMALIES view shares RANGE's key field and the series chart.
const AnomaliesView = lazy(() => import("@/components/anomalies-view/AnomaliesView.tsx").then((m) => ({ default: m.AnomaliesView })))
const anomaliesView = (
  <Suspense fallback={<LoadingState message="Loading ANOMALIES view..." />}>
    <AnomaliesView />
  </Suspense>
)

// eslint-disable-next-line react-refresh/only-export-components
const AppWithHistory = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const params = useParams()

  useEffect(() => {
    history.location = location
    history.navigate = navigate
    history.params = params
  }, [location, navigate, params])

  return (
    <Routes>
      <Route element={<App />}>
        <Route element={<Navigate replace to="/connect" />} path="/" />
        <Route element={<Connection />} path="/connect" />
        <Route element={<WebSocketReconnect />} path="/reconnect" />
        <Route element={<Settings />} path="/settings" />
        <Route element={<LearnMore />} path="/learnmore" />
        <Route element={<ValkeyReconnect />} path="/:id/valkey-reconnect" />
        
        {/* Routes with clusterId */}
        <Route element={<RequireConnection />}>
          <Route element={<Connection />} path="/:clusterId/:id/connect" />
          <Route element={<Dashboard />} path="/:clusterId/:id/dashboard" />
          <Route element={<SendCommand />} path="/:clusterId/:id/sendcommand" />
          <Route element={<KeyBrowser />} path="/:clusterId/:id/browse" />
          <Route element={<Cluster />} path="/:clusterId/:id/cluster-topology" />
          <Route element={<ActivityView />} path="/:clusterId/:id/activity" />
          <Route element={<TimeSeriesDashboard />} path="/:clusterId/:id/timeseries" />
          <Route element={<CardinalityExplorer />} path="/:clusterId/:id/cardinality" />
          <Route element={promqlQuery} path="/:clusterId/:id/promql" />
          <Route element={mrangeView} path="/:clusterId/:id/mrange" />
          <Route element={rangeView} path="/:clusterId/:id/range" />
          <Route element={anomaliesView} path="/:clusterId/:id/anomalies" />
          <Route element={<Settings />} path="/:clusterId/:id/settings" />
          <Route element={<LearnMore />} path="/:clusterId/:id/learnmore" />
        </Route>

        {/* Routes without clusterId */}
        <Route element={<RequireConnection />}>
          <Route element={<Connection />} path="/:id/connect" />
          <Route element={<Dashboard />} path="/:id/dashboard" />
          <Route element={<SendCommand />} path="/:id/sendcommand" />
          <Route element={<KeyBrowser />} path="/:id/browse" />
          <Route element={<ActivityView />} path="/:id/activity" />
          <Route element={<TimeSeriesDashboard />} path="/:id/timeseries" />
          <Route element={<CardinalityExplorer />} path="/:id/cardinality" />
          <Route element={promqlQuery} path="/:id/promql" />
          <Route element={mrangeView} path="/:id/mrange" />
          <Route element={rangeView} path="/:id/range" />
          <Route element={anomaliesView} path="/:id/anomalies" />
          <Route element={<Settings />} path="/:id/settings" />
          <Route element={<LearnMore />} path="/:id/learnmore" />
        </Route>

        <Route element={<NotFound />} path="*" />
      </Route>
    </Routes>
  )
}

createRoot(document.getElementById("root")!).render(
  // <StrictMode>
  <Provider store={store}>
    <HashRouter>
      <AppWithHistory />
    </HashRouter>
  </Provider>,
  // </StrictMode>,
)
