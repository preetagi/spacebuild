import { useMemo } from "react"
import type { SpaceCardDefinition as CardSpec, SpaceDocumentV3, SpaceRole } from "@space-mango/spec"
import { canShapeRole, cardAccessForRole } from "./desk-helpers"
import type { CardTransferModalState } from "./useDeskState"
import type { DeskLayoutMode, SpaceDetailResponse, SpaceSummary } from "./ui-types"

export type UseDeskDerivedOptions = {
  isSidebar3Pane?: boolean
  layoutMode?: DeskLayoutMode
  chatExpanded?: boolean
}

export function useDeskDerived(
  spaceDetail: SpaceDetailResponse | null,
  spaces: SpaceSummary[],
  cardTransferModal: CardTransferModalState,
  mobileCardIndex: number,
  pendingApprovalsCount: number,
  options?: UseDeskDerivedOptions,
) {
  const currentRole: SpaceRole = spaceDetail?.space.role ?? "owner"
  const showNebula = currentRole === "owner" || currentRole === "editor"

  const activeDocument: SpaceDocumentV3 | null = useMemo(() => {
    if (!spaceDetail) return null
    if (showNebula && spaceDetail.hasDraft && spaceDetail.draftDocument) {
      return spaceDetail.draftDocument
    }
    return spaceDetail.document
  }, [spaceDetail, showNebula])

  const visibleCards = useMemo(
    () =>
      activeDocument
        ? activeDocument.cards.filter((c) => cardAccessForRole(c, currentRole) !== "none")
        : [],
    [activeDocument, currentRole],
  )

  const minimizedCardIds = useMemo(
    () => spaceDetail?.desk.minimizedCardIds ?? [],
    [spaceDetail?.desk.minimizedCardIds],
  )

  const minimizedCards = useMemo(
    () =>
      !spaceDetail || visibleCards.length === 0
        ? []
        : minimizedCardIds
            .map((id) => visibleCards.find((c) => c.id === id))
            .filter((c): c is CardSpec => Boolean(c)),
    [spaceDetail, visibleCards, minimizedCardIds],
  )

  const openCards = useMemo(() => {
    if (!spaceDetail || visibleCards.length === 0) return []
    const matched = spaceDetail.desk.openCardIds
      .filter((id) => !minimizedCardIds.includes(id))
      .map((id) => visibleCards.find((c) => c.id === id))
      .filter((c): c is CardSpec => Boolean(c))
    if (matched.length > 0) return matched
    return visibleCards.filter((c) => !minimizedCardIds.includes(c.id)).slice(0, 2)
  }, [spaceDetail, visibleCards, minimizedCardIds])

  const focusedCardId = spaceDetail?.desk.focusedCardId ?? null
  const isSidebar3PaneWithChatOpen =
    Boolean(options?.isSidebar3Pane) &&
    options?.layoutMode !== "canvas" &&
    (options?.chatExpanded ?? true)

  const renderedDesktopCards = useMemo(() => {
    if (focusedCardId) {
      const found = openCards.find((c) => c.id === focusedCardId)
      if (found) return [found]
    }
    if (isSidebar3PaneWithChatOpen) {
      return openCards.length > 0 ? [openCards[0]] : []
    }
    return openCards.slice(0, 3)
  }, [openCards, focusedCardId, isSidebar3PaneWithChatOpen])

  const activeContextCard = useMemo(
    () =>
      focusedCardId
        ? openCards.find((c) => c.id === focusedCardId) ?? openCards[0] ?? null
        : openCards[mobileCardIndex] ?? openCards[0] ?? null,
    [focusedCardId, openCards, mobileCardIndex],
  )

  const pendingTasks = useMemo(
    () => (spaceDetail?.tasks ?? []).filter((t) => t.status === "awaiting_approval"),
    [spaceDetail?.tasks],
  )
  const totalApprovalBadge = Math.max(pendingTasks.length, pendingApprovalsCount)

  const desktopGridClass =
    renderedDesktopCards.length <= 1
      ? "v3-cards-grid v3-cards-grid--one"
      : renderedDesktopCards.length === 2
        ? "v3-cards-grid v3-cards-grid--two"
        : "v3-cards-grid v3-cards-grid--three"

  const resolvedThemeKey =
    typeof activeDocument?.theme === "string"
      ? activeDocument.theme
      : (activeDocument?.theme as { preset?: string } | undefined)?.preset || "cream"

  const transferEligibleSpaces = useMemo(
    () =>
      !cardTransferModal
        ? []
        : spaces.filter(
            (sp) =>
              canShapeRole(sp.role) &&
              (cardTransferModal.mode !== "move" || sp.id !== spaceDetail?.space.id),
          ),
    [cardTransferModal, spaces, spaceDetail?.space],
  )

  return {
    currentRole,
    showNebula,
    activeDocument,
    visibleCards,
    minimizedCards,
    openCards,
    focusedCardId,
    renderedDesktopCards,
    activeContextCard,
    pendingTasks,
    totalApprovalBadge,
    desktopGridClass,
    resolvedThemeKey,
    transferEligibleSpaces,
  }
}
