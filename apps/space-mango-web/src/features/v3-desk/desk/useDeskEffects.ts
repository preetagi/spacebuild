import { useEffect, useMemo, useRef, type RefObject } from "react"
import type { SpaceCardDefinition as CardSpec, SpaceRole } from "@space-mango/spec"
import {
  flushTelemetry,
  trackRecordSaved,
  trackReturnRetention,
  trackSpaceAction,
  type AllowedTelemetryProps,
} from "@/lib/track"
import { listConnectors, listMemoryPrinciples, type RequestOptions } from "../api"
import { canShapeRole } from "./desk-helpers"
import { useKeyboardShortcuts } from "./useKeyboardShortcuts"
import type { DeskUIState } from "./useDeskState"
import type { DeskLayoutMode, HomePinItem } from "./ui-types"

export const DESK_TELEMETRY_EVENTS = [
  "prompt_submitted",
  "space_build_dispatched",
  "space_ready",
  "first_record_added",
  "record_saved",
  "doc_saved",
  "poll_voted",
  "widget_action_run",
  "share_link_created",
  "remix_completed",
  "build_failed",
  "diff_draft_discarded",
] as const

export type DeskTelemetryEventName = (typeof DESK_TELEMETRY_EVENTS)[number]

export interface DeskTelemetryEmitters {
  trackAction: (
    eventName: DeskTelemetryEventName,
    props?: AllowedTelemetryProps,
    options?: { spaceId?: string; immediate?: boolean },
  ) => void
  emitPromptSubmitted: (props?: AllowedTelemetryProps) => void
  emitSpaceBuildDispatched: (props?: AllowedTelemetryProps) => void
  emitSpaceReady: (props?: AllowedTelemetryProps) => void
  emitFirstRecordAdded: (props?: AllowedTelemetryProps) => void
  emitRecordSaved: (
    props?: AllowedTelemetryProps & { existingRowCount?: number; isFirstRecord?: boolean },
  ) => "first_record_added" | "record_saved"
  emitDocSaved: (props?: AllowedTelemetryProps) => void
  emitPollVoted: (props?: AllowedTelemetryProps) => void
  emitWidgetActionRun: (props?: AllowedTelemetryProps) => void
  emitShareLinkCreated: (props?: AllowedTelemetryProps) => void
  emitRemixCompleted: (props?: AllowedTelemetryProps) => void
  emitBuildFailed: (props?: AllowedTelemetryProps) => void
  emitDiffDraftDiscarded: (props?: AllowedTelemetryProps) => void
  flush: (options?: { useBeacon?: boolean }) => Promise<void>
}

/**
 * Creates typed telemetry emitters for v3-desk actions that flush to /api/v3/telemetry/events.
 */
export function createDeskTelemetryEmitters(defaultSpaceId?: string): DeskTelemetryEmitters {
  const withDefaultSpace = (props?: AllowedTelemetryProps): AllowedTelemetryProps =>
    defaultSpaceId && !props?.spaceId ? { ...props, spaceId: defaultSpaceId } : (props ?? {})

  const emit = (
    eventName: DeskTelemetryEventName,
    props?: AllowedTelemetryProps,
    options?: { spaceId?: string; immediate?: boolean },
  ) => {
    trackSpaceAction(eventName, withDefaultSpace(props), {
      spaceId: options?.spaceId ?? defaultSpaceId,
      immediate: options?.immediate,
    })
  }

  return {
    trackAction: emit,
    emitPromptSubmitted: (props) => emit("prompt_submitted", props),
    emitSpaceBuildDispatched: (props) => emit("space_build_dispatched", props),
    emitSpaceReady: (props) => emit("space_ready", props),
    emitFirstRecordAdded: (props) => emit("first_record_added", props),
    emitRecordSaved: (props) =>
      trackRecordSaved(
        defaultSpaceId && !props?.spaceId ? { ...props, spaceId: defaultSpaceId } : props,
        { spaceId: props?.spaceId ?? defaultSpaceId },
      ),
    emitDocSaved: (props) => emit("doc_saved", props),
    emitPollVoted: (props) => emit("poll_voted", props),
    emitWidgetActionRun: (props) => emit("widget_action_run", props),
    emitShareLinkCreated: (props) => emit("share_link_created", props),
    emitRemixCompleted: (props) => emit("remix_completed", props),
    emitBuildFailed: (props) => emit("build_failed", props),
    emitDiffDraftDiscarded: (props) => emit("diff_draft_discarded", props),
    flush: flushTelemetry,
  }
}

export function useDeskTelemetry(spaceId?: string): DeskTelemetryEmitters {
  return useMemo(() => createDeskTelemetryEmitters(spaceId), [spaceId])
}

export type UseDeskEffectsOptions = {
  state: DeskUIState
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  patch: (nextPatch: Partial<DeskUIState>) => void
  actorId?: string
  initialSpaceId?: string
  layoutMode?: DeskLayoutMode
  isMobileViewport?: boolean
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
  layoutMode = "sidebar",
  isMobileViewport = false,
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
  const telemetry = useDeskTelemetry(spaceDetail?.space.id ?? initialSpaceId)
  const hasAutoExpandedChatRef = useRef(false)

  useEffect(() => {
    if (
      !hasAutoExpandedChatRef.current &&
      showNebula &&
      layoutMode === "sidebar" &&
      !shareToken &&
      Boolean(spaceDetail) &&
      !isMobileViewport
    ) {
      hasAutoExpandedChatRef.current = true
      if (!state.chatExpanded) {
        setField("chatExpanded", true)
      }
    }
  }, [
    showNebula,
    layoutMode,
    shareToken,
    spaceDetail,
    isMobileViewport,
    state.chatExpanded,
    setField,
  ])

  useEffect(() => {
    if (!actorId) return
    trackReturnRetention(actorId)
  }, [actorId])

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

  return { telemetry }
}
