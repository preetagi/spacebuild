import { useCallback, useEffect, useRef } from "react"
import {
  subscribeToSpaceChannel,
  type PresenceMember,
  type SpaceRealtimeSubscription,
  type ViewportState,
} from "../realtime"

type ActiveChannelEntry = {
  spaceId: string
  refCount: number
  sub: SpaceRealtimeSubscription | null
}

/**
 * Module-level registry enforcing strictly 1 multiplexed Cloud Firestore Realtime
 * channel per open Space (never per Card or embedded block).
 */
const activeSpaceChannels = new Map<string, ActiveChannelEntry>()

export function getActiveSpaceChannelCount(): number {
  return activeSpaceChannels.size
}

export function getActiveSpaceChannelIds(): string[] {
  return Array.from(activeSpaceChannels.keys())
}

export type UseRealtimeSpaceOptions = {
  spaceId: string | undefined
  selfPresence: PresenceMember | null
  shareToken?: string
  onDataChanged: (reason: string) => void
  onPresenceSync: (online: PresenceMember[]) => void
  onViewTogetherMove: (viewport: ViewportState) => void
}

export function useRealtimeSpace({
  spaceId,
  selfPresence,
  onDataChanged,
  onPresenceSync,
  onViewTogetherMove,
}: UseRealtimeSpaceOptions) {
  const subRef = useRef<SpaceRealtimeSubscription | null>(null)
  const handlersRef = useRef({
    onDataChanged,
    onPresenceSync,
    onViewTogetherMove,
  })

  useEffect(() => {
    handlersRef.current = {
      onDataChanged,
      onPresenceSync,
      onViewTogetherMove,
    }
  }, [onDataChanged, onPresenceSync, onViewTogetherMove])

  const userId = selfPresence?.userId ?? ""
  const userName = selfPresence?.name ?? "Space Member"
  const userInitials = selfPresence?.avatarInitials ?? "SM"

  useEffect(() => {
    if (!spaceId || !userId) return
    let cancelled = false

    const existing = activeSpaceChannels.get(spaceId)
    if (existing) {
      existing.refCount += 1
      subRef.current = existing.sub
      return () => {
        cancelled = true
        const current = activeSpaceChannels.get(spaceId)
        if (!current) return
        current.refCount -= 1
        if (current.refCount <= 0) {
          current.sub?.unsubscribe()
          activeSpaceChannels.delete(spaceId)
        }
        subRef.current = null
      }
    }

    const entry: ActiveChannelEntry = {
      spaceId,
      refCount: 1,
      sub: null,
    }
    activeSpaceChannels.set(spaceId, entry)

    void subscribeToSpaceChannel(
      spaceId,
      { userId, name: userName, avatarInitials: userInitials },
      {
        onDataChanged: (reason) => handlersRef.current.onDataChanged(reason),
        onPresenceSync: (online) => handlersRef.current.onPresenceSync(online),
        onViewTogetherMove: (viewport) => handlersRef.current.onViewTogetherMove(viewport),
      },
    ).then((sub) => {
      if (cancelled) {
        sub.unsubscribe()
        if (activeSpaceChannels.get(spaceId) === entry) {
          activeSpaceChannels.delete(spaceId)
        }
        return
      }
      entry.sub = sub
      subRef.current = sub
    })

    return () => {
      cancelled = true
      const current = activeSpaceChannels.get(spaceId)
      if (current) {
        current.refCount -= 1
        if (current.refCount <= 0) {
          current.sub?.unsubscribe()
          activeSpaceChannels.delete(spaceId)
        }
      }
      subRef.current = null
    }
  }, [spaceId, userId, userName, userInitials])

  const broadcastDataChange = useCallback((reason: string) => {
    subRef.current?.broadcastDataChange(reason)
  }, [])

  const broadcastViewport = useCallback((viewport: Omit<ViewportState, "userId">) => {
    subRef.current?.broadcastViewport(viewport)
  }, [])

  return { broadcastDataChange, broadcastViewport }
}
