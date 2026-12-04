import { useState } from "react"
import { Archive, Calendar, Clock, Layers, Play, ShieldOff, Trash2, X } from "lucide-react"
import type { SpaceRole } from "@space-mango/spec"
import type { NebulaV5Runtime } from "./useNebulaV5Runtime"
import type { SpaceDetailResponse } from "./ui-types"

export type NebulaAssistantDrawerTab = "routines" | "memory" | "connectors"

export type NebulaAssistantDrawerProps = {
  open: boolean
  tab: NebulaAssistantDrawerTab
  onTabChange: (tab: NebulaAssistantDrawerTab) => void
  onClose: () => void
  nebulaV5: NebulaV5Runtime
  spaceDetail: SpaceDetailResponse | null
  currentRole: SpaceRole
  actorId?: string
}

export function NebulaAssistantDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  nebulaV5,
  spaceDetail,
  currentRole,
  actorId,
}: NebulaAssistantDrawerProps) {
  const [grantRecipientId, setGrantRecipientId] = useState("")

  if (!open) return null

  const routinesEnabled = import.meta.env.VITE_ENABLE_NEBULA_ROUTINES === "1"
  const effectiveTab: NebulaAssistantDrawerTab = !routinesEnabled && tab === "routines" ? "memory" : tab
  const activeSpaceId = spaceDetail?.space.id ?? null
  const activeSpaceName = spaceDetail?.space.name ?? "Current Space"
  const isOwner = currentRole === "owner"
  const spaceMembers = (spaceDetail?.members ?? []).filter((m) => m.role !== "owner")
  const primaryProviderLabel =
    nebulaV5.connectorContract?.activePrimaryProvider === "openrouter"
      ? "OpenRouter (Nemotron primary · Gemini backup)"
      : "Google Gemini (primary · OpenRouter Nemotron backup)"

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-black/30"
      role="dialog"
      aria-modal="true"
      aria-label="Agent Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex h-full w-full max-w-[440px] flex-col border-l border-slate-200 bg-white text-slate-900 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agent Settings
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Nebula manages these via chat — inspect or adjust anytime
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close Agent Settings"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-5 py-3">
          <div
            className={`grid ${routinesEnabled ? "grid-cols-3" : "grid-cols-2"} gap-1 rounded-lg bg-slate-100 p-1`}
            role="tablist"
          >
            {routinesEnabled && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === "routines"}
                className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-medium transition-colors ${
                  effectiveTab === "routines"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
                onClick={() => onTabChange("routines")}
              >
                <Clock size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Routines</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "memory"}
              className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-medium transition-colors ${
                effectiveTab === "memory"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
              onClick={() => onTabChange("memory")}
            >
              <Layers size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Memory & Access</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "connectors"}
              className={`flex items-center justify-center gap-2 rounded px-3 py-2 text-xs font-medium transition-colors ${
                effectiveTab === "connectors"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
              onClick={() => onTabChange("connectors")}
            >
              <Calendar size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Connected Tools</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {routinesEnabled && effectiveTab === "routines" && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                Ask Nebula in chat to schedule a briefing or check-in (for example, &ldquo;Check what needs my attention every morning at 8am&rdquo;). Routines only run once enabled.
              </p>

              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-medium text-slate-700">Active & paused routines</span>
                  <span className="tabular-nums">{nebulaV5.routines.length} configured</span>
                </div>
                {nebulaV5.routines.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                    No routines yet. Tell Nebula when you want a recurring summary and it will set one up for you.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                    {nebulaV5.routines.map((rt) => {
                      const busy = nebulaV5.routineBusyId === rt.id
                      return (
                        <li key={rt.id} className="space-y-2 p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium text-slate-900">
                                {rt.name}
                              </div>
                              <div className="mt-1 text-xs text-slate-500">
                                {rt.enabled ? "Active" : "Paused"} · {rt.scheduleExpr}
                                {rt.lastRunAt ? (
                                  <span className="tabular-nums">
                                    {" "}· Last run {new Date(rt.lastRunAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                disabled={busy || !rt.enabled}
                                onClick={() => void nebulaV5.runRoutineNow(rt.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Play size={16} strokeWidth={1.5} aria-hidden="true" />
                                <span>Run now</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void nebulaV5.toggleRoutine(rt.id, !rt.enabled)}
                                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                {rt.enabled ? "Pause" : "Resume"}
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-slate-600">{rt.purpose}</p>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {effectiveTab === "memory" && (
            <div className="space-y-5">
              <p className="text-xs leading-relaxed text-slate-600">
                Nebula automatically learns your preferences in conversation, updates conflicting facts over time, and tracks where each note came from. Say &ldquo;Forget&rdquo; in chat or remove any item below.
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-medium text-slate-700">What Nebula remembers</span>
                  <span className="tabular-nums">{nebulaV5.contextItems.length} active</span>
                </div>
                {nebulaV5.contextItems.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-4 text-center text-xs text-slate-500">
                    Nothing stored yet. Mention preferences in chat and Nebula will remember them with source tracking.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                    {nebulaV5.contextItems.map((item) => (
                      <li key={item.id} className="flex items-start justify-between gap-3 p-3">
                        <div className="min-w-0">
                          <p className="text-xs leading-relaxed text-slate-800">{item.summaryText}</p>
                          <div className="mt-1 text-xs text-slate-500">
                            {item.ownershipKind.replace(/_/g, " ")}
                            {item.sourceSpaceId ? " · Linked to Space" : " · Personal"}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={nebulaV5.contextBusyId === item.id}
                          onClick={() => void nebulaV5.forgetMemory(item.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                        >
                          <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>Forget</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {activeSpaceId && (
                <div className="space-y-3 rounded-2xl border border-slate-200 p-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      Shared-Space Assistant Access · {activeSpaceName}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Shared Spaces require both owner sharing and recipient permission. Revoking immediately blocks Nebula reads and cleans derived memories.
                    </p>
                  </div>

                  {isOwner ? (
                    <div className="space-y-2">
                      {spaceMembers.length > 0 ? (
                        <ul className="divide-y divide-slate-200 rounded border border-slate-200">
                          {spaceMembers.map((member) => (
                            <li
                              key={member.userId}
                              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-800">
                                  {member.name || member.email || member.userId}
                                </div>
                                <div className="text-xs text-slate-500">{member.role}</div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  type="button"
                                  disabled={nebulaV5.grantBusy}
                                  onClick={() =>
                                    void nebulaV5.updateSpaceGrant({
                                      spaceId: activeSpaceId,
                                      recipientUserId: member.userId,
                                      ownerShareEnabled: true,
                                    })
                                  }
                                  className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                                >
                                  Allow
                                </button>
                                <button
                                  type="button"
                                  disabled={nebulaV5.grantBusy}
                                  onClick={() => void nebulaV5.revokeSpaceGrant(activeSpaceId, member.userId)}
                                  className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
                                >
                                  <ShieldOff size={16} strokeWidth={1.5} aria-hidden="true" />
                                  <span>Revoke</span>
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={grantRecipientId}
                            onChange={(e) => setGrantRecipientId(e.target.value)}
                            placeholder="Collaborator user ID"
                            className="flex-1 rounded border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            disabled={nebulaV5.grantBusy || !grantRecipientId.trim()}
                            onClick={() =>
                              void nebulaV5.revokeSpaceGrant(activeSpaceId, grantRecipientId.trim())
                            }
                            className="rounded border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={nebulaV5.grantBusy || !actorId}
                        onClick={() =>
                          actorId &&
                          void nebulaV5.updateSpaceGrant({
                            spaceId: activeSpaceId,
                            recipientUserId: actorId,
                            recipientAssistantEnabled: true,
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Allow Nebula to use this Space
                      </button>
                      <button
                        type="button"
                        disabled={nebulaV5.grantBusy || !actorId}
                        onClick={() =>
                          actorId && void nebulaV5.revokeSpaceGrant(activeSpaceId, actorId)
                        }
                        className="inline-flex items-center gap-1 rounded border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        <ShieldOff size={16} strokeWidth={1.5} aria-hidden="true" />
                        <span>Exclude from Nebula</span>
                      </button>
                    </div>
                  )}

                  {isOwner && (
                    <div className="border-t border-slate-200 pt-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-medium text-slate-800">Close this Space</div>
                          <div className="text-xs text-slate-500">
                            Hides it from Nebula&apos;s active context while keeping all records and memories safe.
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={nebulaV5.spaceLifecycleBusy}
                          onClick={() => void nebulaV5.closeCurrentSpace(activeSpaceId)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Archive size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>{nebulaV5.spaceLifecycleBusy ? "Closing" : "Close Space"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {effectiveTab === "connectors" && (
            <div className="space-y-4">
              {nebulaV5.connectorContract ? (
                <>
                  <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold text-slate-900">
                        {nebulaV5.connectorContract.firstExternalExtension.name}
                      </div>
                      <span className="text-xs text-slate-500 tabular-nums">
                        Read-first · v{nebulaV5.connectorContract.contractVersion}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">
                      External credentials stay strictly on the server and never enter model prompts. Any external write action requires explicit host confirmation before execution.
                    </p>
                    <div className="space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-700">
                      <div>
                        <span className="text-slate-500">Planned capabilities:</span>{" "}
                        {nebulaV5.connectorContract.firstExternalExtension.capabilities
                          .map((c) => c.replace(/_/g, " "))
                          .join(" · ")}
                      </div>
                      <div>
                        <span className="text-slate-500">Revocation & reconnect:</span> Supported immediately
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
                    <div className="font-semibold text-slate-800">Model routing</div>
                    <div className="text-slate-600">{primaryProviderLabel}</div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500">Loading connector policy</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
