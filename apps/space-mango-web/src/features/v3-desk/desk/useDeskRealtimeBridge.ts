import { useEffect, useMemo, useRef, type Dispatch, type MutableRefObject } from "react"
import type { SpaceRole } from "@space-mango/spec"
import { getSpace, resolveShareLink, type RequestOptions } from "../api"
import type { PresenceMember, ViewportState } from "../realtime"
import type { DeskAction, DeskUIState } from "./useDeskState"
import { useRealtimeSpace } from "./useRealtimeSpace"
import type { SpaceDetailResponse } from "./ui-types"

const PUBLIC_SHARE_POLL_INTERVAL_MS = 12_000

export type UseDeskRealtimeBridgeOptions = {
  spaceDetail: SpaceDetailResponse | null
  actorId?: string
  currentRole: SpaceRole
  shareToken: string
  viewTogetherRef: MutableRefObject<boolean>
  reqOpts: (signal?: AbortSignal) => RequestOptions
  dispatch: Dispatch<DeskAction>
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  emitRecordsUpdated: (entityId: string) => void
  hydratePollsForSpace: (spaceId: string) => Promise<void>
}

export function useDeskRealtimeBridge({
  spaceDetail,
  actorId,
  currentRole,
  shareToken,
  viewTogetherRef,
  reqOpts,
  dispatch,
  setField,
  emitRecordsUpdated,
  hydratePollsForSpace,
}: UseDeskRealtimeBridgeOptions) {
  const spaceDetailRef = useRef(spaceDetail)
  const hydratePollsRef = useRef(hydratePollsForSpace)
  const reqOptsRef = useRef(reqOpts)

  useEffect(() => {
    spaceDetailRef.current = spaceDetail
    hydratePollsRef.current = hydratePollsForSpace
    reqOptsRef.current = reqOpts
  }, [spaceDetail, hydratePollsForSpace, reqOpts])

  // Visibility-aware 12s poll on public /s/:token views so anonymous collaborators see live updates.
  useEffect(() => {
    if (!shareToken) return
    let active = true
    let inFlight: AbortController | null = null

    const pollShareSnapshot = () => {
      if (!active) return
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return
      inFlight?.abort()
      const controller = new AbortController()
      inFlight = controller
      void resolveShareLink(shareToken, reqOptsRef.current(controller.signal))
        .then((resolved) => {
          if (!active || controller.signal.aborted) return
          setField("spaceDetail", resolved.space)
          setField("activeShareInfo", resolved.shareLink)
          emitRecordsUpdated("")
        })
        .catch(() => {})
    }

    const timer = window.setInterval(pollShareSnapshot, PUBLIC_SHARE_POLL_INTERVAL_MS)
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        pollShareSnapshot()
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange)
    }

    return () => {
      active = false
      window.clearInterval(timer)
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange)
      }
      inFlight?.abort()
    }
  }, [shareToken, setField, emitRecordsUpdated])

  const selfPresence = useMemo<PresenceMember | null>(() => {
    const spaceId = spaceDetail?.space.id
    if (!spaceId) return null
    const members = spaceDetail?.members ?? []
    const me =
      members.find((m) => (actorId ? m.userId === actorId : m.role === currentRole)) ?? members[0]
    return {
      userId: actorId || me?.userId || `anon_${spaceId.slice(0, 6)}`,
      name: me?.name || "Space Member",
      avatarInitials: me?.avatarInitials || (me?.name || "SM").slice(0, 2).toUpperCase(),
    }
  }, [spaceDetail?.space.id, spaceDetail?.members, actorId, currentRole])

  return useRealtimeSpace({
    spaceId: spaceDetail?.space.id,
    selfPresence,
    shareToken,
    onDataChanged: (reason) => {
      const sid = spaceDetailRef.current?.space.id
      if (!sid || shareToken) return
      void getSpace(sid, reqOpts())
        .then((fresh) => {
          setField("spaceDetail", fresh)
          emitRecordsUpdated(reason.startsWith("record:") ? reason.slice(7) : "")
        })
        .catch(() => {})
      if (reason.startsWith("poll:")) void hydratePollsRef.current(sid)
    },
    onPresenceSync: (online) => setField("onlineMembers", online),
    onViewTogetherMove: (viewport: ViewportState) => {
      if (!viewTogetherRef.current || (selfPresence && viewport.userId === selfPresence.userId)) {
        return
      }
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                desk: {
                  ...prev.desk,
                  focusedCardId: viewport.focusedCardId ?? prev.desk.focusedCardId,
                  activeViewMap: viewport.activeViewMap
                    ? { ...prev.desk.activeViewMap, ...viewport.activeViewMap }
                    : prev.desk.activeViewMap,
                },
              }
            : prev,
      })
    },
  })
}
