import { useState, type FormEvent } from "react"
import {
  ArrowRightLeft,
  Copy,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Share2,
  Trash2,
} from "lucide-react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import { spaceActionBridge } from "./useSpaceActions"

export type CardMenuProps = {
  card: CardSpec
  isOpen: boolean
  isPinned: boolean
  isShareView: boolean
  canMoveCard: boolean
  canCopyCard: boolean
  onToggleMenu: () => void
  onTogglePin: () => void
  onPopout: () => void
  onOpenTransfer: (mode: "move" | "copy") => void
  onOpenShare: () => void
  onRenameCard?: (cardId: string, nextTitle: string) => Promise<void> | void
  onDeleteCard?: (cardId: string) => Promise<void> | void
}

export function CardMenu({
  card,
  isOpen,
  isPinned,
  isShareView,
  canMoveCard,
  canCopyCard,
  onToggleMenu,
  onTogglePin,
  onPopout,
  onOpenTransfer,
  onOpenShare,
  onRenameCard,
  onDeleteCard,
}: CardMenuProps) {
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(card.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handleRenameSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = renameValue.trim()
    const fn = onRenameCard ?? spaceActionBridge.renameCard
    if (!trimmed || busy || !fn) return
    setBusy(true)
    try {
      await fn(card.id, trimmed)
      setRenaming(false)
      onToggleMenu()
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteConfirm() {
    const fn = onDeleteCard ?? spaceActionBridge.deleteCard
    if (busy || !fn) return
    setBusy(true)
    try {
      await fn(card.id)
      setConfirmDelete(false)
      onToggleMenu()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="v3-card-options-wrap">
      <button
        type="button"
        className="v3-circle-btn"
        aria-label={`Options for ${card.title}`}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        title="Options"
        onClick={onToggleMenu}
      >
        <MoreHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>

      {isOpen && (
        <div className="v3-card-options-menu" role="menu" aria-label={`${card.title} options`}>
          {!isShareView && (
            <button
              type="button"
              role="menuitem"
              className="v3-card-option-item"
              onClick={onTogglePin}
            >
              {isPinned ? (
                <>
                  <PinOff size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Unpin from Home</span>
                </>
              ) : (
                <>
                  <Pin size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Pin to Home</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="v3-card-option-item"
            onClick={onPopout}
          >
            <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Pop out</span>
          </button>
          {canMoveCard && (
            <button
              type="button"
              role="menuitem"
              className="v3-card-option-item"
              onClick={() => onOpenTransfer("move")}
            >
              <ArrowRightLeft size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Move to Space</span>
            </button>
          )}
          {canCopyCard && (
            <button
              type="button"
              role="menuitem"
              className="v3-card-option-item"
              onClick={() => onOpenTransfer("copy")}
            >
              <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Copy to Space</span>
            </button>
          )}
          <div className="v3-card-option-divider" />
          <button
            type="button"
            role="menuitem"
            className="v3-card-option-item"
            onClick={onOpenShare}
          >
            <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Share &amp; access</span>
          </button>
          {!isShareView && canMoveCard && (
            <>
              <div className="v3-card-option-divider" />
              {!renaming ? (
                <button
                  type="button"
                  role="menuitem"
                  className="v3-card-option-item"
                  onClick={() => {
                    setRenameValue(card.title)
                    setRenaming(true)
                    setConfirmDelete(false)
                  }}
                >
                  <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Rename Card</span>
                </button>
              ) : (
                <form
                  onSubmit={(e) => void handleRenameSubmit(e)}
                  style={{ display: "flex", gap: "4px", padding: "4px 8px" }}
                >
                  <input
                    type="text"
                    className="v3-input"
                    aria-label="New card title"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    disabled={busy}
                    maxLength={120}
                  />
                  <button type="submit" className="v3-btn v3-btn--primary" disabled={busy || !renameValue.trim()}>
                    Save
                  </button>
                </form>
              )}

              {!confirmDelete ? (
                <button
                  type="button"
                  role="menuitem"
                  className="v3-card-option-item"
                  style={{ color: "var(--v3-danger, #B42318)" }}
                  onClick={() => {
                    setConfirmDelete(true)
                    setRenaming(false)
                  }}
                >
                  <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Delete Card</span>
                </button>
              ) : (
                <div style={{ display: "flex", gap: "4px", padding: "4px 8px", alignItems: "center" }}>
                  <button
                    type="button"
                    className="v3-btn v3-btn--primary"
                    disabled={busy}
                    onClick={() => void handleDeleteConfirm()}
                  >
                    {busy ? "Deleting" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="v3-btn v3-btn--ghost-xs"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
