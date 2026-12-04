import { useCallback, useEffect, type Dispatch, type FormEvent, type MutableRefObject } from "react"
import type {
  SpaceFieldDefinition as EntityFieldSpec,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceRole,
  SpaceThemeId,
} from "@space-mango/spec"
import { authenticatedFetch } from "@/auth/client"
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
import type { DeskState, SpaceDetailResponse, SpaceRecord } from "./ui-types"

export type SpaceCrudBridge = {
  renameSpace?: (nextName: string) => Promise<void>
  archiveSpace?: () => Promise<void>
  renameCard?: (cardId: string, nextTitle: string) => Promise<void>
  deleteCard?: (cardId: string) => Promise<void>
  importCsv?: (entityId: string, csvText: string) => Promise<{ importedCount: number; capped: boolean }>
}

export const spaceActionBridge: SpaceCrudBridge = {}

export type ParsedCsvImport = {
  rows: Array<Record<string, unknown>>
  totalRows: number
  capped: boolean
  matchedColumns: Array<{ header: string; fieldId: string }>
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false
  const input = text.replace(/^\uFEFF/, "")

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ",") {
      row.push(cell)
      cell = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1
      row.push(cell)
      if (row.some((c) => c.trim().length > 0)) rows.push(row)
      row = []
      cell = ""
    } else {
      cell += ch
    }
  }
  row.push(cell)
  if (row.some((c) => c.trim().length > 0)) rows.push(row)
  return rows
}

/**
 * Parses CSV text ($0 LLM) and maps header columns to matching entity field IDs/labels,
 * validating/coercing values and capping imported rows at `maxRows` (default 500).
 */
export function parseAndValidateCsv(
  csvText: string,
  fields: Record<string, EntityFieldSpec>,
  maxRows = 500,
): ParsedCsvImport {
  const parsed = parseCsvLines(csvText)
  if (parsed.length < 2) {
    throw new Error("CSV must include a header row and at least one data row.")
  }
  const headers = parsed[0].map((h) => h.trim())
  const fieldEntries = Object.entries(fields || {})
  const matchedColumns: Array<{ header: string; fieldId: string }> = []
  const columnMap = new Map<number, { fieldId: string; spec: EntityFieldSpec }>()

  headers.forEach((header, index) => {
    if (!header) return
    const norm = header.toLowerCase()
    const match =
      fieldEntries.find(([fid]) => fid.toLowerCase() === norm) ??
      fieldEntries.find(([, spec]) => (spec.label || "").trim().toLowerCase() === norm)
    if (match) {
      columnMap.set(index, { fieldId: match[0], spec: match[1] })
      matchedColumns.push({ header, fieldId: match[0] })
    }
  })

  if (columnMap.size === 0) {
    throw new Error("No CSV header columns matched any field in this Card.")
  }

  const dataRows = parsed.slice(1)
  const capped = dataRows.length > maxRows
  const bounded = dataRows.slice(0, maxRows)
  const rows: Array<Record<string, unknown>> = []

  for (const rawRow of bounded) {
    const recordValues: Record<string, unknown> = {}
    for (const [colIdx, { fieldId, spec }] of columnMap.entries()) {
      const rawVal = (rawRow[colIdx] ?? "").trim()
      if (!rawVal) continue
      if (spec.type === "number" || spec.type === "currency" || spec.type === "rating") {
        const num = Number(rawVal.replace(/[$,]/g, ""))
        if (Number.isFinite(num)) recordValues[fieldId] = num
      } else if (spec.type === "boolean") {
        recordValues[fieldId] = /^(true|yes|1|y)$/i.test(rawVal)
      } else if (spec.type === "tags") {
        recordValues[fieldId] = rawVal
          .split(/[;|]/)
          .map((t) => t.trim())
          .filter(Boolean)
      } else {
        recordValues[fieldId] = rawVal
      }
    }
    if (Object.keys(recordValues).length > 0) {
      rows.push(recordValues)
    }
  }

  if (rows.length === 0) {
    throw new Error("No valid non-empty rows found in CSV.")
  }

  return { rows, totalRows: dataRows.length, capped, matchedColumns }
}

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
  onCreateRecord: (
    entityId: string,
    values: Record<string, unknown>,
    targetSpaceId?: string,
  ) => Promise<unknown>
  canvasSpacesById?: Record<string, SpaceDetailResponse>
  onCanvasSpaceUpdated?: (
    spaceId: string,
    updater: (prev: SpaceDetailResponse) => SpaceDetailResponse,
  ) => void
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
  canvasSpacesById,
  onCanvasSpaceUpdated,
}: UseSpaceActionsOptions) {
  const { spaceDetail, shareToken, activeSpaceId } = state

  const resolveTargetSpace = useCallback(
    (targetSpaceId?: string): SpaceDetailResponse | null => {
      if (targetSpaceId && targetSpaceId !== spaceDetail?.space.id) {
        return canvasSpacesById?.[targetSpaceId] ?? null
      }
      return spaceDetail
    },
    [canvasSpacesById, spaceDetail],
  )

  const updateTargetSpaceDetail = useCallback(
    (targetId: string, updater: (prev: SpaceDetailResponse) => SpaceDetailResponse) => {
      if (spaceDetail && targetId === spaceDetail.space.id) {
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? updater(prev) : prev),
        })
      }
      onCanvasSpaceUpdated?.(targetId, updater)
    },
    [dispatch, onCanvasSpaceUpdated, spaceDetail],
  )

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
        onCanvasSpaceUpdated?.(detail.space.id, () => detail)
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
    [activeSpaceId, loadAbortRef, onCanvasSpaceUpdated, patch, reqOpts, setField, shareToken],
  )

  const selectSpace = useCallback(
    async (spaceId: string, focusCardId?: string | null) => {
      patch({ spaceMenuOpen: false, activeSpaceId: spaceId, shapingLabel: "Opening Space…" })
      try {
        const detail = await getSpace(spaceId, reqOpts())
        patch({ spaceDetail: detail, mobileCardIndex: 0, bannerError: "" })
        onCanvasSpaceUpdated?.(detail.space.id, () => detail)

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
          updateTargetSpaceDetail(spaceId, (prev) => ({ ...prev, desk: nextDesk }))
          void updateDeskState(spaceId, nextDesk, reqOpts()).catch(() => {})
        }
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not open that Space.")
      } finally {
        setField("shapingLabel", "")
      }
    },
    [onCanvasSpaceUpdated, patch, reqOpts, setField, updateTargetSpaceDetail],
  )

  const mutateAndPersistDesk = useCallback(
    async (
      targetSpaceId: string | undefined,
      computeNextDesk: (target: SpaceDetailResponse) => DeskState,
    ) => {
      const resolvedId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedId) return

      const knownTarget = resolveTargetSpace(targetSpaceId)
      let previousDesk: DeskState | null = knownTarget?.desk ?? null
      let nextDesk: DeskState | null = knownTarget ? computeNextDesk(knownTarget) : null

      if (knownTarget && nextDesk) {
        updateTargetSpaceDetail(resolvedId, (prev) => ({ ...prev, desk: nextDesk as DeskState }))
      } else if (onCanvasSpaceUpdated) {
        onCanvasSpaceUpdated(resolvedId, (prev) => {
          previousDesk = prev.desk
          nextDesk = computeNextDesk(prev)
          return { ...prev, desk: nextDesk }
        })
      }

      if (!nextDesk) return

      try {
        await updateDeskState(resolvedId, nextDesk, reqOpts())
        if (viewTogetherRef.current && resolvedId === spaceDetail?.space.id) {
          broadcastViewport({
            focusedCardId: nextDesk.focusedCardId,
            activeViewMap: nextDesk.activeViewMap,
          })
        }
      } catch (error) {
        if (previousDesk) {
          const rollbackDesk = previousDesk
          updateTargetSpaceDetail(resolvedId, (prev) => ({ ...prev, desk: rollbackDesk }))
        }
        setField("bannerError", error instanceof Error ? error.message : "Could not update desk layout.")
      }
    },
    [
      broadcastViewport,
      onCanvasSpaceUpdated,
      reqOpts,
      resolveTargetSpace,
      setField,
      spaceDetail?.space.id,
      updateTargetSpaceDetail,
      viewTogetherRef,
    ],
  )

  const persistDesk = useCallback(
    async (nextDesk: DeskState, targetSpaceId?: string) => {
      await mutateAndPersistDesk(targetSpaceId, () => nextDesk)
    },
    [mutateAndPersistDesk],
  )

  const handleToggleCardOpen = useCallback(
    (cardId: string, targetSpaceId?: string) => {
      void mutateAndPersistDesk(targetSpaceId, (target) => {
        const currentOpen = target.desk.openCardIds
        const isOpen = currentOpen.includes(cardId)
        const nextOpen = isOpen
          ? currentOpen.filter((id) => id !== cardId)
          : [...currentOpen, cardId].slice(-3)
        const nextFocused =
          target.desk.focusedCardId === cardId && isOpen ? null : target.desk.focusedCardId
        return { ...target.desk, openCardIds: nextOpen, focusedCardId: nextFocused }
      })
    },
    [mutateAndPersistDesk],
  )

  const handleMinimizeCard = useCallback(
    (cardId: string, targetSpaceId?: string) => {
      void mutateAndPersistDesk(targetSpaceId, (target) => {
        const nextOpen = target.desk.openCardIds.filter((id) => id !== cardId)
        const nextMin = Array.from(new Set([...(target.desk.minimizedCardIds ?? []), cardId]))
        const nextFocused =
          target.desk.focusedCardId === cardId ? null : target.desk.focusedCardId
        return {
          ...target.desk,
          openCardIds: nextOpen,
          minimizedCardIds: nextMin,
          focusedCardId: nextFocused,
        }
      })
    },
    [mutateAndPersistDesk],
  )

  const handleExpandTile = useCallback(
    (cardId: string, targetSpaceId?: string) => {
      void mutateAndPersistDesk(targetSpaceId, (target) => {
        const nextOpen = Array.from(new Set([...target.desk.openCardIds, cardId]))
        const nextMin = (target.desk.minimizedCardIds ?? []).filter((id) => id !== cardId)
        return {
          ...target.desk,
          openCardIds: nextOpen,
          minimizedCardIds: nextMin,
          focusedCardId: cardId,
        }
      })
    },
    [mutateAndPersistDesk],
  )

  const handleSelectCardView = useCallback(
    (cardId: string, viewId: string, record?: SpaceRecord, targetSpaceId?: string) => {
      const resolvedId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedId) return
      const target = resolveTargetSpace(targetSpaceId)
      const targetCards =
        target && target.space.id !== spaceDetail?.space.id
          ? (target.hasDraft && target.draftDocument
              ? target.draftDocument.cards
              : target.document.cards)
          : visibleCards
      const card = targetCards.find((c) => c.id === cardId)
      if (record) {
        const currentViewId = target?.desk.activeViewMap[cardId] ?? card?.defaultViewId ?? ""
        dispatch({ type: "UPDATE_SELECTED_RECORDS", updater: (prev) => ({ ...prev, [cardId]: record }) })
        dispatch({ type: "UPDATE_PREVIOUS_VIEWS", updater: (prev) => ({ ...prev, [cardId]: currentViewId }) })
      }
      void mutateAndPersistDesk(targetSpaceId, (currentTarget) => {
        const nextOpen = currentTarget.desk.openCardIds.includes(cardId)
          ? currentTarget.desk.openCardIds
          : [...currentTarget.desk.openCardIds, cardId].slice(-3)
        return {
          ...currentTarget.desk,
          openCardIds: nextOpen,
          activeViewMap: { ...currentTarget.desk.activeViewMap, [cardId]: viewId },
        }
      })
    },
    [dispatch, mutateAndPersistDesk, resolveTargetSpace, spaceDetail?.space.id, visibleCards],
  )

  const handleBackFromDetail = useCallback(
    (card: CardSpec, targetSpaceId?: string) => {
      const backViewId = state.previousViewByCard[card.id] || card.defaultViewId
      void mutateAndPersistDesk(targetSpaceId, (target) => ({
        ...target.desk,
        activeViewMap: { ...target.desk.activeViewMap, [card.id]: backViewId },
      }))
    },
    [mutateAndPersistDesk, state.previousViewByCard],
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
        onCanvasSpaceUpdated?.(updated.space.id, () => updated)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not publish updates.")
      } finally {
        setField("publishBusy", false)
      }
    },
    [onCanvasSpaceUpdated, patch, reqOpts, setField, spaceDetail, state.publishBusy],
  )

  const handleDiscardDraft = useCallback(async () => {
    if (!spaceDetail || state.publishBusy) return
    patch({ publishBusy: true, bannerError: "" })
    try {
      const updated = await discardDraft(spaceDetail.space.id, reqOpts())
      patch({ spaceDetail: updated, bannerNotice: "Draft changes were undone." })
      onCanvasSpaceUpdated?.(updated.space.id, () => updated)
    } catch (error) {
      setField("bannerError", error instanceof Error ? error.message : "Could not undo draft changes.")
    } finally {
      setField("publishBusy", false)
    }
  }, [onCanvasSpaceUpdated, patch, reqOpts, setField, spaceDetail, state.publishBusy])

  const handleRollback = useCallback(
    async (revisionId: string) => {
      if (!spaceDetail || state.rollbackBusyId) return
      patch({ rollbackBusyId: revisionId, bannerError: "" })
      try {
        const updated = await rollbackSpace(spaceDetail.space.id, revisionId, reqOpts())
        patch({ spaceDetail: updated, spaceMenuOpen: false, bannerNotice: "Restored earlier version." })
        onCanvasSpaceUpdated?.(updated.space.id, () => updated)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not restore that version.")
      } finally {
        setField("rollbackBusyId", null)
      }
    },
    [onCanvasSpaceUpdated, patch, reqOpts, setField, spaceDetail, state.rollbackBusyId],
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
        onCanvasSpaceUpdated?.(published.space.id, () => published)
      } catch (error) {
        patch({
          spaceDetail: prevDetail,
          bannerError: error instanceof Error ? error.message : "Could not update Space theme.",
        })
      } finally {
        setField("themeBusy", false)
      }
    },
    [activeDocument, currentRole, dispatch, onCanvasSpaceUpdated, patch, reqOpts, setField, shareToken, spaceDetail, state.themeBusy],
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
        onCanvasSpaceUpdated?.(updated.space.id, () => updated)
      } catch (err) {
        setField("bannerError", err instanceof Error ? err.message : "Could not create Card.")
      } finally {
        setField("addCardBusy", false)
      }
    },
    [onCanvasSpaceUpdated, patch, reqOpts, setField, spaceDetail, state.addCardBusy, state.newCardKind, state.newCardTitle],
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

  const handleRenameSpace = useCallback(
    async (nextName: string) => {
      const trimmed = nextName.trim().slice(0, 120)
      if (!spaceDetail || !activeDocument || !trimmed || !canShapeRole(currentRole) || shareToken) return
      const prevDetail = spaceDetail
      const prevSpaces = state.spaces
      const nextDoc: SpaceDocumentV3 = { ...activeDocument, name: trimmed }
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                space: { ...prev.space, name: trimmed },
                document: nextDoc,
                draftDocument: prev.draftDocument ? { ...prev.draftDocument, name: trimmed } : prev.draftDocument,
              }
            : prev,
      })
      setField(
        "spaces",
        state.spaces.map((s) => (s.id === spaceDetail.space.id ? { ...s, name: trimmed } : s)),
      )
      patch({ bannerError: "" })
      try {
        await saveDraft(spaceDetail.space.id, nextDoc, reqOpts())
        const published = await publishSpace(spaceDetail.space.id, `Renamed Space to ${trimmed}`, reqOpts())
        patch({ spaceDetail: published, bannerNotice: `Renamed Space to "${trimmed}".` })
        onCanvasSpaceUpdated?.(published.space.id, () => published)
      } catch (error) {
        patch({
          spaceDetail: prevDetail,
          spaces: prevSpaces,
          bannerError: error instanceof Error ? error.message : "Could not rename Space.",
        })
      }
    },
    [activeDocument, currentRole, dispatch, onCanvasSpaceUpdated, patch, reqOpts, setField, shareToken, spaceDetail, state.spaces],
  )

  const handleArchiveSpace = useCallback(async () => {
    if (!spaceDetail || !canShapeRole(currentRole) || shareToken) return
    const archivedId = spaceDetail.space.id
    const archivedName = spaceDetail.space.name
    const opts = reqOpts()
    const headers = new Headers({ "content-type": "application/json" })
    if (opts.actorId) headers.set("x-space-mango-actor", opts.actorId)
    patch({ bannerError: "" })
    try {
      const res = await authenticatedFetch(`/api/v3/spaces/${encodeURIComponent(archivedId)}/archive`, {
        method: "POST",
        headers,
        body: "{}",
        credentials: "same-origin",
      })
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
        throw new Error(typeof payload.message === "string" ? payload.message : "Could not archive Space.")
      }
      const remaining = state.spaces.filter((s) => s.id !== archivedId)
      patch({
        spaces: remaining,
        spaceMenuOpen: false,
        activeSpaceId: remaining[0]?.id ?? "",
        bannerNotice: `Archived "${archivedName}".`,
      })
      await loadWorkspace(remaining[0]?.id)
    } catch (error) {
      setField("bannerError", error instanceof Error ? error.message : "Could not archive Space.")
      throw error
    }
  }, [currentRole, loadWorkspace, patch, reqOpts, setField, shareToken, spaceDetail, state.spaces])

  const handleRenameCard = useCallback(
    async (cardId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim().slice(0, 120)
      if (!spaceDetail || !activeDocument || !trimmed || !canShapeRole(currentRole) || shareToken) return
      const prevDetail = spaceDetail
      const nextCards = activeDocument.cards.map((c) => (c.id === cardId ? { ...c, title: trimmed } : c))
      const nextDoc: SpaceDocumentV3 = { ...activeDocument, cards: nextCards }
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                document: nextDoc,
                draftDocument: prev.draftDocument ? { ...prev.draftDocument, cards: nextCards } : prev.draftDocument,
              }
            : prev,
      })
      patch({ bannerError: "" })
      try {
        await saveDraft(spaceDetail.space.id, nextDoc, reqOpts())
        const published = await publishSpace(spaceDetail.space.id, `Renamed Card to ${trimmed}`, reqOpts())
        patch({ spaceDetail: published, bannerNotice: `Renamed Card to "${trimmed}".` })
        onCanvasSpaceUpdated?.(published.space.id, () => published)
      } catch (error) {
        patch({
          spaceDetail: prevDetail,
          bannerError: error instanceof Error ? error.message : "Could not rename Card.",
        })
      }
    },
    [activeDocument, currentRole, dispatch, onCanvasSpaceUpdated, patch, reqOpts, shareToken, spaceDetail],
  )

  const handleDeleteCard = useCallback(
    async (cardId: string) => {
      if (!spaceDetail || !activeDocument || !canShapeRole(currentRole) || shareToken) return
      const targetCard = activeDocument.cards.find((c) => c.id === cardId)
      if (!targetCard) return
      const prevDetail = spaceDetail
      const nextCards = activeDocument.cards.filter((c) => c.id !== cardId)
      const nextDoc: SpaceDocumentV3 = { ...activeDocument, cards: nextCards }
      const nextOpenIds = spaceDetail.desk.openCardIds.filter((id) => id !== cardId)
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                document: nextDoc,
                draftDocument: prev.draftDocument ? { ...prev.draftDocument, cards: nextCards } : prev.draftDocument,
                desk: { ...prev.desk, openCardIds: nextOpenIds },
              }
            : prev,
      })
      patch({ bannerError: "" })
      try {
        await saveDraft(spaceDetail.space.id, nextDoc, reqOpts())
        const published = await publishSpace(spaceDetail.space.id, `Deleted Card ${targetCard.title}`, reqOpts())
        patch({ spaceDetail: published, bannerNotice: `Deleted "${targetCard.title}".` })
        onCanvasSpaceUpdated?.(published.space.id, () => published)
      } catch (error) {
        patch({
          spaceDetail: prevDetail,
          bannerError: error instanceof Error ? error.message : "Could not delete Card.",
        })
      }
    },
    [activeDocument, currentRole, dispatch, onCanvasSpaceUpdated, patch, reqOpts, shareToken, spaceDetail],
  )

  const handleImportCsv = useCallback(
    async (entityId: string, csvText: string) => {
      if (!spaceDetail || !activeDocument || shareToken) {
        throw new Error("Open a Space before importing CSV.")
      }
      const entity = activeDocument.entities[entityId]
      if (!entity) {
        throw new Error("Selected entity was not found in this Space.")
      }
      const { rows, capped } = parseAndValidateCsv(csvText, entity.fields, 500)
      const chunkSize = 10
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize)
        await Promise.all(chunk.map((values) => onCreateRecord(entityId, values)))
      }
      setField(
        "bannerNotice",
        capped
          ? `Imported ${rows.length} rows (capped at 500 rows per import).`
          : `Imported ${rows.length} row${rows.length === 1 ? "" : "s"} from CSV.`,
      )
      return { importedCount: rows.length, capped }
    },
    [activeDocument, onCreateRecord, setField, shareToken, spaceDetail],
  )

  useEffect(() => {
    spaceActionBridge.renameSpace = handleRenameSpace
    spaceActionBridge.archiveSpace = handleArchiveSpace
    spaceActionBridge.renameCard = handleRenameCard
    spaceActionBridge.deleteCard = handleDeleteCard
    spaceActionBridge.importCsv = handleImportCsv
    return () => {
      spaceActionBridge.renameSpace = undefined
      spaceActionBridge.archiveSpace = undefined
      spaceActionBridge.renameCard = undefined
      spaceActionBridge.deleteCard = undefined
      spaceActionBridge.importCsv = undefined
    }
  }, [handleArchiveSpace, handleDeleteCard, handleImportCsv, handleRenameCard, handleRenameSpace])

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
    handleRenameSpace,
    handleArchiveSpace,
    handleRenameCard,
    handleDeleteCard,
    handleImportCsv,
  }
}
