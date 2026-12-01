import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import { resolveAppIconSrc } from "./desk-helpers"

export type DeskLayoutMode = "sidebar" | "canvas"

export type CardDockProps = {
  cards: CardSpec[]
  spaceIcon?: string | null
  openCardIds: string[]
  minimizedCardIds: string[]
  focusedCardId: string | null
  layoutMode: DeskLayoutMode
  onSelectCard: (cardId: string) => void
  onChangeLayoutMode: (mode: DeskLayoutMode) => void
}

export default function CardDock({
  cards,
  spaceIcon,
  openCardIds,
  minimizedCardIds,
  focusedCardId,
  layoutMode,
  onSelectCard,
  onChangeLayoutMode,
}: CardDockProps) {
  if (cards.length === 0) return null

  return (
    <nav className="v3-card-dock" aria-label="Card Navigation Dock">
      <div className="v3-card-dock-items" role="tablist" aria-label="Cards in Space">
        {cards.map((card) => {
          const isOpen = openCardIds.includes(card.id)
          const isMinimized = minimizedCardIds.includes(card.id)
          const isFocused = focusedCardId === card.id
          return (
            <button
              key={card.id}
              type="button"
              role="tab"
              aria-selected={isFocused}
              className={`v3-card-dock-item ${isFocused ? "v3-card-dock-item--active" : ""} ${
                isOpen && !isMinimized ? "v3-card-dock-item--open" : ""
              }`}
              title={card.title}
              onClick={() => onSelectCard(card.id)}
            >
              <img
                src={resolveAppIconSrc(card.icon, spaceIcon)}
                alt=""
                className="v3-card-dock-icon"
                onError={(e) => {
                  e.currentTarget.src = "/brand/space-mango-orbit.png"
                }}
              />
              <span className="v3-card-dock-label">{card.title}</span>
              {isOpen && !isMinimized && <span className="v3-card-dock-dot" aria-hidden="true" />}
            </button>
          )
        })}
      </div>

      <div className="v3-card-dock-divider" aria-hidden="true" />

      <div className="v3-layout-mode-switch" role="group" aria-label="Workspace layout mode">
        <button
          type="button"
          className={`v3-layout-mode-btn ${layoutMode === "sidebar" ? "v3-layout-mode-btn--active" : ""}`}
          aria-pressed={layoutMode === "sidebar"}
          onClick={() => onChangeLayoutMode("sidebar")}
        >
          Sidebar
        </button>
        <button
          type="button"
          className={`v3-layout-mode-btn ${layoutMode === "canvas" ? "v3-layout-mode-btn--active" : ""}`}
          aria-pressed={layoutMode === "canvas"}
          onClick={() => onChangeLayoutMode("canvas")}
        >
          Canvas
        </button>
      </div>
    </nav>
  )
}
