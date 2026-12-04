import { Fragment, useState, type CSSProperties, type ReactNode } from "react"
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  EyeOff,
  FilePlus2,
  LoaderCircle,
  Pin,
  RotateCcw,
  X,
} from "lucide-react"
import type { SpaceBlock } from "@space-mango/spec"

export const INSERT_DOC_BLOCK_EVENT = "spacemango:insert-doc-block"

/** Dispatches a window event so an open LivingDocCard can insert a generated block without prop-drilling. */
export function dispatchInsertDocBlock(block: SpaceBlock): boolean {
  if (typeof window === "undefined" || typeof CustomEvent === "undefined") return false
  window.dispatchEvent(new CustomEvent(INSERT_DOC_BLOCK_EVENT, { detail: { block } }))
  return true
}

export type NebulaActionDecision = {
  outcome: "confirmed" | "cancelled"
  userId: string
  at: string
}

export type NebulaQuestionChoice = {
  id: string
  label: string
  description?: string
  nextTool?: string
}

export type NebulaBuildStatus = "draft" | "building" | "ready" | "failed" | "cancelled"

export type NebulaMessageBlock =
  | { id: string; type: "text"; text: string }
  | { id: string; type: "tool_use"; toolUseId: string; name: string; label: string; loadingLabel?: string }
  | {
      id: string
      type: "tool_result"
      toolUseId: string
      phase: "scheduled" | "running" | "succeeded" | "failed" | "cancelled"
      summary?: string
    }
  | {
      id: string
      type: "action_card"
      toolUseId: string
      confirmationToken: string
      title: string
      description: string
      confirmLabel: string
      cancelLabel?: string
      actionKind: string
      actionPayload: Record<string, unknown>
      decision?: NebulaActionDecision
    }
  | {
      id: string
      type: "question_card"
      toolUseId: string
      question: string
      choices: NebulaQuestionChoice[]
      allowFreeText?: boolean
      selectedChoiceId?: string
      decision?: NebulaActionDecision
    }
  | {
      id: string
      type: "build_card"
      taskId: string
      title: string
      spaceId?: string | null
      cardId?: string | null
      status: NebulaBuildStatus
      errorMessage?: string
    }
  | { id: string; type: "poll_card"; pollId: string; spaceId: string }
  | { id: string; type: "space_block"; block: SpaceBlock; title?: string }
  | { id: string; type: "unknown"; wireType: string }

export type NebulaMessageBlockV4 = NebulaMessageBlock

export type PollOptionData = {
  id: string
  label: string
  count: number
  percentage?: number
  voters?: string[]
}

export type PollData = {
  id: string
  spaceId: string
  cardId?: string | null
  threadId?: string | null
  question: string
  options: PollOptionData[]
  allowMultiple?: boolean
  anonymous?: boolean
  status: "open" | "closed"
  createdBy?: string
  createdAt?: string
  closedAt?: string | null
  totalVotes?: number
  viewerVotedOptionIds?: string[]
  canClose?: boolean
}

export type PollSummaryV4 = PollData

export type NebulaDecisionInput = {
  toolUseId: string
  confirmationToken?: string
  outcome: "confirmed" | "cancelled"
  choiceId?: string
}

export type NebulaMessageBlocksProps = {
  blocks: NebulaMessageBlock[]
  messageStatus?: "streaming" | "in_progress" | "complete" | "completed" | "cancelled" | "failed" | "error"
  fallbackText?: string
  pendingDecisionIds?: Record<string, boolean> | Set<string>
  onDecision?: (decision: NebulaDecisionInput) => void | Promise<void>
  onOpenSpace?: (spaceId: string, cardId?: string | null) => void
  onCancelBuild?: (taskId: string) => void | Promise<void>
  onRetryBuild?: (
    taskId: string,
    block: Extract<NebulaMessageBlock, { type: "build_card" }>,
  ) => void | Promise<void>
  pollsById?: Record<string, PollData>
  onVotePoll?: (spaceId: string, pollId: string, optionIds: string[]) => void | Promise<void>
  onClosePoll?: (spaceId: string, pollId: string) => void | Promise<void>
  canClosePoll?: (poll: PollData) => boolean
  onPinToCard?: (block: SpaceBlock) => void | Promise<void>
  onInsertIntoDoc?: (block: SpaceBlock) => void | Promise<void>
}

const BANNED_COPY_PATTERN =
  /\b(tool_use|tool_result|upsert_records|create_custom_widget|query_records|edit_living_doc|manage_desk|manage_jobs|propose_action|ask_clarification|create_poll|create_space|evolve_space|custom-widget|appspec|openui|code\s*mode|sub-?agent|tiptap|messagechannel|iframe|sandbox|rls|sql)\b/i

function sanitizeConsumerCopy(raw: string | undefined, fallback: string): string {
  const clean = String(raw ?? "").trim()
  if (!clean) return fallback
  if (BANNED_COPY_PATTERN.test(clean) || /^[a-z0-9]+_[a-z0-9_]+$/i.test(clean)) {
    return fallback
  }
  return clean
}

function isKeyPending(
  pendingSet: Record<string, boolean> | Set<string> | undefined,
  localSet: Record<string, boolean>,
  key: string,
): boolean {
  if (localSet[key]) return true
  if (!pendingSet) return false
  if (pendingSet instanceof Set) return pendingSet.has(key)
  return Boolean(pendingSet[key])
}

function renderInlineBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

function FormattedProse({ text }: { text: string }) {
  const lines = text.split(/\r?\n/)
  const nodes: ReactNode[] = []
  let listItems: string[] = []
  let orderedItems: string[] = []

  const flushUnordered = (keyPrefix: number) => {
    if (listItems.length === 0) return
    nodes.push(
      <ul
        key={`ul-${keyPrefix}`}
        style={{
          margin: "8px 0",
          paddingLeft: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "4px",
        }}
      >
        {listItems.map((item, idx) => (
          <li key={idx} style={{ lineHeight: 1.5 }}>
            {renderInlineBold(item)}
          </li>
        ))}
      </ul>,
    )
    listItems = []
  }

  const flushOrdered = (keyPrefix: number) => {
    if (orderedItems.length === 0) return
    nodes.push(
      <ol
        key={`ol-${keyPrefix}`}
        style={{
          margin: "8px 0",
          paddingLeft: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "4px",
        }}
      >
        {orderedItems.map((item, idx) => (
          <li key={idx} style={{ lineHeight: 1.5 }}>
            {renderInlineBold(item)}
          </li>
        ))}
      </ol>,
    )
    orderedItems = []
  }

  lines.forEach((line, idx) => {
    const trimmed = line.trim()
    const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed)
    const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed)

    if (bulletMatch) {
      flushOrdered(idx)
      listItems.push(bulletMatch[1])
      return
    }
    if (orderedMatch) {
      flushUnordered(idx)
      orderedItems.push(orderedMatch[1])
      return
    }

    flushUnordered(idx)
    flushOrdered(idx)

    if (!trimmed) {
      return
    }

    nodes.push(
      <p
        key={`p-${idx}`}
        style={{
          margin: nodes.length > 0 ? "8px 0 0" : 0,
          lineHeight: 1.55,
          whiteSpace: "pre-wrap",
        }}
      >
        {renderInlineBold(line)}
      </p>,
    )
  })

  flushUnordered(lines.length)
  flushOrdered(lines.length + 1)

  return <div className="v3-nebula-prose">{nodes}</div>
}

function ActivityPill({
  phase,
  label,
}: {
  phase: "scheduled" | "running" | "succeeded" | "failed" | "cancelled"
  label: string
}) {
  const isSpinning = phase === "running" || phase === "scheduled"
  const isError = phase === "failed"
  const isDone = phase === "succeeded"

  const pillStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    alignSelf: "flex-start",
    padding: "4px 12px",
    borderRadius: "6px",
    fontSize: "0.75rem",
    fontWeight: 500,
    lineHeight: 1.35,
    border: "1px solid var(--sm-border, #E4DED2)",
    background: isError
      ? "var(--v3-danger-bg, #FEF3F2)"
      : isDone
        ? "var(--sm-surface, #FFFFFF)"
        : "var(--sm-surface-subtle, #F5EFEB)",
    color: isError ? "var(--v3-danger, #B42318)" : "var(--sm-ink-muted, #53627A)",
  }

  return (
    <div style={pillStyle} role="status">
      {isSpinning ? (
        <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
      ) : isDone ? (
        <Check size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} aria-hidden="true" />
      ) : isError ? (
        <AlertCircle size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} aria-hidden="true" />
      ) : (
        <Activity size={16} strokeWidth={1.5} style={{ flexShrink: 0 }} aria-hidden="true" />
      )}
      <span>{label}</span>
    </div>
  )
}

function buildStatusMeta(status: NebulaBuildStatus | string | undefined): {
  label: string
  bg: string
  color: string
  border: string
} {
  switch (String(status || "").toLowerCase()) {
    case "draft":
    case "queued":
    case "pending":
      return {
        label: "Starting",
        bg: "var(--sm-surface-subtle, #F5EFEB)",
        color: "var(--sm-ink-muted, #53627A)",
        border: "var(--sm-border, #E4DED2)",
      }
    case "building":
    case "running":
    case "in_progress":
      return {
        label: "Shaping",
        bg: "var(--v3-warning-bg, #FFF4E0)",
        color: "var(--sm-ink, #0F1D3A)",
        border: "var(--sm-border-strong, #CFC6B6)",
      }
    case "ready":
    case "completed":
    case "succeeded":
    case "done":
      return {
        label: "Ready",
        bg: "var(--v3-success-bg, #E8F5EE)",
        color: "var(--v3-success, #0F5132)",
        border: "var(--sm-border, #E4DED2)",
      }
    case "cancelled":
    case "stopped":
      return {
        label: "Stopped",
        bg: "var(--sm-surface-subtle, #F5EFEB)",
        color: "var(--sm-ink-muted, #53627A)",
        border: "var(--sm-border, #E4DED2)",
      }
    case "failed":
    case "error":
      return {
        label: "Couldn’t finish",
        bg: "var(--v3-danger-bg, #FEF3F2)",
        color: "var(--v3-danger, #B42318)",
        border: "var(--sm-border, #E4DED2)",
      }
    default:
      return {
        label: "Shaping",
        bg: "var(--sm-surface-subtle, #F5EFEB)",
        color: "var(--sm-ink-muted, #53627A)",
        border: "var(--sm-border, #E4DED2)",
      }
  }
}

const cardSurfaceStyle: CSSProperties = {
  background: "var(--sm-surface, #FFFFFF)",
  color: "var(--sm-ink, #0F1D3A)",
  border: "1px solid var(--sm-border, #E4DED2)",
  borderRadius: "20px",
  padding: "12px",
  boxShadow: "var(--sm-shadow-soft, 0 1px 2px rgba(0, 0, 0, 0.04))",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
}

/**
 * Renders structured Nebula Chat message blocks in calm, zero-jargon consumer copy.
 */
export function NebulaMessageBlocks({
  blocks,
  messageStatus,
  fallbackText,
  pendingDecisionIds,
  onDecision,
  onOpenSpace,
  onCancelBuild,
  onRetryBuild,
  pollsById,
  onVotePoll,
  onClosePoll,
  canClosePoll,
  onPinToCard,
  onInsertIntoDoc,
}: NebulaMessageBlocksProps) {
  const [localBusy, setLocalBusy] = useState<Record<string, boolean>>({})

  const setBusyKey = (key: string, value: boolean) => {
    setLocalBusy((prev) => {
      if (prev[key] === value) return prev
      return { ...prev, [key]: value }
    })
  }

  const renderBlockTransferActions = (blockToTransfer: SpaceBlock, keyPrefix: string) => {
    const pinKey = `pin:${keyPrefix}`
    const docKey = `doc:${keyPrefix}`
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        {onPinToCard && (
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={Boolean(localBusy[pinKey])}
            onClick={() => void handleBuildAction(pinKey, () => onPinToCard(blockToTransfer))}
          >
            <Pin size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>{localBusy[pinKey] ? "Pinning" : "Pin to Card"}</span>
          </button>
        )}
        <button
          type="button"
          className="v3-btn v3-btn--ghost-xs"
          disabled={Boolean(localBusy[docKey])}
          onClick={() =>
            void handleBuildAction(docKey, () => {
              if (onInsertIntoDoc) return onInsertIntoDoc(blockToTransfer)
              dispatchInsertDocBlock(blockToTransfer)
            })
          }
        >
          <FilePlus2 size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{localBusy[docKey] ? "Inserting" : "Insert into Doc"}</span>
        </button>
      </div>
    )
  }

  const isStreaming = messageStatus === "streaming" || messageStatus === "in_progress"
  const safeBlocks = Array.isArray(blocks) ? blocks : []

  if (safeBlocks.length === 0) {
    const cleanFallback = fallbackText?.trim()
    if (!cleanFallback && !isStreaming) return null
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <FormattedProse text={cleanFallback || "Thinking"} />
      </div>
    )
  }

  // Pair `tool_use` blocks with matching `tool_result` blocks so users see one calm activity pill.
  const toolResultsByUseId = new Map<string, Extract<NebulaMessageBlock, { type: "tool_result" }>>()
  const pairedToolUseIds = new Set<string>()
  for (const blk of safeBlocks) {
    if (blk.type === "tool_result") {
      toolResultsByUseId.set(blk.toolUseId, blk)
    } else if (blk.type === "tool_use") {
      pairedToolUseIds.add(blk.toolUseId)
    }
  }

  const handleDecisionClick = async (
    busyKey: string,
    payload: NebulaDecisionInput,
  ) => {
    if (!onDecision || isKeyPending(pendingDecisionIds, localBusy, busyKey)) return
    setBusyKey(busyKey, true)
    try {
      await onDecision(payload)
    } finally {
      setBusyKey(busyKey, false)
    }
  }

  const handleBuildAction = async (busyKey: string, fn: () => void | Promise<void>) => {
    if (localBusy[busyKey]) return
    setBusyKey(busyKey, true)
    try {
      await fn()
    } finally {
      setBusyKey(busyKey, false)
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {safeBlocks.map((block, index) => {
        const blockKey = block.id || `${block.type}-${index}`

        switch (block.type) {
          case "text": {
            if (!block.text?.trim()) return null
            return <FormattedProse key={blockKey} text={block.text} />
          }

          case "tool_use": {
            const pairedResult = toolResultsByUseId.get(block.toolUseId)
            const fallbackLabel = sanitizeConsumerCopy(block.label, "Checking your Space")
            const fallbackLoading = sanitizeConsumerCopy(block.loadingLabel || block.label, "Checking your Space")

            if (pairedResult) {
              const summaryText = sanitizeConsumerCopy(
                pairedResult.summary,
                pairedResult.phase === "failed"
                  ? "Couldn’t finish that step"
                  : pairedResult.phase === "cancelled"
                    ? "Stopped"
                    : fallbackLabel,
              )
              return (
                <ActivityPill
                  key={blockKey}
                  phase={pairedResult.phase}
                  label={summaryText}
                />
              )
            }

            return (
              <ActivityPill
                key={blockKey}
                phase={isStreaming ? "running" : "succeeded"}
                label={isStreaming ? fallbackLoading : fallbackLabel}
              />
            )
          }

          case "tool_result": {
            if (pairedToolUseIds.has(block.toolUseId)) {
              return null
            }
            const label = sanitizeConsumerCopy(
              block.summary,
              block.phase === "failed"
                ? "Couldn’t finish that step"
                : block.phase === "cancelled"
                  ? "Stopped"
                  : "Updated your Space",
            )
            return <ActivityPill key={blockKey} phase={block.phase} label={label} />
          }

          case "action_card": {
            const busyKey = `decision:${block.toolUseId}`
            const inFlight = isKeyPending(pendingDecisionIds, localBusy, busyKey)
            const decided = block.decision

            return (
              <section
                key={blockKey}
                aria-label={block.title}
                style={{
                  ...cardSurfaceStyle,
                  borderColor: decided
                    ? "var(--sm-border, #E4DED2)"
                    : "var(--sm-border-strong, #CFC6B6)",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "8px",
                    }}
                  >
                    <strong style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--sm-ink, #0F1D3A)" }}>
                      {block.title}
                    </strong>
                    {decided && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "4px 8px",
                          borderRadius: "6px",
                          fontSize: "0.75rem",
                          fontWeight: 500,
                          background:
                            decided.outcome === "confirmed"
                              ? "var(--v3-success-bg, #E8F5EE)"
                              : "var(--sm-surface-subtle, #F5EFEB)",
                          color:
                            decided.outcome === "confirmed"
                              ? "var(--v3-success, #0F5132)"
                              : "var(--sm-ink-muted, #53627A)",
                        }}
                      >
                        {decided.outcome === "confirmed" ? (
                          <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                        ) : (
                          <X size={16} strokeWidth={1.5} aria-hidden="true" />
                        )}
                        <span>{decided.outcome === "confirmed" ? "Confirmed" : "Cancelled"}</span>
                      </span>
                    )}
                  </div>
                  {block.description && (
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.875rem",
                        lineHeight: 1.48,
                        color: "var(--sm-ink-muted, #53627A)",
                      }}
                    >
                      {block.description}
                    </p>
                  )}
                </div>

                {!decided && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="v3-btn v3-btn--primary-xs"
                      disabled={inFlight || !onDecision}
                      onClick={() =>
                        void handleDecisionClick(busyKey, {
                          toolUseId: block.toolUseId,
                          confirmationToken: block.confirmationToken,
                          outcome: "confirmed",
                        })
                      }
                    >
                      {inFlight ? (
                        <>
                          <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>Working</span>
                        </>
                      ) : (
                        <span>{block.confirmLabel || "Confirm"}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="v3-btn v3-btn--ghost-xs"
                      disabled={inFlight || !onDecision}
                      onClick={() =>
                        void handleDecisionClick(busyKey, {
                          toolUseId: block.toolUseId,
                          confirmationToken: block.confirmationToken,
                          outcome: "cancelled",
                        })
                      }
                    >
                      {block.cancelLabel || "Cancel"}
                    </button>
                  </div>
                )}
              </section>
            )
          }

          case "question_card": {
            const busyKey = `decision:${block.toolUseId}`
            const inFlight = isKeyPending(pendingDecisionIds, localBusy, busyKey)
            const selectedId = block.selectedChoiceId
            const cancelled = block.decision?.outcome === "cancelled"
            const isResolved = Boolean(selectedId || block.decision)

            return (
              <section key={blockKey} aria-label={block.question} style={cardSurfaceStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                  }}
                >
                  <strong style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--sm-ink, #0F1D3A)" }}>
                    {block.question}
                  </strong>
                  {cancelled && (
                    <span
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 500,
                        color: "var(--sm-ink-muted, #53627A)",
                      }}
                    >
                      Skipped
                    </span>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Choices"
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "8px",
                  }}
                >
                  {block.choices.slice(0, 4).map((choice) => {
                    const isSelected = selectedId === choice.id
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        disabled={isResolved || inFlight || !onDecision}
                        aria-pressed={isSelected}
                        onClick={() =>
                          void handleDecisionClick(busyKey, {
                            toolUseId: block.toolUseId,
                            outcome: "confirmed",
                            choiceId: choice.id,
                          })
                        }
                        style={{
                          display: "inline-flex",
                          flexDirection: "column",
                          alignItems: "flex-start",
                          gap: "4px",
                          padding: "8px 12px",
                          borderRadius: "8px",
                          border: isSelected
                            ? "1px solid var(--sm-accent, #FF8A00)"
                            : "1px solid var(--sm-border-strong, #CFC6B6)",
                          background: isSelected
                            ? "var(--v3-warning-bg, #FFF4E0)"
                            : "var(--sm-surface-subtle, #F5EFEB)",
                          color: "var(--sm-ink, #0F1D3A)",
                          fontSize: "0.875rem",
                          fontWeight: 500,
                          textAlign: "left",
                          cursor: isResolved || inFlight ? "default" : "pointer",
                          opacity: isResolved && !isSelected ? 0.6 : 1,
                        }}
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                          {isSelected && (
                            <Check
                              size={16}
                              strokeWidth={1.5}
                              style={{ flexShrink: 0 }}
                              aria-hidden="true"
                            />
                          )}
                          <span>{choice.label}</span>
                        </span>
                        {choice.description && (
                          <span
                            style={{
                              fontSize: "0.75rem",
                              fontWeight: 500,
                              color: "var(--sm-ink-muted, #53627A)",
                            }}
                          >
                            {choice.description}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          }

          case "build_card": {
            const statusMeta = buildStatusMeta(block.status)
            const busyCancelKey = `build-cancel:${block.taskId}`
            const busyRetryKey = `build-retry:${block.taskId}`
            const canOpen = block.status === "ready" && Boolean(block.spaceId) && Boolean(onOpenSpace)
            const canCancel =
              (block.status === "building" || block.status === "draft") && Boolean(onCancelBuild)
            const canRetry = block.status === "failed" && Boolean(onRetryBuild)

            return (
              <section key={blockKey} aria-label={block.title} style={cardSurfaceStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <img
                    src="/assets/agent-icons/constellation.svg"
                    alt=""
                    width={20}
                    height={20}
                    style={{ width: "20px", height: "20px", flexShrink: 0, objectFit: "contain" }}
                    onError={(e) => {
                      e.currentTarget.src = "/brand/space-mango-orbit.png"
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: "0.9375rem",
                        fontWeight: 600,
                        color: "var(--sm-ink, #0F1D3A)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {block.title}
                    </div>
                  </div>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      padding: "4px 8px",
                      borderRadius: "6px",
                      fontSize: "0.75rem",
                      fontWeight: 500,
                      background: statusMeta.bg,
                      color: statusMeta.color,
                      border: `1px solid ${statusMeta.border}`,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {block.status === "building" && (
                      <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                    )}
                    {block.status === "ready" && <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden="true" />}
                    <span>{statusMeta.label}</span>
                  </span>
                </div>

                {block.status === "failed" && block.errorMessage && (
                  <p
                    style={{
                      margin: 0,
                      fontSize: "0.8125rem",
                      color: "var(--v3-danger, #B42318)",
                      lineHeight: 1.4,
                    }}
                  >
                    {sanitizeConsumerCopy(block.errorMessage, "Something got in the way — try again when ready")}
                  </p>
                )}

                {(canOpen || canCancel || canRetry || (block.status === "ready" && Boolean(block.cardId))) && (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    {canOpen && block.spaceId && (
                      <button
                        type="button"
                        className="v3-btn v3-btn--primary-xs"
                        onClick={() => onOpenSpace?.(block.spaceId!, block.cardId)}
                      >
                        Open
                      </button>
                    )}
                    {block.status === "ready" && block.cardId && renderBlockTransferActions(
                      {
                        id: `pin_${block.taskId}`,
                        schemaVersion: 1,
                        type: "card-link",
                        props: { label: block.title, targetCardId: block.cardId },
                      },
                      blockKey,
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        className="v3-btn v3-btn--ghost-xs"
                        disabled={Boolean(localBusy[busyCancelKey])}
                        onClick={() =>
                          void handleBuildAction(busyCancelKey, () => onCancelBuild!(block.taskId))
                        }
                      >
                        {localBusy[busyCancelKey] ? "Stopping" : "Cancel"}
                      </button>
                    )}
                    {canRetry && (
                      <button
                        type="button"
                        className="v3-btn v3-btn--soft"
                        style={{ minHeight: "36px", padding: "4px 12px", fontSize: "0.8125rem" }}
                        disabled={Boolean(localBusy[busyRetryKey])}
                        onClick={() =>
                          void handleBuildAction(busyRetryKey, () => onRetryBuild!(block.taskId, block))
                        }
                      >
                        <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
                        <span>{localBusy[busyRetryKey] ? "Retrying" : "Retry"}</span>
                      </button>
                    )}
                  </div>
                )}
              </section>
            )
          }

          case "poll_card": {
            const poll = pollsById?.[block.pollId]
            if (!poll) {
              return (
                <section key={blockKey} style={cardSurfaceStyle} aria-label="Poll">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "0.875rem",
                      color: "var(--sm-ink-muted, #53627A)",
                    }}
                  >
                    <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Loading poll</span>
                  </div>
                </section>
              )
            }

            const totalVotes =
              typeof poll.totalVotes === "number"
                ? poll.totalVotes
                : poll.options.reduce((sum, o) => sum + (o.count || 0), 0)
            const votedSet = new Set(poll.viewerVotedOptionIds ?? [])
            const isClosed = poll.status === "closed"
            const voteBusyKey = `poll-vote:${poll.id}`
            const closeBusyKey = `poll-close:${poll.id}`
            const allowClose =
              !isClosed &&
              Boolean(onClosePoll) &&
              (canClosePoll ? canClosePoll(poll) : poll.canClose !== false)

            const handleOptionToggle = async (optionId: string) => {
              if (isClosed || !onVotePoll || localBusy[voteBusyKey]) return
              let nextIds: string[]
              if (poll.allowMultiple) {
                const next = new Set(votedSet)
                if (next.has(optionId)) next.delete(optionId)
                else next.add(optionId)
                nextIds = Array.from(next)
              } else {
                nextIds = votedSet.has(optionId) ? [] : [optionId]
              }
              setBusyKey(voteBusyKey, true)
              try {
                await onVotePoll(block.spaceId || poll.spaceId, poll.id, nextIds)
              } finally {
                setBusyKey(voteBusyKey, false)
              }
            }

            return (
              <section key={blockKey} aria-label={poll.question} style={cardSurfaceStyle}>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                      gap: "8px",
                    }}
                  >
                    <strong style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--sm-ink, #0F1D3A)" }}>
                      {poll.question}
                    </strong>
                    {isClosed && (
                      <span
                        style={{
                          padding: "4px 8px",
                          borderRadius: "6px",
                          fontSize: "0.75rem",
                          fontWeight: 500,
                          background: "var(--sm-surface-subtle, #F5EFEB)",
                          color: "var(--sm-ink-muted, #53627A)",
                          border: "1px solid var(--sm-border, #E4DED2)",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Closed
                      </span>
                    )}
                  </div>

                  {(poll.anonymous || poll.allowMultiple) && (
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      {poll.anonymous && (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "4px 8px",
                            borderRadius: "6px",
                            fontSize: "0.75rem",
                            fontWeight: 500,
                            background: "var(--sm-surface-subtle, #F5EFEB)",
                            color: "var(--sm-ink-muted, #53627A)",
                          }}
                        >
                          <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>Anonymous poll</span>
                        </span>
                      )}
                      {poll.allowMultiple && !isClosed && (
                        <span style={{ fontSize: "0.75rem", color: "var(--sm-ink-muted, #53627A)" }}>
                          Choose one or more
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {poll.options.map((opt) => {
                    const isSelected = votedSet.has(opt.id)
                    const pct =
                      typeof opt.percentage === "number"
                        ? opt.percentage
                        : totalVotes > 0
                          ? Math.round((opt.count / totalVotes) * 100)
                          : 0

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isClosed || !onVotePoll || Boolean(localBusy[voteBusyKey])}
                        aria-pressed={isSelected}
                        onClick={() => void handleOptionToggle(opt.id)}
                        style={{
                          position: "relative",
                          overflow: "hidden",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                          width: "100%",
                          padding: "8px 12px",
                          borderRadius: "8px",
                          border: isSelected
                            ? "1px solid var(--sm-accent, #FF8A00)"
                            : "1px solid var(--sm-border, #E4DED2)",
                          background: "var(--sm-surface-subtle, #F5EFEB)",
                          color: "var(--sm-ink, #0F1D3A)",
                          fontSize: "0.875rem",
                          fontWeight: isSelected ? 600 : 500,
                          textAlign: "left",
                          cursor: isClosed || !onVotePoll ? "default" : "pointer",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            position: "absolute",
                            inset: 0,
                            width: "100%",
                            transform: `scaleX(${Math.max(0, Math.min(100, pct)) / 100})`,
                            transformOrigin: "left",
                            background: isSelected
                              ? "rgba(255, 138, 0, 0.14)"
                              : "rgba(0, 0, 0, 0.05)",
                            transition: "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
                            pointerEvents: "none",
                          }}
                        />
                        <span
                          style={{
                            position: "relative",
                            zIndex: 1,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "8px",
                            minWidth: 0,
                          }}
                        >
                          {isSelected && (
                            <Check
                              size={16}
                              strokeWidth={1.5}
                              style={{ flexShrink: 0 }}
                              aria-hidden="true"
                            />
                          )}
                          <span>{opt.label}</span>
                        </span>
                        <span
                          style={{
                            position: "relative",
                            zIndex: 1,
                            fontSize: "0.75rem",
                            fontWeight: 500,
                            fontVariantNumeric: "tabular-nums",
                            color: "var(--sm-ink-muted, #53627A)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {opt.count} ({pct}%)
                        </span>
                      </button>
                    )
                  })}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                    paddingTop: "4px",
                  }}
                >
                  <span
                    style={{
                      fontSize: "0.75rem",
                      fontVariantNumeric: "tabular-nums",
                      color: "var(--sm-ink-muted, #53627A)",
                    }}
                  >
                    {totalVotes} {totalVotes === 1 ? "vote" : "votes"}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    {renderBlockTransferActions(
                      {
                        id: `poll_${poll.id}`,
                        schemaVersion: 1,
                        type: "poll",
                        props: {
                          pollId: poll.id,
                          question: poll.question,
                          options: poll.options.map((o) => o.label),
                          allowMultiple: poll.allowMultiple,
                          anonymous: poll.anonymous,
                        },
                      },
                      blockKey,
                    )}
                    {allowClose && (
                      <button
                        type="button"
                        className="v3-btn v3-btn--ghost-xs"
                        disabled={Boolean(localBusy[closeBusyKey])}
                        onClick={async () => {
                          if (!onClosePoll || localBusy[closeBusyKey]) return
                          setBusyKey(closeBusyKey, true)
                          try {
                            await onClosePoll(block.spaceId || poll.spaceId, poll.id)
                          } finally {
                            setBusyKey(closeBusyKey, false)
                          }
                        }}
                      >
                        {localBusy[closeBusyKey] ? "Closing" : "Close poll"}
                      </button>
                    )}
                  </div>
                </div>
              </section>
            )
          }

          case "space_block": {
            return (
              <section key={blockKey} aria-label={block.title || "Space element"} style={cardSurfaceStyle}>
                {block.title && (
                  <div style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--sm-ink, #0F1D3A)" }}>
                    {block.title}
                  </div>
                )}
                {renderBlockTransferActions(block.block, blockKey)}
              </section>
            )
          }

          case "unknown":
          default: {
            return (
              <div
                key={blockKey}
                style={{
                  padding: "8px 12px",
                  borderRadius: "8px",
                  border: "1px dashed var(--sm-border, #E4DED2)",
                  background: "var(--sm-surface-subtle, #F5EFEB)",
                  fontSize: "0.8125rem",
                  color: "var(--sm-ink-muted, #53627A)",
                }}
              >
                This update isn’t supported in this view yet
              </div>
            )
          }
        }
      })}
    </div>
  )
}
