import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { LOCAL_STORAGE, NOT_CONNECTED, SESSION_STORAGE, VALKEY } from "@common/src/constants"
import { buildNormalizedConnectionId } from "@common/src/connection-id"
import { rxjsMiddleware } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import connectionReducer, {
  connectPending,
  deleteConnection,
  standaloneConnectFulfilled,
  type ConnectionDetails,
  type ConnectionState
} from "../valkey-features/connection/connectionSlice"
import promqlReducer, { favoriteToggled, pageOpened, queryExecuted, type PromqlQueryLists } from "../valkey-features/promql/promqlSlice"
import { connectionEpic, deleteConnectionEpic, persistPromqlQueriesEpic } from "./valkeyEpics"
import type { Subscription } from "rxjs"

vi.mock("./wsEpics", () => ({ getSocket: () => ({ next: vi.fn() }) }))

const details: ConnectionDetails = { host: "h", port: "6379", tls: false, verifyTlsCertificate: false, endpointType: "node", db: 0 }
const record = (extra: object = {}) =>
  ({ connectionDetails: details, status: NOT_CONNECTED, connectionHistory: [], searchableText: "h", ...extra })
const connection = { ...record(), errorMessage: null } as ConnectionState
const lists: PromqlQueryLists = { session: ["up"], saved: ["up", "sum(x)"], favorites: ["sum(x)"] }

const stored = () => JSON.parse(localStorage.getItem(LOCAL_STORAGE.VALKEY_CONNECTIONS) ?? "{}")
const storedSession = () => JSON.parse(sessionStorage.getItem(SESSION_STORAGE.PROMQL_HISTORY) ?? "{}")
const store = (queryLists: Record<string, PromqlQueryLists> = {}, connections: Record<string, ConnectionState> = { c1: connection }) =>
  configureStore({
    reducer: { [VALKEY.CONNECTION.name]: connectionReducer, [VALKEY.PROMQL.name]: promqlReducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware({ thunk: false, serializableCheck: false }).concat(rxjsMiddleware),
    preloadedState: { [VALKEY.CONNECTION.name]: { connections }, [VALKEY.PROMQL.name]: { connections: {}, queryLists } },
  })
type TestStore = ReturnType<typeof store>

let subscriptions: Subscription[] = []
const withEpics = (s: TestStore) => {
  subscriptions = [persistPromqlQueriesEpic(s).subscribe(), connectionEpic(s).subscribe(), deleteConnectionEpic().subscribe()]
  return s
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => subscriptions.forEach((s) => s.unsubscribe()))

describe("PromQL query history persistence", () => {
  it("keeps the saved history and favorites in the connection's record, and the session list in sessionStorage", () => {
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({ c1: record() }))
    const s = withEpics(store())
    s.dispatch(pageOpened({ connectionId: "c1" }))
    const panelId = s.getState()[VALKEY.PROMQL.name].connections.c1.panels[0].id
    s.dispatch(queryExecuted({ connectionId: "c1", panelId, expr: "up" }))
    s.dispatch(favoriteToggled({ connectionId: "c1", expr: "up" }))

    expect(stored().c1).toEqual(record({ promqlQueries: { saved: ["up"], favorites: ["up"] } }))
    expect(storedSession()).toEqual({ c1: ["up"] })
  })

  it("writes nothing for a connection that is not stored", () => {
    withEpics(store()).dispatch(favoriteToggled({ connectionId: "c1", expr: "up" }))
    expect(stored()).toEqual({})
  })

  it("keeps them when a reconnect rewrites the record", () => {
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({ c1: record({ promqlQueries: lists }) }))
    withEpics(store({ c1: lists })).dispatch(standaloneConnectFulfilled({ connectionId: "c1", connectionDetails: details }))
    expect(stored().c1.promqlQueries).toEqual({ saved: lists.saved, favorites: lists.favorites })
  })

  it("deletes them with the connection", () => {
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({ c1: record({ promqlQueries: lists }), c2: record() }))
    sessionStorage.setItem(SESSION_STORAGE.PROMQL_HISTORY, JSON.stringify({ c1: lists.session }))
    withEpics(store({ c1: lists })).dispatch(deleteConnection({ connectionId: "c1" }))
    expect(Object.keys(stored())).toEqual(["c2"])
    expect(storedSession()).toEqual({})
  })

  it("carries them over an edit that changes the connection id", () => {
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({ c1: record({ promqlQueries: lists }) }))
    const s = withEpics(store({ c1: lists }))
    s.dispatch(deleteConnection({ connectionId: "c1", silent: true }))
    s.dispatch(connectPending({ connectionId: "c2", connectionDetails: details, isEdit: true, previousConnectionId: "c1" }))
    s.dispatch(standaloneConnectFulfilled({ connectionId: "c2", connectionDetails: details }))

    expect(Object.keys(stored())).toEqual(["c2"])
    expect(stored().c2.promqlQueries).toEqual({ saved: lists.saved, favorites: lists.favorites })
    expect(storedSession()).toEqual({ c2: lists.session })
  })
})

describe("PromQL query history restore", () => {
  // Loading re-keys saved connections to their normalized id, so these are stored under it.
  const id = buildNormalizedConnectionId(details.host, details.port, details.db)
  const restored = async () => {
    vi.resetModules()
    const { default: reducer } = await import("../valkey-features/promql/promqlSlice")
    return reducer(undefined, { type: "init" }).queryLists
  }

  it("restores the lists of stored connections only, skipping anything malformed", async () => {
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({
      [id]: record({ promqlQueries: { saved: ["up", 3, ""], favorites: "sum(x)" } }),
      c2: record(),
    }))
    sessionStorage.setItem(SESSION_STORAGE.PROMQL_HISTORY, JSON.stringify({ [id]: ["up"], deleted: ["up"] }))
    expect(await restored()).toEqual({ [id]: { session: ["up"], saved: ["up"], favorites: [] } })
  })

  it("drops a session history that is not JSON", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    localStorage.setItem(LOCAL_STORAGE.VALKEY_CONNECTIONS, JSON.stringify({ [id]: record({ promqlQueries: lists }) }))
    sessionStorage.setItem(SESSION_STORAGE.PROMQL_HISTORY, "{")
    expect(await restored()).toEqual({ [id]: { session: [], saved: lists.saved, favorites: lists.favorites } })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
