import {
  ArrowRightLeft,
  Copy,
  ExternalLink,
  MoreHorizontal,
  Pin,
  PinOff,
  Share2,
} from "lucide-react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"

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
}: CardMenuProps) {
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
        <MoreHorizontal size={15} aria-hidden="true" />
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
                  <PinOff size={14} aria-hidden="true" />
                  <span>Unpin from Home</span>
                </>
              ) : (
                <>
                  <Pin size={14} aria-hidden="true" />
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
            <ExternalLink size={14} aria-hidden="true" />
            <span>Pop out</span>
          </button>
          {canMoveCard && (
            <button
              type="button"
              role="menuitem"
              className="v3-card-option-item"
              onClick={() => onOpenTransfer("move")}
            >
              <ArrowRightLeft size={14} aria-hidden="true" />
              <span>Move to Space…</span>
            </button>
          )}
          {canCopyCard && (
            <button
              type="button"
              role="menuitem"
              className="v3-card-option-item"
              onClick={() => onOpenTransfer("copy")}
            >
              <Copy size={14} aria-hidden="true" />
              <span>Copy to Space…</span>
            </button>
          )}
          <div className="v3-card-option-divider" />
          <button
            type="button"
            role="menuitem"
            className="v3-card-option-item"
            onClick={onOpenShare}
          >
            <Share2 size={14} aria-hidden="true" />
            <span>Share &amp; access</span>
          </button>
        </div>
      )}
    </div>
  )
}
