import type { SetStateAction } from "react"
import type { SpaceDocumentV3 } from "@space-mango/spec"
import { getNebulaMessages, type RequestOptions } from "../api"
import { syncStreamingTextIntoBlocks, upsertBlockInList } from "./desk-helpers"
import type { NebulaMessage, NebulaMessageBlock, NebulaStreamFrameV4 } from "./ui-types"

export type StreamCallbacksContext = {
  getAssistantId: () => string
  setAssistantId: (id: string) => void
  streamTextBlockId: string
  setMessages: (updater: SetStateAction<NebulaMessage[]>) => void
  setActiveTurnAssistantId: (id: string) => void
  setActiveTurnId: (id: string) => void
  setCaption: (caption: string) => void
  onStatus: (caption: string) => void
  hydratePollsForSpace: (spaceId: string) => Promise<void>
  hydratePollsFromMessages: (msgs: NebulaMessage[]) => void
  onDocumentDraft: (draftDoc: SpaceDocumentV3) => void
  reqOpts: () => RequestOptions
}

export function createNebulaStreamCallbacks(ctx: StreamCallbacksContext) {
  return {
    onStatus: (status: string) => {
      ctx.setCaption(status)
      ctx.onStatus(status)
    },
    onDelta: (delta: string) => {
      const assistantId = ctx.getAssistantId()
      ctx.setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId) return m
          const nextContent = `${m.content}${delta}`
          const nextBlocks = syncStreamingTextIntoBlocks(
            m.blocks,
            nextContent,
            ctx.streamTextBlockId,
          )
          return {
            ...m,
            content: nextContent,
            ...(nextBlocks ? { blocks: nextBlocks } : {}),
          }
        }),
      )
    },
    onBlock: (block: NebulaMessageBlock, msgId?: string) => {
      const assistantId = ctx.getAssistantId()
      const targetId = msgId || assistantId
      if (block.type === "poll_card" && block.spaceId) {
        void ctx.hydratePollsForSpace(block.spaceId)
      }
      ctx.setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== assistantId && m.id !== targetId) return m
          const updatedBlocks = upsertBlockInList(m.blocks, block)
          return {
            ...m,
            blocks: syncStreamingTextIntoBlocks(updatedBlocks, m.content, ctx.streamTextBlockId),
          }
        }),
      )
    },
    onEvent: (frame: NebulaStreamFrameV4) => {
      const assistantId = ctx.getAssistantId()
      if (frame.type === "message_started" && frame.messageId) {
        ctx.setAssistantId(frame.messageId)
        ctx.setActiveTurnAssistantId(frame.messageId)
        ctx.setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, id: frame.messageId, turnId: frame.turnId || m.turnId }
              : m,
          ),
        )
      } else if (frame.type === "turn_state") {
        if (frame.turnId) ctx.setActiveTurnId(frame.turnId)
        ctx.setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, turnId: frame.turnId, status: frame.status } : m,
          ),
        )
      } else if (frame.type === "message_finished") {
        ctx.setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId || m.id === frame.messageId
              ? {
                  ...m,
                  id: frame.messageId || m.id,
                  status: frame.status,
                  blocks: frame.blocks,
                }
              : m,
          ),
        )
      } else if (frame.type === "resync_required" && frame.threadId) {
        void getNebulaMessages(frame.threadId, ctx.reqOpts())
          .then((freshMsgs) => {
            ctx.setMessages(freshMsgs)
            ctx.hydratePollsFromMessages(freshMsgs)
          })
          .catch(() => {})
      }
    },
    onDocumentDraft: (draftDoc: SpaceDocumentV3) => {
      ctx.onDocumentDraft(draftDoc)
    },
  }
}
