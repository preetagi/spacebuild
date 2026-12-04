import { useCallback, useEffect, useRef, useState } from "react"
import { getSpace, type RequestOptions } from "../api"
import {
  DEFAULT_SPACE_CLUSTER_WIDTH,
  cardAccessForRole,
  computeFitAllViewport,
  computeNextLeftSpaceOrigin,
  computePanToSpaceOrigin,
} from "./desk-helpers"
import type {
  CanvasCommand,
  CanvasContextPayload,
  CanvasPoint,
  CanvasSpaceSummary,
  DeskLayoutMode,
  SpaceDetailResponse,
  SpaceSummary,
} from "./ui-types"

const CANVAS_SPACES_STORAGE_KEY = "spacemango:canvas-spaces"
const CANVAS_ORIGINS_STORAGE_KEY = "spacemango:canvas-origins"
const DEFAULT_CANVAS_ZOOM = 0.92
const MIN_CANVAS_ZOOM = 0.45
const MAX_CANVAS_ZOOM = 1.5
const PAN_ANIMATION_MS = 300
const MAX_CONTEXT_SPACES = 16
const MAX_CONTEXT_CARDS_PER_SPACE = 24
const DEFAULT_VIEWPORT_SIZE = { width: 1200, height: 760 }

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function isFinitePoint(point: unknown): point is CanvasPoint {
  if (!point || typeof point !== "object") return false
  const candidate = point as Partial<CanvasPoint>
  return isFiniteNumber(candidate.x) && isFiniteNumber(candidate.y)
}

function sanitizePoint(point: unknown, fallback: CanvasPoint = { x: 0, y: 0 }): CanvasPoint {
  if (!isFinitePoint(point)) return { x: normalizeZero(fallback.x), y: normalizeZero(fallback.y) }
  return { x: normalizeZero(point.x), y: normalizeZero(point.y) }
}

function clampCanvasZoom(zoom: unknown, fallback = DEFAULT_CANVAS_ZOOM): number {
  const safe = isFiniteNumber(zoom) ? zoom : fallback
  return Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, safe))
}

function buildActorStorageKey(baseKey: string, actorId?: string | null): string {
  const trimmed = typeof actorId === "string" ? actorId.trim() : ""
  return trimmed ? `${baseKey}:${trimmed}` : baseKey
}

function loadStoredCanvasOrder(actorId?: string | null): string[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(buildActorStorageKey(CANVAS_SPACES_STORAGE_KEY, actorId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const result: string[] = []
    for (const item of parsed) {
      if (typeof item === "string" && item.trim() && !seen.has(item.trim())) {
        const id = item.trim()
        seen.add(id)
        result.push(id)
      }
    }
    return result
  } catch {
    return []
  }
}

function loadStoredCanvasOrigins(actorId?: string | null): Record<string, CanvasPoint> {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.localStorage.getItem(buildActorStorageKey(CANVAS_ORIGINS_STORAGE_KEY, actorId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object") return {}
    const result: Record<string, CanvasPoint> = {}
    for (const [spaceId, pt] of Object.entries(parsed)) {
      if (spaceId && isFinitePoint(pt)) {
        result[spaceId] = sanitizePoint(pt)
      }
    }
    return result
  } catch {
    return {}
  }
}

function persistCanvasOrder(actorId: string | null | undefined, order: string[]): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      buildActorStorageKey(CANVAS_SPACES_STORAGE_KEY, actorId),
      JSON.stringify(order),
    )
  } catch {
    // Ignore storage quota errors
  }
}

function persistCanvasOrigins(
  actorId: string | null | undefined,
  origins: Record<string, CanvasPoint>,
): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(
      buildActorStorageKey(CANVAS_ORIGINS_STORAGE_KEY, actorId),
      JSON.stringify(origins),
    )
  } catch {
    // Ignore storage quota errors
  }
}

function loadStoredCardPositions(spaceId: string): Record<string, CanvasPoint> {
  if (typeof window === "undefined" || !spaceId) return {}
  try {
    const raw = window.localStorage.getItem(`spacemango:canvas-pos:${spaceId}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object") return {}
    const result: Record<string, CanvasPoint> = {}
    let count = 0
    for (const [cardId, pt] of Object.entries(parsed)) {
      if (count >= MAX_CONTEXT_CARDS_PER_SPACE) break
      if (cardId && isFinitePoint(pt)) {
        result[cardId] = sanitizePoint(pt)
        count += 1
      }
    }
    return result
  } catch {
    return {}
  }
}

function clearStoredCardPositions(spaceId: string): void {
  if (typeof window === "undefined" || !spaceId) return
  try {
    window.localStorage.removeItem(`spacemango:canvas-pos:${spaceId}`)
  } catch {
    // Ignore storage errors
  }
}

export type UseCanvasSpacesOptions = {
  actorId?: string | null
  activeSpaceId?: string
  activeSpaceDetail?: SpaceDetailResponse | null
  spaces?: SpaceSummary[]
  shareToken?: string
  reqOpts?: (signal?: AbortSignal) => RequestOptions
  viewportSize?: { width: number; height: number }
  onSelectActiveSpace?: (spaceId: string) => void | Promise<void>
  onChangeLayoutMode?: (mode: DeskLayoutMode) => void
  onBannerError?: (message: string) => void
}

export type ExecuteCanvasCommandsHelpers = {
  onChangeLayoutMode?: (mode: DeskLayoutMode) => void
  onSelectActiveSpace?: (spaceId: string) => void | Promise<void>
  onFocusCard?: (spaceId: string, cardId: string) => void | Promise<void>
  viewportSize?: { width: number; height: number }
}

/**
 * Manages multi-Space Infinite Canvas state (mounted Spaces, spatial origins,
 * pan/zoom viewport, smooth programmatic panning, bounded Nebula context, and
 * canvas command execution), persisted per actor in localStorage.
 */
export function useCanvasSpaces(options: UseCanvasSpacesOptions = {}) {
  const {
    actorId,
    activeSpaceId = "",
    activeSpaceDetail = null,
    spaces = [],
    shareToken = "",
    reqOpts,
    viewportSize,
    onSelectActiveSpace,
    onChangeLayoutMode,
    onBannerError,
  } = options

  const [canvasSpaceOrder, setCanvasSpaceOrder] = useState<string[]>(() =>
    shareToken ? [] : loadStoredCanvasOrder(actorId),
  )
  const [canvasSpacesById, setCanvasSpacesById] = useState<Record<string, SpaceDetailResponse>>({})
  const [canvasSpaceOrigins, setCanvasSpaceOrigins] = useState<Record<string, CanvasPoint>>(() =>
    shareToken ? {} : loadStoredCanvasOrigins(actorId),
  )
  const [pan, setPanState] = useState<CanvasPoint>({ x: 0, y: 0 })
  const [zoom, setZoomState] = useState<number>(DEFAULT_CANVAS_ZOOM)
  const [panAnimating, setPanAnimating] = useState<boolean>(false)
  const [layoutRevision, setLayoutRevision] = useState<number>(0)

  const orderRef = useRef<string[]>(canvasSpaceOrder)
  const spacesByIdRef = useRef<Record<string, SpaceDetailResponse>>(canvasSpacesById)
  const originsRef = useRef<Record<string, CanvasPoint>>(canvasSpaceOrigins)
  const panRef = useRef<CanvasPoint>(pan)
  const zoomRef = useRef<number>(zoom)
  const actorIdRef = useRef<string | null | undefined>(actorId)
  const panTimerRef = useRef<number | null>(null)
  const inFlightFetchesRef = useRef<Map<string, Promise<SpaceDetailResponse | null>>>(new Map())

  useEffect(() => {
    actorIdRef.current = actorId
  }, [actorId])

  useEffect(() => {
    return () => {
      if (panTimerRef.current !== null) {
        globalThis.clearTimeout(panTimerRef.current)
      }
    }
  }, [])

  const commitOrderAndOrigins = useCallback(
    (nextOrder: string[], nextOrigins: Record<string, CanvasPoint>) => {
      orderRef.current = nextOrder
      originsRef.current = nextOrigins
      setCanvasSpaceOrder(nextOrder)
      setCanvasSpaceOrigins(nextOrigins)
      if (!shareToken) {
        persistCanvasOrder(actorIdRef.current, nextOrder)
        persistCanvasOrigins(actorIdRef.current, nextOrigins)
      }
    },
    [shareToken],
  )

  const commitSpacesById = useCallback((nextMap: Record<string, SpaceDetailResponse>) => {
    spacesByIdRef.current = nextMap
    setCanvasSpacesById(nextMap)
  }, [])

  const stopPanAnimation = useCallback(() => {
    if (panTimerRef.current !== null) {
      globalThis.clearTimeout(panTimerRef.current)
      panTimerRef.current = null
    }
    setPanAnimating(false)
  }, [])

  const setPan = useCallback(
    (next: CanvasPoint | ((prev: CanvasPoint) => CanvasPoint)) => {
      const resolved = typeof next === "function" ? next(panRef.current) : next
      const sanitized = sanitizePoint(resolved, panRef.current)
      panRef.current = sanitized
      setPanState(sanitized)
    },
    [],
  )

  const setZoom = useCallback((next: number | ((prev: number) => number)) => {
    const resolved = typeof next === "function" ? next(zoomRef.current) : next
    const clamped = clampCanvasZoom(resolved, zoomRef.current)
    zoomRef.current = clamped
    setZoomState(clamped)
  }, [])

  const animatePanTo = useCallback(
    (nextPan: CanvasPoint, nextZoom?: number) => {
      if (panTimerRef.current !== null) {
        globalThis.clearTimeout(panTimerRef.current)
      }
      setPanAnimating(true)
      setPan(nextPan)
      if (nextZoom !== undefined && isFiniteNumber(nextZoom)) {
        setZoom(nextZoom)
      }
      panTimerRef.current = globalThis.setTimeout(() => {
        panTimerRef.current = null
        setPanAnimating(false)
      }, PAN_ANIMATION_MS) as unknown as number
    },
    [setPan, setZoom],
  )

  const resolveRequestOptions = useCallback((): RequestOptions => {
    if (reqOpts) return reqOpts()
    return actorId ? { actorId } : {}
  }, [actorId, reqOpts])

  const fetchSpaceDetail = useCallback(
    async (spaceId: string): Promise<SpaceDetailResponse | null> => {
      const existingPromise = inFlightFetchesRef.current.get(spaceId)
      if (existingPromise) return existingPromise

      const promise = getSpace(spaceId, resolveRequestOptions())
        .then((detail) => detail)
        .catch((err) => {
          onBannerError?.(err instanceof Error ? err.message : "Could not load Space onto canvas.")
          return null
        })
        .finally(() => {
          inFlightFetchesRef.current.delete(spaceId)
        })

      inFlightFetchesRef.current.set(spaceId, promise)
      return promise
    },
    [onBannerError, resolveRequestOptions],
  )

  // Reload persisted canvas spaces when actor or share state changes
  const prevActorRef = useRef<string | null | undefined>(actorId)
  useEffect(() => {
    if (prevActorRef.current === actorId) return
    prevActorRef.current = actorId
    if (shareToken) {
      orderRef.current = []
      originsRef.current = {}
      spacesByIdRef.current = {}
      setCanvasSpaceOrder([])
      setCanvasSpaceOrigins({})
      setCanvasSpacesById({})
      return
    }
    const storedOrder = loadStoredCanvasOrder(actorId)
    const storedOrigins = loadStoredCanvasOrigins(actorId)
    orderRef.current = storedOrder
    originsRef.current = storedOrigins
    spacesByIdRef.current = {}
    setCanvasSpaceOrder(storedOrder)
    setCanvasSpaceOrigins(storedOrigins)
    setCanvasSpacesById({})
  }, [actorId, shareToken])

  // Keep active Space detail synced into mounted canvas state
  useEffect(() => {
    if (!activeSpaceDetail?.space?.id) return
    const sid = activeSpaceDetail.space.id

    if (shareToken) {
      orderRef.current = [sid]
      originsRef.current = { [sid]: { x: 0, y: 0 } }
      spacesByIdRef.current = { [sid]: activeSpaceDetail }
      setCanvasSpaceOrder([sid])
      setCanvasSpaceOrigins({ [sid]: { x: 0, y: 0 } })
      setCanvasSpacesById({ [sid]: activeSpaceDetail })
      return
    }

    if (orderRef.current.length === 0) {
      const nextOrder = [sid]
      const nextOrigins = { [sid]: { x: 0, y: 0 } }
      commitOrderAndOrigins(nextOrder, nextOrigins)
      commitSpacesById({ ...spacesByIdRef.current, [sid]: activeSpaceDetail })
      return
    }

    if (orderRef.current.includes(sid)) {
      if (!originsRef.current[sid]) {
        const nextOrigin = computeNextLeftSpaceOrigin(originsRef.current)
        commitOrderAndOrigins(orderRef.current, { ...originsRef.current, [sid]: nextOrigin })
      }
      commitSpacesById({ ...spacesByIdRef.current, [sid]: activeSpaceDetail })
    }
  }, [activeSpaceDetail, commitOrderAndOrigins, commitSpacesById, shareToken])

  // Hydrate any persisted canvas Spaces not yet loaded in memory & prune deleted Spaces
  useEffect(() => {
    if (shareToken) return
    if (spaces.length > 0) {
      const knownIds = new Set(spaces.map((s) => s.id))
      if (activeSpaceDetail?.space?.id) knownIds.add(activeSpaceDetail.space.id)
      const prunedOrder = orderRef.current.filter((id) => knownIds.has(id))
      if (prunedOrder.length !== orderRef.current.length) {
        const nextOrigins: Record<string, CanvasPoint> = {}
        const nextMap: Record<string, SpaceDetailResponse> = {}
        for (const id of prunedOrder) {
          if (originsRef.current[id]) nextOrigins[id] = originsRef.current[id]
          if (spacesByIdRef.current[id]) nextMap[id] = spacesByIdRef.current[id]
        }
        commitOrderAndOrigins(prunedOrder, nextOrigins)
        commitSpacesById(nextMap)
      }
    }

    const missingIds = orderRef.current.filter(
      (id) => !spacesByIdRef.current[id] && !inFlightFetchesRef.current.has(id),
    )
    if (missingIds.length === 0) return

    let cancelled = false
    for (const sid of missingIds) {
      void fetchSpaceDetail(sid).then((detail) => {
        if (cancelled || !detail) return
        if (!orderRef.current.includes(sid)) return
        commitSpacesById({ ...spacesByIdRef.current, [sid]: detail })
      })
    }
    return () => {
      cancelled = true
    }
  }, [
    activeSpaceDetail?.space?.id,
    commitOrderAndOrigins,
    commitSpacesById,
    fetchSpaceDetail,
    shareToken,
    spaces,
  ])

  const syncSpaceDetailToCanvas = useCallback(
    (detail: SpaceDetailResponse | null) => {
      const sid = detail?.space?.id
      if (!sid || !detail) return

      if (orderRef.current.length === 0) {
        commitOrderAndOrigins([sid], { [sid]: { x: 0, y: 0 } })
        commitSpacesById({ ...spacesByIdRef.current, [sid]: detail })
        return
      }

      if (orderRef.current.includes(sid) || Boolean(spacesByIdRef.current[sid])) {
        commitSpacesById({ ...spacesByIdRef.current, [sid]: detail })
      }
    },
    [commitOrderAndOrigins, commitSpacesById],
  )

  const patchCanvasSpace = useCallback(
    (spaceId: string, updater: (prev: SpaceDetailResponse) => SpaceDetailResponse) => {
      if (!spaceId) return
      const existing = spacesByIdRef.current[spaceId]
      if (!existing) return
      const next = updater(existing)
      if (next === existing) return
      commitSpacesById({ ...spacesByIdRef.current, [spaceId]: next })
    },
    [commitSpacesById],
  )

  const addOrFocusSpaceOnCanvas = useCallback(
    async (
      rawSpaceId: string,
      detailOverride?: SpaceDetailResponse,
    ): Promise<SpaceDetailResponse | null> => {
      const spaceId = typeof rawSpaceId === "string" ? rawSpaceId.trim() : ""
      if (!spaceId) return null

      if (orderRef.current.includes(spaceId)) {
        let resolvedDetail: SpaceDetailResponse | null =
          detailOverride ?? spacesByIdRef.current[spaceId] ?? null
        if (detailOverride) {
          commitSpacesById({ ...spacesByIdRef.current, [spaceId]: detailOverride })
        } else if (!resolvedDetail) {
          resolvedDetail = await fetchSpaceDetail(spaceId)
          if (resolvedDetail) {
            commitSpacesById({ ...spacesByIdRef.current, [spaceId]: resolvedDetail })
          }
        }

        let origin = originsRef.current[spaceId]
        if (!origin) {
          origin = computeNextLeftSpaceOrigin(originsRef.current)
          commitOrderAndOrigins(orderRef.current, { ...originsRef.current, [spaceId]: origin })
        }
        animatePanTo(computePanToSpaceOrigin(origin, zoomRef.current))
        return resolvedDetail
      }

      const detail = detailOverride ?? (await fetchSpaceDetail(spaceId))
      if (!detail) return null

      if (orderRef.current.includes(spaceId)) {
        commitSpacesById({ ...spacesByIdRef.current, [spaceId]: detail })
        const existingOrigin = originsRef.current[spaceId] ?? { x: 0, y: 0 }
        animatePanTo(computePanToSpaceOrigin(existingOrigin, zoomRef.current))
        return detail
      }

      const nextOrigin = computeNextLeftSpaceOrigin(originsRef.current)
      const nextOrder = [...orderRef.current, spaceId]
      const nextOrigins = { ...originsRef.current, [spaceId]: nextOrigin }
      commitOrderAndOrigins(nextOrder, nextOrigins)
      commitSpacesById({ ...spacesByIdRef.current, [spaceId]: detail })
      animatePanTo(computePanToSpaceOrigin(nextOrigin, zoomRef.current))
      return detail
    },
    [animatePanTo, commitOrderAndOrigins, commitSpacesById, fetchSpaceDetail],
  )

  const removeSpaceFromCanvas = useCallback(
    (spaceId: string): boolean => {
      const currentOrder = orderRef.current
      if (currentOrder.length <= 1 || !currentOrder.includes(spaceId)) {
        return false
      }

      const idx = currentOrder.indexOf(spaceId)
      const nextOrder = currentOrder.filter((id) => id !== spaceId)
      const nextFocusId = nextOrder[idx] ?? nextOrder[idx - 1] ?? nextOrder[0]

      const nextOrigins = { ...originsRef.current }
      delete nextOrigins[spaceId]
      const nextMap = { ...spacesByIdRef.current }
      delete nextMap[spaceId]

      commitOrderAndOrigins(nextOrder, nextOrigins)
      commitSpacesById(nextMap)

      const focusOrigin = nextOrigins[nextFocusId] ?? { x: 0, y: 0 }
      animatePanTo(computePanToSpaceOrigin(focusOrigin, zoomRef.current))

      if (nextFocusId && (activeSpaceId === spaceId || !activeSpaceId)) {
        void onSelectActiveSpace?.(nextFocusId)
      }
      return true
    },
    [activeSpaceId, animatePanTo, commitOrderAndOrigins, commitSpacesById, onSelectActiveSpace],
  )

  const fitAll = useCallback(
    (overrideSize?: { width: number; height: number }) => {
      const size =
        overrideSize && overrideSize.width > 0 && overrideSize.height > 0
          ? overrideSize
          : viewportSize && viewportSize.width > 0 && viewportSize.height > 0
            ? viewportSize
            : DEFAULT_VIEWPORT_SIZE

      const activeOrigins: Record<string, CanvasPoint> = {}
      for (const sid of orderRef.current) {
        if (originsRef.current[sid]) {
          activeOrigins[sid] = originsRef.current[sid]
        }
      }
      const { pan: nextPan, zoom: nextZoom } = computeFitAllViewport(
        activeOrigins,
        size.width,
        size.height,
      )
      animatePanTo(nextPan, nextZoom)
    },
    [animatePanTo, viewportSize],
  )

  const buildCanvasContext = useCallback(
    (layoutMode: DeskLayoutMode): CanvasContextPayload => {
      const boundedIds = orderRef.current.slice(0, MAX_CONTEXT_SPACES)
      const summaryMap = new Map(spaces.map((sp) => [sp.id, sp]))
      const spaceSummaries: CanvasSpaceSummary[] = boundedIds.map((sid) => {
        const detail = spacesByIdRef.current[sid]
        const summary = summaryMap.get(sid)
        const origin = sanitizePoint(originsRef.current[sid], { x: 0, y: 0 })
        const cardPositions = loadStoredCardPositions(sid)
        const openCardIds = (detail?.desk.openCardIds ?? []).slice(0, MAX_CONTEXT_CARDS_PER_SPACE)
        const entry: CanvasSpaceSummary = {
          spaceId: sid,
          name: (detail?.space.name ?? summary?.name ?? sid).slice(0, 120),
          x: origin.x,
          y: origin.y,
          openCardIds,
        }
        if (Object.keys(cardPositions).length > 0) {
          entry.cardPositions = cardPositions
        }
        return entry
      })

      return {
        layoutMode,
        pan: sanitizePoint(panRef.current),
        zoom: clampCanvasZoom(zoomRef.current),
        openSpaceIds: boundedIds,
        spaces: spaceSummaries,
      }
    },
    [spaces],
  )

  const executeCanvasCommands = useCallback(
    async (commands: CanvasCommand[] | undefined, helpers: ExecuteCanvasCommandsHelpers = {}) => {
      if (!Array.isArray(commands) || commands.length === 0) return

      const applyLayoutMode = helpers.onChangeLayoutMode ?? onChangeLayoutMode
      const applySelectSpace = helpers.onSelectActiveSpace ?? onSelectActiveSpace

      for (const cmd of commands) {
        if (!cmd || typeof cmd !== "object") continue

        switch (cmd.type) {
          case "set_layout_mode": {
            if (cmd.layoutMode === "canvas" || cmd.layoutMode === "sidebar") {
              applyLayoutMode?.(cmd.layoutMode)
            }
            break
          }

          case "add_space_to_canvas": {
            const sid = typeof cmd.spaceId === "string" ? cmd.spaceId.trim() : ""
            if (!sid) break
            await addOrFocusSpaceOnCanvas(sid)
            break
          }

          case "focus_canvas_space": {
            const sid = typeof cmd.spaceId === "string" ? cmd.spaceId.trim() : ""
            if (!sid) break
            await addOrFocusSpaceOnCanvas(sid)
            await applySelectSpace?.(sid)
            break
          }

          case "focus_canvas_card": {
            const cardId = typeof cmd.cardId === "string" ? cmd.cardId.trim() : ""
            if (!cardId) break
            const targetSpaceId =
              typeof cmd.spaceId === "string" && cmd.spaceId.trim()
                ? cmd.spaceId.trim()
                : activeSpaceId || orderRef.current[0] || ""
            if (!targetSpaceId) break

            const detail = await addOrFocusSpaceOnCanvas(targetSpaceId)
            const origin = originsRef.current[targetSpaceId] ?? { x: 0, y: 0 }

            let cardOffset: CanvasPoint = { x: 48, y: 44 }
            const storedPositions = loadStoredCardPositions(targetSpaceId)
            if (storedPositions[cardId]) {
              cardOffset = storedPositions[cardId]
            } else if (detail) {
              const role = detail.space.role ?? "owner"
              const doc =
                (role === "owner" || role === "editor") && detail.hasDraft && detail.draftDocument
                  ? detail.draftDocument
                  : detail.document
              const visibleCards = doc.cards.filter((c) => cardAccessForRole(c, role) !== "none")
              const minimized = new Set(detail.desk.minimizedCardIds ?? [])
              const openCards = detail.desk.openCardIds
                .filter((id) => !minimized.has(id))
                .map((id) => visibleCards.find((c) => c.id === id))
                .filter((c): c is NonNullable<typeof c> => Boolean(c))
              const idx = Math.max(
                0,
                openCards.findIndex((c) => c.id === cardId),
              )
              cardOffset = {
                x: 48 + (idx % 2) * 580,
                y: 44 + Math.floor(idx / 2) * 680,
              }
            }

            patchCanvasSpace(targetSpaceId, (prev) => {
              const nextOpen = prev.desk.openCardIds.includes(cardId)
                ? prev.desk.openCardIds
                : [...prev.desk.openCardIds, cardId]
              const nextMin = (prev.desk.minimizedCardIds ?? []).filter((id) => id !== cardId)
              return {
                ...prev,
                desk: {
                  ...prev.desk,
                  openCardIds: nextOpen,
                  minimizedCardIds: nextMin,
                  focusedCardId: cardId,
                },
              }
            })

            animatePanTo(
              computePanToSpaceOrigin(
                { x: origin.x + cardOffset.x - 48, y: origin.y + cardOffset.y - 44 },
                zoomRef.current,
              ),
            )
            await helpers.onFocusCard?.(targetSpaceId, cardId)
            break
          }

          case "set_canvas_viewport": {
            if (cmd.preset === "fit_all") {
              fitAll(helpers.viewportSize ?? viewportSize)
              break
            }
            if (cmd.preset === "reset") {
              animatePanTo({ x: 0, y: 0 }, DEFAULT_CANVAS_ZOOM)
              break
            }
            if (cmd.preset === "zoom_in") {
              const nextZoom = clampCanvasZoom(Math.round((zoomRef.current + 0.15) * 100) / 100)
              animatePanTo(panRef.current, nextZoom)
              break
            }
            if (cmd.preset === "zoom_out") {
              const nextZoom = clampCanvasZoom(Math.round((zoomRef.current - 0.15) * 100) / 100)
              animatePanTo(panRef.current, nextZoom)
              break
            }

            const hasValidX = isFiniteNumber(cmd.x)
            const hasValidY = isFiniteNumber(cmd.y)
            const hasValidZoom = isFiniteNumber(cmd.zoom)
            if (!hasValidX && !hasValidY && !hasValidZoom) {
              break
            }

            const nextPan: CanvasPoint = {
              x: hasValidX ? normalizeZero(cmd.x as number) : panRef.current.x,
              y: hasValidY ? normalizeZero(cmd.y as number) : panRef.current.y,
            }
            const nextZoom = hasValidZoom ? clampCanvasZoom(cmd.zoom) : zoomRef.current
            animatePanTo(nextPan, nextZoom)
            break
          }

          case "arrange_canvas": {
            const currentOrder = orderRef.current
            if (currentOrder.length === 0) break
            const arrangement = cmd.arrangement ?? "side_by_side"
            const nextOrigins: Record<string, CanvasPoint> = {}

            if (arrangement === "grid") {
              currentOrder.forEach((sid, idx) => {
                const col = idx % 2
                const row = Math.floor(idx / 2)
                nextOrigins[sid] = {
                  x: normalizeZero(col * DEFAULT_SPACE_CLUSTER_WIDTH),
                  y: normalizeZero(row * 820),
                }
              })
            } else {
              if (arrangement === "reset_positions") {
                for (const sid of currentOrder) {
                  clearStoredCardPositions(sid)
                }
                setLayoutRevision((rev) => rev + 1)
              }
              currentOrder.forEach((sid, idx) => {
                nextOrigins[sid] = {
                  x: normalizeZero(-idx * DEFAULT_SPACE_CLUSTER_WIDTH),
                  y: 0,
                }
              })
            }

            commitOrderAndOrigins(currentOrder, nextOrigins)
            fitAll(helpers.viewportSize ?? viewportSize)
            break
          }

          default:
            break
        }
      }
    },
    [
      activeSpaceId,
      addOrFocusSpaceOnCanvas,
      animatePanTo,
      commitOrderAndOrigins,
      fitAll,
      onChangeLayoutMode,
      onSelectActiveSpace,
      patchCanvasSpace,
      viewportSize,
    ],
  )

  return {
    canvasSpaceOrder,
    canvasSpacesById,
    canvasSpaceOrigins,
    pan,
    zoom,
    panAnimating,
    layoutRevision,
    setPan,
    setZoom,
    setPanAnimating,
    stopPanAnimation,
    addOrFocusSpaceOnCanvas,
    removeSpaceFromCanvas,
    syncSpaceDetailToCanvas,
    patchCanvasSpace,
    fitAll,
    buildCanvasContext,
    executeCanvasCommands,
  }
}
