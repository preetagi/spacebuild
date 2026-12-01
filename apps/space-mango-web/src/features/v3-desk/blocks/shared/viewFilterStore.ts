import { useSyncExternalStore } from "react"
import type { ViewFilterState } from "./types"

export const EMPTY_VIEW_FILTER: ViewFilterState = {
  search: "",
  status: "",
  tag: "",
  dateFrom: "",
  dateTo: "",
}

const viewFilterStoreMap = new Map<string, ViewFilterState>()
const viewFilterListeners = new Map<string, Set<() => void>>()

function getScopedViewFilter(scopeKey: string): ViewFilterState {
  return viewFilterStoreMap.get(scopeKey) ?? EMPTY_VIEW_FILTER
}

function setScopedViewFilter(scopeKey: string, next: ViewFilterState) {
  viewFilterStoreMap.set(scopeKey, next)
  const subs = viewFilterListeners.get(scopeKey)
  if (subs) {
    for (const cb of subs) cb()
  }
}

function subscribeScopedViewFilter(scopeKey: string, listener: () => void): () => void {
  let subs = viewFilterListeners.get(scopeKey)
  if (!subs) {
    subs = new Set()
    viewFilterListeners.set(scopeKey, subs)
  }
  subs.add(listener)
  return () => {
    subs?.delete(listener)
    if (subs && subs.size === 0) {
      viewFilterListeners.delete(scopeKey)
    }
  }
}

export function useViewFilter(
  scopeKey: string,
  controlledFilter?: ViewFilterState,
  onControlledChange?: (next: ViewFilterState) => void,
): [ViewFilterState, (next: ViewFilterState) => void] {
  const storeFilter = useSyncExternalStore(
    (listener) => subscribeScopedViewFilter(scopeKey, listener),
    () => getScopedViewFilter(scopeKey),
    () => EMPTY_VIEW_FILTER,
  )

  if (controlledFilter !== undefined && onControlledChange) {
    return [controlledFilter, onControlledChange]
  }
  return [storeFilter, (next) => setScopedViewFilter(scopeKey, next)]
}
