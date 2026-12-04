import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react"
import type { SpaceCardDefinition as CardSpec, SpaceDocumentV3 } from "@space-mango/spec"
import {
  createNebulaThread,
  decideNebulaAction,
  getNebulaMessages,
  listNebulaThreads,
  sendNebulaTurn,
  stopNebulaTurn,
  type RequestOptions,
} from "../api"
import {
  makeLocalId,
  mergeEmittedBlocks,
} from "./desk-helpers"
import { createNebulaStreamCallbacks } from "./chat-stream-helpers"
import type {
  BackgroundJobInfo,
  CanvasCommand,
  CanvasContextPayload,
  DeskLayoutMode,
  NebulaDecisionInput,
  NebulaMessage,
  NebulaThread,
  PollData,
  SpaceDetailResponse,
  SpaceSummary,
} from "./ui-types"

function findMostRecentSpaceThread(
  threadList: NebulaThread[],
  activeSpaceId: string,
  scope: NebulaThreadScope,
): NebulaThread | undefined {
  let best: NebulaThread | undefined
  let bestTs = -Infinity
  for (const thread of threadList) {
    if (thread.spaceId !== activeSpaceId || thread.scope !== scope) continue
    const parsed = Date.parse(thread.updatedAt)
    const ts = Number.isNaN(parsed) ? 0 : parsed
    if (!best || ts > bestTs) {
      best = thread
      bestTs = ts
    }
  }
  return best
}

export type NebulaThreadScope = "personal" | "space_session"

export type ChatRuntimeEvent =
  | { type: "status"; caption: string }
  | { type: "message_updated"; messageId: string }
  | { type: "error"; message: string }
  | { type: "stopped" }

export interface ChatRuntime {
  threads: NebulaThread[]
  activeThreadId: string
  threadScope: NebulaThreadScope
  messages: NebulaMessage[]
  draft: string
  busy: boolean
  caption: string
  replyingTo: NebulaMessage | null
  pendingDecisionIds: Record<string, boolean>
  send: (
    promptOverride?: string,
    retryOpts?: { clientId?: string; retryAssistantMsgId?: string },
  ) => Promise<void>
  stop: () => Promise<void>
  retry: (assistantMsg: NebulaMessage) => Promise<void>
  decide: (msg: NebulaMessage, decision: NebulaDecisionInput) => Promise<void>
  subscribe: (listener: (event: ChatRuntimeEvent) => void) => () => void
  setDraft: (value: string) => void
  setReplyingTo: (msg: NebulaMessage | null) => void
  setMessages: (updater: SetStateAction<NebulaMessage[]>) => void
  selectThread: (threadId: string) => Promise<void>
  setThreadScope: (scope: NebulaThreadScope) => Promise<void>
  refreshActiveThread: () => Promise<void>
  handleChatTurnUpdated: (payload: Record<string, unknown>) => Promise<void>
  newThread: (scopeOverride?: NebulaThreadScope) => Promise<void>
}

export type UseChatRuntimeOptions = {
  showNebula: boolean
  actorId?: string
  spaceDetail: SpaceDetailResponse | null
  openCards: CardSpec[]
  activeContextCard: CardSpec | null
  reqOpts: (signal?: AbortSignal) => RequestOptions
  hydratePollsForSpace: (spaceId: string) => Promise<void>
  onSpaceDetailUpdated: (updater: SetStateAction<SpaceDetailResponse | null>) => void
  onSpacesUpdated: (updater: SetStateAction<SpaceSummary[]>) => void
  onActiveSpaceIdChange: (spaceId: string) => void
  onPollsMerged: (polls: PollData[]) => void
  onJobsDispatched: (jobs: BackgroundJobInfo[], delayMs: number) => void
  onDocumentDraft: (draftDoc: SpaceDocumentV3) => void
  onBroadcastDataChange: (reason: string) => void
  onBannerError: (message: string) => void
  onFocusInput?: () => void
  layoutMode?: DeskLayoutMode
  canvasContext?: CanvasContextPayload | null
  onCanvasCommands?: (commands: CanvasCommand[]) => void
}

export function useChatRuntime(options: UseChatRuntimeOptions): ChatRuntime {
  const {
    showNebula,
    actorId,
    spaceDetail,
    openCards,
    activeContextCard,
    reqOpts,
    hydratePollsForSpace,
    onSpaceDetailUpdated,
    onSpacesUpdated,
    onActiveSpaceIdChange,
    onPollsMerged,
    onJobsDispatched,
    onDocumentDraft,
    onBroadcastDataChange,
    onBannerError,
    onFocusInput,
    layoutMode,
    canvasContext,
    onCanvasCommands,
  } = options

  const [threads, setThreads] = useState<NebulaThread[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string>("")
  const [threadScope, setThreadScopeState] = useState<NebulaThreadScope>("personal")
  const [messages, setMessages] = useState<NebulaMessage[]>([])
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [caption, setCaption] = useState(
    "Ask Nebula to shape cards, add trackers, or summarize.",
  )
  const [replyingTo, setReplyingTo] = useState<NebulaMessage | null>(null)
  const [pendingDecisionIds, setPendingDecisionIds] = useState<Record<string, boolean>>({})

  const abortRef = useRef<AbortController | null>(null)
  const activeTurnRef = useRef<{
    turnId: string
    threadId: string
    assistantMsgId: string
  } | null>(null)
  const listenersRef = useRef<Set<(event: ChatRuntimeEvent) => void>>(new Set())

  const emit = useCallback((event: ChatRuntimeEvent) => {
    for (const listener of listenersRef.current) {
      try {
        listener(event)
      } catch {
        // Ignore subscriber failures
      }
    }
  }, [])

  const subscribe = useCallback((listener: (event: ChatRuntimeEvent) => void) => {
    listenersRef.current.add(listener)
    return () => {
      listenersRef.current.delete(listener)
    }
  }, [])

  const hydratePollsFromMessages = useCallback(
    (msgs: NebulaMessage[]) => {
      const spaceIds = new Set<string>()
      for (const m of msgs) {
        for (const blk of m.blocks ?? []) {
          if (blk.type === "poll_card" && blk.spaceId) {
            spaceIds.add(blk.spaceId)
          }
        }
      }
      for (const sid of spaceIds) {
        void hydratePollsForSpace(sid)
      }
    },
    [hydratePollsForSpace],
  )

  const prevSpaceIdRef = useRef<string | null>(spaceDetail?.space.id ?? null)
  const threadsRef = useRef<NebulaThread[]>(threads)
  const activeSpaceIdRef = useRef<string | null>(spaceDetail?.space.id ?? null)
  const threadScopeRef = useRef<NebulaThreadScope>(threadScope)
  const lastTurnCreatedSpaceIdRef = useRef<string | null>(null)
  const reqOptsRef = useRef(reqOpts)
  const hydratePollsFromMessagesRef = useRef(hydratePollsFromMessages)
  const onBannerErrorRef = useRef(onBannerError)

  useEffect(() => {
    threadsRef.current = threads
  }, [threads])

  useEffect(() => {
    activeSpaceIdRef.current = spaceDetail?.space.id ?? null
  }, [spaceDetail?.space.id])

  useEffect(() => {
    threadScopeRef.current = threadScope
  }, [threadScope])

  useEffect(() => {
    reqOptsRef.current = reqOpts
    hydratePollsFromMessagesRef.current = hydratePollsFromMessages
    onBannerErrorRef.current = onBannerError
  }, [reqOpts, hydratePollsFromMessages, onBannerError])

  useEffect(() => {
    if (!showNebula) return
    let cancelled = false
    void listNebulaThreads(reqOptsRef.current())
      .then(async (threadList) => {
        if (cancelled) return
        setThreads(threadList)
        const currentSpaceId = activeSpaceIdRef.current
        const currentScope = threadScopeRef.current
        const chosen = currentSpaceId
          ? findMostRecentSpaceThread(threadList, currentSpaceId, currentScope)
          : threadList[0]
        if (chosen) {
          setActiveThreadId(chosen.id)
          const msgs = await getNebulaMessages(chosen.id, reqOptsRef.current())
          if (!cancelled) {
            setMessages(msgs)
            hydratePollsFromMessagesRef.current(msgs)
          }
        } else if (currentSpaceId) {
          setActiveThreadId("")
          setMessages([])
        }
      })
      .catch(() => {
        // Thread list loads lazily when Chat opens if unavailable
      })
    return () => {
      cancelled = true
    }
  }, [showNebula, actorId])

  useEffect(() => {
    if (!spaceDetail?.space.id && threadScope === "space_session") {
      setThreadScopeState("personal")
    }
  }, [spaceDetail?.space.id, threadScope])

  useEffect(() => {
    const nextSpaceId = spaceDetail?.space.id ?? null
    if (prevSpaceIdRef.current === nextSpaceId) return
    if (busy) return
    prevSpaceIdRef.current = nextSpaceId

    if (nextSpaceId && lastTurnCreatedSpaceIdRef.current === nextSpaceId) {
      lastTurnCreatedSpaceIdRef.current = null
      return
    }
    lastTurnCreatedSpaceIdRef.current = null
    setReplyingTo(null)

    if (!showNebula || !nextSpaceId) {
      setActiveThreadId("")
      setMessages([])
      return
    }

    const matching = findMostRecentSpaceThread(threadsRef.current, nextSpaceId, threadScope)
    if (!matching) {
      setActiveThreadId("")
      setMessages([])
      return
    }

    let cancelled = false
    setActiveThreadId(matching.id)
    setMessages([])
    void getNebulaMessages(matching.id, reqOptsRef.current())
      .then((msgs) => {
        if (!cancelled) {
          setMessages(msgs)
          hydratePollsFromMessagesRef.current(msgs)
        }
      })
      .catch((error) => {
        if (!cancelled) {
          onBannerErrorRef.current(
            error instanceof Error ? error.message : "Could not load Chat messages.",
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [spaceDetail?.space.id, busy, showNebula, threadScope])

  const ensureThread = useCallback(async (): Promise<string> => {
    const activeSpaceId = spaceDetail?.space.id ?? null
    const effectiveScope: NebulaThreadScope =
      threadScope === "space_session" && activeSpaceId ? "space_session" : "personal"
    if (activeThreadId) {
      const currentThread = threads.find((t) => t.id === activeThreadId)
      if (!currentThread || currentThread.scope === effectiveScope) {
        return activeThreadId
      }
    }
    const res = await createNebulaThread(
      {
        scope: effectiveScope,
        spaceId: activeSpaceId,
        title:
          effectiveScope === "space_session"
            ? `${spaceDetail?.space.name ?? "Space"} — Shared`
            : spaceDetail?.space.name ?? "New Chat",
      },
      reqOpts(),
    )
    setThreads((prev) => [res.thread, ...prev])
    setActiveThreadId(res.thread.id)
    return res.thread.id
  }, [activeThreadId, threads, threadScope, spaceDetail?.space.id, spaceDetail?.space.name, reqOpts])

  const selectThread = useCallback(
    async (threadId: string) => {
      setActiveThreadId(threadId)
      const matched = threads.find((t) => t.id === threadId)
      if (matched) {
        setThreadScopeState(matched.scope === "space_session" ? "space_session" : "personal")
      }
      try {
        const msgs = await getNebulaMessages(threadId, reqOpts())
        setMessages(msgs)
        hydratePollsFromMessages(msgs)
      } catch (error) {
        onBannerError(error instanceof Error ? error.message : "Could not load Chat messages.")
      }
    },
    [threads, reqOpts, hydratePollsFromMessages, onBannerError],
  )

  const setThreadScope = useCallback(
    async (nextScope: NebulaThreadScope) => {
      const activeSpaceId = spaceDetail?.space.id ?? null
      if (nextScope === "space_session" && !activeSpaceId) {
        setThreadScopeState("personal")
        return
      }
      setThreadScopeState(nextScope)
      try {
        const latestThreads = await listNebulaThreads(reqOpts())
        setThreads(latestThreads)
        const matching =
          nextScope === "space_session"
            ? latestThreads.find((t) => t.scope === "space_session" && t.spaceId === activeSpaceId)
            : latestThreads.find(
                (t) =>
                  t.scope === "personal" &&
                  (!activeSpaceId || t.spaceId === activeSpaceId),
              ) ?? latestThreads.find((t) => t.scope === "personal")

        if (matching) {
          setActiveThreadId(matching.id)
          const msgs = await getNebulaMessages(matching.id, reqOpts())
          setMessages(msgs)
          hydratePollsFromMessages(msgs)
          return
        }

        if (nextScope === "space_session" && activeSpaceId) {
          const created = await createNebulaThread(
            {
              scope: "space_session",
              spaceId: activeSpaceId,
              title: spaceDetail?.space.name ? `${spaceDetail.space.name} — Shared` : "Shared Space Chat",
            },
            reqOpts(),
          )
          setThreads((prev) => [created.thread, ...prev])
          setActiveThreadId(created.thread.id)
          setMessages([])
          return
        }

        setActiveThreadId("")
        setMessages([])
      } catch (error) {
        onBannerError(error instanceof Error ? error.message : "Could not switch Chat scope.")
      }
    },
    [spaceDetail?.space.id, spaceDetail?.space.name, reqOpts, hydratePollsFromMessages, onBannerError],
  )

  const refreshActiveThread = useCallback(async () => {
    if (!activeThreadId) return
    try {
      const msgs = await getNebulaMessages(activeThreadId, reqOpts())
      setMessages(msgs)
      hydratePollsFromMessages(msgs)
    } catch {
      // Ignore transient refresh failures
    }
  }, [activeThreadId, reqOpts, hydratePollsFromMessages])

  const handleChatTurnUpdated = useCallback(
    async (rawPayload: Record<string, unknown>) => {
      const nested = rawPayload.payloadJson
      const payload =
        nested && typeof nested === "object" ? (nested as Record<string, unknown>) : rawPayload
      const activeSpaceId = spaceDetail?.space.id ?? null
      const eventSpaceId = typeof payload.spaceId === "string" ? payload.spaceId : null
      if (activeSpaceId && eventSpaceId && eventSpaceId !== activeSpaceId) {
        return
      }
      const eventThreadId = typeof payload.threadId === "string" ? payload.threadId : null
      const eventAuthorId = typeof payload.authorUserId === "string" ? payload.authorUserId : null
      if (busy && eventAuthorId && actorId && eventAuthorId === actorId) {
        return
      }

      const activeThread = threads.find((t) => t.id === activeThreadId)
      const isViewingSpaceSession =
        threadScope === "space_session" || activeThread?.scope === "space_session"
      if (!isViewingSpaceSession) return

      const targetThreadId = eventThreadId || activeThreadId
      if (!targetThreadId) return

      try {
        if (!activeThreadId || targetThreadId !== activeThreadId) {
          const latestThreads = await listNebulaThreads(reqOpts())
          setThreads(latestThreads)
          const matched = latestThreads.find(
            (t) =>
              t.id === targetThreadId &&
              t.scope === "space_session" &&
              (!activeSpaceId || t.spaceId === activeSpaceId),
          )
          if (!matched) return
          setActiveThreadId(matched.id)
        }
        const msgs = await getNebulaMessages(targetThreadId, reqOpts())
        setMessages(msgs)
        hydratePollsFromMessages(msgs)
        emit({
          type: "message_updated",
          messageId: typeof payload.messageId === "string" ? payload.messageId : "",
        })
      } catch {
        // Ignore transient SSE refresh errors
      }
    },
    [
      spaceDetail?.space.id,
      busy,
      actorId,
      threads,
      activeThreadId,
      threadScope,
      reqOpts,
      hydratePollsFromMessages,
      emit,
    ],
  )

  useEffect(() => {
    if (!showNebula || typeof window === "undefined") return
    const onWindowChatTurnUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ spaceId?: string; frame?: { data?: Record<string, unknown> } }>
      const frameData = custom.detail?.frame?.data
      if (frameData && typeof frameData === "object") {
        void handleChatTurnUpdated(frameData)
      }
    }
    window.addEventListener("space-mango:chat-turn-updated", onWindowChatTurnUpdated)
    return () => {
      window.removeEventListener("space-mango:chat-turn-updated", onWindowChatTurnUpdated)
    }
  }, [showNebula, handleChatTurnUpdated])

  const newThread = useCallback(
    async (scopeOverride?: NebulaThreadScope) => {
      const activeSpaceId = spaceDetail?.space.id ?? null
      const requestedScope = scopeOverride ?? threadScope
      const effectiveScope: NebulaThreadScope =
        requestedScope === "space_session" && activeSpaceId ? "space_session" : "personal"
      try {
        const res = await createNebulaThread(
          {
            scope: effectiveScope,
            spaceId: activeSpaceId,
            title:
              effectiveScope === "space_session"
                ? `${spaceDetail?.space.name ?? "Space"} — Shared`
                : "New Chat",
          },
          reqOpts(),
        )
        setThreadScopeState(effectiveScope)
        setThreads((prev) => [res.thread, ...prev])
        setActiveThreadId(res.thread.id)
        setMessages([])
        onFocusInput?.()
      } catch (error) {
        onBannerError(error instanceof Error ? error.message : "Could not start a new Chat.")
      }
    },
    [spaceDetail, threadScope, reqOpts, onFocusInput, onBannerError],
  )

  const decide = useCallback(
    async (msg: NebulaMessage, decision: NebulaDecisionInput) => {
      const busyKey = `decision:${decision.toolUseId}`
      if (pendingDecisionIds[busyKey]) return
      setPendingDecisionIds((prev) => ({ ...prev, [busyKey]: true }))
      onBannerError("")
      try {
        const threadId = msg.threadId || activeThreadId
        if (!threadId) throw new Error("Chat session not ready.")
        const res = await decideNebulaAction(
          {
            threadId,
            messageId: msg.id,
            toolUseId: decision.toolUseId,
            confirmationToken: decision.confirmationToken,
            outcome: decision.outcome,
            choiceId: decision.choiceId,
          },
          reqOpts(),
        )

        const mergedBlocks = mergeEmittedBlocks(res.message.blocks, res.emittedBlocks)
        const nextMsg: NebulaMessage = {
          ...res.message,
          ...(mergedBlocks ? { blocks: mergedBlocks } : {}),
        }
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? nextMsg : m)))
        emit({ type: "message_updated", messageId: msg.id })

        if (res.poll) {
          onPollsMerged([res.poll])
        }
        if (res.dispatchedJobs && res.dispatchedJobs.length > 0) {
          onJobsDispatched(res.dispatchedJobs, 900)
        }
        if (res.updatedSpace) {
          if (res.updatedSpace.space.id !== (spaceDetail?.space.id ?? null)) {
            lastTurnCreatedSpaceIdRef.current = res.updatedSpace.space.id
          }
          onSpacesUpdated((prev) => [
            res.updatedSpace!.space,
            ...prev.filter((s) => s.id !== res.updatedSpace!.space.id),
          ])
          onSpaceDetailUpdated(res.updatedSpace)
          onActiveSpaceIdChange(res.updatedSpace.space.id)
          onBroadcastDataChange("nebula:decision")
        }
        if (Array.isArray(res.canvasCommands) && res.canvasCommands.length > 0) {
          onCanvasCommands?.(res.canvasCommands)
        }

        const execMessage =
          res.executedResult && typeof res.executedResult.message === "string"
            ? res.executedResult.message
            : null
        if (execMessage) {
          const nextCaption = execMessage.slice(0, 110)
          setCaption(nextCaption)
          emit({ type: "status", caption: nextCaption })
        }
      } catch (error) {
        const errText =
          error instanceof Error ? error.message : "Could not complete that action right now."
        onBannerError(errText)
        emit({ type: "error", message: errText })
      } finally {
        setPendingDecisionIds((prev) => {
          const next = { ...prev }
          delete next[busyKey]
          return next
        })
      }
    },
    [
      pendingDecisionIds,
      activeThreadId,
      spaceDetail?.space.id,
      reqOpts,
      emit,
      onPollsMerged,
      onJobsDispatched,
      onSpacesUpdated,
      onSpaceDetailUpdated,
      onActiveSpaceIdChange,
      onBroadcastDataChange,
      onCanvasCommands,
      onBannerError,
    ],
  )

  const stop = useCallback(async () => {
    const active = activeTurnRef.current
    abortRef.current?.abort()
    if (active) {
      setMessages((prev) =>
        prev.map((m) => (m.id === active.assistantMsgId ? { ...m, status: "cancelled" } : m)),
      )
      setCaption("Stopped.")
      emit({ type: "stopped" })
      try {
        await stopNebulaTurn(active.turnId, { threadId: active.threadId }, reqOpts())
      } catch {
        // Turn may already have completed on server
      }
    }
  }, [reqOpts, emit])

  const send = useCallback(
    async (
      overridePrompt?: string,
      retryOpts?: { clientId?: string; retryAssistantMsgId?: string },
    ) => {
      const prompt = (overridePrompt ?? draft).trim()
      if (!prompt || busy) return

      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      if (!overridePrompt) setDraft("")
      setBusy(true)
      setCaption("Nebula is thinking…")
      emit({ type: "status", caption: "Nebula is thinking…" })
      onBannerError("")

      const clientId = retryOpts?.clientId || makeLocalId("clt")
      const turnId = makeLocalId("trn")
      const streamTextBlockId = makeLocalId("blk_txt")
      const userMsgId = makeLocalId("msg_local_u")
      let currentAssistantId = retryOpts?.retryAssistantMsgId || makeLocalId("msg_local_a")
      const openIds = openCards.map((c) => c.id)

      try {
        const threadId = await ensureThread()
        activeTurnRef.current = {
          turnId,
          threadId,
          assistantMsgId: currentAssistantId,
        }

        if (retryOpts?.retryAssistantMsgId) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === currentAssistantId
                ? { ...m, content: "", blocks: [], status: "streaming", turnId, clientId }
                : m,
            ),
          )
        } else {
          const userMsg: NebulaMessage = {
            id: userMsgId,
            threadId,
            sequence: messages.length + 1,
            role: "user",
            authorUserId: actorId ?? null,
            parentMessageId: replyingTo?.id ?? null,
            activeSpaceId: spaceDetail?.space.id ?? null,
            openCardIds: openIds,
            content: prompt,
            createdAt: new Date().toISOString(),
            turnId,
            clientId: `${clientId}:user`,
            status: "completed",
          }
          const placeholderAssistant: NebulaMessage = {
            id: currentAssistantId,
            threadId,
            sequence: messages.length + 2,
            role: "assistant",
            parentMessageId: replyingTo?.id ?? null,
            activeSpaceId: spaceDetail?.space.id ?? null,
            openCardIds: openIds,
            content: "",
            blocks: [],
            createdAt: new Date().toISOString(),
            turnId,
            clientId,
            status: "streaming",
          }
          setMessages((prev) => [...prev, userMsg, placeholderAssistant])
        }

        const replyTargetId = replyingTo?.id ?? null
        setReplyingTo(null)

        const result = await sendNebulaTurn(
          {
            threadId,
            message: prompt,
            parentMessageId: replyTargetId,
            activeSpaceId: spaceDetail?.space.id ?? null,
            openCardIds: openIds,
            activeCardId: activeContextCard?.id ?? null,
            activeViewId: activeContextCard
              ? spaceDetail?.desk.activeViewMap[activeContextCard.id] ??
                activeContextCard.defaultViewId
              : null,
            layoutMode,
            canvasContext,
            clientId,
            turnId,
            streamVersion: "v4",
          },
          createNebulaStreamCallbacks({
            getAssistantId: () => currentAssistantId,
            setAssistantId: (id) => {
              currentAssistantId = id
            },
            streamTextBlockId,
            setMessages,
            setActiveTurnAssistantId: (id) => {
              if (activeTurnRef.current) activeTurnRef.current.assistantMsgId = id
            },
            setActiveTurnId: (id) => {
              if (activeTurnRef.current) activeTurnRef.current.turnId = id
            },
            setCaption,
            onStatus: (statusText) => emit({ type: "status", caption: statusText }),
            hydratePollsForSpace,
            hydratePollsFromMessages,
            onDocumentDraft,
            reqOpts: () => reqOpts(),
          }),
          reqOpts(controller.signal),
        )

        const resolvedMsgId =
          result.messageId || result.assistantMessage?.id || currentAssistantId
        const finalStatus =
          (result.status as NebulaMessage["status"]) ||
          result.assistantMessage?.status ||
          "completed"

        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === userMsgId && result.message?.id) {
              return { ...m, id: result.message.id }
            }
            if (m.id === currentAssistantId || m.id === resolvedMsgId) {
              const finalBlocks = result.blocks ?? result.assistantMessage?.blocks ?? m.blocks
              return {
                ...m,
                id: resolvedMsgId,
                turnId: result.turnId ?? m.turnId,
                content:
                  result.reply || m.content || (finalStatus === "cancelled" ? "" : "Done."),
                blocks: finalBlocks,
                status: finalStatus,
              }
            }
            return m
          }),
        )
        emit({ type: "message_updated", messageId: resolvedMsgId })

        if (result.poll) {
          onPollsMerged([result.poll])
        }

        const firstSentence = (result.reply || "Ready.").split(/(?<=[.!?])\s+/)[0]
        setCaption(firstSentence.slice(0, 110))

        if (result.dispatchedJobs && result.dispatchedJobs.length > 0) {
          onJobsDispatched(result.dispatchedJobs, 1200)
        }

        if (Array.isArray(result.canvasCommands) && result.canvasCommands.length > 0) {
          onCanvasCommands?.(result.canvasCommands)
        }

        if (result.createdSpace) {
          lastTurnCreatedSpaceIdRef.current = result.createdSpace.space.id
          onSpaceDetailUpdated(result.createdSpace)
          onActiveSpaceIdChange(result.createdSpace.space.id)
          onSpacesUpdated((prev) => [
            result.createdSpace!.space,
            ...prev.filter((s) => s.id !== result.createdSpace!.space.id),
          ])
          onBroadcastDataChange("nebula:space")
        } else if (result.updatedSpace) {
          onSpaceDetailUpdated(result.updatedSpace)
          onBroadcastDataChange("nebula:update")
        } else if (result.draftDocument) {
          onDocumentDraft(result.draftDocument)
          onBroadcastDataChange("nebula:draft")
        }
      } catch (error) {
        if (controller.signal.aborted) {
          setCaption("Stopped.")
          emit({ type: "stopped" })
          setMessages((prev) =>
            prev.map((m) => (m.id === currentAssistantId ? { ...m, status: "cancelled" } : m)),
          )
        } else {
          const msg =
            error instanceof Error ? error.message : "Nebula could not reply right now."
          onBannerError(msg)
          setCaption("Nebula had trouble completing that.")
          emit({ type: "error", message: msg })
          setMessages((prev) =>
            prev.map((m) =>
              m.id === currentAssistantId
                ? { ...m, content: m.content || msg, status: "failed" }
                : m,
            ),
          )
        }
      } finally {
        activeTurnRef.current = null
        setBusy(false)
      }
    },
    [
      draft,
      busy,
      emit,
      onBannerError,
      openCards,
      ensureThread,
      messages.length,
      actorId,
      replyingTo,
      spaceDetail,
      activeContextCard,
      reqOpts,
      hydratePollsForSpace,
      hydratePollsFromMessages,
      onDocumentDraft,
      onPollsMerged,
      onJobsDispatched,
      onSpaceDetailUpdated,
      onActiveSpaceIdChange,
      onSpacesUpdated,
      onBroadcastDataChange,
      layoutMode,
      canvasContext,
      onCanvasCommands,
    ],
  )

  const retry = useCallback(
    async (assistantMsg: NebulaMessage) => {
      if (busy) return
      const idx = messages.findIndex((m) => m.id === assistantMsg.id)
      let promptText = ""
      for (let i = idx - 1; i >= 0; i--) {
        if (messages[i]?.role === "user" && messages[i].content.trim()) {
          promptText = messages[i].content.trim()
          break
        }
      }
      if (!promptText) {
        onBannerError("Could not find the message to retry.")
        return
      }
      await send(promptText, {
        clientId: assistantMsg.clientId || undefined,
        retryAssistantMsgId: assistantMsg.id,
      })
    },
    [busy, messages, onBannerError, send],
  )

  return {
    threads,
    activeThreadId,
    threadScope,
    messages,
    draft,
    busy,
    caption,
    replyingTo,
    pendingDecisionIds,
    send,
    stop,
    retry,
    decide,
    subscribe,
    setDraft,
    setReplyingTo,
    setMessages,
    selectThread,
    setThreadScope,
    refreshActiveThread,
    handleChatTurnUpdated,
    newThread,
  }
}
