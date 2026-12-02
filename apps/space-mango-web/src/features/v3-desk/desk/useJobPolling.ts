import { useCallback, useEffect, useRef, type Dispatch } from "react"
import { getActiveJobs, getSpace, listSpaces, type RequestOptions } from "../api"
import type { ChatRuntime } from "./useChatRuntime"
import type { DeskAction, DeskUIState } from "./useDeskState"
import type { NebulaMessageBlock } from "./ui-types"

export type UseJobPollingOptions = {
  enabled?: boolean
  shareToken: string
  activeSpaceId: string
  reqOpts: (signal?: AbortSignal) => RequestOptions
  dispatch: Dispatch<DeskAction>
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  patch: (nextPatch: Partial<DeskUIState>) => void
  chatRuntime: ChatRuntime
}

export function useJobPolling({
  enabled = true,
  shareToken,
  activeSpaceId,
  reqOpts,
  dispatch,
  setField,
  patch,
  chatRuntime,
}: UseJobPollingOptions) {
  const handledCompletedJobsRef = useRef<Set<string>>(new Set())
  const activeSpaceIdRef = useRef(activeSpaceId)
  const chatSetMessagesRef = useRef(chatRuntime.setMessages)

  useEffect(() => {
    activeSpaceIdRef.current = activeSpaceId
    chatSetMessagesRef.current = chatRuntime.setMessages
  }, [activeSpaceId, chatRuntime.setMessages])

  const pollActiveJobsNow = useCallback(async () => {
    if (!enabled || shareToken) return
    try {
      const { jobs } = await getActiveJobs(reqOpts())
      const nextJobs = jobs || []
      setField("activeJobs", nextJobs)
      if (nextJobs.length > 0) {
        const jobById = new Map(nextJobs.map((j) => [j.id, j]))
        chatSetMessagesRef.current((prev) =>
          prev.map((m) => {
            if (!m.blocks?.length) return m
            let changed = false
            const nextBlocks = m.blocks.map((blk) => {
              if (blk.type !== "build_card") return blk
              const job = jobById.get(blk.taskId)
              if (!job) return blk
              const mappedStatus =
                job.status === "completed"
                  ? "ready"
                  : job.status === "failed"
                    ? "failed"
                    : job.status === "cancelled"
                      ? "cancelled"
                      : "building"
              const nextSpaceId = job.spaceId ?? blk.spaceId
              if (blk.status !== mappedStatus || blk.spaceId !== nextSpaceId) {
                changed = true
                return { ...blk, status: mappedStatus, spaceId: nextSpaceId } as NebulaMessageBlock
              }
              return blk
            })
            return changed ? { ...m, blocks: nextBlocks } : m
          }),
        )
      }
      for (const job of nextJobs) {
        if (
          job.status === "completed" &&
          job.spaceId &&
          !handledCompletedJobsRef.current.has(job.id)
        ) {
          handledCompletedJobsRef.current.add(job.id)
          setField("spaces", await listSpaces(reqOpts()))
          const detail = await getSpace(job.spaceId, reqOpts())
          const sameSpace = job.spaceId === activeSpaceIdRef.current
          patch({
            spaceDetail: detail,
            activeSpaceId: job.spaceId,
            ...(!sameSpace ? { mobileCardIndex: 0 } : {}),
            bannerNotice: sameSpace
              ? "Your Space updates are ready to review."
              : `"${job.spaceName || detail.space.name}" is ready!`,
          })
        } else if (job.status === "failed" && !handledCompletedJobsRef.current.has(job.id)) {
          handledCompletedJobsRef.current.add(job.id)
          setField("bannerError", "Background Space build had a hiccup. Please try again.")
        }
      }
    } catch {
      // Non-fatal
    }
  }, [enabled, patch, reqOpts, setField, shareToken])

  useEffect(() => {
    if (!enabled || shareToken) return
    let cancelled = false
    void Promise.resolve().then(() => !cancelled && void pollActiveJobsNow())
    const timer = setInterval(() => void pollActiveJobsNow(), 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [enabled, pollActiveJobsNow, shareToken])

  const handleJobsDispatched = useCallback(
    (jobs: DeskUIState["activeJobs"], delayMs: number) => {
      dispatch({
        type: "UPDATE_ACTIVE_JOBS",
        updater: (prev) => {
          const ids = new Set(jobs.map((j) => j.id))
          return [...jobs, ...prev.filter((j) => !ids.has(j.id))]
        },
      })
      if (enabled && !shareToken) {
        window.setTimeout(() => void pollActiveJobsNow(), delayMs)
      }
    },
    [dispatch, enabled, pollActiveJobsNow, shareToken],
  )

  return { pollActiveJobsNow, handleJobsDispatched }
}
