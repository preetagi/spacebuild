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
import type { PendingTask, SpaceRecord } from "./ui-types"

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
}: UseRecordActionsOptions) {
  const { spaceDetail } = state

  const normalizeSavedRecord = useCallback(
    (rawRec: SpaceRecord): SpaceRecord => {
      const matchedMember = spaceDetail?.members.find(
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
    async (entityId: string, values: Record<string, unknown>) => {
      if (!spaceDetail) throw new Error("No Space is open.")
      const res = await createRecord(spaceDetail.space.id, entityId, values, reqOpts())
      let savedRecord: SpaceRecord | undefined
      if ((res.status === "saved" || res.status === "committed") && res.record) {
        const saved = normalizeSavedRecord(res.record)
        savedRecord = saved
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => {
            if (!prev) return prev
            const existing = prev.recordsByEntity[entityId] ?? []
            return {
              ...prev,
              recordsByEntity: { ...prev.recordsByEntity, [entityId]: [saved, ...existing] },
              queries: res.queries ?? prev.queries,
            }
          },
        })
        emitRecordsUpdated(entityId)
        broadcastDataChange(`record:${entityId}`)
      } else if (res.status === "awaiting_approval" && res.task) {
        const createdTask = res.task
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, tasks: [createdTask, ...prev.tasks] } : prev),
        })
        void refreshInbox()
      }
      return { status: res.status, message: res.message, record: savedRecord, task: res.task }
    },
    [broadcastDataChange, dispatch, emitRecordsUpdated, normalizeSavedRecord, refreshInbox, reqOpts, spaceDetail],
  )

  const handleUpdateRecord = useCallback(
    async (entityId: string, recordId: string, values: Record<string, unknown>) => {
      if (!spaceDetail) throw new Error("No Space is open.")
      const currentRecord = (spaceDetail.recordsByEntity[entityId] ?? []).find(
        (item) => item.id === recordId,
      )
      const expectedVersion =
        typeof currentRecord?.recordVersion === "number" ? currentRecord.recordVersion : undefined
      let res
      try {
        res = await updateRecord(spaceDetail.space.id, entityId, recordId, values, {
          ...reqOpts(),
          ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        })
      } catch (err) {
        if (err instanceof V3ApiError && (err.status === 409 || err.code === "VERSION_CONFLICT")) {
          try {
            const refreshed = await getSpace(spaceDetail.space.id, reqOpts())
            dispatch({ type: "UPDATE_SPACE_DETAIL", updater: () => refreshed })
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
        const updatedRec = normalizeSavedRecord(res.record)
        updatedRecord = updatedRec
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => {
            if (!prev) return prev
            const existing = prev.recordsByEntity[entityId] ?? []
            return {
              ...prev,
              recordsByEntity: {
                ...prev.recordsByEntity,
                [entityId]: existing.map((item) => (item.id === recordId ? updatedRec : item)),
              },
              queries: res.queries ?? prev.queries,
            }
          },
        })
        emitRecordsUpdated(entityId)
        broadcastDataChange(`record:${entityId}`)
      } else if (res.status === "awaiting_approval" && res.task) {
        const createdTask = res.task
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, tasks: [createdTask, ...prev.tasks] } : prev),
        })
        void refreshInbox()
      }
      return { status: res.status, message: res.message, record: updatedRecord, task: res.task }
    },
    [broadcastDataChange, dispatch, emitRecordsUpdated, normalizeSavedRecord, refreshInbox, reqOpts, setField, spaceDetail],
  )

  const handleDeleteRecord = useCallback(
    async (entityId: string, recordId: string) => {
      if (!spaceDetail) return
      const res = await deleteRecord(spaceDetail.space.id, entityId, recordId, reqOpts())
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) => {
          if (!prev) return prev
          const existing = prev.recordsByEntity[entityId] ?? []
          return {
            ...prev,
            recordsByEntity: {
              ...prev.recordsByEntity,
              [entityId]: existing.filter((item) => item.id !== recordId),
            },
            queries: res.queries ?? prev.queries,
          }
        },
      })
      emitRecordsUpdated(entityId)
      broadcastDataChange(`record:${entityId}`)
    },
    [broadcastDataChange, dispatch, emitRecordsUpdated, reqOpts, spaceDetail],
  )

  const handleExportCsv = useCallback(
    async (entityId: string) => {
      if (!spaceDetail || !activeDocument) return
      const label = activeDocument.entities[entityId]?.label ?? "space-data"
      await downloadEntityCsv(spaceDetail.space.id, entityId, label, reqOpts())
    },
    [activeDocument, reqOpts, spaceDetail],
  )

  const handleRunAiTask = useCallback(
    async (taskId: string, input: Record<string, unknown>) => {
      if (!spaceDetail) throw new Error("No Space is open.")
      const res = await runAiTask(spaceDetail.space.id, taskId, input, reqOpts())
      return res.result
    },
    [reqOpts, spaceDetail],
  )

  const handleRunSpaceQuery = useCallback(
    async (queryId: string) => {
      if (!spaceDetail) throw new Error("No Space is open.")
      const res = await runQuery(spaceDetail.space.id, queryId, reqOpts())
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) => (prev ? { ...prev, queries: { ...prev.queries, [res.queryId]: res } } : prev),
      })
      return res
    },
    [dispatch, reqOpts, spaceDetail],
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
    ) => {
      if (!spaceDetail) throw new Error("No Space is open.")
      const res = await executeCardWidgetAction(spaceDetail.space.id, cardId, input, reqOpts())
      if (res.status === "awaiting_approval" && res.task) {
        const task = res.task as PendingTask
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, tasks: [task, ...prev.tasks] } : prev),
        })
        void refreshInbox()
        setField("bannerNotice", "Sent for owner approval before taking effect.")
      } else if (res.status === "executed") {
        const fresh = await getSpace(spaceDetail.space.id, reqOpts())
        setField("spaceDetail", fresh)
        const entityHint =
          typeof input.payload?.entityId === "string" ? input.payload.entityId : ""
        emitRecordsUpdated(entityHint)
        broadcastDataChange(entityHint ? `record:${entityHint}` : `widget:${cardId}`)
      }
      return res
    },
    [broadcastDataChange, dispatch, emitRecordsUpdated, refreshInbox, reqOpts, setField, spaceDetail],
  )

  const handleVotePoll = useCallback(
    async (spaceId: string, pollId: string, optionIds: string[]) => {
      try {
        const updated = await voteSpacePoll(spaceId, pollId, optionIds, reqOpts())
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
    async (cardId: string, emoji: string, cheer = false) => {
      if (!spaceDetail) return
      try {
        const res = await toggleReaction(spaceDetail.space.id, { cardId, emoji, cheer }, reqOpts())
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) =>
            prev
              ? { ...prev, reactionsByCard: { ...prev.reactionsByCard, [cardId]: res.summary } }
              : prev,
        })
        broadcastDataChange(`reaction:${cardId}`)
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not save reaction.")
      }
    },
    [broadcastDataChange, dispatch, reqOpts, setField, spaceDetail],
  )

  const handleDocSaved = useCallback(() => {
    broadcastDataChange("doc")
  }, [broadcastDataChange])

  const handleUpdateCardAccess = useCallback(
    async (card: CardSpec, role: SpaceRole, level: CardAccessLevel) => {
      if (!spaceDetail) return
      try {
        const res = await updateCardPermissions(
          spaceDetail.space.id,
          card.id,
          { [role]: level },
          reqOpts(),
        )
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => {
            if (!prev) return prev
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
          },
        })
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not update Card access.")
      }
    },
    [dispatch, reqOpts, setField, spaceDetail],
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
