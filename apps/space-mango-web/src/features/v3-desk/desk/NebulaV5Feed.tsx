import { useState } from "react"
import {
  Brain,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  LoaderCircle,
  Play,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react"
import type { NebulaV5AgentCard, NebulaV5Request, NebulaV5Routine } from "../api-nebula-v5"
import type { NebulaV5Runtime } from "./useNebulaV5Runtime"

export type NebulaV5FeedProps = {
  nebulaV5: NebulaV5Runtime
  onOpenSpace: (spaceId: string) => Promise<void>
}

function statusLabel(status: NebulaV5Request["status"]): string {
  switch (status) {
    case "queued":
      return "Queued"
    case "running":
      return "Working…"
    case "committing":
      return "Saving…"
    case "awaiting_confirmation":
      return "Needs confirmation"
    case "completed":
      return "Done"
    case "cancelled":
      return "Cancelled"
    case "conflict":
      return "Updated elsewhere"
    case "failed":
      return "Could not complete"
    case "clarifying":
      return "Needs detail"
    default:
      return status
  }
}

function RoutineInlineRow({
  routine,
  cadenceLabel,
  lastRunSummary,
  nebulaV5,
}: {
  routine: NebulaV5Routine
  cadenceLabel?: string
  lastRunSummary?: string | null
  nebulaV5: NebulaV5Runtime
}) {
  const liveRoutine = nebulaV5.routines.find((r) => r.id === routine.id) ?? routine
  const busy = nebulaV5.routineBusyId === liveRoutine.id

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Clock size={12} className="shrink-0 text-slate-500" aria-hidden="true" />
            <span className="truncate">{liveRoutine.name}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {liveRoutine.enabled ? "Active" : "Paused"} · {cadenceLabel || liveRoutine.scheduleExpr}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {liveRoutine.enabled ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void nebulaV5.runRoutineNow(liveRoutine.id)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Play size={10} aria-hidden="true" />
                <span>Run now</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void nebulaV5.toggleRoutine(liveRoutine.id, false)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Pause
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void nebulaV5.toggleRoutine(liveRoutine.id, true)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Check size={11} aria-hidden="true" />
              <span>{busy ? "Enabling…" : "Enable"}</span>
            </button>
          )}
        </div>
      </div>
      {lastRunSummary && (
        <p className="text-[11px] leading-relaxed text-slate-600">{lastRunSummary}</p>
      )}
    </div>
  )
}

function AgentActionCard({
  card,
  nebulaV5,
  forgottenIds,
  onForgetMemory,
  onOpenSpace,
}: {
  card: NebulaV5AgentCard
  nebulaV5: NebulaV5Runtime
  forgottenIds: Set<string>
  onForgetMemory: (id: string) => Promise<void>
  onOpenSpace: (spaceId: string) => Promise<void>
}) {
  if (card.kind === "routine") {
    return (
      <RoutineInlineRow
        routine={card.routine}
        cadenceLabel={card.cadenceLabel}
        lastRunSummary={card.lastRunSummary}
        nebulaV5={nebulaV5}
      />
    )
  }

  if (card.kind === "routine_list") {
    if (card.routines.length === 0) return null
    return (
      <div className="space-y-1.5">
        {card.routines.slice(0, 5).map((rt) => (
          <RoutineInlineRow key={rt.id} routine={rt} nebulaV5={nebulaV5} />
        ))}
      </div>
    )
  }

  if (card.kind === "memory") {
    if (card.items.length === 0) return null
    const headerLabel =
      card.mode === "superseded"
        ? "Memory updated"
        : card.mode === "forgotten"
          ? "Forgotten"
          : card.mode === "recalled"
            ? "Active memory"
            : "Remembered"
    return (
      <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
          <Brain size={12} className="text-slate-500" aria-hidden="true" />
          <span>{headerLabel}</span>
        </div>
        <ul className="divide-y divide-slate-200/70">
          {card.items.slice(0, 6).map((item) => {
            const isForgotten = card.mode === "forgotten" || forgottenIds.has(item.id)
            const busy = nebulaV5.contextBusyId === item.id
            return (
              <li key={item.id} className="flex items-start justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className={`text-xs leading-snug ${isForgotten ? "text-slate-400 line-through" : "text-slate-800"}`}>
                    {item.summaryText}
                  </p>
                  {item.ownershipKind && (
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {item.ownershipKind.replace(/_/g, " ")}
                      {item.sourceSpaceId ? " · Space context" : " · Personal"}
                    </div>
                  )}
                </div>
                {!isForgotten && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onForgetMemory(item.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                  >
                    <Trash2 size={10} aria-hidden="true" />
                    <span>Forget</span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  if (card.kind === "access") {
    const isRevoked = card.mode === "revoked"
    return (
      <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            {isRevoked ? (
              <ShieldOff size={12} className="text-rose-600" aria-hidden="true" />
            ) : (
              <ShieldCheck size={12} className="text-emerald-700" aria-hidden="true" />
            )}
            <span>
              {isRevoked ? "Access revoked" : "Access updated"} · {card.spaceTitle}
            </span>
          </div>
          {!isRevoked && card.spaceId && (
            <button
              type="button"
              onClick={() => void onOpenSpace(card.spaceId)}
              className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
            >
              Open
            </button>
          )}
        </div>
        {isRevoked && (
          <div className="text-[11px] text-slate-600 tabular-nums">
            {card.invalidatedContextCount ?? 0} derived note(s) cleaned · {card.pausedRoutinesCount ?? 0} linked routine(s) paused
          </div>
        )}
      </div>
    )
  }

  if (card.kind === "connector") {
    const ext = card.contract.firstExternalExtension
    return (
      <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Calendar size={12} className="text-slate-500" aria-hidden="true" />
            <span>{ext.name}</span>
          </div>
          <span className="text-[11px] text-slate-500">Read-first</span>
        </div>
        <div className="text-[11px] text-slate-600">
          {ext.capabilities.map((c) => c.replace(/_/g, " ")).join(" · ")}
        </div>
        <div className="text-[11px] text-slate-500">
          Credentials stay server-side · External writes always require your confirmation
        </div>
      </div>
    )
  }

  return null
}

export function NebulaV5Feed({ nebulaV5, onOpenSpace }: NebulaV5FeedProps) {
  const { pendingConfirmations, requests, latestPreviewCheckpoint, confirmationBusyId } = nebulaV5
  const [forgottenIds, setForgottenIds] = useState<Set<string>>(() => new Set())
  const recent = requests.slice(0, 8)

  if (pendingConfirmations.length === 0 && recent.length === 0) {
    return null
  }

  async function handleForgetInline(id: string) {
    await nebulaV5.forgetMemory(id)
    setForgottenIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }

  return (
    <div className="mb-3 space-y-2.5">
      {pendingConfirmations.map((req) => {
        const confirmationId = req.result?.confirmationId || req.result?.confirmation?.id
        if (!confirmationId) return null
        const busy = confirmationBusyId === confirmationId
        return (
          <div
            key={confirmationId}
            className="rounded-xl border border-amber-300 bg-amber-50/70 p-3 text-slate-900"
            role="region"
            aria-label="Action confirmation required"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert size={15} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900">Confirm action</div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-700">
                  {req.result?.confirmation?.summaryText || req.result?.reply || req.promptText}
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void nebulaV5.approveConfirmation(req)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Check size={12} aria-hidden="true" />
                    <span>{busy ? "Confirming…" : "Confirm"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void nebulaV5.rejectConfirmation(req)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <X size={12} aria-hidden="true" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })}

      {recent.map((req) => {
        if (req.status === "awaiting_confirmation") return null
        const isActive = req.status === "queued" || req.status === "running" || req.status === "committing"
        const targetSpaceId =
          req.result?.createdSpaceId ||
          req.result?.reusedSpaceId ||
          req.result?.spaceId ||
          null
        const changes = Array.isArray(req.result?.changes) ? req.result.changes : []
        const attentionItems = Array.isArray(req.result?.attentionItems) ? req.result.attentionItems : []
        const agentCard = req.result?.agentCard ?? null

        return (
          <div
            key={req.id}
            className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-slate-900"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs font-medium text-slate-800">{req.promptText}</div>
              <span className="shrink-0 text-[11px] font-medium text-slate-500">
                {statusLabel(req.status)}
              </span>
            </div>

            {isActive && (
              <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <LoaderCircle size={12} className="animate-spin" aria-hidden="true" />
                  <span>
                    {typeof latestPreviewCheckpoint?.message === "string"
                      ? latestPreviewCheckpoint.message
                      : "Working on your request…"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void nebulaV5.cancelActive(req.id)}
                  className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              </div>
            )}

            {req.result?.reply && (
              <p className="text-xs leading-relaxed text-slate-700">{req.result.reply}</p>
            )}

            {req.errorMessage && (
              <p className="text-xs text-rose-700">{req.errorMessage}</p>
            )}

            {agentCard && (
              <AgentActionCard
                card={agentCard}
                nebulaV5={nebulaV5}
                forgottenIds={forgottenIds}
                onForgetMemory={handleForgetInline}
                onOpenSpace={onOpenSpace}
              />
            )}

            {changes.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600">
                {changes.slice(0, 4).map((ch, idx) => (
                  <li key={idx}>{ch}</li>
                ))}
              </ul>
            )}

            {attentionItems.length > 0 && (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/70">
                {attentionItems.slice(0, 4).map((it) => (
                  <li key={`${it.spaceId}:${it.recordId}`} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                    <span className="min-w-0 truncate text-slate-700">
                      <span className="font-medium text-slate-900">{it.spaceTitle}</span> · {it.summary}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onOpenSpace(it.spaceId)}
                      className="shrink-0 font-medium text-slate-600 hover:text-slate-900"
                    >
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {targetSpaceId && !agentCard && (
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => void onOpenSpace(targetSpaceId)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <ExternalLink size={11} aria-hidden="true" />
                  <span>Open Space</span>
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
