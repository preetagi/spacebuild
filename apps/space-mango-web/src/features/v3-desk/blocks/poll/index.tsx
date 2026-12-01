import { useEffect, useState } from "react"
import { Check, EyeOff, LoaderCircle } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { closeSpacePoll, createSpacePoll, listSpacePolls, voteSpacePoll } from "../../api"
import type { PollData } from "../../desk/ui-types"
import { canWriteAccess } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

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
  const [localPoll, setLocalPoll] = useState<PollData | null>(null)
  const [fetchedKey, setFetchedKey] = useState("")
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const pollLookupKey = `${effectiveSpaceId}:${cardId}:${block.props.pollId ?? ""}:${block.props.question ?? ""}`

  const externalPoll =
    (block.props.pollId && pollsById?.[block.props.pollId]) ||
    Object.values(pollsById ?? {}).find(
      (p) => p.cardId === cardId && block.props.question && p.question === block.props.question,
    ) ||
    null

  const resolvedPoll = externalPoll ?? localPoll

  useEffect(() => {
    if (!effectiveSpaceId || externalPoll) return
    let cancelled = false
    void listSpacePolls(effectiveSpaceId, cardId)
      .then((polls) => {
        if (cancelled) return
        const found =
          (block.props.pollId && polls.find((p) => p.id === block.props.pollId)) ||
          (block.props.question && polls.find((p) => p.question === block.props.question)) ||
          polls[0] ||
          null
        if (found) {
          setLocalPoll(found)
          onPollUpdated?.(found)
        }
      })
      .catch(() => {
        // Non-fatal if polls haven't been created yet
      })
      .finally(() => {
        if (!cancelled) setFetchedKey(pollLookupKey)
      })
    return () => {
      cancelled = true
    }
  }, [effectiveSpaceId, cardId, block.props.pollId, block.props.question, externalPoll, onPollUpdated, pollLookupKey])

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
        setLocalPoll(updated)
        onPollUpdated?.(updated)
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
        setLocalPoll(updated)
        onPollUpdated?.(updated)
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
        <LoaderCircle className="v3-spin" size={16} aria-hidden="true" />
        <span>Loading poll…</span>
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
              <EyeOff size={12} aria-hidden="true" />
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
                {isSelected && <Check size={13} aria-hidden="true" />}
                <span>{opt.label}</span>
              </span>
              <span className="v3-poll-option-count">
                {opt.count} ({pct}%)
              </span>
            </button>
          )
        })}
      </div>

      <div className="v3-poll-footer">
        <span className="v3-poll-total">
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
