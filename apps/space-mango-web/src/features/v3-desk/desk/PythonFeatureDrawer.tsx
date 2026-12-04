import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Code2, Play, Square, X } from "lucide-react"
import {
  cancelRuntimeRunApi,
  executeRuntimeRunApi,
  listRuntimeRunsApi,
  promoteRuntimeRunApi,
  type RuntimeRunItem,
} from "../api-extensions"

export type PythonFeatureDrawerProps = {
  open: boolean
  onClose: () => void
  spaceId: string
  role: string
  actorId?: string
  onPromoted?: () => void
}

const DEFAULT_PYTHON_TEMPLATE = `def run(snapshot):
    # Read-only Space snapshot (entities & records).
    # Return summary, metrics, and optional typed Space blocks.
    counts = {eid: len(rows) for eid, rows in snapshot.get("records", {}).items()}
    total = sum(counts.values())
    return {
        "summary": f"Analyzed {total} active records across {len(counts)} list(s).",
        "metrics": [{"label": "Total Records", "value": total}],
        "blocks": []
    }
`

/**
 * Owner / Editor-only App-Private Python Feature Drawer (#20).
 * Never mounts or exposes runtime source/logs to Members, Viewers, or public share routes.
 */
export function PythonFeatureDrawer({
  open,
  onClose,
  spaceId,
  role,
  actorId,
  onPromoted,
}: PythonFeatureDrawerProps) {
  const isShaper = role === "owner" || role === "editor"
  const [name, setName] = useState("Space Analysis")
  const [sourceCode, setSourceCode] = useState(DEFAULT_PYTHON_TEMPLATE)
  const [runs, setRuns] = useState<RuntimeRunItem[]>([])
  const [latestApprovalToken, setLatestApprovalToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")
  const [statusMsg, setStatusMsg] = useState("")

  const loadRuns = useCallback(async () => {
    if (!open || !isShaper || !spaceId) return
    try {
      const res = await listRuntimeRunsApi(spaceId, actorId)
      setRuns(res.runs)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load runtime history")
    }
  }, [open, isShaper, spaceId, actorId])

  useEffect(() => {
    if (!open || !isShaper || !spaceId) return
    let cancelled = false
    listRuntimeRunsApi(spaceId, actorId)
      .then((res) => {
        if (!cancelled) setRuns(res.runs)
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Could not load runtime history")
      })
    return () => {
      cancelled = true
    }
  }, [open, isShaper, spaceId, actorId])

  // Hard consumer isolation: never render runtime UI for non-shapers
  if (!open || !isShaper) return null

  async function handleRun() {
    if (busy || !sourceCode.trim()) return
    setBusy(true)
    setErrorMsg("")
    setStatusMsg("")
    try {
      const res = await executeRuntimeRunApi(
        spaceId,
        { name: name.trim() || "Space Script", sourceCode, idempotencyKey: `run_${Date.now()}` },
        actorId,
      )
      setLatestApprovalToken(res.approvalToken || null)
      setStatusMsg(`Run ${res.run.status}. Validated diff hash ready for promotion`)
      await loadRuns()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Python run failed")
      await loadRuns()
    } finally {
      setBusy(false)
    }
  }

  async function handleCancel(runId: string) {
    setBusy(true)
    try {
      await cancelRuntimeRunApi(spaceId, runId, actorId)
      await loadRuns()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not cancel run")
    } finally {
      setBusy(false)
    }
  }

  async function handlePromote(run: RuntimeRunItem) {
    if (!run.diffHash || busy) return
    setBusy(true)
    setErrorMsg("")
    try {
      await promoteRuntimeRunApi(
        spaceId,
        run.id,
        { diffHash: run.diffHash, approvalToken: latestApprovalToken || undefined },
        actorId,
      )
      setStatusMsg("Validated output promoted to a new Space revision")
      await loadRuns()
      onPromoted?.()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not promote run output")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="App-Private Python Feature Studio"
      className="fixed inset-0 z-50 flex justify-end bg-stone-950/50"
    >
      <div className="flex h-full w-full max-w-xl flex-col gap-4 overflow-y-auto border-l border-stone-200 bg-white p-5">
        <div className="flex items-center justify-between border-b border-stone-200 pb-3">
          <div className="flex items-center gap-2 text-stone-900">
            <Code2 size={18} strokeWidth={1.5} aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Python Feature Studio</h2>
              <p className="text-xs text-stone-500">Owner/Editor only · Isolated sandbox · Zero outbound network</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Python studio"
            onClick={onClose}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100"
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="py-artifact-name" className="text-xs font-medium text-stone-700">
            Feature Name
          </label>
          <input
            id="py-artifact-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm text-stone-900"
          />

          <label htmlFor="py-source-editor" className="text-xs font-medium text-stone-700">
            Python Handler (run(snapshot))
          </label>
          <textarea
            id="py-source-editor"
            rows={10}
            value={sourceCode}
            onChange={(e) => setSourceCode(e.target.value)}
            spellCheck={false}
            className="rounded-lg border border-stone-300 bg-stone-950 p-3 font-mono text-xs text-stone-100"
          />

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRun()}
              className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-50"
            >
              <Play size={16} strokeWidth={1.5} aria-hidden="true" />
              {busy ? "Running in sandbox" : "Run in isolated sandbox"}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-stone-200 pt-3">
          <h3 className="text-xs font-semibold text-stone-500">Recent Runs</h3>
          {runs.length === 0 ? (
            <p className="text-xs text-stone-500">No runs yet for this Space</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {runs.map((run) => (
                <li key={run.id} className="rounded-2xl border border-stone-200 bg-stone-50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-stone-800">{run.id}</span>
                    <span className="rounded bg-stone-200 px-2 py-1 text-xs font-medium text-stone-700">
                      {run.status}
                    </span>
                  </div>
                  {run.diffJson?.summary && <p className="mt-1 text-stone-700">{run.diffJson.summary}</p>}
                  {run.errorMessage && <p className="mt-1 text-red-700">{run.errorMessage}</p>}
                  <div className="mt-2 flex items-center gap-2">
                    {(run.status === "queued" || run.status === "running") && (
                      <button
                        type="button"
                        onClick={() => void handleCancel(run.id)}
                        className="inline-flex items-center gap-1 rounded border border-red-300 bg-white px-2 py-1 text-xs font-medium text-red-700"
                      >
                        <Square size={16} strokeWidth={1.5} aria-hidden="true" />
                        Cancel
                      </button>
                    )}
                    {run.status === "succeeded" && run.diffHash && run.approvalStatus !== "consumed" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePromote(run)}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-3 py-1 text-xs font-medium text-stone-800 hover:bg-stone-100"
                      >
                        <CheckCircle2 size={16} strokeWidth={1.5} aria-hidden="true" />
                        Promote validated output
                      </button>
                    )}
                    {run.approvalStatus === "consumed" && (
                      <span className="text-xs font-medium text-emerald-700">Promoted</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
