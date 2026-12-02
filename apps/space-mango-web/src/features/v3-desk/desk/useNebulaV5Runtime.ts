import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { RequestOptions } from "../api"
import {
  approveNebulaConfirmation,
  cancelNebulaRequest,
  closeSpacePreserveData,
  createNebulaRoutine,
  forgetNebulaContext,
  getNebulaConnectorContract,
  getNebulaRequestSnapshot,
  listNebulaContext,
  listNebulaRequests,
  listNebulaRoutines,
  rejectNebulaConfirmation,
  reopenClosedSpace,
  revokeNebulaGrant,
  runNebulaRoutineNow,
  saveNebulaContext,
  setNebulaRoutineEnabled,
  submitNebulaRequest,
  upsertNebulaGrant,
  type NebulaV5ConnectorContract,
  type NebulaV5ContextItem,
  type NebulaV5Request,
  type NebulaV5RequestEvent,
  type NebulaV5Routine,
} from "../api-nebula-v5"
import type { SpaceDetailResponse } from "./ui-types"

const ACTIVE_REQ_STORAGE_KEY = "spacemango:nebula-v5:active-request"
const TERMINAL_STATES = new Set(["completed", "failed", "conflict", "cancelled"])

function makeClientRequestKey(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 12)
  return `desk_${Date.now()}_${rand}`
}

export type UseNebulaV5RuntimeParams = {
  enabled: boolean
  pollingEnabled?: boolean
  actorId?: string
  spaceDetail: SpaceDetailResponse | null
  reqOpts: (signal?: AbortSignal) => RequestOptions
  onSpaceChanged?: (spaceId?: string | null) => Promise<void> | void
  onNotice?: (message: string) => void
  onError?: (message: string) => void
}

export type NebulaV5Runtime = ReturnType<typeof useNebulaV5Runtime>

export function useNebulaV5Runtime({
  enabled,
  pollingEnabled = true,
  actorId,
  spaceDetail,
  reqOpts,
  onSpaceChanged,
  onNotice,
  onError,
}: UseNebulaV5RuntimeParams) {
  const [requests, setRequests] = useState<NebulaV5Request[]>([])
  const [activeRequest, setActiveRequest] = useState<NebulaV5Request | null>(null)
  const [activeEvents, setActiveEvents] = useState<NebulaV5RequestEvent[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [confirmationBusyId, setConfirmationBusyId] = useState<string | null>(null)
  const [contextItems, setContextItems] = useState<NebulaV5ContextItem[]>([])
  const [routines, setRoutines] = useState<NebulaV5Routine[]>([])
  const [connectorContract, setConnectorContract] = useState<NebulaV5ConnectorContract | null>(null)
  const [controlsLoading, setControlsLoading] = useState(false)
  const [routineBusyId, setRoutineBusyId] = useState<string | null>(null)
  const [contextBusyId, setContextBusyId] = useState<string | null>(null)
  const [grantBusy, setGrantBusy] = useState(false)
  const [spaceLifecycleBusy, setSpaceLifecycleBusy] = useState(false)

  const latestSeqRef = useRef<number>(0)
  const pollTimerRef = useRef<number | null>(null)
  const pollingEnabledRef = useRef<boolean>(pollingEnabled)
  const onSpaceChangedRef = useRef(onSpaceChanged)

  useEffect(() => {
    onSpaceChangedRef.current = onSpaceChanged
  }, [onSpaceChanged])

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    pollingEnabledRef.current = pollingEnabled
    if (!pollingEnabled) {
      stopPolling()
    }
  }, [pollingEnabled, stopPolling])

  const persistActiveReqId = useCallback((id: string | null) => {
    try {
      if (id) window.sessionStorage.setItem(ACTIVE_REQ_STORAGE_KEY, id)
      else window.sessionStorage.removeItem(ACTIVE_REQ_STORAGE_KEY)
    } catch {
      // Ignore storage failures
    }
  }, [])

  const upsertRequestInList = useCallback((req: NebulaV5Request) => {
    setRequests((prev) => {
      const idx = prev.findIndex((item) => item.id === req.id)
      if (idx === -1) return [req, ...prev].slice(0, 20)
      const next = [...prev]
      next[idx] = req
      return next
    })
  }, [])

  const pollRequestUntilDone = useCallback(
    async (requestId: string) => {
      stopPolling()
      if (!pollingEnabledRef.current) return
      try {
        const snap = await getNebulaRequestSnapshot(requestId, latestSeqRef.current, reqOpts())
        setActiveRequest(snap.request)
        upsertRequestInList(snap.request)
        if (snap.events.length > 0) {
          latestSeqRef.current = Math.max(latestSeqRef.current, snap.latestSeq)
          setActiveEvents((prev) => {
            const seen = new Set(prev.map((e) => e.seq))
            const merged = [...prev]
            for (const ev of snap.events) {
              if (!seen.has(ev.seq)) merged.push(ev)
            }
            return merged.sort((a, b) => a.seq - b.seq)
          })
        }

        if (TERMINAL_STATES.has(snap.request.status) || snap.request.status === "awaiting_confirmation") {
          persistActiveReqId(null)
          if (snap.request.status === "completed") {
            const targetSpaceId =
              snap.request.result?.createdSpaceId ||
              snap.request.result?.spaceId ||
              snap.request.spaceId
            if (targetSpaceId && (snap.request.intent === "build" || snap.request.intent === "edit" || snap.request.intent === "operate")) {
              await onSpaceChangedRef.current?.(targetSpaceId)
            }
          }
          return
        }

        if (!pollingEnabledRef.current) return
        pollTimerRef.current = window.setTimeout(() => {
          void pollRequestUntilDone(requestId)
        }, 900)
      } catch {
        stopPolling()
      }
    },
    [persistActiveReqId, reqOpts, stopPolling, upsertRequestInList],
  )

  const refreshControls = useCallback(async () => {
    if (!enabled) return
    setControlsLoading(true)
    try {
      const [reqRes, ctxRes, rtRes, contractRes] = await Promise.all([
        listNebulaRequests(15, reqOpts()).catch(() => ({ requests: [] })),
        listNebulaContext(reqOpts()).catch(() => ({ items: [] })),
        listNebulaRoutines(reqOpts()).catch(() => ({ routines: [] })),
        getNebulaConnectorContract(reqOpts()).catch(() => null),
      ])
      setRequests(reqRes.requests ?? [])
      setContextItems(ctxRes.items ?? [])
      setRoutines(rtRes.routines ?? [])
      if (contractRes) setConnectorContract(contractRes)
    } finally {
      setControlsLoading(false)
    }
  }, [enabled, reqOpts])

  // Initial load & cursor reconnect across page reload
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void Promise.all([
      listNebulaRequests(15, reqOpts()).catch(() => ({ requests: [] })),
      listNebulaContext(reqOpts()).catch(() => ({ items: [] })),
      listNebulaRoutines(reqOpts()).catch(() => ({ routines: [] })),
      getNebulaConnectorContract(reqOpts()).catch(() => null),
    ]).then(([reqRes, ctxRes, rtRes, contractRes]) => {
      if (cancelled) return
      setRequests(reqRes.requests ?? [])
      setContextItems(ctxRes.items ?? [])
      setRoutines(rtRes.routines ?? [])
      if (contractRes) setConnectorContract(contractRes)
    })

    let storedId: string | null = null
    try {
      storedId = window.sessionStorage.getItem(ACTIVE_REQ_STORAGE_KEY)
    } catch {
      storedId = null
    }
    if (storedId && pollingEnabled) {
      latestSeqRef.current = 0
      pollTimerRef.current = window.setTimeout(() => {
        if (!cancelled) void pollRequestUntilDone(storedId)
      }, 0)
    }
    return () => {
      cancelled = true
      stopPolling()
    }
  }, [actorId, enabled, pollingEnabled, pollRequestUntilDone, reqOpts, stopPolling])

  const submitPrompt = useCallback(
    async (
      promptText: string,
      opts?: {
        spaceId?: string | null
        explicitAction?: Record<string, unknown> | null
        drainJobInline?: boolean
      },
    ) => {
      const trimmed = promptText.trim()
      if (!trimmed || submitting) return null
      setSubmitting(true)
      try {
        const currentRevisionId =
          spaceDetail?.revisions?.find((r) => r.status === "published")?.id ??
          spaceDetail?.revisions?.[0]?.id ??
          null
        const res = await submitNebulaRequest(
          {
            clientRequestKey: makeClientRequestKey(),
            promptText: trimmed,
            spaceId: opts?.spaceId !== undefined ? opts.spaceId : spaceDetail?.space.id ?? null,
            expectedBaseRevisionId: currentRevisionId,
            explicitAction: opts?.explicitAction ?? null,
            drainJobInline: opts?.drainJobInline ?? true,
          },
          reqOpts(),
        )
        setActiveRequest(res.request)
        upsertRequestInList(res.request)
        setActiveEvents(res.events ?? [])
        latestSeqRef.current = res.latestSeq ?? (res.events?.at(-1)?.seq || 0)

        if (!TERMINAL_STATES.has(res.request.status) && res.request.status !== "awaiting_confirmation") {
          persistActiveReqId(res.request.id)
          if (pollingEnabledRef.current) {
            pollTimerRef.current = window.setTimeout(() => {
              void pollRequestUntilDone(res.request.id)
            }, 700)
          }
        } else {
          persistActiveReqId(null)
          if (res.request.status === "completed") {
            const changedSpaceId =
              res.request.result?.createdSpaceId ||
              res.request.result?.spaceId ||
              res.request.spaceId
            if (
              changedSpaceId &&
              (res.request.intent === "build" || res.request.intent === "edit" || res.request.intent === "operate")
            ) {
              await onSpaceChangedRef.current?.(changedSpaceId)
            }
            if (res.request.result?.agentCard) {
              void refreshControls()
            }
          }
        }
        return res
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not send request to Nebula.")
        return null
      } finally {
        setSubmitting(false)
      }
    },
    [
      onError,
      persistActiveReqId,
      pollRequestUntilDone,
      refreshControls,
      reqOpts,
      spaceDetail?.revisions,
      spaceDetail?.space.id,
      submitting,
      upsertRequestInList,
    ],
  )

  const cancelActive = useCallback(
    async (requestId: string) => {
      try {
        const res = await cancelNebulaRequest(requestId, reqOpts())
        setActiveRequest(res.request)
        upsertRequestInList(res.request)
        persistActiveReqId(null)
        stopPolling()
        onNotice?.("Request cancelled.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not cancel request.")
      }
    },
    [onError, onNotice, persistActiveReqId, reqOpts, stopPolling, upsertRequestInList],
  )

  const approveConfirmation = useCallback(
    async (request: NebulaV5Request) => {
      const confirmationId = request.result?.confirmationId || request.result?.confirmation?.id
      if (!confirmationId) return
      setConfirmationBusyId(confirmationId)
      try {
        await approveNebulaConfirmation(
          confirmationId,
          {
            spaceId: request.spaceId ?? request.result?.confirmation?.spaceId ?? null,
            permissionSnapshotHash: request.result?.confirmation?.permissionSnapshotHash ?? null,
          },
          reqOpts(),
        )
        const snap = await getNebulaRequestSnapshot(request.id, 0, reqOpts())
        setActiveRequest(snap.request)
        upsertRequestInList(snap.request)
        setActiveEvents(snap.events)
        onNotice?.("Action confirmed.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Confirmation could not be completed.")
      } finally {
        setConfirmationBusyId(null)
      }
    },
    [onError, onNotice, reqOpts, upsertRequestInList],
  )

  const rejectConfirmation = useCallback(
    async (request: NebulaV5Request) => {
      const confirmationId = request.result?.confirmationId || request.result?.confirmation?.id
      if (!confirmationId) return
      setConfirmationBusyId(confirmationId)
      try {
        await rejectNebulaConfirmation(confirmationId, reqOpts())
        const snap = await getNebulaRequestSnapshot(request.id, 0, reqOpts())
        setActiveRequest(snap.request)
        upsertRequestInList(snap.request)
        setActiveEvents(snap.events)
        onNotice?.("Action cancelled.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not cancel confirmation.")
      } finally {
        setConfirmationBusyId(null)
      }
    },
    [onError, onNotice, reqOpts, upsertRequestInList],
  )

  const addMemory = useCallback(
    async (summaryText: string, sourceSpaceId?: string | null) => {
      const trimmed = summaryText.trim()
      if (!trimmed) return
      setContextBusyId("__new__")
      try {
        const res = await saveNebulaContext(
          { summaryText: trimmed, sourceSpaceId: sourceSpaceId ?? null, ownershipKind: "user_preference" },
          reqOpts(),
        )
        setContextItems((prev) => [res.item, ...prev])
        onNotice?.("Preference saved.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not save preference.")
      } finally {
        setContextBusyId(null)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const forgetMemory = useCallback(
    async (contextId: string) => {
      setContextBusyId(contextId)
      try {
        await forgetNebulaContext(contextId, reqOpts())
        setContextItems((prev) => prev.filter((item) => item.id !== contextId))
        onNotice?.("Removed from memory.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not forget memory item.")
      } finally {
        setContextBusyId(null)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const updateSpaceGrant = useCallback(
    async (params: {
      spaceId: string
      recipientUserId: string
      ownerShareEnabled?: boolean
      recipientAssistantEnabled?: boolean
    }) => {
      setGrantBusy(true)
      try {
        await upsertNebulaGrant(params, reqOpts())
        onNotice?.("Assistant access updated.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not update assistant access.")
      } finally {
        setGrantBusy(false)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const revokeSpaceGrant = useCallback(
    async (spaceId: string, recipientUserId: string) => {
      setGrantBusy(true)
      try {
        const res = await revokeNebulaGrant({ spaceId, recipientUserId }, reqOpts())
        await refreshControls()
        onNotice?.(
          res.invalidatedContextCount
            ? `Access revoked and ${res.invalidatedContextCount} derived note(s) cleaned up.`
            : "Assistant access revoked for this Space.",
        )
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not revoke assistant access.")
      } finally {
        setGrantBusy(false)
      }
    },
    [onError, onNotice, refreshControls, reqOpts],
  )

  const addRoutine = useCallback(
    async (input: {
      name: string
      purpose: string
      scheduleExpr: string
      spaceId?: string | null
      notificationChannel?: string
      enableImmediately?: boolean
    }) => {
      setRoutineBusyId("__new__")
      try {
        const res = await createNebulaRoutine(
          {
            name: input.name,
            purpose: input.purpose,
            scheduleExpr: input.scheduleExpr,
            spaceId: input.spaceId ?? null,
            notificationChannel: input.notificationChannel ?? "in_app",
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          },
          reqOpts(),
        )
        let finalRoutine = res.routine
        if (input.enableImmediately !== false) {
          const enabledRes = await setNebulaRoutineEnabled(res.routine.id, { enabled: true }, reqOpts())
          finalRoutine = enabledRes.routine
        }
        setRoutines((prev) => [finalRoutine, ...prev])
        onNotice?.(`Routine "${finalRoutine.name}" ${finalRoutine.enabled ? "enabled" : "saved"}.`)
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not create routine.")
      } finally {
        setRoutineBusyId(null)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const toggleRoutine = useCallback(
    async (routineId: string, enabledNext: boolean) => {
      setRoutineBusyId(routineId)
      try {
        const res = await setNebulaRoutineEnabled(routineId, { enabled: enabledNext }, reqOpts())
        setRoutines((prev) => prev.map((r) => (r.id === routineId ? res.routine : r)))
        onNotice?.(enabledNext ? "Routine resumed." : "Routine paused.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not update routine.")
      } finally {
        setRoutineBusyId(null)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const runRoutineNow = useCallback(
    async (routineId: string) => {
      setRoutineBusyId(routineId)
      try {
        const res = await runNebulaRoutineNow(routineId, new Date().toISOString(), reqOpts())
        await refreshControls()
        onNotice?.(res.deduplicated ? "Routine already ran for this slot." : "Routine summary completed.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not run routine.")
      } finally {
        setRoutineBusyId(null)
      }
    },
    [onError, onNotice, refreshControls, reqOpts],
  )

  const closeCurrentSpace = useCallback(
    async (spaceId: string) => {
      setSpaceLifecycleBusy(true)
      try {
        await closeSpacePreserveData(spaceId, reqOpts())
        await onSpaceChangedRef.current?.(null)
        onNotice?.("Space closed. All records and personal memories were kept safely.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not close Space.")
      } finally {
        setSpaceLifecycleBusy(false)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const reopenSpace = useCallback(
    async (spaceId: string) => {
      setSpaceLifecycleBusy(true)
      try {
        await reopenClosedSpace(spaceId, reqOpts())
        await onSpaceChangedRef.current?.(spaceId)
        onNotice?.("Space reopened.")
      } catch (err) {
        onError?.(err instanceof Error ? err.message : "Could not reopen Space.")
      } finally {
        setSpaceLifecycleBusy(false)
      }
    },
    [onError, onNotice, reqOpts],
  )

  const pendingConfirmations = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.status === "awaiting_confirmation" &&
          Boolean(r.result?.confirmationId || r.result?.confirmation?.id),
      ),
    [requests],
  )

  const latestPreviewCheckpoint = useMemo(() => {
    const rev = [...activeEvents].reverse().find((ev) => ev.eventType === "preview.checkpoint")
    return rev?.payload ?? null
  }, [activeEvents])

  return {
    requests,
    activeRequest,
    activeEvents,
    latestPreviewCheckpoint,
    pendingConfirmations,
    submitting,
    confirmationBusyId,
    contextItems,
    routines,
    connectorContract,
    controlsLoading,
    routineBusyId,
    contextBusyId,
    grantBusy,
    spaceLifecycleBusy,
    refreshControls,
    submitPrompt,
    cancelActive,
    approveConfirmation,
    rejectConfirmation,
    addMemory,
    forgetMemory,
    updateSpaceGrant,
    revokeSpaceGrant,
    addRoutine,
    toggleRoutine,
    runRoutineNow,
    closeCurrentSpace,
    reopenSpace,
    dismissActiveRequest: () => setActiveRequest(null),
  }
}
