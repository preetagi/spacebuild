import { useEffect, type RefObject } from "react"
import type { SpaceCardDefinition as CardSpec, SpaceRole } from "@space-mango/spec"
import { listConnectors, listMemoryPrinciples, type RequestOptions } from "../api"
import { canShapeRole } from "./desk-helpers"
import { useKeyboardShortcuts } from "./useKeyboardShortcuts"
import type { DeskUIState } from "./useDeskState"
import type { HomePinItem } from "./ui-types"

export type UseDeskEffectsOptions = {
  state: DeskUIState
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  patch: (nextPatch: Partial<DeskUIState>) => void
  actorId?: string
  initialSpaceId?: string
  showNebula: boolean
  currentRole: SpaceRole
  visibleCards: CardSpec[]
  minimizedCards: CardSpec[]
  activeContextCard: CardSpec | null
  focusedCardId: string | null
  chatBusy: boolean
  chatMessagesLength: number
  chatScrollRef: RefObject<HTMLDivElement | null>
  reqOpts: (signal?: AbortSignal) => RequestOptions
  loadWorkspace: (targetSpaceId?: string) => Promise<void>
  refreshHomePins: () => Promise<void>
  hydratePollsForSpace: (spaceId: string) => Promise<void>
  refreshInbox: () => Promise<void>
  toggleChatDrawer: () => void
  expandTile: (cardId: string) => void
  minimizeCard: (cardId: string) => void
  openHomePin: (pin: HomePinItem) => Promise<void>
  selectCardView: (cardId: string, viewId: string) => void
  persistDesk: (nextDesk: NonNullable<DeskUIState["spaceDetail"]>["desk"]) => Promise<void>
}

export function useDeskEffects({
  state,
  setField,
  patch,
  actorId,
  initialSpaceId,
  showNebula,
  currentRole,
  visibleCards,
  minimizedCards,
  activeContextCard,
  focusedCardId,
  chatBusy,
  chatMessagesLength,
  chatScrollRef,
  reqOpts,
  loadWorkspace,
  refreshHomePins,
  hydratePollsForSpace,
  refreshInbox,
  toggleChatDrawer,
  expandTile,
  minimizeCard,
  openHomePin,
  selectCardView,
  persistDesk,
}: UseDeskEffectsOptions) {
  const { spaceDetail, shareToken } = state

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      void loadWorkspace(initialSpaceId)
      void refreshHomePins()
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorId, initialSpaceId, shareToken])

  useEffect(() => {
    const sid = spaceDetail?.space.id
    if (!sid) return
    let cancelled = false
    void Promise.resolve().then(() => !cancelled && void hydratePollsForSpace(sid))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceDetail?.space.id])

  useEffect(() => {
    if (spaceDetail?.space.role !== "owner" || shareToken) return
    let cancelled = false
    void Promise.resolve().then(() => !cancelled && void refreshInbox())
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaceDetail?.space.id, spaceDetail?.space.role, shareToken])

  useEffect(() => {
    if (!state.spaceMenuOpen || shareToken || !showNebula) return
    let cancelled = false
    void Promise.allSettled([listConnectors(reqOpts()), listMemoryPrinciples(reqOpts())]).then(
      ([cRes, mRes]) => {
        if (cancelled) return
        if (cRes.status === "fulfilled") setField("connectors", cRes.value)
        if (mRes.status === "fulfilled") setField("memoryPrinciples", mRes.value.principles)
      },
    )
    return () => {
      cancelled = true
    }
  }, [state.spaceMenuOpen, shareToken, showNebula, actorId, reqOpts, setField])

  useEffect(() => {
    if (!state.cardOptionsOpenId) return
    const onPointerDown = (event: MouseEvent) => {
      if (!(event.target as HTMLElement | null)?.closest(".v3-card-options-wrap")) {
        setField("cardOptionsOpenId", null)
      }
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [state.cardOptionsOpenId, setField])

  useEffect(() => {
    if (showNebula && state.chatExpanded) {
      chatScrollRef.current?.scrollTo({ top: chatScrollRef.current.scrollHeight })
    }
  }, [chatMessagesLength, showNebula, state.chatExpanded, chatScrollRef])

  useKeyboardShortcuts({
    onQuickJump: () => setField("commandPaletteOpen", !state.commandPaletteOpen),
    onToggleChat: showNebula ? toggleChatDrawer : undefined,
    onAddCard:
      spaceDetail && canShapeRole(currentRole) ? () => setField("addCardModalOpen", true) : undefined,
    onJumpToCardIndex: (idx) => {
      const target = visibleCards[idx]
      if (target) return expandTile(target.id)
      const pin = state.homePins[idx]
      if (pin) void openHomePin(pin)
    },
    onCycleCardTab: (dir) => {
      if (!activeContextCard || !spaceDetail || activeContextCard.views.length <= 1) return
      const curId =
        spaceDetail.desk.activeViewMap[activeContextCard.id] ?? activeContextCard.defaultViewId
      const idx = Math.max(0, activeContextCard.views.findIndex((v) => v.id === curId))
      const next =
        activeContextCard.views[
          (idx + dir + activeContextCard.views.length) % activeContextCard.views.length
        ]
      if (next) selectCardView(activeContextCard.id, next.id)
    },
    onToggleMinimizeActiveCard: () => {
      if (activeContextCard) minimizeCard(activeContextCard.id)
      else if (minimizedCards[0]) expandTile(minimizedCards[0].id)
    },
    onToggleFocusMode: () => {
      if (!spaceDetail || !activeContextCard) return
      const nextFocused = focusedCardId === activeContextCard.id ? null : activeContextCard.id
      void persistDesk({ ...spaceDetail.desk, focusedCardId: nextFocused })
    },
    onOpenShare: () => patch({ shareMenuOpen: !state.shareMenuOpen, spaceMenuOpen: false }),
    onOpenHelp: () => setField("shortcutHelpOpen", !state.shortcutHelpOpen),
    onEscape: () => {
      if (state.cardTransferModal && !state.transferBusy) {
        setField("cardTransferModal", null)
        return true
      }
      if (state.directAddCard && !state.directAddBusy) {
        patch({ directAddCard: null, directAddValues: {} })
        return true
      }
      if (state.addCardModalOpen && !state.addCardBusy) {
        setField("addCardModalOpen", false)
        return true
      }
      if (state.commandPaletteOpen) {
        setField("commandPaletteOpen", false)
        return true
      }
      if (state.shortcutHelpOpen) {
        setField("shortcutHelpOpen", false)
        return true
      }
      if (
        typeof document !== "undefined" &&
        document.querySelector('[data-slot="sheet-content"], [role="dialog"][data-state="open"], .v3-slash-menu')
      ) {
        return false
      }
      if (state.cardOptionsOpenId) {
        setField("cardOptionsOpenId", null)
        return true
      }
      if (state.spaceMenuOpen) {
        setField("spaceMenuOpen", false)
        return true
      }
      if (state.shareMenuOpen) {
        setField("shareMenuOpen", false)
        return true
      }
      if (showNebula && state.chatExpanded && !chatBusy) {
        setField("chatExpanded", false)
        return true
      }
      return false
    },
  })
}
