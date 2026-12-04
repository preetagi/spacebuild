import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from "react"
import type { SpaceCardDefinition as CardSpec, SpaceRole } from "@space-mango/spec"
import {
  computeFitAllViewport,
  computePanToSpaceOrigin,
  resolveAppIconSrc,
  roleLabel,
} from "./desk-helpers"
import type { CanvasPoint, SpaceDetailResponse, SpaceSummary } from "./ui-types"

type CardPosition = CanvasPoint

export type CanvasSpaceCluster = {
  detail: SpaceDetailResponse
  origin: CanvasPoint
  cards: CardSpec[]
  isActive: boolean
}

export type InfiniteCanvasProps = {
  spaceId: string
  activeSpaceName: string
  spaces: SpaceSummary[]
  cards: CardSpec[]
  focusedCardId: string | null
  onSelectSpace: (spaceId: string) => void
  renderCard: (card: CardSpec, index: number) => ReactNode
  spaceClusters?: CanvasSpaceCluster[]
  pan?: CanvasPoint
  zoom?: number
  panAnimating?: boolean
  onPanChange?: (pan: CanvasPoint) => void
  onZoomChange?: (zoom: number) => void
  onPanAnimatingChange?: (animating: boolean) => void
  onFocusSpace?: (spaceId: string) => void
  onRemoveSpaceFromCanvas?: (spaceId: string) => void
  onFitAll?: (viewportSize: { width: number; height: number }) => void
  renderSpaceCard?: (
    spaceDetail: SpaceDetailResponse,
    card: CardSpec,
    index: number,
  ) => ReactNode
  layoutRevision?: number
}

const DEFAULT_CARD_WIDTH = 520
const CARD_GAP_X = 580
const CARD_GAP_Y = 680
const DEFAULT_ZOOM = 0.92
const MIN_ZOOM = 0.45
const MAX_ZOOM = 1.5
const PAN_ANIMATION_MS = 300

function clampZoom(value: number): number {
  const candidate = Number.isFinite(value) ? value : DEFAULT_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, candidate))
}

function loadStoredPositions(spaceId: string): Record<string, CardPosition> {
  if (typeof window === "undefined" || !spaceId) return {}
  try {
    const raw = window.localStorage.getItem(`spacemango:canvas-pos:${spaceId}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, CardPosition>
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function defaultPositionForIndex(index: number): CardPosition {
  const col = index % 2
  const row = Math.floor(index / 2)
  return {
    x: 48 + col * CARD_GAP_X,
    y: 44 + row * CARD_GAP_Y,
  }
}

type NormalizedCluster = {
  spaceId: string
  name: string
  icon?: string
  role?: SpaceRole
  origin: CanvasPoint
  cards: CardSpec[]
  isActive: boolean
  focusedCardId: string | null
  detail: SpaceDetailResponse | null
}

export default function InfiniteCanvas({
  spaceId,
  activeSpaceName,
  spaces,
  cards,
  focusedCardId,
  onSelectSpace,
  renderCard,
  spaceClusters,
  pan: controlledPan,
  zoom: controlledZoom,
  panAnimating: controlledPanAnimating,
  onPanChange,
  onZoomChange,
  onPanAnimatingChange,
  onFocusSpace,
  onRemoveSpaceFromCanvas,
  onFitAll,
  renderSpaceCard,
  layoutRevision = 0,
}: InfiniteCanvasProps) {
  const [internalPan, setInternalPan] = useState<CanvasPoint>({ x: 0, y: 0 })
  const [internalZoom, setInternalZoom] = useState<number>(DEFAULT_ZOOM)
  const [internalPanAnimating, setInternalPanAnimating] = useState<boolean>(false)
  const [animationSuppressed, setAnimationSuppressed] = useState<boolean>(false)
  const [positionsBySpace, setPositionsBySpace] = useState<
    Record<string, Record<string, CardPosition>>
  >(() => (spaceId ? { [spaceId]: loadStoredPositions(spaceId) } : {}))
  const [panning, setPanning] = useState(false)
  const [draggingNodeKey, setDraggingNodeKey] = useState<string | null>(null)
  const [activeCardKey, setActiveCardKey] = useState<string | null>(
    focusedCardId ? `${spaceId}:${focusedCardId}` : null,
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const dragStartRef = useRef<{
    spaceId: string
    cardId: string
    x: number
    y: number
    origX: number
    origY: number
  } | null>(null)
  const animTimerRef = useRef<number | null>(null)
  const prevControlledAnimatingRef = useRef<boolean | undefined>(controlledPanAnimating)
  const prevLayoutRevisionRef = useRef<number>(layoutRevision)

  const pan = controlledPan ?? internalPan
  const zoom = clampZoom(controlledZoom ?? internalZoom)
  const isAnimating =
    controlledPanAnimating !== undefined
      ? controlledPanAnimating && !animationSuppressed
      : internalPanAnimating

  useEffect(() => {
    if (controlledPanAnimating && !prevControlledAnimatingRef.current) {
      setAnimationSuppressed(false)
    }
    prevControlledAnimatingRef.current = controlledPanAnimating
  }, [controlledPanAnimating])

  useEffect(() => {
    return () => {
      if (animTimerRef.current !== null) {
        globalThis.clearTimeout(animTimerRef.current)
      }
    }
  }, [])

  const clusters: NormalizedCluster[] = useMemo(() => {
    if (spaceClusters && spaceClusters.length > 0) {
      return spaceClusters.map((cluster) => ({
        spaceId: cluster.detail.space.id,
        name: cluster.detail.space.name,
        icon: cluster.detail.space.icon,
        role: cluster.detail.space.role,
        origin: cluster.origin,
        cards: cluster.cards,
        isActive: cluster.isActive,
        focusedCardId:
          cluster.detail.space.id === spaceId
            ? focusedCardId ?? cluster.detail.desk.focusedCardId ?? null
            : cluster.detail.desk.focusedCardId ?? null,
        detail: cluster.detail,
      }))
    }
    const summary = spaces.find((sp) => sp.id === spaceId)
    return [
      {
        spaceId,
        name: activeSpaceName,
        icon: summary?.icon,
        role: summary?.role,
        origin: { x: 0, y: 0 },
        cards,
        isActive: true,
        focusedCardId,
        detail: null,
      },
    ]
  }, [activeSpaceName, cards, focusedCardId, spaceClusters, spaceId, spaces])

  // Ensure stored positions are loaded for newly mounted clusters or reset on layoutRevision bump
  useEffect(() => {
    const revisionChanged = prevLayoutRevisionRef.current !== layoutRevision
    prevLayoutRevisionRef.current = layoutRevision

    setPositionsBySpace((prev) => {
      let changed = revisionChanged
      const next: Record<string, Record<string, CardPosition>> = revisionChanged ? {} : { ...prev }
      for (const cluster of clusters) {
        if (!cluster.spaceId) continue
        if (revisionChanged || !next[cluster.spaceId]) {
          next[cluster.spaceId] = loadStoredPositions(cluster.spaceId)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [clusters, layoutRevision])

  const cancelProgrammaticAnimation = useCallback(() => {
    if (animTimerRef.current !== null) {
      globalThis.clearTimeout(animTimerRef.current)
      animTimerRef.current = null
    }
    setAnimationSuppressed(true)
    setInternalPanAnimating(false)
    onPanAnimatingChange?.(false)
  }, [onPanAnimatingChange])

  const commitPan = useCallback(
    (next: CanvasPoint | ((prev: CanvasPoint) => CanvasPoint)) => {
      const resolved = typeof next === "function" ? next(pan) : next
      const safe: CanvasPoint = {
        x: Number.isFinite(resolved.x) ? resolved.x : pan.x,
        y: Number.isFinite(resolved.y) ? resolved.y : pan.y,
      }
      if (controlledPan === undefined) {
        setInternalPan(safe)
      }
      onPanChange?.(safe)
    },
    [controlledPan, onPanChange, pan],
  )

  const commitZoom = useCallback(
    (next: number | ((prev: number) => number)) => {
      const resolved = typeof next === "function" ? next(zoom) : next
      const clamped = clampZoom(resolved)
      if (controlledZoom === undefined) {
        setInternalZoom(clamped)
      }
      onZoomChange?.(clamped)
    },
    [controlledZoom, onZoomChange, zoom],
  )

  const animateViewportTo = useCallback(
    (nextPan: CanvasPoint, nextZoom?: number) => {
      if (animTimerRef.current !== null) {
        globalThis.clearTimeout(animTimerRef.current)
      }
      setAnimationSuppressed(false)
      setInternalPanAnimating(true)
      onPanAnimatingChange?.(true)
      commitPan(nextPan)
      if (nextZoom !== undefined) {
        commitZoom(nextZoom)
      }
      animTimerRef.current = globalThis.setTimeout(() => {
        animTimerRef.current = null
        setInternalPanAnimating(false)
        onPanAnimatingChange?.(false)
      }, PAN_ANIMATION_MS) as unknown as number
    },
    [commitPan, commitZoom, onPanAnimatingChange],
  )

  const persistPositions = useCallback((targetSpaceId: string, next: Record<string, CardPosition>) => {
    if (!targetSpaceId || typeof window === "undefined") return
    try {
      window.localStorage.setItem(`spacemango:canvas-pos:${targetSpaceId}`, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
  }, [])

  function handleCanvasPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (isAnimating) cancelProgrammaticAnimation()
    const target = e.target as HTMLElement | null
    if (
      target?.closest(
        ".v3-canvas-node, .v3-canvas-space-cluster, .v3-canvas-space-portal, .v3-canvas-controls, .v3-canvas-space-strip",
      )
    ) {
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    setPanning(true)
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
  }

  function handleCanvasPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x
      const dy = e.clientY - panStartRef.current.y
      commitPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy })
      return
    }
    if (dragStartRef.current) {
      const { spaceId: targetSpaceId, cardId, x, y, origX, origY } = dragStartRef.current
      const dx = (e.clientX - x) / zoom
      const dy = (e.clientY - y) / zoom
      setPositionsBySpace((prev) => ({
        ...prev,
        [targetSpaceId]: {
          ...(prev[targetSpaceId] ?? {}),
          [cardId]: { x: Math.round(origX + dx), y: Math.round(origY + dy) },
        },
      }))
    }
  }

  function handleCanvasPointerUp() {
    if (panStartRef.current) {
      panStartRef.current = null
      setPanning(false)
    }
    if (dragStartRef.current) {
      const { spaceId: targetSpaceId } = dragStartRef.current
      dragStartRef.current = null
      setDraggingNodeKey(null)
      setPositionsBySpace((prev) => {
        persistPositions(targetSpaceId, prev[targetSpaceId] ?? {})
        return prev
      })
    }
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    if (isAnimating) cancelProgrammaticAnimation()
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.08 : 0.92
      commitZoom((prev) => Math.round(prev * factor * 100) / 100)
      return
    }
    const target = e.target as HTMLElement | null
    const scrollableCardBody = target?.closest(".v3-card-body") as HTMLElement | null
    if (
      scrollableCardBody &&
      scrollableCardBody.scrollHeight > scrollableCardBody.clientHeight + 4
    ) {
      return
    }
    commitPan((prev) => ({
      x: Math.round(prev.x - e.deltaX),
      y: Math.round(prev.y - e.deltaY),
    }))
  }

  function beginCardDrag(
    targetSpaceId: string,
    cardId: string,
    index: number,
    e: PointerEvent<HTMLButtonElement>,
  ) {
    e.stopPropagation()
    cancelProgrammaticAnimation()
    const spacePositions = positionsBySpace[targetSpaceId] ?? {}
    const current = spacePositions[cardId] ?? defaultPositionForIndex(index)
    const nodeKey = `${targetSpaceId}:${cardId}`
    setActiveCardKey(nodeKey)
    setDraggingNodeKey(nodeKey)
    dragStartRef.current = {
      spaceId: targetSpaceId,
      cardId,
      x: e.clientX,
      y: e.clientY,
      origX: current.x,
      origY: current.y,
    }
  }

  function handleFocusCluster(cluster: NormalizedCluster) {
    if (onFocusSpace) {
      onFocusSpace(cluster.spaceId)
      return
    }
    animateViewportTo(computePanToSpaceOrigin(cluster.origin, zoom))
    if (cluster.spaceId !== spaceId) {
      onSelectSpace(cluster.spaceId)
    }
  }

  function handleFitAllClick() {
    const rect = containerRef.current?.getBoundingClientRect()
    const viewportSize = {
      width: rect && rect.width > 0 ? Math.round(rect.width) : 1200,
      height: rect && rect.height > 0 ? Math.round(rect.height) : 760,
    }
    if (onFitAll) {
      onFitAll(viewportSize)
      return
    }
    const originMap: Record<string, CanvasPoint> = {}
    for (const cluster of clusters) {
      originMap[cluster.spaceId] = cluster.origin
    }
    const fitted = computeFitAllViewport(originMap, viewportSize.width, viewportSize.height)
    animateViewportTo(fitted.pan, fitted.zoom)
  }

  function handleResetViewport() {
    const activeCluster = clusters.find((c) => c.isActive) ?? clusters[0]
    const resetPan =
      activeCluster && (activeCluster.origin.x !== 0 || activeCluster.origin.y !== 0)
        ? computePanToSpaceOrigin(activeCluster.origin, DEFAULT_ZOOM)
        : { x: 0, y: 0 }
    animateViewportTo(resetPan, DEFAULT_ZOOM)
  }

  const placedClusterById = useMemo(
    () => new Map(clusters.map((cluster) => [cluster.spaceId, cluster])),
    [clusters],
  )

  const showLegacyPortals = !spaceClusters || spaceClusters.length === 0
  const neighborSpaces = showLegacyPortals ? spaces.filter((sp) => sp.id !== spaceId) : []
  const activeCols = Math.max(1, Math.min(2, cards.length))
  const neighborOriginX = 48 + activeCols * CARD_GAP_X + 120

  return (
    <div
      ref={containerRef}
      className={`v3-infinite-canvas ${panning ? "v3-infinite-canvas--panning" : ""}`}
      role="region"
      aria-label="Infinite Canvas Board"
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerUp}
      onPointerCancel={handleCanvasPointerUp}
      onWheel={handleWheel}
      style={{
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        backgroundSize: `${Math.round(24 * zoom)}px ${Math.round(24 * zoom)}px`,
      }}
    >
      <div
        className={`v3-infinite-canvas-stage ${
          isAnimating ? "v3-infinite-canvas-stage--animating" : ""
        }`}
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transition: isAnimating ? "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)" : "none",
        }}
      >
        {clusters.map((cluster) => {
          const clusterPositions = positionsBySpace[cluster.spaceId] ?? {}
          return (
            <div key={cluster.spaceId} data-canvas-space-id={cluster.spaceId}>
              <div
                className={`v3-canvas-space-cluster ${
                  cluster.isActive ? "v3-canvas-space-cluster--active" : ""
                }`}
                style={{
                  position: "absolute",
                  left: `${cluster.origin.x + 48}px`,
                  top: `${cluster.origin.y + 8}px`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "4px 10px",
                  borderRadius: "999px",
                  border: cluster.isActive
                    ? "1px solid var(--sm-accent, #ff8a00)"
                    : "1px solid var(--sm-border-strong, #d8cfc0)",
                  background: "var(--sm-surface, #fffdf9)",
                  boxShadow: "0 2px 6px rgba(0, 0, 0, 0.05)",
                  zIndex: cluster.isActive ? 5 : 3,
                }}
              >
                <button
                  type="button"
                  className="v3-canvas-cluster-focus"
                  onClick={() => handleFocusCluster(cluster)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    border: 0,
                    padding: 0,
                    background: "transparent",
                    color: "var(--sm-ink, #0f1d3a)",
                    fontSize: "0.75rem",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <img
                    src={resolveAppIconSrc(cluster.icon)}
                    alt=""
                    className="v3-card-bottom-nav-icon"
                    onError={(e) => {
                      e.currentTarget.src = "/brand/space-mango-orbit.png"
                    }}
                  />
                  <span>{cluster.name}</span>
                  {cluster.role && (
                    <span
                      className="v3-canvas-cluster-role"
                      style={{
                        fontSize: "0.7rem",
                        fontWeight: 500,
                        color: "var(--sm-ink-muted, #6a768d)",
                      }}
                    >
                      {roleLabel(cluster.role)}
                    </span>
                  )}
                </button>
                {clusters.length > 1 && onRemoveSpaceFromCanvas && (
                  <button
                    type="button"
                    className="v3-canvas-cluster-remove"
                    aria-label={`Remove ${cluster.name} from canvas`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveSpaceFromCanvas(cluster.spaceId)
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "18px",
                      height: "18px",
                      border: 0,
                      borderRadius: "999px",
                      background: "transparent",
                      color: "var(--sm-ink-muted, #6a768d)",
                      fontSize: "0.85rem",
                      lineHeight: 1,
                      cursor: "pointer",
                    }}
                  >
                    ×
                  </button>
                )}
              </div>

              {cluster.cards.map((card, index) => {
                const pos = clusterPositions[card.id] ?? defaultPositionForIndex(index)
                const nodeKey = `${cluster.spaceId}:${card.id}`
                const isDragging = draggingNodeKey === nodeKey
                const isFront = activeCardKey === nodeKey || cluster.focusedCardId === card.id
                return (
                  <div
                    key={nodeKey}
                    className={`v3-canvas-node ${isDragging ? "v3-canvas-node--dragging" : ""} ${
                      isFront ? "v3-canvas-node--focused" : ""
                    }`}
                    style={{
                      left: `${cluster.origin.x + pos.x}px`,
                      top: `${cluster.origin.y + pos.y}px`,
                      width: `${DEFAULT_CARD_WIDTH}px`,
                    }}
                    onPointerDown={() => setActiveCardKey(nodeKey)}
                  >
                    <button
                      type="button"
                      className="v3-canvas-drag-handle"
                      aria-label={`Drag ${card.title} on canvas`}
                      onPointerDown={(e) => beginCardDrag(cluster.spaceId, card.id, index, e)}
                    >
                      <span aria-hidden="true">⋮⋮</span>
                      <span>{card.title}</span>
                    </button>
                    {cluster.detail && renderSpaceCard
                      ? renderSpaceCard(cluster.detail, card, index)
                      : renderCard(card, index)}
                  </div>
                )
              })}
            </div>
          )
        })}

        {neighborSpaces.map((sp, idx) => {
          const portalX = neighborOriginX + Math.floor(idx / 3) * 340
          const portalY = 44 + (idx % 3) * 168
          return (
            <button
              key={sp.id}
              type="button"
              className="v3-canvas-space-portal"
              style={{ left: `${portalX}px`, top: `${portalY}px` }}
              onClick={() => onSelectSpace(sp.id)}
              aria-label={`Switch to ${sp.name} Space`}
            >
              <div className="v3-canvas-portal-head">
                <img
                  src={resolveAppIconSrc(sp.icon)}
                  alt=""
                  className="v3-space-menu-icon"
                  onError={(e) => {
                    e.currentTarget.src = "/brand/space-mango-orbit.png"
                  }}
                />
                <div className="v3-canvas-portal-meta">
                  <span className="v3-canvas-portal-name">{sp.name}</span>
                  <span className="v3-canvas-portal-role">{roleLabel(sp.role)}</span>
                </div>
              </div>
              <span className="v3-canvas-portal-cta">Pan or click to enter Space →</span>
            </button>
          )
        })}
      </div>

      {spaces.length > 0 && (
        <div className="v3-canvas-space-strip" role="navigation" aria-label="Pan across Spaces">
          {spaces.map((sp) => {
            const placedCluster = placedClusterById.get(sp.id)
            const isOnCanvas = Boolean(placedCluster)
            const isCurrent = Boolean(placedCluster?.isActive) || sp.id === spaceId
            return (
              <button
                key={sp.id}
                type="button"
                className={`v3-canvas-space-chip ${isCurrent ? "v3-canvas-space-chip--active" : ""}`}
                aria-current={isCurrent ? "page" : undefined}
                aria-label={isOnCanvas ? `Pan to ${sp.name} Space` : `Add ${sp.name} Space to canvas`}
                onClick={() => {
                  if (placedCluster) {
                    handleFocusCluster(placedCluster)
                  } else {
                    onSelectSpace(sp.id)
                  }
                }}
              >
                {isOnCanvas ? (
                  <span
                    className="v3-canvas-space-dot"
                    aria-hidden="true"
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "999px",
                      backgroundColor: isCurrent ? "#34d399" : "var(--sm-accent, #ff8a00)",
                      display: "inline-block",
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <span className="v3-canvas-space-add-cue" aria-hidden="true">
                    +
                  </span>
                )}
                <img
                  src={resolveAppIconSrc(sp.icon)}
                  alt=""
                  className="v3-card-bottom-nav-icon"
                  onError={(e) => {
                    e.currentTarget.src = "/brand/space-mango-orbit.png"
                  }}
                />
                <span>{sp.name}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="v3-canvas-controls" role="toolbar" aria-label="Canvas zoom controls">
        <button
          type="button"
          className="v3-canvas-ctrl-btn"
          aria-label="Zoom out"
          onClick={() => commitZoom((z) => Math.round((z - 0.1) * 100) / 100)}
        >
          −
        </button>
        <button
          type="button"
          className="v3-canvas-ctrl-btn v3-canvas-ctrl-pct"
          aria-label="Reset canvas zoom and pan"
          onClick={handleResetViewport}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="v3-canvas-ctrl-btn"
          aria-label="Zoom in"
          onClick={() => commitZoom((z) => Math.round((z + 0.1) * 100) / 100)}
        >
          +
        </button>
        <button
          type="button"
          className="v3-canvas-ctrl-btn"
          aria-label="Fit all spaces on canvas"
          onClick={handleFitAllClick}
        >
          Fit all
        </button>
      </div>
    </div>
  )
}
