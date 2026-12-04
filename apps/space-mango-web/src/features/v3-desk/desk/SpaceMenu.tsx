import { lazy, Suspense } from "react"
import { ChevronDown } from "lucide-react"
import type { SpaceCardDefinition as CardSpec, SpaceRole, SpaceThemeId } from "@space-mango/spec"
import type { RolePreviewActor } from "../SpaceDesk"
import type { DeskLayoutMode } from "./CardDock"
import { resolveAppIconSrc } from "./desk-helpers"
import { PWAInstallButton } from "@/pwa/PWAInstallButton"
import type { NebulaAssistantDrawerTab } from "./NebulaAssistantDrawer"
import type { ConnectorInfo, MemoryPrinciple, SpaceDetailResponse, SpaceSummary } from "./ui-types"

const SpaceMenuPanel = lazy(() => import("./SpaceMenuPanel"))

export type SpaceMenuProps = {
  spaceMenuOpen: boolean
  spaceDetail: SpaceDetailResponse | null
  spaces: SpaceSummary[]
  visibleCards: CardSpec[]
  currentRole: SpaceRole
  showNebula: boolean
  isShareView: boolean
  resolvedThemeKey: string
  layoutMode: DeskLayoutMode
  onChangeLayoutMode: (mode: DeskLayoutMode) => void
  newSpaceOpen: boolean
  newSpacePrompt: string
  newSpaceBusy: boolean
  rollbackBusyId: string | null
  themeBusy: boolean
  memoryPrinciples: MemoryPrinciple[]
  memoryForgetBusyId: string | null
  connectors: ConnectorInfo[]
  actorId?: string
  availableActors?: RolePreviewActor[]
  onToggleMenu: () => void
  onCloseMenu: () => void
  onToggleNewSpace: () => void
  onNewSpacePromptChange: (value: string) => void
  onCreateSpace: (prompt: string) => Promise<void>
  onSelectSpace: (spaceId: string) => Promise<void>
  onOpenAddCard: () => void
  onToggleCardOpen: (cardId: string) => void
  onRollback: (revisionId: string) => Promise<void>
  onSelectTheme: (theme: SpaceThemeId) => Promise<void>
  onForgetPrinciple: (id: string) => Promise<void>
  onOpenShortcuts?: () => void
  onOpenNebulaControls?: (tab?: NebulaAssistantDrawerTab) => void
  onActorChange?: (actorId: string) => void
  onSignOut?: () => Promise<void>
  hideTrigger?: boolean
}

export function SpaceMenu(props: SpaceMenuProps) {
  const { spaceMenuOpen, spaceDetail, hideTrigger = false, onToggleMenu, onOpenShortcuts } = props
  if (hideTrigger && !spaceMenuOpen) {
    return null
  }
  return (
    <div className="v3-corner-anchor v3-corner-anchor--left">
      {!hideTrigger && (
        <div className="v3-corner-pill-group">
          <button
            type="button"
            className="v3-corner-pill"
            aria-label="Space menu"
            aria-expanded={spaceMenuOpen}
            aria-haspopup="dialog"
            onClick={onToggleMenu}
          >
            <img
              src={resolveAppIconSrc(spaceDetail?.space.icon)}
              alt=""
              className="v3-space-pill-icon"
              onError={(e) => {
                e.currentTarget.src = "/brand/space-mango-orbit.png"
              }}
            />
            <span className="v3-corner-pill-text">
              {spaceDetail ? spaceDetail.space.name : "Space"}
            </span>
            <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
          {onOpenShortcuts && (
            <button
              type="button"
              className="v3-shortcut-pill-btn"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={onOpenShortcuts}
            >
              ?
            </button>
          )}
          <PWAInstallButton />
        </div>
      )}

      {spaceMenuOpen && (
        <Suspense fallback={null}>
          <SpaceMenuPanel {...props} />
        </Suspense>
      )}
    </div>
  )
}
