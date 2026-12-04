import { useEffect, useRef, useState } from "react"
import { Check, EyeOff, LoaderCircle } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { closeSpacePoll, createSpacePoll, listSpacePolls, voteSpacePoll } from "../../api"
import type { PollData } from "../../desk/ui-types"
import { canWriteAccess } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

function areStringArraysEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a ?? []
  const right = b ?? []
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false
  }
  return true
}

function arePollsEqual(a: PollData | null | undefined, b: PollData): boolean {
  if (!a) return false
  if (a === b) return true
  if (
    a.id !== b.id ||
    a.spaceId !== b.spaceId ||
    (a.cardId ?? null) !== (b.cardId ?? null) ||
    (a.threadId ?? null) !== (b.threadId ?? null) ||
    a.question !== b.question ||
    Boolean(a.allowMultiple) !== Boolean(b.allowMultiple) ||
    Boolean(a.anonymous) !== Boolean(b.anonymous) ||
    a.status !== b.status ||
    a.createdBy !== b.createdBy ||
    a.createdAt !== b.createdAt ||
    (a.closedAt ?? null) !== (b.closedAt ?? null) ||
    (a.totalVotes ?? 0) !== (b.totalVotes ?? 0) ||
    a.canClose !== b.canClose ||
    !areStringArraysEqual(a.viewerVotedOptionIds, b.viewerVotedOptionIds) ||
    a.options.length !== b.options.length
  ) {
    return false
  }
  for (let i = 0; i < a.options.length; i += 1) {
    const ao = a.options[i]
    const bo = b.options[i]
    if (
      ao.id !== bo.id ||
      ao.label !== bo.label ||
      ao.count !== bo.count ||
      ao.percentage !== bo.percentage ||
      !areStringArraysEqual(ao.voters, bo.voters)
    ) {
      return false
    }
  }
  return true
}

export default function PollBlock({
  block,
  effectiveSpaceId,
  cardId,
  access,
  effectiveReadOnly,
  pollsById,
  onPollUpdated,
  onVotePoll,
  onClosePoll,
}: BlockComponentProps<SpaceBlockFor<"poll">>) {
  const [localPollEntry, setLocalPollEntry] = useState<{ key: string; poll: PollData } | null>(null)
  const [fetchedKey, setFetchedKey] = useState("")
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const pollLookupKey = `${effectiveSpaceId}:${cardId}:${block.id}:${block.props.pollId ?? ""}:${block.props.question ?? ""}`

  const fetchedLookupKeyRef = useRef("")
  const onPollUpdatedRef = useRef(onPollUpdated)
  const pollsByIdRef = useRef(pollsById)

  useEffect(() => {
    onPollUpdatedRef.current = onPollUpdated
  }, [onPollUpdated])

  useEffect(() => {
    pollsByIdRef.current = pollsById
  }, [pollsById])

  const externalPoll =
    (block.props.pollId && pollsById?.[block.props.pollId]) ||
    Object.values(pollsById ?? {}).find(
      (p) => p.cardId === cardId && block.props.question && p.question === block.props.question,
    ) ||
    null

  const localPoll = localPollEntry?.key === pollLookupKey ? localPollEntry.poll : null
  const resolvedPoll = externalPoll ?? (localPoll ? (pollsById?.[localPoll.id] ?? localPoll) : null)
  const hasExternalPoll = Boolean(externalPoll)

  useEffect(() => {
    if (!effectiveSpaceId || hasExternalPoll || fetchedLookupKeyRef.current === pollLookupKey) {
      return
    }
    let cancelled = false
    let settled = false
    fetchedLookupKeyRef.current = pollLookupKey
    void listSpacePolls(effectiveSpaceId, cardId)
      .then((polls) => {
        if (cancelled) return
        const found =
          (block.props.pollId && polls.find((p) => p.id === block.props.pollId)) ||
          (block.props.question && polls.find((p) => p.question === block.props.question)) ||
          polls[0] ||
          null
        if (found) {
          setLocalPollEntry({ key: pollLookupKey, poll: found })
          const existing = pollsByIdRef.current?.[found.id]
          if (!arePollsEqual(existing, found)) {
            onPollUpdatedRef.current?.(found)
          }
        }
      })
      .catch(() => {
        // Non-fatal if polls haven't been created yet
      })
      .finally(() => {
        settled = true
        if (!cancelled) setFetchedKey(pollLookupKey)
      })
    return () => {
      cancelled = true
      if (!settled && fetchedLookupKeyRef.current === pollLookupKey) {
        fetchedLookupKeyRef.current = ""
      }
    }
  }, [effectiveSpaceId, cardId, block.props.pollId, block.props.question, hasExternalPoll, pollLookupKey])

  const loading = Boolean(effectiveSpaceId && !externalPoll && !localPoll && fetchedKey !== pollLookupKey)
  const writable = canWriteAccess(access, effectiveReadOnly)
  const fallbackOptions = (block.props.options ?? []).map((label, idx) => ({
    id: `opt_${idx + 1}`,
    label,
    count: 0,
    percentage: 0,
  }))
  const displayQuestion = resolvedPoll?.question ?? block.props.question ?? block.props.title ?? "Team Poll"
  const displayOptions = resolvedPoll?.options ?? fallbackOptions
  const isClosed = resolvedPoll?.status === "closed"
  const isAnonymous = Boolean(resolvedPoll?.anonymous ?? block.props.anonymous)
  const allowMultiple = Boolean(resolvedPoll?.allowMultiple ?? block.props.allowMultiple)
  const votedSet = new Set(resolvedPoll?.viewerVotedOptionIds ?? [])
  const totalVotes =
    resolvedPoll?.totalVotes ??
    displayOptions.reduce((sum, opt) => sum + (opt.count || 0), 0)

  async function handleVote(optionId: string, optionLabel: string) {
    if (!writable || isClosed || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      let targetPoll = resolvedPoll
      let chosenId = optionId

      if (!targetPoll) {
        const optionLabels = (block.props.options ?? []).map((o) => o.trim()).filter(Boolean)
        if (optionLabels.length < 2) {
          setErrorMsg("Add at least two choices to start this poll.")
          setBusy(false)
          return
        }
        const created = await createSpacePoll(effectiveSpaceId, {
          cardId,
          question: displayQuestion,
          options: optionLabels,
          allowMultiple,
          anonymous: isAnonymous,
        })
        targetPoll = created
        setLocalPollEntry({ key: pollLookupKey, poll: created })
        const matchedOpt =
          created.options.find((o) => o.id === optionId) ??
          created.options.find((o) => o.label === optionLabel) ??
          created.options[0]
        if (matchedOpt) chosenId = matchedOpt.id
      }

      const nextSet = new Set(targetPoll.viewerVotedOptionIds ?? [])
      let nextIds: string[]
      if (targetPoll.allowMultiple) {
        if (nextSet.has(chosenId)) nextSet.delete(chosenId)
        else nextSet.add(chosenId)
        nextIds = Array.from(nextSet)
      } else {
        nextIds = nextSet.has(chosenId) ? [] : [chosenId]
      }

      if (onVotePoll) {
        await onVotePoll(effectiveSpaceId, targetPoll.id, nextIds)
      } else {
        const updated = await voteSpacePoll(effectiveSpaceId, targetPoll.id, nextIds)
        setLocalPollEntry({ key: pollLookupKey, poll: updated })
        onPollUpdatedRef.current?.(updated)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save your vote.")
    } finally {
      setBusy(false)
    }
  }

  async function handleClose() {
    if (!writable || !resolvedPoll || isClosed || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      if (onClosePoll) {
        await onClosePoll(effectiveSpaceId, resolvedPoll.id)
      } else {
        const updated = await closeSpacePoll(effectiveSpaceId, resolvedPoll.id)
        setLocalPollEntry({ key: pollLookupKey, poll: updated })
        onPollUpdatedRef.current?.(updated)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not close this poll.")
    } finally {
      setBusy(false)
    }
  }

  if (loading && displayOptions.length === 0) {
    return (
      <div className="v3-poll-block" role="status">
        <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />
        <span>Loading poll</span>
      </div>
    )
  }

  return (
    <section className="v3-poll-block" aria-label={displayQuestion}>
      <div className="v3-poll-header">
        <h3 className="v3-block-title">{displayQuestion}</h3>
        <div className="v3-row-btn-group">
          {isAnonymous && (
            <span className="v3-poll-meta-pill">
              <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Anonymous</span>
            </span>
          )}
          {isClosed && <span className="v3-poll-meta-pill">Closed</span>}
        </div>
      </div>

      {allowMultiple && !isClosed && (
        <span className="v3-poll-hint">Choose one or more</span>
      )}

      {errorMsg && (
        <div className="v3-inline-feedback v3-inline-feedback--error" role="alert">
          {errorMsg}
        </div>
      )}

      <div className="v3-poll-options">
        {displayOptions.map((opt) => {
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
              className={`v3-poll-option-btn ${isSelected ? "v3-poll-option-btn--selected" : ""}`}
              disabled={!writable || isClosed || busy}
              aria-pressed={isSelected}
              onClick={() => void handleVote(opt.id, opt.label)}
            >
              <span
                className="v3-poll-option-fill"
                style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                aria-hidden="true"
              />
              <span className="v3-poll-option-label">
                {isSelected && <Check size={16} strokeWidth={1.5} aria-hidden="true" />}
                <span>{opt.label}</span>
              </span>
              <span className="v3-poll-option-count tabular-nums">
                {opt.count} ({pct}%)
              </span>
            </button>
          )
        })}
      </div>

      <div className="v3-poll-footer">
        <span className="v3-poll-total tabular-nums">
          {totalVotes} {totalVotes === 1 ? "vote" : "votes"}
        </span>
        {writable && resolvedPoll && !isClosed && (access === "shape" || resolvedPoll.canClose !== false) && (
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={busy}
            onClick={() => void handleClose()}
          >
            Close poll
          </button>
        )}
      </div>
    </section>
  )
}
