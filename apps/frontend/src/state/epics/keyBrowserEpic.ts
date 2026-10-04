import { tap, ignoreElements, filter, map } from "rxjs/operators"
import { merge } from "rxjs"
import { toast } from "sonner"
import {
  buildTimeSeriesQuery,
  isTimeSeriesType,
  type TimeSeriesElements
} from "@common/src/timeseries"
import { getSocket } from "./wsEpics"
import {
  getKeysRequested,
  getKeyTypeRequested,
  deleteKeyRequested,
  addKeyRequested,
  addKeyFailed,
  updateKeyRequested,
  getKeyElementsRequested,
  getKeyElementsFailed,
  updateKeyFulfilled,
  getTimeSeriesRangeRequested,
  getTimeSeriesRangeFailed
} from "../valkey-features/keys/keyBrowserSlice"
import { selectTimeSeriesRange } from "../valkey-features/keys/keyBrowserSelectors"
import { action$, select } from "../middleware/rxjsMiddleware/rxjsMiddleware"
import type { Store } from "@reduxjs/toolkit"

export const keyBrowserEpic = () =>
  merge(
    // for getting all keys (getKeys)
    action$.pipe(
      select(getKeysRequested),
      tap((action) => {
        const socket = getSocket()
        console.debug("Sending getKeys request to server...")
        socket.next(action)
      }),
    ),

    // for getting a key type and ttl (getKeyInfo)
    action$.pipe(
      select(getKeyTypeRequested),
      tap((action) => {
        const socket = getSocket()
        console.debug("Sending getKeyType request to server...")
        socket.next(action)
      }),
    ),

    // for deleting a key (deleteKey)
    action$.pipe(
      select(deleteKeyRequested),
      tap((action) => {
        const socket = getSocket()
        console.debug("Sending deleteKey request to server...")
        socket.next(action)
      }),
    ),

    // add new key (addKey)
    action$.pipe(
      select(addKeyRequested),
      tap((action) => {
        const socket = getSocket()
        console.debug("Sending addKey request to server...")
        socket.next(action)
      }),
    ),

    // handle addKey failure (addKeyFailed)
    action$.pipe(
      select(addKeyFailed),
      tap(({ payload }) => toast.error(`Failed to add key: ${payload.error}`)),
      ignoreElements(),
    ),

    // update existing key (updateKey)
    action$.pipe(
      select(updateKeyRequested),
      tap((action) => {
        const socket = getSocket()
        console.debug("Sending updateKey request to server...")
        socket.next(action)
      }),
    ),

    action$.pipe(
      select(getKeyElementsRequested),
      tap((action) => getSocket().next(action)),
    ),

    action$.pipe(
      select(getKeyElementsFailed),
      tap(({ payload }) => toast.error(`Failed to load more elements: ${payload.error}`)),
      ignoreElements(),
    ),
  )

export const timeSeriesRangeEpic = (store: Store) =>
  merge(
    action$.pipe(
      select(getTimeSeriesRangeRequested),
      tap((action) => getSocket().next(action)),
    ),

    action$.pipe(
      select(getTimeSeriesRangeFailed),
      tap(({ payload }) => toast.error(`Failed to query time series: ${payload.error}`)),
      ignoreElements(),
    ),

    // After samples are added/deleted or settings change, re-run the active range view
    // against the refreshed key so the chart reflects the edit.
    action$.pipe(
      select(updateKeyFulfilled),
      map(({ payload }) => ({
        connectionId: payload.connectionId,
        key: payload.key as { name: string; type?: string; elements?: TimeSeriesElements },
      })),
      filter(({ key }) => isTimeSeriesType(key.type) && key.elements != null),
      map(({ connectionId, key }) => ({
        connectionId,
        key,
        range: selectTimeSeriesRange(connectionId, key.name)(store.getState()),
      })),
      filter(({ range }) => range != null),
      tap(({ connectionId, key, range }) => {
        store.dispatch(getTimeSeriesRangeRequested({
          connectionId,
          key: key.name,
          view: range!.view,
          query: buildTimeSeriesQuery(range!.view, key.elements!),
        }))
      }),
      ignoreElements(),
    ),
  )
