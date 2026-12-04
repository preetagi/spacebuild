import { useCallback, useEffect, useState } from "react"
import { BookOpen, Eye, RefreshCw } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"
import { canWriteAccess } from "../shared/formatters"
import { listDueReviewsApi, rateReviewRecordApi, type DueReviewItem } from "../../api-extensions"

const RATINGS: Array<{ value: 1 | 2 | 3 | 4; label: string; keyHint: string; tone: string }> = [
  { value: 1, label: "Again", keyHint: "1", tone: "border-[var(--v3-danger)] bg-[var(--v3-danger-bg)] text-[var(--v3-danger)] hover:opacity-90" },
  { value: 2, label: "Hard", keyHint: "2", tone: "border-[var(--sm-border-strong)] bg-[var(--v3-warning-bg)] text-[var(--sm-ink)] hover:opacity-90" },
  { value: 3, label: "Good", keyHint: "3", tone: "border-[var(--v3-success)] bg-[var(--v3-success-bg)] text-[var(--v3-success)] hover:opacity-90" },
  { value: 4, label: "Easy", keyHint: "4", tone: "border-[var(--sm-border-strong)] bg-[var(--sm-surface-subtle)] text-[var(--sm-ink)] hover:bg-[var(--sm-surface-tinted)]" },
]

export default function SpacedReviewBlock({
  block,
  document,
  access,
  effectiveSpaceId,
  effectiveReadOnly,
  actorId,
}: BlockComponentProps<SpaceBlockFor<"spaced-review">>) {
  const entity = document.entities[block.props.entityId]
  const writable = canWriteAccess(access, effectiveReadOnly)

  const [queue, setQueue] = useState<DueReviewItem[]>([])
  const [totalDue, setTotalDue] = useState(0)
  const [loading, setLoading] = useState(true)
  const [revealed, setRevealed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState("")
  const [errorMsg, setErrorMsg] = useState("")

  const loadDue = useCallback(async () => {
    if (!effectiveSpaceId) return
    setLoading(true)
    setErrorMsg("")
    try {
      const res = await listDueReviewsApi(effectiveSpaceId, block.props.entityId, 0, actorId)
      setQueue(res.items)
      setTotalDue(res.totalDue)
      setRevealed(false)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load due reviews.")
    } finally {
      setLoading(false)
    }
  }, [effectiveSpaceId, block.props.entityId, actorId])

  useEffect(() => {
    if (!effectiveSpaceId) return
    let cancelled = false
    listDueReviewsApi(effectiveSpaceId, block.props.entityId, 0, actorId)
      .then((res) => {
        if (cancelled) return
        setQueue(res.items)
        setTotalDue(res.totalDue)
        setRevealed(false)
        setErrorMsg("")
      })
      .catch((err) => {
        if (cancelled) return
        setErrorMsg(err instanceof Error ? err.message : "Could not load due reviews.")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [effectiveSpaceId, block.props.entityId, actorId])

  const current = queue[0] ?? null

  const submitRating = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!writable || !current || busy) return
      setBusy(true)
      setErrorMsg("")
      try {
        const res = await rateReviewRecordApi(
          effectiveSpaceId,
          current.record.id,
          rating,
          current.schedule.version,
          actorId,
        )
        setStatusMsg(`Scheduled next review in ${res.schedule.intervalDays}d (${res.schedule.dueAtUtc.slice(0, 10)} UTC)`)
        setQueue((prev) => prev.slice(1))
        setTotalDue((prev) => Math.max(0, prev - 1))
        setRevealed(false)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not record review rating.")
      } finally {
        setBusy(false)
      }
    },
    [writable, current, busy, effectiveSpaceId, actorId],
  )

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!current) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return
      if (e.code === "Space" && !revealed) {
        e.preventDefault()
        setRevealed(true)
      } else if (revealed && writable) {
        if (e.key === "1") void submitRating(1)
        else if (e.key === "2") void submitRating(2)
        else if (e.key === "3") void submitRating(3)
        else if (e.key === "4") void submitRating(4)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [current, revealed, writable, submitRating])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Spaced review needs a deck entity with prompt and answer fields
      </div>
    )
  }

  const promptText = current ? String(current.record.values[block.props.promptFieldId] ?? "No prompt") : ""
  const answerText = current
    ? block.props.answerFieldId
      ? String(current.record.values[block.props.answerFieldId] ?? "No answer")
      : "No answer field configured"
    : ""

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen size={16} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[var(--sm-ink)]">{block.props.title || "Spaced Review"}</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium tabular-nums text-[var(--sm-ink-muted)]">{totalDue} due</span>
          <button
            type="button"
            aria-label="Refresh due queue"
            className="rounded-md border border-[var(--sm-border)] p-1 text-[var(--sm-ink-muted)] hover:bg-[var(--sm-surface-subtle)]"
            onClick={() => void loadDue()}
          >
            <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="rounded-lg border border-[var(--v3-success)] bg-[var(--v3-success-bg)] px-3 py-2 text-xs text-[var(--v3-success)]"
        >
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--v3-danger)] bg-[var(--v3-danger-bg)] px-3 py-2 text-xs text-[var(--v3-danger)]"
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-[var(--sm-ink-muted)]">Loading review queue</div>
      ) : !current ? (
        <div className="rounded-lg border border-dashed border-[var(--sm-border)] p-6 text-center text-xs text-[var(--sm-ink-muted)]">
          All caught up — no cards are due for review right now
        </div>
      ) : (
        <div className="flex flex-col gap-4 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-5">
          <div>
            <div className="text-xs font-medium text-[var(--sm-ink-muted)]">Prompt</div>
            <p className="mt-1 text-base font-medium text-[var(--sm-ink)]">{promptText}</p>
          </div>

          {!revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="inline-flex items-center justify-center gap-2 self-start rounded-lg bg-[var(--sm-ink)] px-4 py-2 text-xs font-semibold text-[var(--sm-bg)] hover:opacity-90"
            >
              <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
              Reveal answer (Space)
            </button>
          ) : (
            <>
              <div className="border-t border-[var(--sm-border)] pt-3">
                <div className="text-xs font-medium text-[var(--sm-ink-muted)]">Answer</div>
                <p className="mt-1 text-sm text-[var(--sm-ink)]">{answerText}</p>
              </div>
              {writable ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {RATINGS.map((r) => (
                    <button
                      key={r.value}
                      type="button"
                      disabled={busy}
                      onClick={() => void submitRating(r.value)}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${r.tone}`}
                    >
                      {r.label} ({r.keyHint})
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--sm-ink-muted)]">Read-only access: review ratings require edit permissions</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
