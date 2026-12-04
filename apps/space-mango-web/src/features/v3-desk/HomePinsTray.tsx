import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, ArrowRight, Pin, PinOff } from "lucide-react"
import { authenticatedFetch } from "@/auth/client"

export type HomePinItem = {
  id: string
  spaceId: string
  cardId: string
  spaceName?: string | null
  cardTitle?: string | null
  title?: string | null
  icon?: string | null
  statusText?: string | null
  position: number
  createdAt?: string
}

export type HomePinInfo = HomePinItem

export type HomePinsTrayProps = {
  pins?: HomePinItem[]
  activeSpaceId?: string | null
  expanded?: boolean
  busyPinId?: string | null
  className?: string
  onOpenPin?: (pin: HomePinItem) => void
  onRemovePin?: (pinId: string) => void | Promise<void>
  onUnpin?: (pinId: string) => void | Promise<void>
  onReorder?: (orderedPinIds: string[]) => void | Promise<void>
}

const FALLBACK_ICON_SRC = "/assets/app-icons/bookmarks.svg"
const BRAND_ORBIT_FALLBACK = "/brand/space-mango-orbit.png"

const HOME_PINS_STYLES = `
:where(.v3-home-pins-tray) {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 1280px;
  margin: 0 auto 16px;
}
:where(.v3-home-pins-header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px;
}
:where(.v3-home-pins-eyebrow) {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--sm-ink-muted, #53627A);
}
:where(.v3-home-pins-count) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--sm-surface-tinted, #F4EFE6);
  border: 1px solid var(--sm-border, #E4DED2);
  color: var(--sm-ink, #0F1D3A);
  font-size: 0.75rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
:where(.v3-home-pins-list) {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
:where(.v3-home-pin-tile) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 220px;
  max-width: 320px;
  flex: 1 1 240px;
  padding: 8px 12px;
  border-radius: 16px;
  background: var(--sm-surface, #FFFFFF);
  border: 1px solid var(--sm-border, #E4DED2);
  box-shadow: var(--sm-shadow-soft, 0 1px 3px rgba(0, 0, 0, 0.05));
  transition: border-color 120ms cubic-bezier(0.22, 1, 0.36, 1);
}
:where(.v3-home-pin-tile:hover) {
  border-color: var(--sm-border-strong, #CFC6B6);
}
:where(.v3-home-pin-tile--active) {
  background: var(--sm-surface-tinted, #F4EFE6);
  border-color: var(--sm-accent-highlight, #FFC76A);
}
:where(.v3-home-pin-open-btn) {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sm-ink, #0F1D3A);
  text-align: left;
  cursor: pointer;
}
:where(.v3-home-pin-icon-wrap) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 4px;
  background: var(--sm-surface-subtle, #F5EFEB);
  border: 1px solid var(--sm-border, #E4DED2);
  flex-shrink: 0;
}
:where(.v3-home-pin-icon) {
  width: 20px;
  height: 20px;
  object-fit: contain;
}
:where(.v3-home-pin-meta) {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
:where(.v3-home-pin-title-row) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
:where(.v3-home-pin-title) {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--sm-ink, #0F1D3A);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:where(.v3-home-pin-subrow) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
:where(.v3-home-pin-space) {
  font-size: 0.76rem;
  color: var(--sm-ink-muted, #53627A);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:where(.v3-home-pin-status) {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--sm-surface-subtle, #F5EFEB);
  border: 1px solid var(--sm-border, #E4DED2);
  color: var(--sm-ink-muted, #53627A);
  font-size: 0.75rem;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
:where(.v3-home-pin-open-label) {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--sm-accent, #FF8A00);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--sm-surface-subtle, #F5EFEB);
  flex-shrink: 0;
}
:where(.v3-home-pin-controls) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
:where(.v3-home-pin-ctrl-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--sm-ink-muted, #53627A);
  cursor: pointer;
  transition: background-color 120ms cubic-bezier(0.22, 1, 0.36, 1), color 120ms cubic-bezier(0.22, 1, 0.36, 1), border-color 120ms cubic-bezier(0.22, 1, 0.36, 1);
}
:where(.v3-home-pin-ctrl-btn:hover:not(:disabled)) {
  background: var(--sm-surface-subtle, #F5EFEB);
  border-color: var(--sm-border, #E4DED2);
  color: var(--sm-ink, #0F1D3A);
}
:where(.v3-home-pin-ctrl-btn:disabled) {
  opacity: 0.35;
  cursor: not-allowed;
}
:where(.v3-home-pins-empty) {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px dashed var(--sm-border-strong, #CFC6B6);
  background: var(--sm-surface-subtle, #F5EFEB);
  color: var(--sm-ink-muted, #53627A);
  font-size: 0.82rem;
}
@media (max-width: 640px) {
  :where(.v3-home-pin-tile) {
    max-width: none;
    flex-basis: 100%;
  }
}
`

function resolvePinIconSrc(icon?: string | null): string {
  const clean = typeof icon === "string" ? icon.trim() : ""
  if (!clean || clean === "orbit") return FALLBACK_ICON_SRC
  if (clean.startsWith("/") || clean.startsWith("https://") || clean.startsWith("http://")) {
    return clean
  }
  const slug = clean.replace(/\.svg$/i, "").replace(/[^a-zA-Z0-9_-]/g, "")
  if (slug === "mango") return "/brand/space-mango-orbit.png"
  return slug ? `/assets/app-icons/${slug}.svg` : FALLBACK_ICON_SRC
}

function pinDisplayTitle(pin: HomePinItem): string {
  return pin.cardTitle?.trim() || pin.title?.trim() || "Card"
}

/**
 * Displays the user's pinned Cards across Spaces as calm rounded quick-open tiles
 * with accessible keyboard reordering and 1-click Unpin.
 */
export function HomePinsTray({
  pins,
  activeSpaceId,
  expanded = false,
  busyPinId = null,
  className = "",
  onOpenPin,
  onRemovePin,
  onUnpin,
  onReorder,
}: HomePinsTrayProps) {
  const isControlled = pins !== undefined
  const [localPins, setLocalPins] = useState<HomePinItem[]>([])
  const [internalBusyId, setInternalBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (isControlled) return
    const controller = new AbortController()
    void authenticatedFetch("/api/v3/home/pins", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return null
        return (await res.json()) as { pins?: HomePinItem[] }
      })
      .then((payload) => {
        if (!controller.signal.aborted && Array.isArray(payload?.pins)) {
          setLocalPins(payload.pins)
        }
      })
      .catch(() => {
        // Non-fatal: keep calm desk uncluttered if pins are unavailable
      })
    return () => controller.abort()
  }, [isControlled])

  const sortedPins = useMemo(() => {
    const source = isControlled ? pins : localPins
    return [...source].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
  }, [isControlled, pins, localPins])

  if (sortedPins.length === 0) {
    if (!expanded) return null
    return (
      <section
        className={`v3-home-pins-tray ${className}`.trim()}
        aria-label="Pinned Cards"
      >
        <style>{HOME_PINS_STYLES}</style>
        <div className="v3-home-pins-empty" role="status">
          <Pin size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>No pinned Cards yet — pin any Card from its options menu to reach it across Spaces</span>
        </div>
      </section>
    )
  }

  const removeHandler = onRemovePin ?? onUnpin

  async function handleRemove(pinId: string) {
    if (busyPinId || internalBusyId) return
    if (removeHandler) {
      await removeHandler(pinId)
      return
    }
    const previous = localPins
    setInternalBusyId(pinId)
    setLocalPins((prev) => prev.filter((item) => item.id !== pinId))
    try {
      const res = await authenticatedFetch(`/api/v3/home/pins/${encodeURIComponent(pinId)}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        setLocalPins(previous)
        return
      }
      const data = (await res.json().catch(() => null)) as { pins?: HomePinItem[] } | null
      if (Array.isArray(data?.pins)) {
        setLocalPins(data.pins)
      }
    } catch {
      setLocalPins(previous)
    } finally {
      setInternalBusyId(null)
    }
  }

  async function handleMove(index: number, targetIndex: number, pinId: string) {
    if (targetIndex < 0 || targetIndex >= sortedPins.length) return
    if (busyPinId || internalBusyId) return
    const nextList = [...sortedPins]
    const [moved] = nextList.splice(index, 1)
    if (!moved) return
    nextList.splice(targetIndex, 0, moved)
    const nextOrderedIds = nextList.map((item) => item.id)

    if (onReorder) {
      await onReorder(nextOrderedIds)
      return
    }

    const previous = localPins
    setInternalBusyId(pinId)
    setLocalPins(nextList.map((item, pos) => ({ ...item, position: pos })))
    try {
      const res = await authenticatedFetch("/api/v3/home/pins/order", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderedPinIds: nextOrderedIds }),
      })
      if (!res.ok) {
        setLocalPins(previous)
        return
      }
      const data = (await res.json().catch(() => null)) as { pins?: HomePinItem[] } | null
      if (Array.isArray(data?.pins)) {
        setLocalPins(data.pins)
      }
    } catch {
      setLocalPins(previous)
    } finally {
      setInternalBusyId(null)
    }
  }

  function handleOpen(pin: HomePinItem) {
    if (onOpenPin) {
      onOpenPin(pin)
      return
    }
    if (typeof window !== "undefined") {
      window.location.assign(
        `/popout/${encodeURIComponent(pin.spaceId)}/${encodeURIComponent(pin.cardId)}`,
      )
    }
  }

  return (
    <section
      className={`v3-home-pins-tray ${className}`.trim()}
      aria-label="Pinned Cards"
    >
      <style>{HOME_PINS_STYLES}</style>
      <div className="v3-home-pins-header">
        <span className="v3-home-pins-eyebrow">
          <Pin size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>Pinned</span>
          <span className="v3-home-pins-count">{sortedPins.length}</span>
        </span>
      </div>

      <ul className="v3-home-pins-list">
        {sortedPins.map((pin, index) => {
          const title = pinDisplayTitle(pin)
          const spaceLabel = pin.spaceName?.trim() || "Space"
          const isCurrentSpace = Boolean(activeSpaceId && pin.spaceId === activeSpaceId)
          const liveBadge = pin.statusText?.trim() || (isCurrentSpace ? "In this Space" : "Pinned")
          const isBusy = busyPinId === pin.id || internalBusyId === pin.id

          return (
            <li
              key={pin.id}
              className={`v3-home-pin-tile ${isCurrentSpace ? "v3-home-pin-tile--active" : ""}`}
              data-card-surface={isCurrentSpace ? "tinted" : "default"}
            >
              <button
                type="button"
                className="v3-home-pin-open-btn"
                onClick={() => handleOpen(pin)}
                aria-label={`Open ${title} from ${spaceLabel}`}
              >
                <span className="v3-home-pin-icon-wrap" aria-hidden="true">
                  <img
                    src={resolvePinIconSrc(pin.icon)}
                    alt=""
                    className="v3-home-pin-icon"
                    width={20}
                    height={20}
                    onError={(event) => {
                      if (event.currentTarget.dataset.fallbackApplied === "1") return
                      event.currentTarget.dataset.fallbackApplied = "1"
                      event.currentTarget.src = BRAND_ORBIT_FALLBACK
                    }}
                  />
                </span>
                <span className="v3-home-pin-meta">
                  <span className="v3-home-pin-title-row">
                    <span className="v3-home-pin-title">{title}</span>
                  </span>
                  <span className="v3-home-pin-subrow">
                    <span className="v3-home-pin-space">{spaceLabel}</span>
                    <span className="v3-home-pin-status">{liveBadge}</span>
                  </span>
                </span>
                <span className="v3-home-pin-open-label">Open</span>
              </button>

              <div className="v3-home-pin-controls" role="group" aria-label={`Manage ${title}`}>
                <button
                  type="button"
                  className="v3-home-pin-ctrl-btn"
                  disabled={index === 0 || isBusy}
                  onClick={() => void handleMove(index, index - 1, pin.id)}
                  aria-label={`Move ${title} left`}
                  title="Move left"
                >
                  <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="v3-home-pin-ctrl-btn"
                  disabled={index === sortedPins.length - 1 || isBusy}
                  onClick={() => void handleMove(index, index + 1, pin.id)}
                  aria-label={`Move ${title} right`}
                  title="Move right"
                >
                  <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="v3-home-pin-ctrl-btn"
                  disabled={isBusy}
                  onClick={() => void handleRemove(pin.id)}
                  aria-label={`Unpin ${title}`}
                  title="Unpin"
                >
                  <PinOff size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default HomePinsTray
