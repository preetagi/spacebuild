import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type TouchEvent,
} from "react"
import type { SpaceRole } from "@space-mango/spec"
import type { RequestOptions } from "./api"
import type { DeskLayoutMode } from "./desk/CardDock"
import { ChatPanel } from "./desk/ChatPanel"
import { DeskCanvas } from "./desk/DeskCanvas"
import { DeskModals } from "./desk/DeskModals"
import { NebulaAssistantDrawer, type NebulaAssistantDrawerTab } from "./desk/NebulaAssistantDrawer"
import { ShareSheet } from "./desk/ShareSheet"
import { ShortcutHelpModal } from "./desk/ShortcutHelpModal"
import { SpaceMenu } from "./desk/SpaceMenu"
import { canShapeRole } from "./desk/desk-helpers"
import { useChatRuntime } from "./desk/useChatRuntime"
import { useDeskDerived } from "./desk/useDeskDerived"
import { useDeskEffects } from "./desk/useDeskEffects"
import { useDeskRealtimeBridge } from "./desk/useDeskRealtimeBridge"
import { useDeskState } from "./desk/useDeskState"
import { useJobPolling } from "./desk/useJobPolling"
import { useNebulaV5Runtime } from "./desk/useNebulaV5Runtime"
import { useRecordActions } from "./desk/useRecordActions"
import { useShareActions } from "./desk/useShareActions"
import { useSpaceActions } from "./desk/useSpaceActions"
import { useSpaceEventStream } from "./useSpaceEventStream"
import "./v3-desk.css"

const LazyCommandPalette = lazy(() =>
  import("./desk/CommandPalette").then((m) => ({ default: m.CommandPalette })),
)

export type RolePreviewActor = { id: string; label: string; role: SpaceRole }

export type SpaceDeskProps = {
  initialSpaceId?: string
  initialShareToken?: string
  actorId?: string
  availableActors?: RolePreviewActor[]
  onActorChange?: (actorId: string) => void
  onSignOut?: () => Promise<void>
}

export function SpaceDesk({
  initialSpaceId,
  initialShareToken,
  actorId,
  availableActors,
  onActorChange,
  onSignOut,
}: SpaceDeskProps) {
  const { state, dispatch, setField, patch } = useDeskState(initialSpaceId, initialShareToken)
  const { spaceDetail, shareToken, spaces, activeSpaceId } = state
  const [layoutMode, setLayoutMode] = useState<DeskLayoutMode>(() => {
    try { return window.localStorage.getItem("spacemango:desk-layout-mode") === "canvas" ? "canvas" : "sidebar" } catch { return "sidebar" }
  })
  const [nebulaControlsOpen, setNebulaControlsOpen] = useState(false)
  const [nebulaControlsTab, setNebulaControlsTab] = useState<NebulaAssistantDrawerTab>("routines")
  const handleChangeLayoutMode = useCallback((mode: DeskLayoutMode) => {
    setLayoutMode(mode)
    try { window.localStorage.setItem("spacemango:desk-layout-mode", mode) } catch { /* ignore */ }
  }, [])

  const loadAbortRef = useRef<AbortController | null>(null)
  const viewTogetherRef = useRef(state.viewTogether)
  const recordsUpdatedListenersRef = useRef<Set<(payload: { entityId: string }) => void>>(new Set())
  const touchStartXRef = useRef<number | null>(null)
  const chatScrollRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<HTMLTextAreaElement>(null)
  const broadcastRef = useRef<(reason: string) => void>(() => {})
  const jobsDispatchedRef = useRef<(jobs: typeof state.activeJobs, delayMs: number) => void>(() => {})

  useEffect(() => {
    viewTogetherRef.current = state.viewTogether
  }, [state.viewTogether])

  const reqOpts = useCallback((signal?: AbortSignal): RequestOptions => ({ actorId, signal }), [actorId])

  const emitRecordsUpdated = useCallback((entityId: string) => {
    for (const listener of recordsUpdatedListenersRef.current) {
      try {
        listener({ entityId })
      } catch {
        // Ignore widget listener failures
      }
    }
  }, [])

  const subscribeRecordsUpdated = useCallback((listener: (payload: { entityId: string }) => void) => {
    recordsUpdatedListenersRef.current.add(listener)
    return () => {
      recordsUpdatedListenersRef.current.delete(listener)
    }
  }, [])

  const {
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
  } = useDeskDerived(spaceDetail, spaces, state.cardTransferModal, state.mobileCardIndex, state.pendingApprovalsCount)

  const spaceActions = useSpaceActions({
    state,
    dispatch,
    setField,
    patch,
    currentRole,
    activeDocument,
    visibleCards,
    reqOpts,
    loadAbortRef,
    viewTogetherRef,
    broadcastViewport: (vp) => broadcastViewport(vp),
    onCreateRecord: (entityId, values) => recordActions.handleCreateRecord(entityId, values),
  })

  const recordActions = useRecordActions({
    state,
    dispatch,
    setField,
    actorId,
    activeDocument,
    reqOpts,
    refreshInbox: spaceActions.refreshInbox,
    emitRecordsUpdated,
    broadcastDataChange: (reason) => broadcastRef.current(reason),
  })

  const shareActions = useShareActions({
    state,
    dispatch,
    setField,
    patch,
    reqOpts,
    selectSpace: spaceActions.selectSpace,
    handleExpandTile: spaceActions.handleExpandTile,
    refreshInbox: spaceActions.refreshInbox,
    broadcastDataChange: (reason) => broadcastRef.current(reason),
  })

  const { broadcastDataChange, broadcastViewport } = useDeskRealtimeBridge({
    spaceDetail,
    actorId,
    currentRole,
    shareToken,
    viewTogetherRef,
    reqOpts,
    dispatch,
    setField,
    emitRecordsUpdated,
    hydratePollsForSpace: spaceActions.hydratePollsForSpace,
  })

  useEffect(() => {
    broadcastRef.current = broadcastDataChange
  }, [broadcastDataChange])

  const streamSpaceId = !shareToken ? (spaceDetail?.space.id || activeSpaceId || null) : null
  const sseStream = useSpaceEventStream({
    spaceId: streamSpaceId,
    enabled: Boolean(streamSpaceId),
    actorId,
    onSnapshot: () => {
      // Initial workspace hydration is handled by useDeskEffects; snapshot establishes lastSeq.
    },
    onDelta: (frame) => {
      const payload = (frame.data.payloadJson as Record<string, unknown> | undefined) ?? frame.data
      if (frame.event === "UPGRADE_REQUIRED") {
        const message =
          typeof payload.message === "string" && payload.message
            ? payload.message
            : "Upgrade your workspace plan to use this feature."
        setField("bannerNotice", message)
        return
      }
      if (
        frame.event === "STATE_DELTA" ||
        frame.event === "INTERRUPT" ||
        frame.event === "PERMISSION_UPDATED"
      ) {
        if (streamSpaceId) {
          void spaceActions.loadWorkspace(streamSpaceId)
        }
      }
    },
    onAccessRevoked: (payload) => {
      const message =
        typeof payload.message === "string" && payload.message
          ? payload.message
          : "Your access to this Space has changed."
      setField("bannerError", message)
    },
  })

  const chatRuntime = useChatRuntime({
    showNebula,
    actorId,
    spaceDetail,
    openCards,
    activeContextCard,
    reqOpts,
    hydratePollsForSpace: spaceActions.hydratePollsForSpace,
    onSpaceDetailUpdated: (u) => dispatch({ type: "UPDATE_SPACE_DETAIL", updater: u }),
    onSpacesUpdated: (u) => dispatch({ type: "UPDATE_SPACES", updater: u }),
    onActiveSpaceIdChange: (id) => setField("activeSpaceId", id),
    onPollsMerged: (polls) => dispatch({ type: "MERGE_POLLS", polls }),
    onJobsDispatched: (jobs, delayMs) => jobsDispatchedRef.current(jobs, delayMs),
    onDocumentDraft: (draftDoc) =>
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) => (prev ? { ...prev, hasDraft: true, draftDocument: draftDoc } : prev),
      }),
    onBroadcastDataChange: broadcastDataChange,
    onBannerError: (msg) => setField("bannerError", msg),
    onFocusInput: () => chatInputRef.current?.focus(),
  })

  const nebulaV5 = useNebulaV5Runtime({
    enabled: showNebula && !shareToken,
    pollingEnabled: !sseStream.connected,
    actorId,
    spaceDetail,
    reqOpts,
    onSpaceChanged: async (sid) => {
      await spaceActions.loadWorkspace(sid || activeSpaceId || undefined)
    },
    onNotice: (msg) => setField("bannerNotice", msg),
    onError: (msg) => setField("bannerError", msg),
  })

  const handleOpenNebulaControls = useCallback(
    (tab: NebulaAssistantDrawerTab = "routines") => {
      setNebulaControlsTab(tab)
      setNebulaControlsOpen(true)
      void nebulaV5.refreshControls()
    },
    [nebulaV5],
  )

  const { handleJobsDispatched } = useJobPolling({
    enabled: !sseStream.connected && !shareToken,
    shareToken,
    activeSpaceId,
    reqOpts,
    dispatch,
    setField,
    patch,
    chatRuntime,
  })

  useEffect(() => {
    jobsDispatchedRef.current = handleJobsDispatched
  }, [handleJobsDispatched])

  const toggleChatDrawer = useCallback(() => {
    if (!showNebula) return
    const next = !state.chatExpanded
    setField("chatExpanded", next)
    if (next) window.setTimeout(() => chatInputRef.current?.focus(), 40)
  }, [setField, showNebula, state.chatExpanded])

  useDeskEffects({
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
    chatBusy: chatRuntime.busy,
    chatMessagesLength: chatRuntime.messages.length,
    chatScrollRef,
    reqOpts,
    loadWorkspace: spaceActions.loadWorkspace,
    refreshHomePins: shareActions.refreshHomePins,
    hydratePollsForSpace: spaceActions.hydratePollsForSpace,
    refreshInbox: spaceActions.refreshInbox,
    toggleChatDrawer,
    expandTile: spaceActions.handleExpandTile,
    minimizeCard: spaceActions.handleMinimizeCard,
    openHomePin: shareActions.handleOpenHomePin,
    selectCardView: spaceActions.handleSelectCardView,
    persistDesk: spaceActions.persistDesk,
  })

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    touchStartXRef.current = event.touches[0]?.clientX ?? null
  }
  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    if (touchStartXRef.current === null || openCards.length <= 1) return
    const delta = (event.changedTouches[0]?.clientX ?? touchStartXRef.current) - touchStartXRef.current
    touchStartXRef.current = null
    if (Math.abs(delta) < 48) return
    dispatch({
      type: "UPDATE_MOBILE_CARD_INDEX",
      updater: (idx) => (delta < 0 ? Math.min(openCards.length - 1, idx + 1) : Math.max(0, idx - 1)),
    })
  }

  return (
    <div className={`v3-desk ${state.chatExpanded && showNebula ? "v3-desk--chat-open" : ""}`} data-role={currentRole} data-space-theme={resolvedThemeKey}>
      <SpaceMenu
        spaceMenuOpen={state.spaceMenuOpen} spaceDetail={spaceDetail} spaces={spaces} visibleCards={visibleCards}
        currentRole={currentRole} showNebula={showNebula} isShareView={Boolean(shareToken)} resolvedThemeKey={resolvedThemeKey}
        layoutMode={layoutMode} onChangeLayoutMode={handleChangeLayoutMode}
        newSpaceOpen={state.newSpaceOpen} newSpacePrompt={state.newSpacePrompt} newSpaceBusy={state.newSpaceBusy}
        rollbackBusyId={state.rollbackBusyId} themeBusy={state.themeBusy} memoryPrinciples={state.memoryPrinciples}
        memoryForgetBusyId={state.memoryForgetBusyId} connectors={state.connectors} actorId={actorId} availableActors={availableActors}
        onToggleMenu={() => patch({ spaceMenuOpen: !state.spaceMenuOpen, shareMenuOpen: false })}
        onCloseMenu={() => setField("spaceMenuOpen", false)}
        onToggleNewSpace={() => setField("newSpaceOpen", !state.newSpaceOpen)}
        onNewSpacePromptChange={(v) => setField("newSpacePrompt", v)}
        onCreateSpace={spaceActions.handleCreateSpace} onSelectSpace={(id) => spaceActions.selectSpace(id)}
        onOpenAddCard={() => patch({ addCardModalOpen: true, spaceMenuOpen: false })}
        onToggleCardOpen={spaceActions.handleToggleCardOpen} onRollback={spaceActions.handleRollback}
        onSelectTheme={spaceActions.handleSelectTheme} onForgetPrinciple={shareActions.handleForgetPrinciple}
        onOpenShortcuts={() => patch({ shortcutHelpOpen: true, spaceMenuOpen: false })}
        onOpenNebulaControls={handleOpenNebulaControls}
        onActorChange={onActorChange} onSignOut={onSignOut}
      />
      <ShareSheet
        shareMenuOpen={state.shareMenuOpen} spaceDetail={spaceDetail} activeDocument={activeDocument} currentRole={currentRole}
        isShareView={Boolean(shareToken)} viewTogether={state.viewTogether} onlineMembers={state.onlineMembers}
        pendingTasks={pendingTasks} inboxNotifications={state.inboxNotifications} totalApprovalBadge={totalApprovalBadge}
        approvalBusyId={state.approvalBusyId} inviteEmail={state.inviteEmail} inviteRole={state.inviteRole} inviteBusy={state.inviteBusy}
        memberBusyId={state.memberBusyId} shareAccess={state.shareAccess} shareRemixable={state.shareRemixable}
        shareBusy={state.shareBusy} copiedLinkId={state.copiedLinkId} remixBusy={state.remixBusy}
        onToggleMenu={() => patch({ shareMenuOpen: !state.shareMenuOpen, spaceMenuOpen: false })}
        onCloseMenu={() => setField("shareMenuOpen", false)} onToggleViewTogether={() => setField("viewTogether", !state.viewTogether)}
        onApprovalDecision={shareActions.handleApprovalDecision} onInviteEmailChange={(v) => setField("inviteEmail", v)}
        onInviteRoleChange={(r) => setField("inviteRole", r)} onInviteMember={shareActions.handleInviteMember}
        onChangeMemberRole={shareActions.handleChangeMemberRole} onRemoveMember={shareActions.handleRemoveMember}
        onUpdateCardAccess={recordActions.handleUpdateCardAccess} onShareAccessChange={(a) => setField("shareAccess", a)}
        onShareRemixableChange={(r) => setField("shareRemixable", r)} onCreateShareLink={shareActions.handleCreateShareLink}
        onCopyLink={shareActions.handleCopyLink} onRevokeShareLink={shareActions.handleRevokeShareLink}
        onMakeItYours={() => shareActions.handleMakeItYours()}
      />
      <DeskCanvas
        layoutMode={layoutMode} onChangeLayoutMode={handleChangeLayoutMode}
        loading={state.loading} shapingLabel={state.shapingLabel} bannerError={state.bannerError} bannerNotice={state.bannerNotice}
        activeShareInfo={state.activeShareInfo} shareToken={shareToken} joinBusy={state.joinBusy} remixBusy={state.remixBusy}
        homePins={state.homePins} pinBusyId={state.pinBusyId} spaceDetail={spaceDetail} activeDocument={activeDocument}
        currentRole={currentRole} showNebula={showNebula} visibleCards={visibleCards} openCards={openCards}
        minimizedCards={minimizedCards} renderedDesktopCards={renderedDesktopCards} focusedCardId={focusedCardId}
        mobileCardIndex={state.mobileCardIndex} desktopGridClass={desktopGridClass} newSpacePrompt={state.newSpacePrompt}
        newSpaceBusy={state.newSpaceBusy} spaces={spaces} cardOptionsOpenId={state.cardOptionsOpenId} resolvedThemeKey={resolvedThemeKey}
        actorId={actorId} selectedRecordsByCard={state.selectedRecordsByCard} pollsById={state.pollsById}
        isCardPinned={(sid, cid) => Boolean(shareActions.findCardHomePin(sid, cid))}
        onRetryLoad={() => void spaceActions.loadWorkspace(activeSpaceId)}
        onDismissError={() => setField("bannerError", "")} onDismissNotice={() => setField("bannerNotice", "")}
        onJoinSharedSpace={() => void shareActions.handleJoinSharedSpace(shareToken)}
        onMakeItYours={() => void shareActions.handleMakeItYours(shareToken)}
        onOpenHomePin={(pin) => void shareActions.handleOpenHomePin(pin)}
        onUnpinHomeCard={(pinId) => void shareActions.handleUnpinHomeCard(pinId)}
        onReorderHomePins={(ids) => void shareActions.handleReorderHomePins(ids)}
        onCancelLoad={() => { loadAbortRef.current?.abort(); patch({ loading: false, shapingLabel: "" }) }}
        onNewSpacePromptChange={(v) => setField("newSpacePrompt", v)} onCreateSpace={(p) => void spaceActions.handleCreateSpace(p)}
        onSelectSpace={(id) => void spaceActions.selectSpace(id)}
        onToggleCardOpen={spaceActions.handleToggleCardOpen} onExpandTile={spaceActions.handleExpandTile}
        onSelectMobileCardIndex={(i) => setField("mobileCardIndex", i)} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}
        onSelectRecord={(cid, rec) => dispatch({ type: "UPDATE_SELECTED_RECORDS", updater: (prev) => ({ ...prev, [cid]: rec }) })}
        onBackFromDetail={spaceActions.handleBackFromDetail}
        onToggleCardOptions={(cid) => setField("cardOptionsOpenId", state.cardOptionsOpenId === cid ? null : cid)}
        onTogglePinCard={(c) => void shareActions.handleTogglePinCard(c)} onPopoutCard={shareActions.handlePopoutCard}
        onOpenCardTransfer={shareActions.openCardTransferDialog}
        onOpenShareMenu={() => patch({ cardOptionsOpenId: null, shareMenuOpen: true })}
        onMinimizeCard={spaceActions.handleMinimizeCard} onSelectCardView={spaceActions.handleSelectCardView}
        onOpenDirectAdd={(c) => setField("directAddCard", c)} onCreateRecord={recordActions.handleCreateRecord}
        onUpdateRecord={recordActions.handleUpdateRecord} onDeleteRecord={recordActions.handleDeleteRecord}
        onExportCsv={recordActions.handleExportCsv} onRunAiTask={recordActions.handleRunAiTask}
        onToggleReaction={recordActions.handleToggleReaction} onDocSaved={recordActions.handleDocSaved}
        onCelebrateCompanion={() => setField("bannerNotice", "Celebrated with companion!")}
        onPollUpdated={(poll) => dispatch({ type: "MERGE_POLLS", polls: [poll] })}
        onVotePoll={recordActions.handleVotePoll} onClosePoll={recordActions.handleClosePoll}
        onRunQuery={recordActions.handleRunSpaceQuery} onWidgetAction={recordActions.handleWidgetAction}
        subscribeRecordsUpdated={subscribeRecordsUpdated} onRecordCreatedNotice={() => setField("bannerNotice", "Entry saved.")}
      />
      {showNebula && (
        <ChatPanel
          runtime={chatRuntime} nebulaV5={nebulaV5} chatExpanded={state.chatExpanded} showChatHistory={state.showChatHistory}
          spaceDetail={spaceDetail} activeContextCard={activeContextCard} currentRole={currentRole}
          totalApprovalBadge={totalApprovalBadge} publishBusy={state.publishBusy} activeJobs={state.activeJobs}
          pollsById={state.pollsById} chatScrollRef={chatScrollRef} chatInputRef={chatInputRef}
          onExpandChat={() => { setField("chatExpanded", true); window.setTimeout(() => chatInputRef.current?.focus(), 40) }}
          onCollapseChat={() => setField("chatExpanded", false)}
          onToggleHistory={() => setField("showChatHistory", !state.showChatHistory)}
          onCloseHistory={() => setField("showChatHistory", false)}
          onOpenNebulaControls={handleOpenNebulaControls}
          onPublishDraft={spaceActions.handlePublishDraft} onDiscardDraft={spaceActions.handleDiscardDraft}
          onOpenShareMenu={() => setField("shareMenuOpen", true)} onCancelJob={spaceActions.handleCancelJob}
          onSelectSpace={(sid) => spaceActions.selectSpace(sid)}
          onOpenBuildSpace={async (sid, cid) => {
            if (!sid) return
            if (spaceDetail?.space.id === sid) { if (cid) spaceActions.handleExpandTile(cid); return }
            await spaceActions.selectSpace(sid, cid)
          }}
          onVotePoll={recordActions.handleVotePoll} onClosePoll={recordActions.handleClosePoll}
        />
      )}
      <DeskModals
        spaceDetail={spaceDetail} activeDocument={activeDocument} cardTransferModal={state.cardTransferModal}
        transferEligibleSpaces={transferEligibleSpaces} transferTargetSpaceId={state.transferTargetSpaceId}
        transferIncludeData={state.transferIncludeData} transferBusy={state.transferBusy}
        onCloseTransfer={() => setField("cardTransferModal", null)}
        onTransferTargetChange={(id) => setField("transferTargetSpaceId", id)}
        onTransferIncludeDataChange={(inc) => setField("transferIncludeData", inc)}
        onConfirmTransfer={shareActions.handleConfirmCardTransfer}
        directAddCard={state.directAddCard} directAddValues={state.directAddValues} directAddBusy={state.directAddBusy}
        onCloseDirectAdd={() => patch({ directAddCard: null, directAddValues: {} })}
        onDirectAddValuesChange={(u) => dispatch({ type: "UPDATE_DIRECT_ADD_VALUES", updater: u })}
        onConfirmDirectAdd={spaceActions.handleDirectAddSubmit}
        addCardModalOpen={state.addCardModalOpen} newCardKind={state.newCardKind}
        newCardTitle={state.newCardTitle} addCardBusy={state.addCardBusy}
        onCloseAddCard={() => setField("addCardModalOpen", false)}
        onNewCardKindChange={(k) => setField("newCardKind", k)}
        onNewCardTitleChange={(t) => setField("newCardTitle", t)}
        onConfirmAddCard={spaceActions.handleCreateManualCardSubmit}
      />
      {state.commandPaletteOpen && (
        <Suspense fallback={null}>
          <LazyCommandPalette
            open={state.commandPaletteOpen} spaces={spaces} activeSpaceId={spaceDetail?.space.id ?? ""}
            visibleCards={visibleCards} openCardIds={spaceDetail?.desk.openCardIds ?? []}
            homePins={state.homePins} canShape={canShapeRole(currentRole) && !shareToken}
            canCreatePoll={Boolean(spaceDetail && currentRole !== "viewer" && !shareToken)}
            showChat={showNebula} chatExpanded={state.chatExpanded}
            onClose={() => setField("commandPaletteOpen", false)}
            onSelectSpace={(sid) => void spaceActions.selectSpace(sid)}
            onSelectCard={(cid) => spaceActions.handleExpandTile(cid)}
            onOpenHomePin={(pin) => void shareActions.handleOpenHomePin(pin)}
            onOpenAddCard={() => setField("addCardModalOpen", true)}
            onCreatePoll={(question, options) => recordActions.handleCreatePoll(question, options, activeContextCard?.id ?? null)}
            onToggleChat={toggleChatDrawer}
            onOpenShare={() => patch({ shareMenuOpen: true, spaceMenuOpen: false })}
            onOpenShortcuts={() => setField("shortcutHelpOpen", true)}
          />
        </Suspense>
      )}
      <ShortcutHelpModal open={state.shortcutHelpOpen} onClose={() => setField("shortcutHelpOpen", false)} />
      {showNebula && !shareToken && (
        <NebulaAssistantDrawer
          open={nebulaControlsOpen}
          tab={nebulaControlsTab}
          onTabChange={setNebulaControlsTab}
          onClose={() => setNebulaControlsOpen(false)}
          nebulaV5={nebulaV5}
          spaceDetail={spaceDetail}
          currentRole={currentRole}
          actorId={actorId}
        />
      )}
    </div>
  )
}
