import { LayoutGrid, PanelLeft, Plus, SlidersHorizontal } from "lucide-react"
import { resolveAppIconSrc } from "./desk-helpers"
import type { DeskLayoutMode, SpaceSummary } from "./ui-types"

export type SpaceRailProps = {
  spaces: SpaceSummary[]
  activeSpaceId: string | null
  layoutMode: DeskLayoutMode
  spaceMenuOpen?: boolean
  showNewSpace?: boolean
  onSelectSpace: (spaceId: string) => void | Promise<void>
  onNewSpace: () => void
  onChangeLayoutMode: (mode: DeskLayoutMode) => void
  onOpenSpaceMenu: () => void
}

/**
 * Slim persistent left navigation rail for switching Spaces, creating new Spaces,
 * toggling between Sidebar and Infinite Canvas modes, and opening the Space menu.
 */
export function SpaceRail({
  spaces,
  activeSpaceId,
  layoutMode,
  spaceMenuOpen = false,
  showNewSpace = true,
  onSelectSpace,
  onNewSpace,
  onChangeLayoutMode,
  onOpenSpaceMenu,
}: SpaceRailProps) {
  return (
    <nav className="v3-space-rail" aria-label="Spaces">
      {showNewSpace && (
        <button
          type="button"
          className="v3-space-rail-add"
          aria-label="New Space"
          title="New Space"
          onClick={onNewSpace}
        >
          <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}

      <div className="v3-space-rail-list">
        {spaces.map((sp) => {
          const active = sp.id === activeSpaceId
          return (
            <button
              key={sp.id}
              type="button"
              className={`v3-space-rail-item ${active ? "v3-space-rail-item--active" : ""}`}
              title={sp.name}
              aria-label={sp.name}
              aria-current={active ? "page" : undefined}
              onClick={() => void onSelectSpace(sp.id)}
            >
              <img
                src={resolveAppIconSrc(sp.icon)}
                alt=""
                className="v3-space-rail-icon"
                onError={(e) => {
                  e.currentTarget.src = "/brand/space-mango-orbit.png"
                }}
              />
            </button>
          )
        })}
      </div>

      <div className="v3-space-rail-footer">
        <div className="v3-space-rail-modes" role="group" aria-label="Workspace layout mode">
          <button
            type="button"
            className={`v3-space-rail-mode-btn ${
              layoutMode === "sidebar" ? "v3-space-rail-mode-btn--active" : ""
            }`}
            aria-label="Sidebar"
            title="Sidebar"
            aria-pressed={layoutMode === "sidebar"}
            onClick={() => onChangeLayoutMode("sidebar")}
          >
            <PanelLeft size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`v3-space-rail-mode-btn ${
              layoutMode === "canvas" ? "v3-space-rail-mode-btn--active" : ""
            }`}
            aria-label="Infinite Canvas"
            title="Infinite Canvas"
            aria-pressed={layoutMode === "canvas"}
            onClick={() => onChangeLayoutMode("canvas")}
          >
            <LayoutGrid size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          className={`v3-space-rail-menu-btn ${
            spaceMenuOpen ? "v3-space-rail-menu-btn--active" : ""
          }`}
          aria-label="Open Space menu"
          title="Space menu"
          aria-expanded={spaceMenuOpen}
          aria-haspopup="dialog"
          onClick={onOpenSpaceMenu}
        >
          <SlidersHorizontal size={16} strokeWidth={1.6} aria-hidden="true" />
        </button>
      </div>
    </nav>
  )
}

export default SpaceRail
