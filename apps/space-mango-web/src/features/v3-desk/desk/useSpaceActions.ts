import { useCallback, type Dispatch, type FormEvent, type MutableRefObject } from "react"
import type {
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceRole,
  SpaceThemeId,
} from "@space-mango/spec"
import {
  cancelTask,
  createManualCard,
  createSpace,
  discardDraft,
  getInboxNotifications,
  getSpace,
  listSpacePolls,
  listSpaces,
  publishSpace,
  resolveShareLink,
  rollbackSpace,
  saveDraft,
  updateDeskState,
  type RequestOptions,
} from "../api"
import type { ViewportState } from "../realtime"
import { canShapeRole } from "./desk-helpers"
import type { DeskAction, DeskUIState } from "./useDeskState"
import type { DeskState, SpaceRecord } from "./ui-types"

export type UseSpaceActionsOptions = {
  state: DeskUIState
  dispatch: Dispatch<DeskAction>
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  patch: (nextPatch: Partial<DeskUIState>) => void
  currentRole: SpaceRole
  activeDocument: SpaceDocumentV3 | null
  visibleCards: CardSpec[]
  reqOpts: (signal?: AbortSignal) => RequestOptions
  loadAbortRef: MutableRefObject<AbortController | null>
  viewTogetherRef: MutableRefObject<boolean>
  broadcastViewport: (state: Omit<ViewportState, "userId">) => void
  onCreateRecord: (entityId: string, values: Record<string, unknown>) => Promise<unknown>
}

export function useSpaceActions({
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
  broadcastViewport,
  onCreateRecord,
}: UseSpaceActionsOptions) {
  const { spaceDetail, shareToken, activeSpaceId } = state

  const hydratePollsForSpace = useCallback(
    async (spaceId: string) => {
      if (!spaceId || shareToken) return
      try {
        const polls = await listSpacePolls(spaceId, null, reqOpts())
        if (polls.length > 0) dispatch({ type: "MERGE_POLLS", polls })
      } catch {
        // Non-fatal
      }
    },
    [dispatch, reqOpts, shareToken],
  )

  const refreshInbox = useCallback(async () => {
    if (currentRole !== "owner") {
      patch({ inboxNotifications: [], pendingApprovalsCount: 0 })
      return
    }
    try {
      const res = await getInboxNotifications(reqOpts())
      patch({
        inboxNotifications: res.notifications,
        pendingApprovalsCount: res.pendingApprovalsCount,
      })
    } catch {
      // Non-fatal
    }
  }, [currentRole, patch, reqOpts])

  const loadWorkspace = useCallback(
    async (targetSpaceId?: string) => {
      loadAbortRef.current?.abort()
      const controller = new AbortController()
      loadAbortRef.current = controller
      patch({ loading: true, bannerError: "" })

      try {
        if (shareToken) {
          const resolved = await resolveShareLink(shareToken, reqOpts(controller.signal))
          if (controller.signal.aborted) return
          patch({
            spaceDetail: resolved.space,
            activeShareInfo: resolved.shareLink,
            activeSpaceId: resolved.space.space.id,
            spaces: [resolved.space.space],
            loading: false,
          })
          return
        }

        const spaceList = await listSpaces(reqOpts(controller.signal))
        if (controller.signal.aborted) return
        setField("spaces", spaceList)

        const chosenId =
          targetSpaceId ||
          (activeSpaceId && spaceList.some((s) => s.id === activeSpaceId) ? activeSpaceId : "") ||
          spaceList[0]?.id ||
          ""

        if (!chosenId) {
          patch({ spaceDetail: null, activeSpaceId: "", loading: false })
          return
        }

        setField("activeSpaceId", chosenId)
        const detail = await getSpace(chosenId, reqOpts(controller.signal))
        if (controller.signal.aborted) return
        patch({ spaceDetail: detail, mobileCardIndex: 0 })
      } catch (error) {
        if (controller.signal.aborted) return
        setField(
          "bannerError",
          error instanceof Error ? error.message : "Could not load your Space right now.",
        )
      } finally {
        if (!controller.signal.aborted) setField("loading", false)
      }
    },
    [activeSpaceId, loadAbortRef, patch, reqOpts, setField, shareToken],
  )

  const selectSpace = useCallback(
    async (spaceId: string, focusCardId?: string | null) => {
      patch({ spaceMenuOpen: false, activeSpaceId: spaceId, shapingLabel: "Opening Space…" })
      try {
        const detail = await getSpace(spaceId, reqOpts())
        patch({ spaceDetail: detail, mobileCardIndex: 0, bannerError: "" })

        if (focusCardId) {
          const nextOpen = detail.desk.openCardIds.includes(focusCardId)
            ? detail.desk.openCardIds
            : [...detail.desk.openCardIds, focusCardId]
          const nextMin = (detail.desk.minimizedCardIds ?? []).filter((id) => id !== focusCardId)
          const nextDesk: DeskState = {
            ...detail.desk,
            openCardIds: nextOpen,
            minimizedCardIds: nextMin,
            focusedCardId: focusCardId,
          }
          dispatch({
            type: "UPDATE_SPACE_DETAIL",
            updater: (prev) => (prev ? { ...prev, desk: nextDesk } : prev),
          })
          void updateDeskState(spaceId, nextDesk, reqOpts()).catch(() => {})
        }
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not open that Space.")
      } finally {
        setField("shapingLabel", "")
      }
    },
    [dispatch, patch, reqOpts, setField],
  )

  const persistDesk = useCallback(
    async (nextDesk: DeskState) => {
      if (!spaceDetail) return
      const previousDesk = spaceDetail.desk
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) => (prev ? { ...prev, desk: nextDesk } : prev),
      })
      try {
        await updateDeskState(spaceDetail.space.id, nextDesk, reqOpts())
        if (viewTogetherRef.current) {
          broadcastViewport({
            focusedCardId: nextDesk.focusedCardId,
            activeViewMap: nextDesk.activeViewMap,
          })
        }
      } catch (error) {
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, desk: previousDesk } : prev),
        })
        setField("bannerError", error instanceof Error ? error.message : "Could not update desk layout.")
      }
    },
    [broadcastViewport, dispatch, reqOpts, setField, spaceDetail, viewTogetherRef],
  )

  const handleToggleCardOpen = useCallback(
    (cardId: string) => {
      if (!spaceDetail) return
      const currentOpen = spaceDetail.desk.openCardIds
      const isOpen = currentOpen.includes(cardId)
      const nextOpen = isOpen
        ? currentOpen.filter((id) => id !== cardId)
        : [...currentOpen, cardId].slice(-3)
      const nextFocused =
        spaceDetail.desk.focusedCardId === cardId && isOpen ? null : spaceDetail.desk.focusedCardId
      void persistDesk({ ...spaceDetail.desk, openCardIds: nextOpen, focusedCardId: nextFocused })
    },
    [persistDesk, spaceDetail],
  )

  const handleMinimizeCard = useCallback(
    (cardId: string) => {
      if (!spaceDetail) return
      const nextOpen = spaceDetail.desk.openCardIds.filter((id) => id !== cardId)
      const nextMin = Array.from(new Set([...(spaceDetail.desk.minimizedCardIds ?? []), cardId]))
      const nextFocused =
        spaceDetail.desk.focusedCardId === cardId ? null : spaceDetail.desk.focusedCardId
      void persistDesk({
        ...spaceDetail.desk,
        openCardIds: nextOpen,
        minimizedCardIds: nextMin,
        focusedCardId: nextFocused,
      })
    },
    [persistDesk, spaceDetail],
  )

  const handleExpandTile = useCallback(
    (cardId: string) => {
      if (!spaceDetail) return
      const nextOpen = Array.from(new Set([...spaceDetail.desk.openCardIds, cardId]))
      const nextMin = (spaceDetail.desk.minimizedCardIds ?? []).filter((id) => id !== cardId)
      void persistDesk({
        ...spaceDetail.desk,
        openCardIds: nextOpen,
        minimizedCardIds: nextMin,
        focusedCardId: cardId,
      })
    },
    [persistDesk, spaceDetail],
  )

  const handleSelectCardView = useCallback(
    (cardId: string, viewId: string, record?: SpaceRecord) => {
      if (!spaceDetail) return
      const card = visibleCards.find((c) => c.id === cardId)
      const currentViewId = spaceDetail.desk.activeViewMap[cardId] ?? card?.defaultViewId ?? ""
      if (record) {
        dispatch({ type: "UPDATE_SELECTED_RECORDS", updater: (prev) => ({ ...prev, [cardId]: record }) })
        dispatch({ type: "UPDATE_PREVIOUS_VIEWS", updater: (prev) => ({ ...prev, [cardId]: currentViewId }) })
      }
      const nextOpen = spaceDetail.desk.openCardIds.includes(cardId)
        ? spaceDetail.desk.openCardIds
        : [...spaceDetail.desk.openCardIds, cardId].slice(-3)
      void persistDesk({
        ...spaceDetail.desk,
        openCardIds: nextOpen,
        activeViewMap: { ...spaceDetail.desk.activeViewMap, [cardId]: viewId },
      })
    },
    [dispatch, persistDesk, spaceDetail, visibleCards],
  )

  const handleBackFromDetail = useCallback(
    (card: CardSpec) => {
      if (!spaceDetail) return
      const backViewId = state.previousViewByCard[card.id] || card.defaultViewId
      void persistDesk({
        ...spaceDetail.desk,
        activeViewMap: { ...spaceDetail.desk.activeViewMap, [card.id]: backViewId },
      })
    },
    [persistDesk, spaceDetail, state.previousViewByCard],
  )

  const handleCreateSpace = useCallback(
    async (promptOrName: string) => {
      const trimmed = promptOrName.trim()
      if (!trimmed || state.newSpaceBusy) return
      patch({ newSpaceBusy: true, shapingLabel: "Shaping your new Space…", bannerError: "" })
      try {
        const created = await createSpace({ prompt: trimmed, name: trimmed }, reqOpts())
        patch({
          spaceDetail: created,
          activeSpaceId: created.space.id,
          newSpacePrompt: "",
          newSpaceOpen: false,
          spaceMenuOpen: false,
          mobileCardIndex: 0,
        })
        dispatch({
          type: "UPDATE_SPACES",
          updater: (prev) => [created.space, ...prev.filter((s) => s.id !== created.space.id)],
        })
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not create that Space.")
      } finally {
        patch({ newSpaceBusy: false, shapingLabel: "" })
      }
    },
    [dispatch, patch, reqOpts, setField, state.newSpaceBusy],
  )

  const handlePublishDraft = useCallback(async () => {
    if (!spaceDetail || state.publishBusy) return
    patch({ publishBusy: true, bannerError: "" })
    try {
      const updated = await publishSpace(spaceDetail.space.id, "Updated from Nebula", reqOpts())
      patch({ spaceDetail: updated, bannerNotice: "Your team now sees the updated Space." })
    } catch (error) {
      setField("bannerError", error instanceof Error ? error.message : "Could not publish updates.")
    } finally {
      setField("publishBusy", false)
    }
  }, [patch, reqOpts, setField, spaceDetail, state.publishBusy])

  const handleDiscardDraft = useCallback(async () => {
    if (!spaceDetail || state.publishBusy) return
    patch({ publishBusy: true, bannerError: "" })
    try {
      const updated = await discardDraft(spaceDetail.space.id, reqOpts())
      patch({ spaceDetail: updated, bannerNotice: "Draft changes were undone." })
    } catch (error) {
      setField("bannerError", error instanceof Error ? error.message : "Could not undo draft changes.")
    } finally {
      setField("publishBusy", false)
    }
  }, [patch, reqOpts, setField, spaceDetail, state.publishBusy])

  const handleRollback = useCallback(
    async (revisionId: string) => {
      if (!spaceDetail || state.rollbackBusyId) return
      patch({ rollbackBusyId: revisionId, bannerError: "" })
      try {
        const updated = await rollbackSpace(spaceDetail.space.id, revisionId, reqOpts())
        patch({ spaceDetail: updated, spaceMenuOpen: false, bannerNotice: "Restored earlier version." })
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not restore that version.")
      } finally {
        setField("rollbackBusyId", null)
      }
    },
    [patch, reqOpts, setField, spaceDetail, state.rollbackBusyId],
  )

  const handleSelectTheme = useCallback(
    async (nextTheme: SpaceThemeId) => {
      if (
        !spaceDetail ||
        !activeDocument ||
        state.themeBusy ||
        !canShapeRole(currentRole) ||
        shareToken
      ) {
        return
      }
      const prevDetail = spaceDetail
      const nextDoc: SpaceDocumentV3 = { ...activeDocument, theme: nextTheme }
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                space: { ...prev.space, theme: nextTheme },
                document: nextDoc,
                draftDocument: prev.draftDocument ? { ...prev.draftDocument, theme: nextTheme } : prev.draftDocument,
              }
            : prev,
      })
      patch({ themeBusy: true, bannerError: "" })
      try {
        await saveDraft(spaceDetail.space.id, nextDoc, reqOpts())
        const published = await publishSpace(spaceDetail.space.id, `Theme: ${nextTheme}`, reqOpts())
        patch({ spaceDetail: published, bannerNotice: `Switched theme to ${nextTheme}.` })
      } catch (error) {
        patch({
          spaceDetail: prevDetail,
          bannerError: error instanceof Error ? error.message : "Could not update Space theme.",
        })
      } finally {
        setField("themeBusy", false)
      }
    },
    [activeDocument, currentRole, dispatch, patch, reqOpts, setField, shareToken, spaceDetail, state.themeBusy],
  )

  const handleCreateManualCardSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!spaceDetail || !state.newCardTitle.trim() || state.addCardBusy) return
      setField("addCardBusy", true)
      try {
        const title = state.newCardTitle.trim()
        const updated = await createManualCard(
          spaceDetail.space.id,
          { kind: state.newCardKind, title },
          reqOpts(),
        )
        patch({
          spaceDetail: updated,
          addCardModalOpen: false,
          newCardTitle: "",
          bannerNotice: `Created "${title}" Card.`,
        })
      } catch (err) {
        setField("bannerError", err instanceof Error ? err.message : "Could not create Card.")
      } finally {
        setField("addCardBusy", false)
      }
    },
    [patch, reqOpts, setField, spaceDetail, state.addCardBusy, state.newCardKind, state.newCardTitle],
  )

  const handleDirectAddSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!spaceDetail || !state.directAddCard || state.directAddBusy) return
      const activeViewId =
        spaceDetail.desk.activeViewMap[state.directAddCard.id] ?? state.directAddCard.defaultViewId
      const activeView =
        state.directAddCard.views.find((v) => v.id === activeViewId) ?? state.directAddCard.views[0]
      const entityId =
        activeView?.entityId || Object.keys(activeDocument?.entities || {})[0] || "tasks"
      setField("directAddBusy", true)
      try {
        await onCreateRecord(entityId, state.directAddValues)
        patch({ directAddCard: null, directAddValues: {}, bannerNotice: "Entry added." })
      } catch (err) {
        setField("bannerError", err instanceof Error ? err.message : "Could not save entry.")
      } finally {
        setField("directAddBusy", false)
      }
    },
    [activeDocument?.entities, onCreateRecord, patch, setField, spaceDetail, state.directAddBusy, state.directAddCard, state.directAddValues],
  )

  const handleCancelJob = useCallback(
    async (jobId: string) => {
      try {
        await cancelTask(jobId, "Cancelled by user", reqOpts())
        dispatch({
          type: "UPDATE_ACTIVE_JOBS",
          updater: (prev) => prev.filter((j) => j.id !== jobId),
        })
        setField("bannerNotice", "Build stopped.")
      } catch {
        setField("bannerError", "Could not stop that build.")
      }
    },
    [dispatch, reqOpts, setField],
  )

  return {
    hydratePollsForSpace,
    refreshInbox,
    loadWorkspace,
    selectSpace,
    persistDesk,
    handleToggleCardOpen,
    handleMinimizeCard,
    handleExpandTile,
    handleSelectCardView,
    handleBackFromDetail,
    handleCreateSpace,
    handlePublishDraft,
    handleDiscardDraft,
    handleRollback,
    handleSelectTheme,
    handleCreateManualCardSubmit,
    handleDirectAddSubmit,
    handleCancelJob,
  }
}
