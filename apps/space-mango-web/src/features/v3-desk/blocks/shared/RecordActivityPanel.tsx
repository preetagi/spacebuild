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
    <section className="flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50/70 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-700">
        <MessageSquare size={14} className="text-amber-600" aria-hidden="true" />
        <span>Activity & comments</span>
      </div>

      {errorMsg && (
        <div role="alert" className="text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {!readOnly && (
        <form onSubmit={(e) => void handlePost(e)} className="flex gap-1.5">
          <input
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Add a note or comment…"
            disabled={busy}
            className="flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900 placeholder:text-stone-400"
          />
          <button
            type="submit"
            disabled={busy || !commentText.trim()}
            aria-label="Post comment"
            className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
          >
            <Send size={12} aria-hidden="true" />
          </button>
        </form>
      )}

      {items.length === 0 ? (
        <p className="text-xs text-stone-500">No activity recorded yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border border-stone-200/80 bg-white px-2.5 py-1.5 text-xs">
              <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                <span className="font-medium text-stone-700">{item.actorName || item.actorUserId}</span>
                <span>{item.createdAt.slice(0, 16).replace("T", " ")}</span>
              </div>
              {item.kind === "comment" ? (
                <p className="mt-0.5 text-stone-800">{item.body}</p>
              ) : (
                <p className="mt-0.5 text-[11px] italic text-stone-500">{item.action}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <button
          type="button"
          onClick={() => void loadPage(nextCursor, true)}
          className="self-start text-xs font-medium text-amber-700 hover:underline"
        >
          Load older activity
        </button>
      )}
    </section>
  )
}
