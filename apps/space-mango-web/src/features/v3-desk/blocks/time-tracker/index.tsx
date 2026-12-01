import { useCallback, useEffect, useState } from "react"
import { Play, Square, Timer } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"
import { canWriteAccess } from "../shared/formatters"
import {
  correctTimeSessionApi,
  listTimeSessionsApi,
  startTimeSessionApi,
  stopTimeSessionApi,
  type TimeSessionItem,
} from "../../api-extensions"

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const hrs = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  return [hrs, mins, secs].map((n) => String(n).padStart(2, "0")).join(":")
}

export default function TimeTrackerBlock({
  block,
  access,
  effectiveSpaceId,
  effectiveReadOnly,
  actorId,
}: BlockComponentProps<SpaceBlockFor<"time-tracker">>) {
  const writable = canWriteAccess(access, effectiveReadOnly)
  const [sessions, setSessions] = useState<TimeSessionItem[]>([])
  const [active, setActive] = useState<TimeSessionItem | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const [correctingId, setCorrectingId] = useState<string | null>(null)
  const [correctMinutes, setCorrectMinutes] = useState("")
  const [correctNote, setCorrectNote] = useState("")

  const loadSessions = useCallback(async () => {
    if (!effectiveSpaceId) return
    try {
      const res = await listTimeSessionsApi(effectiveSpaceId, actorId)
      setSessions(res.sessions)
      setActive(res.activeSession)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load time sessions.")
    }
  }, [effectiveSpaceId, actorId])

  useEffect(() => {
    if (!effectiveSpaceId) return
    let cancelled = false
    listTimeSessionsApi(effectiveSpaceId, actorId)
      .then((res) => {
        if (cancelled) return
        setSessions(res.sessions)
        setActive(res.activeSession)
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Could not load time sessions.")
      })
    return () => {
      cancelled = true
    }
  }, [effectiveSpaceId, actorId])

  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active])

  async function handleStart() {
    if (!writable || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      const idem = `start_${effectiveSpaceId}_${Date.now()}`
      const res = await startTimeSessionApi(
        effectiveSpaceId,
        { entityId: block.props.entityId, idempotencyKey: idem },
        actorId,
      )
      setActive(res.session)
      await loadSessions()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start timer.")
    } finally {
      setBusy(false)
    }
  }

  async function handleStop() {
    if (!writable || !active || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      const idem = `stop_${active.id}`
      await stopTimeSessionApi(effectiveSpaceId, active.id, { idempotencyKey: idem }, actorId)
      setActive(null)
      await loadSessions()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not stop timer.")
    } finally {
      setBusy(false)
    }
  }

  async function handleCorrection(session: TimeSessionItem) {
    const mins = Number(correctMinutes)
    if (!Number.isFinite(mins) || mins < 0) return
    setBusy(true)
    setErrorMsg("")
    try {
      await correctTimeSessionApi(
        effectiveSpaceId,
        session.id,
        {
          correctionSeconds: Math.round(mins * 60),
          correctionNote: correctNote.trim() || "Manual adjustment",
          expectedVersion: session.version,
        },
        actorId,
      )
      setCorrectingId(null)
      setCorrectMinutes("")
      setCorrectNote("")
      await loadSessions()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save correction.")
    } finally {
      setBusy(false)
    }
  }

  const liveElapsedSeconds = active
    ? Math.max(0, Math.floor((nowMs - Date.parse(active.startedAtUtc)) / 1000))
    : 0

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Timer size={16} className="text-amber-600" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-stone-900">{block.props.title || "Time Tracker"}</h3>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-lg font-semibold text-stone-900" aria-live="polite">
            {formatDuration(liveElapsedSeconds)}
          </span>
          {writable &&
            (active ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStop()}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Square size={12} aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStart()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <Play size={12} aria-hidden="true" />
                Start
              </button>
            ))}
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="rounded-lg border border-dashed border-stone-200 p-4 text-center text-xs text-stone-500">
          No logged sessions yet. Start the timer to track elapsed time durably on the server.
        </div>
      ) : (
        <ul className="divide-y divide-stone-100" role="list">
          {sessions.slice(0, 10).map((s) => (
            <li key={s.id} className="flex flex-col gap-1.5 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-stone-800">
                    {s.status === "active" ? "Running since " : ""}
                    {s.startedAtUtc.slice(0, 16).replace("T", " ")} UTC
                  </span>
                  {s.correctionNote && (
                    <span className="ml-2 text-stone-500">· Adjusted ({s.correctionNote})</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-stone-900">
                    {s.status === "active" ? formatDuration(liveElapsedSeconds) : formatDuration(s.elapsedSeconds)}
                  </span>
                  {writable && s.status === "stopped" && (
                    <button
                      type="button"
                      className="rounded border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 hover:bg-stone-100"
                      onClick={() => {
                        setCorrectingId(correctingId === s.id ? null : s.id)
                        setCorrectMinutes(String(Math.round(s.elapsedSeconds / 60)))
                        setCorrectNote(s.correctionNote || "")
                      }}
                    >
                      Adjust
                    </button>
                  )}
                </div>
              </div>
              {correctingId === s.id && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-stone-50 p-2">
                  <input
                    type="number"
                    min={0}
                    value={correctMinutes}
                    onChange={(e) => setCorrectMinutes(e.target.value)}
                    placeholder="Minutes"
                    className="w-24 rounded border border-stone-300 px-2 py-1 text-xs"
                  />
                  <input
                    type="text"
                    value={correctNote}
                    onChange={(e) => setCorrectNote(e.target.value)}
                    placeholder="Reason for adjustment"
                    className="flex-1 rounded border border-stone-300 px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCorrection(s)}
                    className="rounded bg-stone-900 px-2.5 py-1 text-xs font-medium text-white"
                  >
                    Save
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
