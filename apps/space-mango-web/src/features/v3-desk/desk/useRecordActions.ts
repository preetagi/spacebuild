import { useCallback, type Dispatch } from "react"
import type {
  CardAccess as CardAccessLevel,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceRole,
} from "@space-mango/spec"
import {
  closeSpacePoll,
  createRecord,
  createSpacePoll,
  deleteRecord,
  downloadEntityCsv,
  executeCardWidgetAction,
  getSpace,
  runAiTask,
  runQuery,
  toggleReaction,
  updateCardPermissions,
  updateRecord,
  voteSpacePoll,
  V3ApiError,
  type RequestOptions,
} from "../api"
import type { DeskAction, DeskUIState } from "./useDeskState"
import type { PendingTask, SpaceDetailResponse, SpaceRecord } from "./ui-types"

export type UseRecordActionsOptions = {
  state: DeskUIState
  dispatch: Dispatch<DeskAction>
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  actorId?: string
  activeDocument: SpaceDocumentV3 | null
  reqOpts: (signal?: AbortSignal) => RequestOptions
  refreshInbox: () => Promise<void>
  emitRecordsUpdated: (entityId: string) => void
  broadcastDataChange: (reason: string) => void
  canvasSpacesById?: Record<string, SpaceDetailResponse>
  onCanvasSpaceUpdated?: (
    spaceId: string,
    updater: (prev: SpaceDetailResponse) => SpaceDetailResponse,
  ) => void
}

export function useRecordActions({
  state,
  dispatch,
  setField,
  actorId,
  activeDocument,
  reqOpts,
  refreshInbox,
  emitRecordsUpdated,
  broadcastDataChange,
  canvasSpacesById,
  onCanvasSpaceUpdated,
}: UseRecordActionsOptions) {
  const { spaceDetail } = state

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
    (resolvedSpaceId: string, updater: (prev: SpaceDetailResponse) => SpaceDetailResponse) => {
      if (spaceDetail && resolvedSpaceId === spaceDetail.space.id) {
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? updater(prev) : prev),
        })
      }
      onCanvasSpaceUpdated?.(resolvedSpaceId, updater)
    },
    [dispatch, onCanvasSpaceUpdated, spaceDetail],
  )

  const normalizeSavedRecord = useCallback(
    (rawRec: SpaceRecord, targetSpace?: SpaceDetailResponse | null): SpaceRecord => {
      const members = targetSpace?.members ?? spaceDetail?.members ?? []
      const matchedMember = members.find(
        (m) =>
          m.userId === rawRec.updatedBy ||
          m.userId === actorId ||
          m.userId === rawRec.updatedByName,
      )
      const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawRec.updatedByName || "")
      return matchedMember && (!rawRec.updatedByName || looksLikeUuid)
        ? { ...rawRec, updatedByName: matchedMember.name }
        : rawRec
    },
    [actorId, spaceDetail?.members],
  )

  const handleCreateRecord = useCallback(
    async (entityId: string, values: Record<string, unknown>, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) throw new Error("No Space is open.")
      const targetSpace = resolveTargetSpace(targetSpaceId)
      const res = await createRecord(resolvedSpaceId, entityId, values, reqOpts())
      let savedRecord: SpaceRecord | undefined
      if ((res.status === "saved" || res.status === "committed") && res.record) {
        const saved = normalizeSavedRecord(res.record, targetSpace)
        savedRecord = saved
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => {
          const existing = prev.recordsByEntity[entityId] ?? []
          return {
            ...prev,
            recordsByEntity: { ...prev.recordsByEntity, [entityId]: [saved, ...existing] },
            queries: res.queries ?? prev.queries,
          }
        })
        emitRecordsUpdated(entityId)
        broadcastDataChange(`record:${entityId}`)
      } else if (res.status === "awaiting_approval" && res.task) {
        const createdTask = res.task
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => ({
          ...prev,
          tasks: [createdTask, ...prev.tasks],
        }))
        void refreshInbox()
      }
      return { status: res.status, message: res.message, record: savedRecord, task: res.task }
    },
    [
      broadcastDataChange,
      emitRecordsUpdated,
      normalizeSavedRecord,
      refreshInbox,
      reqOpts,
      resolveTargetSpace,
      spaceDetail?.space.id,
      updateTargetSpaceDetail,
    ],
  )

  const handleUpdateRecord = useCallback(
    async (
      entityId: string,
      recordId: string,
      values: Record<string, unknown>,
      targetSpaceId?: string,
    ) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) throw new Error("No Space is open.")
      const targetSpace = resolveTargetSpace(targetSpaceId)
      const currentRecord = (targetSpace?.recordsByEntity[entityId] ?? []).find(
        (item) => item.id === recordId,
      )
      const expectedVersion =
        typeof currentRecord?.recordVersion === "number" ? currentRecord.recordVersion : undefined
      let res
      try {
        res = await updateRecord(resolvedSpaceId, entityId, recordId, values, {
          ...reqOpts(),
          ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        })
      } catch (err) {
        if (err instanceof V3ApiError && (err.status === 409 || err.code === "VERSION_CONFLICT")) {
          try {
            const refreshed = await getSpace(resolvedSpaceId, reqOpts())
            updateTargetSpaceDetail(resolvedSpaceId, () => refreshed)
            emitRecordsUpdated(entityId)
          } catch {
            // Preserve calm conflict notice even if refresh fails
          }
          setField(
            "bannerNotice",
            "A teammate updated this record first — refreshed with the latest version.",
          )
        }
        throw err
      }
      let updatedRecord: SpaceRecord | undefined
      if ((res.status === "saved" || res.status === "committed") && res.record) {
        const updatedRec = normalizeSavedRecord(res.record, targetSpace)
        updatedRecord = updatedRec
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => {
          const existing = prev.recordsByEntity[entityId] ?? []
          return {
            ...prev,
            recordsByEntity: {
              ...prev.recordsByEntity,
              [entityId]: existing.map((item) => (item.id === recordId ? updatedRec : item)),
            },
            queries: res.queries ?? prev.queries,
          }
        })
        emitRecordsUpdated(entityId)
        broadcastDataChange(`record:${entityId}`)
      } else if (res.status === "awaiting_approval" && res.task) {
        const createdTask = res.task
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => ({
          ...prev,
          tasks: [createdTask, ...prev.tasks],
        }))
        void refreshInbox()
      }
      return { status: res.status, message: res.message, record: updatedRecord, task: res.task }
    },
    [
      broadcastDataChange,
      emitRecordsUpdated,
      normalizeSavedRecord,
      refreshInbox,
      reqOpts,
      resolveTargetSpace,
      setField,
      spaceDetail?.space.id,
      updateTargetSpaceDetail,
    ],
  )

  const handleDeleteRecord = useCallback(
    async (entityId: string, recordId: string, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) return
      const res = await deleteRecord(resolvedSpaceId, entityId, recordId, reqOpts())
      updateTargetSpaceDetail(resolvedSpaceId, (prev) => {
        const existing = prev.recordsByEntity[entityId] ?? []
        return {
          ...prev,
          recordsByEntity: {
            ...prev.recordsByEntity,
            [entityId]: existing.filter((item) => item.id !== recordId),
          },
          queries: res.queries ?? prev.queries,
        }
      })
      emitRecordsUpdated(entityId)
      broadcastDataChange(`record:${entityId}`)
    },
    [broadcastDataChange, emitRecordsUpdated, reqOpts, spaceDetail?.space.id, updateTargetSpaceDetail],
  )

  const handleExportCsv = useCallback(
    async (entityId: string, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      const targetSpace = resolveTargetSpace(targetSpaceId)
      const targetDoc =
        targetSpace && targetSpace.space.id !== spaceDetail?.space.id
          ? (targetSpace.hasDraft && targetSpace.draftDocument
              ? targetSpace.draftDocument
              : targetSpace.document)
          : activeDocument
      if (!resolvedSpaceId || !targetDoc) return
      const label = targetDoc.entities[entityId]?.label ?? "space-data"
      await downloadEntityCsv(resolvedSpaceId, entityId, label, reqOpts())
    },
    [activeDocument, reqOpts, resolveTargetSpace, spaceDetail?.space.id],
  )

  const handleRunAiTask = useCallback(
    async (taskId: string, input: Record<string, unknown>, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) throw new Error("No Space is open.")
      const res = await runAiTask(resolvedSpaceId, taskId, input, reqOpts())
      return res.result
    },
    [reqOpts, spaceDetail?.space.id],
  )

  const handleRunSpaceQuery = useCallback(
    async (queryId: string, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) throw new Error("No Space is open.")
      const res = await runQuery(resolvedSpaceId, queryId, reqOpts())
      updateTargetSpaceDetail(resolvedSpaceId, (prev) => ({
        ...prev,
        queries: { ...prev.queries, [res.queryId]: res },
      }))
      return res
    },
    [reqOpts, spaceDetail?.space.id, updateTargetSpaceDetail],
  )

  const handleWidgetAction = useCallback(
    async (
      cardId: string,
      input: {
        requestId: string
        actionKind: string
        title: string
        summary?: string
        payload: Record<string, unknown>
      },
      targetSpaceId?: string,
    ) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) throw new Error("No Space is open.")
      const res = await executeCardWidgetAction(resolvedSpaceId, cardId, input, reqOpts())
      if (res.status === "awaiting_approval" && res.task) {
        const task = res.task as PendingTask
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => ({
          ...prev,
          tasks: [task, ...prev.tasks],
        }))
        void refreshInbox()
        setField("bannerNotice", "Sent for owner approval before taking effect.")
      } else if (res.status === "executed") {
        const fresh = await getSpace(resolvedSpaceId, reqOpts())
        updateTargetSpaceDetail(resolvedSpaceId, () => fresh)
        const entityHint =
          typeof input.payload?.entityId === "string" ? input.payload.entityId : ""
        emitRecordsUpdated(entityHint)
        broadcastDataChange(entityHint ? `record:${entityHint}` : `widget:${cardId}`)
      }
      return res
    },
    [
      broadcastDataChange,
      emitRecordsUpdated,
      refreshInbox,
      reqOpts,
      setField,
      spaceDetail?.space.id,
      updateTargetSpaceDetail,
    ],
  )

  const handleVotePoll = useCallback(
    async (spaceId: string, pollId: string, optionIds: string[], targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceId
      try {
        const updated = await voteSpacePoll(resolvedSpaceId, pollId, optionIds, reqOpts())
        dispatch({ type: "MERGE_POLLS", polls: [updated] })
        broadcastDataChange(`poll:${pollId}`)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not save your vote.")
      }
    },
    [broadcastDataChange, dispatch, reqOpts, setField],
  )

  const handleClosePoll = useCallback(
    async (spaceId: string, pollId: string) => {
      try {
        const updated = await closeSpacePoll(spaceId, pollId, reqOpts())
        dispatch({ type: "MERGE_POLLS", polls: [updated] })
        broadcastDataChange(`poll:${pollId}`)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not close this poll.")
      }
    },
    [broadcastDataChange, dispatch, reqOpts, setField],
  )

  const handleCreatePoll = useCallback(
    async (question: string, options: string[], cardId?: string | null) => {
      if (!spaceDetail) return
      try {
        const created = await createSpacePoll(
          spaceDetail.space.id,
          { question, options, cardId: cardId ?? null },
          reqOpts(),
        )
        dispatch({ type: "MERGE_POLLS", polls: [created] })
        broadcastDataChange(`poll:${created.id}`)
        setField("bannerNotice", "Poll created.")
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not create poll.")
        throw error
      }
    },
    [broadcastDataChange, dispatch, reqOpts, setField, spaceDetail],
  )

  const handleToggleReaction = useCallback(
    async (cardId: string, emoji: string, cheer = false, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) return
      try {
        const res = await toggleReaction(resolvedSpaceId, { cardId, emoji, cheer }, reqOpts())
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => ({
          ...prev,
          reactionsByCard: { ...prev.reactionsByCard, [cardId]: res.summary },
        }))
        broadcastDataChange(`reaction:${cardId}`)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not save reaction.")
      }
    },
    [broadcastDataChange, reqOpts, setField, spaceDetail?.space.id, updateTargetSpaceDetail],
  )

  const handleDocSaved = useCallback(() => {
    broadcastDataChange("doc")
  }, [broadcastDataChange])

  const handleUpdateCardAccess = useCallback(
    async (card: CardSpec, role: SpaceRole, level: CardAccessLevel, targetSpaceId?: string) => {
      const resolvedSpaceId = targetSpaceId || spaceDetail?.space.id
      if (!resolvedSpaceId) return
      try {
        const res = await updateCardPermissions(
          resolvedSpaceId,
          card.id,
          { [role]: level },
          reqOpts(),
        )
        updateTargetSpaceDetail(resolvedSpaceId, (prev) => {
          const patchCards = (doc: SpaceDocumentV3): SpaceDocumentV3 => ({
            ...doc,
            cards: doc.cards.map((c) =>
              c.id === card.id ? { ...c, permissions: res.permissions } : c,
            ),
          })
          return {
            ...prev,
            document: patchCards(prev.document),
            draftDocument: prev.draftDocument ? patchCards(prev.draftDocument) : prev.draftDocument,
          }
        })
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not update Card access.")
      }
    },
    [reqOpts, setField, spaceDetail?.space.id, updateTargetSpaceDetail],
  )

  return {
    handleCreateRecord,
    handleUpdateRecord,
    handleDeleteRecord,
    handleExportCsv,
    handleRunAiTask,
    handleRunSpaceQuery,
    handleWidgetAction,
    handleVotePoll,
    handleClosePoll,
    handleCreatePoll,
    handleToggleReaction,
    handleDocSaved,
    handleUpdateCardAccess,
  }
}
