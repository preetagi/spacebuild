import { useEffect, useRef, useState } from "react"
import { authenticatedFetch } from "@/auth/client"

export interface SpaceEventStreamBlock {
  spaceId: string
  blockId: string
  tenantId: string
  cardId: string | null
  type: string
  propsJson: Record<string, unknown>
  dataRefJson: Record<string, unknown> | null
  version: number
  tombstone: boolean
  provenanceJson: Record<string, unknown>
  updatedAt?: string
}

export interface SpaceSnapshotPayload {
  spaceId: string
  latestSeq: number
  blocks: SpaceEventStreamBlock[]
}

export interface SpaceEventFrame {
  event: string
  id: number | null
  eventSeq: number | null
  data: Record<string, unknown>
}

export interface UseSpaceEventStreamOptions {
  spaceId: string | null | undefined
  enabled?: boolean
  actorId?: string
  onSnapshot?: (snapshot: SpaceSnapshotPayload) => void
  onDelta?: (frame: SpaceEventFrame) => void
  onChatTurnUpdated?: (frame: SpaceEventFrame) => void
  onInterrupt?: (frame: SpaceEventFrame) => void
  onUpgradeRequired?: (frame: SpaceEventFrame) => void
  onAccessRevoked?: (payload: Record<string, unknown>) => void
}

export interface UseSpaceEventStreamResult {
  connected: boolean
  lastSeq: number | null
}

const INITIAL_RECONNECT_DELAY_MS = 500
const MAX_RECONNECT_DELAY_MS = 30_000

function parseSeqNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value)
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed)
    }
  }
  return null
}

function parseSseChunk(rawChunk: string): { event: string; id: string | null; data: string } | null {
  const lines = rawChunk.split("\n")
  let event = "message"
  let id: string | null = null
  const dataLines: string[] = []

  for (const line of lines) {
    if (!line || line.startsWith(":")) continue
    if (line.startsWith("event:")) {
      event = line.slice(6).trim()
    } else if (line.startsWith("id:")) {
      id = line.slice(3).trim()
    } else if (line.startsWith("data:")) {
      const value = line.slice(5)
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value)
    }
  }

  if (dataLines.length === 0) return null
  return { event, id, data: dataLines.join("\n") }
}

/**
 * Subscribes to live Space state snapshots and deltas over SSE (`/api/v3/spaces/:spaceId/stream`),
 * tracking `lastSeq` monotonically for gapless `?after_seq=` / `Last-Event-ID` reconnects.
 */
export function useSpaceEventStream({
  spaceId,
  enabled = true,
  actorId,
  onSnapshot,
  onDelta,
  onChatTurnUpdated,
  onInterrupt,
  onUpgradeRequired,
  onAccessRevoked,
}: UseSpaceEventStreamOptions): UseSpaceEventStreamResult {
  const [connected, setConnected] = useState(false)
  const [lastSeq, setLastSeq] = useState<number | null>(null)

  const lastSeqRef = useRef<number | null>(null)
  const onSnapshotRef = useRef(onSnapshot)
  const onDeltaRef = useRef(onDelta)
  const onChatTurnUpdatedRef = useRef(onChatTurnUpdated)
  const onInterruptRef = useRef(onInterrupt)
  const onUpgradeRequiredRef = useRef(onUpgradeRequired)
  const onAccessRevokedRef = useRef(onAccessRevoked)

  useEffect(() => {
    onSnapshotRef.current = onSnapshot
    onDeltaRef.current = onDelta
    onChatTurnUpdatedRef.current = onChatTurnUpdated
    onInterruptRef.current = onInterrupt
    onUpgradeRequiredRef.current = onUpgradeRequired
    onAccessRevokedRef.current = onAccessRevoked
  }, [onSnapshot, onDelta, onChatTurnUpdated, onInterrupt, onUpgradeRequired, onAccessRevoked])

  useEffect(() => {
    lastSeqRef.current = null
    setLastSeq(null)
    setConnected(false)

    const trimmedSpaceId = typeof spaceId === "string" ? spaceId.trim() : ""
    if (!enabled || !trimmedSpaceId) {
      return
    }

    let disposed = false
    let activeController: AbortController | null = null
    let reconnectTimer: number | null = null
    let reconnectAttempt = 0

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
    }

    const advanceSeq = (candidate: number | null) => {
      if (candidate === null) return
      if (lastSeqRef.current === null || candidate > lastSeqRef.current) {
        lastSeqRef.current = candidate
        setLastSeq(candidate)
      }
    }

    const scheduleReconnect = () => {
      if (disposed) return
      clearReconnectTimer()
      const delay = Math.min(
        MAX_RECONNECT_DELAY_MS,
        INITIAL_RECONNECT_DELAY_MS * Math.pow(2, Math.min(reconnectAttempt, 6)),
      )
      reconnectAttempt += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        if (!disposed) {
          void connect()
        }
      }, delay)
    }

    const connect = async () => {
      if (disposed) return
      activeController?.abort()
      const controller = new AbortController()
      activeController = controller

      const basePath = `/api/v3/spaces/${encodeURIComponent(trimmedSpaceId)}/stream`
      const url =
        lastSeqRef.current !== null
          ? `${basePath}?after_seq=${encodeURIComponent(String(lastSeqRef.current))}`
          : basePath

      const headers = new Headers({ accept: "text/event-stream" })
      if (actorId) {
        headers.set("x-space-mango-actor", actorId)
      }
      if (lastSeqRef.current !== null) {
        headers.set("last-event-id", String(lastSeqRef.current))
      }

      let revoked = false
      try {
        const response = await authenticatedFetch(url, {
          method: "GET",
          headers,
          signal: controller.signal,
          credentials: "same-origin",
        })

        if (disposed || controller.signal.aborted) return

        if (response.status === 401 || response.status === 403) {
          setConnected(false)
          if (response.status === 403) {
            const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
            onAccessRevokedRef.current?.({
              spaceId: trimmedSpaceId,
              status: response.status,
              ...payload,
            })
          }
          return
        }

        const contentType = response.headers.get("content-type") ?? ""
        if (!response.ok || !response.body || !contentType.includes("text/event-stream")) {
          setConnected(false)
          scheduleReconnect()
          return
        }

        reconnectAttempt = 0
        setConnected(true)

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""

        while (!disposed && !controller.signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          if (buffer.includes("\r")) {
            buffer = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
          }

          const chunks = buffer.split("\n\n")
          buffer = chunks.pop() ?? ""

          for (const chunk of chunks) {
            const rawFrame = parseSseChunk(chunk)
            if (!rawFrame) continue

            let parsedData: Record<string, unknown>
            try {
              parsedData = JSON.parse(rawFrame.data) as Record<string, unknown>
            } catch {
              continue
            }

            const idSeq = parseSeqNumber(rawFrame.id)
            const dataSeq =
              parseSeqNumber(parsedData.eventSeq) ?? parseSeqNumber(parsedData.latestSeq)
            const frameSeq = dataSeq ?? idSeq
            advanceSeq(frameSeq)

            if (rawFrame.event === "ACCESS_REVOKED") {
              revoked = true
              setConnected(false)
              onAccessRevokedRef.current?.(parsedData)
              controller.abort()
              break
            }

            if (rawFrame.event === "STATE_SNAPSHOT") {
              onSnapshotRef.current?.(parsedData as unknown as SpaceSnapshotPayload)
              continue
            }

            const frame: SpaceEventFrame = {
              event: rawFrame.event,
              id: idSeq,
              eventSeq: frameSeq,
              data: parsedData,
            }

            if (rawFrame.event === "CHAT_TURN_UPDATED") {
              onChatTurnUpdatedRef.current?.(frame)
              if (typeof window !== "undefined") {
                window.dispatchEvent(
                  new CustomEvent("space-mango:chat-turn-updated", {
                    detail: { spaceId: trimmedSpaceId, frame },
                  }),
                )
              }
              onDeltaRef.current?.(frame)
            } else if (rawFrame.event === "INTERRUPT") {
              onInterruptRef.current?.(frame)
              onDeltaRef.current?.(frame)
            } else if (rawFrame.event === "UPGRADE_REQUIRED") {
              onUpgradeRequiredRef.current?.(frame)
              onDeltaRef.current?.(frame)
            } else {
              onDeltaRef.current?.(frame)
            }
          }
        }
      } catch (err) {
        if (disposed || controller.signal.aborted) return
        if (err instanceof DOMException && err.name === "AbortError") return
      }

      if (!disposed && !revoked && !controller.signal.aborted) {
        setConnected(false)
        scheduleReconnect()
      }
    }

    void connect()

    return () => {
      disposed = true
      clearReconnectTimer()
      activeController?.abort()
      setConnected(false)
    }
  }, [actorId, enabled, spaceId])

  return { connected, lastSeq }
}
