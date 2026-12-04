import { useCallback, useEffect, useState, type FormEvent } from "react"
import { MessageSquare, Send } from "lucide-react"
import {
  addRecordCommentApi,
  listRecordActivityApi,
  type RecordActivityItem,
} from "../../api-extensions"

export type RecordActivityPanelProps = {
  spaceId: string
  recordId: string
  readOnly?: boolean
  actorId?: string
}

export function RecordActivityPanel({ spaceId, recordId, readOnly = false, actorId }: RecordActivityPanelProps) {
  const [items, setItems] = useState<RecordActivityItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [commentText, setCommentText] = useState("")
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")

  const loadPage = useCallback(
    async (cursor?: string | null, append = false) => {
      if (!spaceId || !recordId) return
      try {
        const res = await listRecordActivityApi(spaceId, recordId, cursor, actorId)
        setItems((prev) => (append ? [...prev, ...res.items] : res.items))
        setNextCursor(res.nextCursor)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load record activity.")
      }
    },
    [spaceId, recordId, actorId],
  )

  useEffect(() => {
    if (!spaceId || !recordId) return
    let cancelled = false
    listRecordActivityApi(spaceId, recordId, null, actorId)
      .then((res) => {
        if (cancelled) return
        setItems(res.items)
        setNextCursor(res.nextCursor)
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Could not load record activity.")
      })
    return () => {
      cancelled = true
    }
  }, [spaceId, recordId, actorId])

  async function handlePost(e: FormEvent) {
    e.preventDefault()
    if (readOnly || !commentText.trim() || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      await addRecordCommentApi(spaceId, recordId, commentText.trim(), actorId)
      setCommentText("")
      await loadPage(null, false)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not post comment.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-[var(--sm-ink)]">
        <MessageSquare size={16} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
        <span>Activity & comments</span>
      </div>

      {errorMsg && (
        <div role="alert" className="text-xs text-[var(--v3-danger)]">
          {errorMsg}
        </div>
      )}

      {!readOnly && (
        <form onSubmit={(e) => void handlePost(e)} className="flex gap-2">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Add a note or comment"
            disabled={busy}
            className="flex-1 rounded-lg border border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-3 py-2 text-xs text-[var(--sm-ink)] placeholder:text-[var(--sm-ink-muted)]"
          />
          <button
            type="submit"
            disabled={busy || !commentText.trim()}
            aria-label="Post comment"
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--sm-ink)] px-3 py-2 text-xs font-medium text-[var(--sm-bg)] hover:opacity-90 disabled:opacity-50"
          >
            <Send size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </form>
      )}

      {items.length === 0 ? (
        <p className="text-xs text-[var(--sm-ink-muted)]">No activity recorded yet</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface)] px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-[var(--sm-ink-muted)]">
                <span className="font-medium text-[var(--sm-ink)]">{item.actorName || item.actorUserId}</span>
                <span>{item.createdAt.slice(0, 16).replace("T", " ")}</span>
              </div>
              {item.kind === "comment" ? (
                <p className="mt-1 text-[var(--sm-ink)]">{item.body}</p>
              ) : (
                <p className="mt-1 text-xs text-[var(--sm-ink-muted)]">{item.action}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          onClick={() => void loadPage(nextCursor, true)}
          className="self-start text-xs font-medium text-[var(--sm-accent)] hover:underline"
        >
          Load older activity
        </button>
      )}
    </section>
  )
}
