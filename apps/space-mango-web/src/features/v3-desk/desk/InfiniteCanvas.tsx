import { useCallback, useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from "react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import { resolveAppIconSrc, roleLabel } from "./desk-helpers"
import type { SpaceSummary } from "./ui-types"

type CardPosition = { x: number; y: number }

export type InfiniteCanvasProps = {
  spaceId: string
  activeSpaceName: string
  spaces: SpaceSummary[]
  cards: CardSpec[]
  focusedCardId: string | null
  onSelectSpace: (spaceId: string) => void
  renderCard: (card: CardSpec, index: number) => ReactNode
}

const DEFAULT_CARD_WIDTH = 520
const CARD_GAP_X = 560
const CARD_GAP_Y = 460

function loadStoredPositions(spaceId: string): Record<string, CardPosition> {
  if (typeof window === "undefined") return {}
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

export default function InfiniteCanvas({
  spaceId,
  activeSpaceName,
  spaces,
  cards,
  focusedCardId,
  onSelectSpace,
  renderCard,
}: InfiniteCanvasProps) {
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(0.92)
  const [positions, setPositions] = useState<Record<string, CardPosition>>(() =>
    loadStoredPositions(spaceId),
  )
  const [panning, setPanning] = useState(false)
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null)
  const [activeCardId, setActiveCardId] = useState<string | null>(focusedCardId)

  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const dragStartRef = useRef<{ cardId: string; x: number; y: number; origX: number; origY: number } | null>(null)

  const neighborSpaces = spaces.filter((sp) => sp.id !== spaceId)
  const activeCols = Math.max(1, Math.min(2, cards.length))
  const neighborOriginX = 48 + activeCols * CARD_GAP_X + 120

  const persistPositions = useCallback(
    (next: Record<string, CardPosition>) => {
      try {
        window.localStorage.setItem(`spacemango:canvas-pos:${spaceId}`, JSON.stringify(next))
      } catch {
        // Ignore storage quota errors
      }
    },
    [spaceId],
  )

  function handleCanvasPointerDown(e: PointerEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null
    if (target?.closest(".v3-canvas-node, .v3-canvas-space-portal, .v3-canvas-controls, .v3-canvas-space-strip")) {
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
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy })
      return
    }
    if (dragStartRef.current) {
      const { cardId, x, y, origX, origY } = dragStartRef.current
      const dx = (e.clientX - x) / zoom
      const dy = (e.clientY - y) / zoom
      setPositions((prev) => ({
        ...prev,
        [cardId]: { x: Math.round(origX + dx), y: Math.round(origY + dy) },
      }))
    }
  }

  function handleCanvasPointerUp() {
    if (panStartRef.current) {
      panStartRef.current = null
      setPanning(false)
    }
    if (dragStartRef.current) {
      dragStartRef.current = null
      setDraggingCardId(null)
      setPositions((prev) => {
        persistPositions(prev)
        return prev
      })
    }
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.08 : 0.92
      setZoom((prev) => Math.min(1.5, Math.max(0.45, Math.round(prev * factor * 100) / 100)))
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
    setPan((prev) => ({
      x: Math.round(prev.x - e.deltaX),
      y: Math.round(prev.y - e.deltaY),
    }))
  }

  function beginCardDrag(cardId: string, index: number, e: PointerEvent<HTMLButtonElement>) {
    e.stopPropagation()
    const current = positions[cardId] ?? defaultPositionForIndex(index)
    setActiveCardId(cardId)
    setDraggingCardId(cardId)
    dragStartRef.current = {
      cardId,
      x: e.clientX,
      y: e.clientY,
      origX: current.x,
      origY: current.y,
    }
  }

  return (
    <div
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
        className="v3-infinite-canvas-stage"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
        }}
      >
        <div className="v3-canvas-space-label" style={{ left: "48px", top: "12px" }}>
          {activeSpaceName}
        </div>

        {cards.map((card, index) => {
          const pos = positions[card.id] ?? defaultPositionForIndex(index)
          const isDragging = draggingCardId === card.id
          const isFront = activeCardId === card.id || focusedCardId === card.id
          return (
            <div
              key={card.id}
              className={`v3-canvas-node ${isDragging ? "v3-canvas-node--dragging" : ""} ${
                isFront ? "v3-canvas-node--focused" : ""
              }`}
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                width: `${DEFAULT_CARD_WIDTH}px`,
              }}
              onPointerDown={() => setActiveCardId(card.id)}
            >
              <button
                type="button"
                className="v3-canvas-drag-handle"
                aria-label={`Drag ${card.title} on canvas`}
                onPointerDown={(e) => beginCardDrag(card.id, index, e)}
              >
                <span aria-hidden="true">⋮⋮</span>
                <span>{card.title}</span>
              </button>
              {renderCard(card, index)}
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

      {spaces.length > 1 && (
        <div className="v3-canvas-space-strip" role="navigation" aria-label="Pan across Spaces">
          {spaces.map((sp) => {
            const isCurrent = sp.id === spaceId
            return (
              <button
                key={sp.id}
                type="button"
                className={`v3-canvas-space-chip ${isCurrent ? "v3-canvas-space-chip--active" : ""}`}
                aria-current={isCurrent ? "page" : undefined}
                onClick={() => {
                  if (isCurrent) {
                    setPan({ x: 0, y: 0 })
                  } else {
                    onSelectSpace(sp.id)
                  }
                }}
              >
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
          onClick={() => setZoom((z) => Math.max(0.45, Math.round((z - 0.1) * 100) / 100))}
        >
          −
        </button>
        <button
          type="button"
          className="v3-canvas-ctrl-btn v3-canvas-ctrl-pct"
          aria-label="Reset canvas zoom and pan"
          onClick={() => {
            setZoom(0.92)
            setPan({ x: 0, y: 0 })
          }}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="v3-canvas-ctrl-btn"
          aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(1.5, Math.round((z + 0.1) * 100) / 100))}
        >
          +
        </button>
      </div>
    </div>
  )
}
