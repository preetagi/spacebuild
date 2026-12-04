import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react"
import {
  ArrowUp,
  Check,
  CornerDownRight,
  History,
  LoaderCircle,
  MessageSquare,
  Plus,
  RotateCcw,
  Square,
  X,
} from "lucide-react"
import type { SpaceCardDefinition as CardSpec, SpaceRole } from "@space-mango/spec"
import { track } from "@/lib/track"
import { NebulaMessageBlocks } from "../NebulaMessageBlocks"
import {
  isRetryableMessageStatus,
  isStreamingMessageStatus,
  resolveAppIconSrc,
} from "./desk-helpers"
import type { NebulaAssistantDrawerTab } from "./NebulaAssistantDrawer"
import type { ChatRuntime } from "./useChatRuntime"
import type { NebulaV5Runtime } from "./useNebulaV5Runtime"
import type { BackgroundJobInfo, DeskLayoutMode, PollData, SpaceDetailResponse } from "./ui-types"

const QUICK_CHIPS = [
  { label: "What needs attention", prompt: "What needs my attention today?" },
  { label: "Morning check", prompt: "Check what needs my attention every morning at 8am" },
  { label: "What do you remember?", prompt: "What do you remember about me?" },
  { label: "Build a tracker", prompt: "Build a new weekly habit tracker Space" },
]

export type ChatPanelProps = {
  runtime: ChatRuntime
  nebulaV5?: NebulaV5Runtime
  chatExpanded: boolean
  showChatHistory: boolean
  spaceDetail: SpaceDetailResponse | null
  activeContextCard: CardSpec | null
  currentRole: SpaceRole
  totalApprovalBadge: number
  publishBusy: boolean
  activeJobs: BackgroundJobInfo[]
  pollsById: Record<string, PollData>
  chatScrollRef: RefObject<HTMLDivElement | null>
  chatInputRef: RefObject<HTMLTextAreaElement | null>
  onExpandChat: () => void
  onCollapseChat: () => void
  onToggleHistory: () => void
  onCloseHistory: () => void
  onOpenNebulaControls?: (tab?: NebulaAssistantDrawerTab) => void
  onPublishDraft: () => Promise<void>
  onDiscardDraft: () => Promise<void>
  onOpenShareMenu: () => void
  onCancelJob: (jobId: string) => Promise<void>
  onSelectSpace: (spaceId: string) => Promise<void>
  onOpenBuildSpace: (spaceId: string, cardId?: string | null) => Promise<void>
  onVotePoll: (spaceId: string, pollId: string, optionIds: string[]) => Promise<void>
  onClosePoll: (spaceId: string, pollId: string) => Promise<void>
  layoutMode?: DeskLayoutMode
  isSidebarPane?: boolean
}

export function ChatPanel({
  runtime,
  chatExpanded,
  showChatHistory,
  spaceDetail,
  activeContextCard,
  currentRole,
  totalApprovalBadge,
  publishBusy,
  activeJobs,
  pollsById,
  chatScrollRef,
  chatInputRef,
  onExpandChat,
  onCollapseChat,
  onToggleHistory,
  onCloseHistory,
  onPublishDraft,
  onDiscardDraft,
  onOpenShareMenu,
  onCancelJob,
  onSelectSpace,
  onOpenBuildSpace,
  onVotePoll,
  onClosePoll,
  layoutMode,
  isSidebarPane = false,
}: ChatPanelProps) {
  const isBusy = runtime.busy
  const centerPane = Boolean(isSidebarPane) && layoutMode !== "canvas"
  const seenJobIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    for (const job of activeJobs) {
      if ((job.status === "pending" || job.status === "running") && !seenJobIdsRef.current.has(job.id)) {
        seenJobIdsRef.current.add(job.id)
        track("space_build_dispatched", {
          spaceId: job.spaceId ?? spaceDetail?.space.id,
          source: "chat_panel",
        })
      }
    }
  }, [activeJobs, spaceDetail?.space.id])

  function handleDiscardDraft(source: "nebula_bar" | "chat_panel") {
    track("diff_draft_discarded", {
      spaceId: spaceDetail?.space.id,
      source,
    })
    void onDiscardDraft()
  }

  async function handleUnifiedSend(overridePrompt?: string) {
    const text = (overridePrompt ?? runtime.draft).trim()
    if (!text || isBusy) return
    if (!overridePrompt) {
      runtime.setDraft("")
    }
    if (!chatExpanded) onExpandChat()
    track("prompt_submitted", {
      spaceId: spaceDetail?.space.id,
      source: overridePrompt ? "quick_chip" : "composer",
    })
    await runtime.send(text)
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      void handleUnifiedSend()
    }
  }

  if (!chatExpanded) {
    return (
      <div className="v3-nebula-dock" role="region" aria-label="Nebula bar">
        <div className="v3-nebula-status-row">
          <span className="v3-nebula-caption">{runtime.caption}</span>
          <div className="v3-nebula-action-pills">
            {runtime.busy && (
              <button
                type="button"
                className="v3-pill-action v3-chat-stop-btn"
                onClick={() => void runtime.stop()}
              >
                <Square size={16} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
                <span>Stop generating</span>
              </button>
            )}
            {spaceDetail?.hasDraft && (
              <>
                <button
                  type="button"
                  className="v3-pill-action v3-pill-action--mango"
                  disabled={publishBusy}
                  onClick={() => void onPublishDraft()}
                >
                  {publishBusy ? "Updating" : "Update team"}
                </button>
                <button
                  type="button"
                  className="v3-pill-action"
                  disabled={publishBusy}
                  onClick={() => handleDiscardDraft("nebula_bar")}
                >
                  Undo
                </button>
              </>
            )}
            {currentRole === "owner" && totalApprovalBadge > 0 && (
              <button
                type="button"
                className="v3-pill-action v3-pill-action--navy tabular-nums"
                onClick={onOpenShareMenu}
              >
                {totalApprovalBadge} waiting approval
              </button>
            )}
          </div>
        </div>

        {activeJobs.length > 0 && (
          <div
            className="v3-active-jobs-list"
            style={{ marginBottom: "8px", width: "100%", maxWidth: "560px" }}
          >
            {activeJobs.map((job) => (
              <div key={job.id} className="v3-job-progress-card">
                <img
                  src="/assets/agent-icons/constellation.svg"
                  alt=""
                  className="v3-job-icon"
                  onError={(e) => {
                    e.currentTarget.src = "/brand/space-mango-orbit.png"
                  }}
                />
                <div className="v3-job-info">
                  <div className="v3-job-title">
                    {job.title || `Building ${job.spaceName || "Space"}`}
                  </div>
                  <div className="v3-job-stage">
                    {job.status === "completed"
                      ? "Ready on your desk"
                      : job.status === "failed"
                        ? "Could not complete"
                        : job.progressStage || "Working in background"}
                  </div>
                </div>
                {(job.status === "running" || job.status === "pending") && (
                  <button
                    type="button"
                    className="v3-btn v3-btn--ghost-xs"
                    onClick={() => void onCancelJob(job.id)}
                  >
                    Cancel
                  </button>
                )}
                {job.spaceId && (
                  <button
                    type="button"
                    className="v3-btn v3-btn--soft-xs"
                    onClick={() => void onSelectSpace(job.spaceId!)}
                  >
                    Open
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <form
          className="v3-nebula-bar"
          onSubmit={(e) => {
            e.preventDefault()
            void handleUnifiedSend()
          }}
        >
          <img
            src="/assets/agent-icons/nebula.svg"
            alt=""
            className="v3-nebula-bar-icon"
            onError={(e) => {
              e.currentTarget.src = "/brand/space-mango-orbit.png"
            }}
          />
          <label className="v3-sr-only" htmlFor="v3-nebula-bar-input">
            Ask Nebula
          </label>
          <input
            id="v3-nebula-bar-input"
            type="text"
            className="v3-nebula-input"
            placeholder="Ask Nebula"
            value={runtime.draft}
            onChange={(e) => runtime.setDraft(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            disabled={isBusy}
          />
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            onClick={onExpandChat}
          >
            <MessageSquare size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Chat</span>
          </button>
          <button
            type="submit"
            className="v3-send-btn"
            aria-label="Send to Nebula"
            disabled={isBusy || !runtime.draft.trim()}
          >
            {isBusy ? (
              <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </form>
      </div>
    )
  }

  return (
    <aside
      className={centerPane ? "v3-chat-panel v3-chat-panel--center" : "v3-chat-panel"}
      aria-label="Nebula Chat"
    >
      <div className="v3-chat-header">
        <div className="v3-chat-header-top">
          <div className="v3-chat-title-wrap">
            <img
              src={
                centerPane && spaceDetail
                  ? resolveAppIconSrc(spaceDetail.space.icon)
                  : "/assets/agent-icons/nebula.svg"
              }
              alt=""
              className="v3-nebula-pill-icon"
              onError={(e) => {
                e.currentTarget.src = "/brand/space-mango-orbit.png"
              }}
            />
            <h2 className="v3-chat-title">
              {centerPane ? (spaceDetail ? spaceDetail.space.name : "Nebula") : "Chat"}
            </h2>
          </div>
          <div className="v3-row-btn-group">
            <button
              type="button"
              className={`v3-btn v3-btn--ghost-xs ${showChatHistory ? "v3-btn--soft" : ""}`}
              onClick={onToggleHistory}
              aria-label="Toggle chat history"
            >
              <History size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>History</span>
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs"
              onClick={() => void runtime.newThread()}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>New</span>
            </button>
            <button
              type="button"
              className="v3-icon-btn"
              aria-label="Hide Chat panel"
              onClick={onCollapseChat}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>

        {showChatHistory && (
          <div className="v3-history-drawer" role="region" aria-label="Chat threads history">
            <div className="v3-history-title">Chat History</div>
            {runtime.threads.length === 0 ? (
              <p className="v3-muted-note">No saved chats yet</p>
            ) : (
              runtime.threads.map((th) => (
                <div
                  key={th.id}
                  className={`v3-history-item ${
                    th.id === runtime.activeThreadId ? "v3-history-item--active" : ""
                  }`}
                  onClick={() => {
                    void runtime.selectThread(th.id)
                    onCloseHistory()
                  }}
                >
                  <span style={{ fontWeight: th.id === runtime.activeThreadId ? 600 : 500 }}>
                    {th.title || "Chat conversation"}
                  </span>
                  <span className="tabular-nums" style={{ fontSize: "0.75rem", color: "var(--sm-ink-muted)" }}>
                    {new Date(th.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {centerPane ? (
          activeContextCard && (
            <div className="v3-viewing-chip">
              <span>
                Active card: <strong>{activeContextCard.title}</strong>
              </span>
            </div>
          )
        ) : (
          <div className="v3-viewing-chip">
            <span>
              Viewing:{" "}
              <strong>
                {spaceDetail ? spaceDetail.space.name : "New Space"}
                {activeContextCard ? ` / ${activeContextCard.title}` : ""}
              </strong>
            </span>
          </div>
        )}

        {spaceDetail?.hasDraft && (
          <div className="v3-chat-draft-bar">
            <span>Draft ready for review</span>
            <div className="v3-row-btn-group">
              <button
                type="button"
                className="v3-pill-action v3-pill-action--mango"
                disabled={publishBusy}
                onClick={() => void onPublishDraft()}
              >
                Update team
              </button>
              <button
                type="button"
                className="v3-pill-action"
                disabled={publishBusy}
                onClick={() => handleDiscardDraft("chat_panel")}
              >
                Undo
              </button>
            </div>
          </div>
        )}
      </div>

      <div ref={chatScrollRef} className="v3-chat-messages" aria-live="polite">
        {activeJobs.map((job) => (
          <div key={job.id} className="v3-job-progress-card">
            <img
              src="/assets/agent-icons/constellation.svg"
              alt=""
              className="v3-job-icon"
              onError={(e) => {
                e.currentTarget.src = "/brand/space-mango-orbit.png"
              }}
            />
            <div className="v3-job-info">
              <div className="v3-job-title">
                {job.title || `Building ${job.spaceName || "Space"}`}
              </div>
              <div className="v3-job-stage">
                {job.progressStage || "Working in background"}
              </div>
            </div>
            {(job.status === "running" || job.status === "pending") && (
              <button
                type="button"
                className="v3-btn v3-btn--ghost-xs"
                onClick={() => void onCancelJob(job.id)}
              >
                Cancel
              </button>
            )}
            {job.spaceId && (
              <button
                type="button"
                className="v3-btn v3-btn--soft-xs"
                onClick={() => void onSelectSpace(job.spaceId!)}
              >
                Open
              </button>
            )}
          </div>
        ))}

        {runtime.messages.length === 0 ? (
          <div className="v3-chat-empty">
            <p>Ask Nebula what needs attention, update an item, or build a new Space</p>
            <span>
              {centerPane
                ? "Each Space keeps its own conversation with Nebula"
                : "You can switch Spaces top-left at any time while keeping Chat open"}
            </span>
          </div>
        ) : (
          runtime.messages.map((msg) => {
            const parentMsg = msg.parentMessageId
              ? runtime.messages.find((m) => m.id === msg.parentMessageId)
              : null
            const msgBlocks = msg.blocks ?? msg.blocksJson ?? []
            const hasBlocks = msg.role === "assistant" && msgBlocks.length > 0
            const isStreaming = isStreamingMessageStatus(msg.status)
            const isRetryable =
              msg.role === "assistant" && isRetryableMessageStatus(msg.status)

            return (
              <div
                key={msg.id}
                className={`v3-chat-bubble ${
                  msg.role === "user" ? "v3-chat-bubble--user" : "v3-chat-bubble--assistant"
                }`}
              >
                {msg.parentMessageId && (
                  <div className="v3-reply-quote">
                    <CornerDownRight size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>
                      {parentMsg
                        ? parentMsg.content.slice(0, 48) +
                          (parentMsg.content.length > 48 ? "…" : "")
                        : "Replying to earlier turn"}
                    </span>
                  </div>
                )}

                {hasBlocks ? (
                  <NebulaMessageBlocks
                    blocks={msgBlocks}
                    messageStatus={msg.status}
                    fallbackText={msg.content}
                    pendingDecisionIds={runtime.pendingDecisionIds}
                    onDecision={(decision) => runtime.decide(msg, decision)}
                    onOpenSpace={(targetSpaceId, targetCardId) =>
                      void onOpenBuildSpace(targetSpaceId, targetCardId)
                    }
                    onCancelBuild={(taskId) => onCancelJob(taskId)}
                    onRetryBuild={(taskId, block) => {
                      track("space_build_dispatched", {
                        spaceId: spaceDetail?.space.id,
                        source: "retry_build",
                      })
                      void runtime.send(`Retry building ${block.title} (${taskId})`)
                    }}
                    pollsById={pollsById}
                    onVotePoll={onVotePoll}
                    onClosePoll={onClosePoll}
                  />
                ) : (
                  <p>
                    {msg.content ||
                      (isStreaming
                        ? "Thinking"
                        : msg.status === "cancelled"
                          ? "Response stopped"
                          : "")}
                  </p>
                )}

                {isRetryable && !runtime.busy && (
                  <div className="v3-chat-retry-row">
                    <span className="v3-chat-stopped-label">
                      {msg.status === "cancelled"
                        ? "Stopped before finishing"
                        : "Couldn’t finish that reply"}
                    </span>
                    <button
                      type="button"
                      className="v3-btn v3-btn--soft v3-btn--xs"
                      onClick={() => void runtime.retry(msg)}
                    >
                      <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Try again</span>
                    </button>
                  </div>
                )}

                <div className="v3-chat-msg-footer">
                  {msg.role === "assistant" && !isStreaming && !isRetryable && (
                    <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                  )}
                  {msg.replyCount ? (
                    <span
                      className="tabular-nums"
                      style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                    >
                      <CornerDownRight size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>{msg.replyCount} replies</span>
                    </span>
                  ) : null}
                  {!runtime.busy && !isStreaming && (
                    <button
                      type="button"
                      className="v3-btn v3-btn--ghost-xs"
                      style={{ marginLeft: "auto", padding: "4px 8px", fontSize: "0.75rem" }}
                      onClick={() => {
                        runtime.setReplyingTo(msg)
                        chatInputRef.current?.focus()
                      }}
                    >
                      <CornerDownRight size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Reply</span>
                    </button>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>

      {spaceDetail && (
        <div className="v3-nebula-chips" role="group" aria-label="Quick prompts">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="v3-nebula-chip"
              disabled={isBusy}
              onClick={() => void handleUnifiedSend(chip.prompt)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      <form
        className="v3-chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void handleUnifiedSend()
        }}
      >
        {runtime.replyingTo && (
          <div className="v3-reply-bar">
            <span>
              Replying to &ldquo;{runtime.replyingTo.content.slice(0, 64)}
              {runtime.replyingTo.content.length > 64 ? "…" : ""}&rdquo;
            </span>
            <button
              type="button"
              className="v3-icon-btn"
              aria-label="Cancel reply"
              onClick={() => runtime.setReplyingTo(null)}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )}
        <label className="v3-sr-only" htmlFor="v3-chat-textarea">
          Message Nebula
        </label>
        <textarea
          ref={chatInputRef}
          id="v3-chat-textarea"
          className="v3-chat-textarea"
          rows={2}
          placeholder="Ask Nebula"
          value={runtime.draft}
          onChange={(e) => runtime.setDraft(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          disabled={isBusy}
        />
        <div className="v3-chat-composer-actions">
          {runtime.busy ? (
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs v3-chat-stop-btn"
              onClick={() => void runtime.stop()}
            >
              <Square size={16} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
              <span>Stop generating</span>
            </button>
          ) : (
            <span className="v3-chat-hint">Enter to send</span>
          )}
          <button
            type="submit"
            className="v3-send-btn"
            aria-label="Send message"
            disabled={isBusy || !runtime.draft.trim()}
          >
            {isBusy ? (
              <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
        </div>
      </form>
    </aside>
  )
}
