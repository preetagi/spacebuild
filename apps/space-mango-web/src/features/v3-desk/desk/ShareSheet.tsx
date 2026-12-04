import { useState, type FormEvent } from "react"
import { Check, Copy, Inbox, Link2, Share2, Trash2, Users, X } from "lucide-react"
import { track } from "@/lib/track"
import type {
  CardAccess as CardAccessLevel,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceRole,
} from "@space-mango/spec"
import type { PresenceMember } from "../realtime"
import { accessLabel, canShapeRole, roleLabel } from "./desk-helpers"
import type {
  InboxNotification,
  PendingTask,
  ShareLinkInfo,
  SpaceDetailResponse,
} from "./ui-types"

export type ShareSheetProps = {
  shareMenuOpen: boolean
  spaceDetail: SpaceDetailResponse | null
  activeDocument: SpaceDocumentV3 | null
  currentRole: SpaceRole
  isShareView: boolean
  viewTogether: boolean
  onlineMembers: PresenceMember[]
  pendingTasks: PendingTask[]
  inboxNotifications: InboxNotification[]
  totalApprovalBadge: number
  approvalBusyId: string | null
  inviteEmail: string
  inviteRole: "editor" | "member" | "viewer"
  inviteBusy: boolean
  memberBusyId: string | null
  shareAccess: "view" | "use"
  shareRemixable: boolean
  shareIncludeSampleData?: boolean
  shareBusy: boolean
  copiedLinkId: string | null
  remixBusy: boolean
  onToggleMenu: () => void
  onCloseMenu: () => void
  onToggleViewTogether: () => void
  onApprovalDecision: (task: PendingTask, decision: "approve" | "reject") => Promise<void>
  onInviteEmailChange: (value: string) => void
  onInviteRoleChange: (role: "editor" | "member" | "viewer") => void
  onInviteMember: (e: FormEvent) => Promise<void>
  onChangeMemberRole: (userId: string, role: "editor" | "member" | "viewer") => Promise<void>
  onRemoveMember: (userId: string) => Promise<void>
  onUpdateCardAccess: (card: CardSpec, role: SpaceRole, level: CardAccessLevel) => Promise<void>
  onShareAccessChange: (access: "view" | "use") => void
  onShareRemixableChange: (remixable: boolean) => void
  onShareIncludeSampleDataChange?: (includeSampleData: boolean) => void
  onCreateShareLink: (options?: { includeSampleData?: boolean }) => Promise<void>
  onCopyLink: (link: ShareLinkInfo) => Promise<void>
  onRevokeShareLink: (linkId: string) => Promise<void>
  onMakeItYours: () => Promise<void>
}

export function ShareSheet({
  shareMenuOpen,
  spaceDetail,
  activeDocument,
  currentRole,
  isShareView,
  viewTogether,
  onlineMembers,
  pendingTasks,
  inboxNotifications,
  totalApprovalBadge,
  approvalBusyId,
  inviteEmail,
  inviteRole,
  inviteBusy,
  memberBusyId,
  shareAccess,
  shareRemixable,
  shareIncludeSampleData,
  shareBusy,
  copiedLinkId,
  remixBusy,
  onToggleMenu,
  onCloseMenu,
  onToggleViewTogether,
  onApprovalDecision,
  onInviteEmailChange,
  onInviteRoleChange,
  onInviteMember,
  onChangeMemberRole,
  onRemoveMember,
  onUpdateCardAccess,
  onShareAccessChange,
  onShareRemixableChange,
  onShareIncludeSampleDataChange,
  onCreateShareLink,
  onCopyLink,
  onRevokeShareLink,
  onMakeItYours,
}: ShareSheetProps) {
  const [localIncludeSampleData, setLocalIncludeSampleData] = useState(false)
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null)
  const includeSampleData = shareIncludeSampleData ?? localIncludeSampleData
  const cardAccessRoles = ["editor", "member", "viewer"] as const

  async function handleCopyInviteLink(inviteId: string, inviteUrl: string) {
    const fullUrl =
      inviteUrl.startsWith("/") && typeof window !== "undefined"
        ? new URL(inviteUrl, window.location.origin).toString()
        : inviteUrl
    try {
      await navigator.clipboard?.writeText(fullUrl)
    } catch {
      // Clipboard may be unavailable in non-secure contexts
    }
    setCopiedInviteId(inviteId)
    if (spaceDetail) {
      track("share_link_created", { spaceId: spaceDetail.space.id, source: "pending_invite" })
    }
    window.setTimeout(() => {
      setCopiedInviteId((prev) => (prev === inviteId ? null : prev))
    }, 2000)
  }

  return (
    <div className="v3-corner-anchor v3-corner-anchor--right">
      <button
        type="button"
        className="v3-corner-pill"
        aria-expanded={shareMenuOpen}
        aria-haspopup="dialog"
        onClick={onToggleMenu}
      >
        <Share2 size={16} strokeWidth={1.5} aria-hidden="true" />
        <span>Share</span>
        {viewTogether && (
          <span className="v3-together-dot" aria-label="View together is active" />
        )}
        {currentRole === "owner" && totalApprovalBadge > 0 && (
          <span
            className="v3-badge-count"
            style={{ fontVariantNumeric: "tabular-nums" }}
            aria-label={`${totalApprovalBadge} approvals waiting`}
          >
            {totalApprovalBadge}
          </span>
        )}
      </button>

      {shareMenuOpen && (
        <div className="v3-popover v3-popover--right" role="dialog" aria-label="Share and approvals">
          <div className="v3-popover-header">
            <span className="v3-popover-eyebrow">Share &amp; Together</span>
            <button
              type="button"
              className="v3-icon-btn"
              aria-label="Close Share menu"
              onClick={onCloseMenu}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <div className="v3-popover-section">
            <div className="v3-together-card">
              <div>
                <div className="v3-together-title">
                  <Users size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>View together</span>
                </div>
                <p className="v3-together-desc">
                  {viewTogether
                    ? "Synced view is on for invited friends and teammates."
                    : "Browse together in real time while keeping private Chat separate."}
                </p>
              </div>
              <button
                type="button"
                className={`v3-toggle-pill ${viewTogether ? "v3-toggle-pill--open" : ""}`}
                aria-pressed={viewTogether}
                onClick={onToggleViewTogether}
              >
                {viewTogether ? "On" : "Off"}
              </button>
            </div>
            {viewTogether &&
              spaceDetail &&
              (onlineMembers.length > 0 || spaceDetail.members.length > 0) && (
                <div className="v3-presence-strip" aria-label="Viewing together">
                  {(onlineMembers.length > 0 ? onlineMembers : spaceDetail.members)
                    .slice(0, 6)
                    .map((m) => (
                      <span key={m.userId} className="v3-presence-avatar" title={m.name}>
                        {m.avatarInitials || m.name.slice(0, 2).toUpperCase()}
                      </span>
                    ))}
                  <span className="v3-presence-label" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {onlineMembers.length > 0
                      ? `${onlineMembers.length} live on this Space`
                      : "Live on this Space"}
                  </span>
                </div>
              )}
          </div>

          {currentRole === "owner" &&
            (pendingTasks.length > 0 || inboxNotifications.length > 0) && (
              <div className="v3-popover-section">
                <h2 className="v3-popover-heading">
                  <Inbox size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>Approvals Inbox ({totalApprovalBadge})</span>
                </h2>
                <ul className="v3-approval-list">
                  {pendingTasks.map((task) => (
                    <li key={task.id} className="v3-approval-item">
                      <div className="v3-approval-copy">
                        <strong>{task.title}</strong>
                        <p>{task.summary}</p>
                        {task.requestedByName && (
                          <span className="v3-attribution-pill">From {task.requestedByName}</span>
                        )}
                      </div>
                      <div className="v3-approval-actions">
                        <button
                          type="button"
                          className="v3-btn v3-btn--primary-xs"
                          disabled={approvalBusyId === task.id}
                          onClick={() => void onApprovalDecision(task, "approve")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="v3-btn v3-btn--ghost-xs"
                          disabled={approvalBusyId === task.id}
                          onClick={() => void onApprovalDecision(task, "reject")}
                        >
                          Decline
                        </button>
                      </div>
                    </li>
                  ))}
                  {pendingTasks.length === 0 &&
                    inboxNotifications.slice(0, 3).map((note) => (
                      <li key={note.id} className="v3-approval-item">
                        <div className="v3-approval-copy">
                          <strong>{note.title}</strong>
                          <p>{note.body}</p>
                        </div>
                      </li>
                    ))}
                </ul>
              </div>
            )}

          {spaceDetail && !isShareView && (
            <div className="v3-popover-section">
              <h2 className="v3-popover-heading">
                <Users size={16} strokeWidth={1.5} aria-hidden="true" />
                <span style={{ fontVariantNumeric: "tabular-nums" }}>People in this Space ({spaceDetail.members.length})</span>
              </h2>
              <ul className="v3-member-list">
                {spaceDetail.members.map((rawMember) => {
                  const member = rawMember as typeof rawMember & {
                    pending?: boolean
                    inviteUrl?: string
                  }
                  return (
                    <li key={member.userId} className="v3-member-row">
                      <div className="v3-member-meta">
                        <span className="v3-member-name">
                          {member.name}
                          {member.pending && (
                            <span className="v3-role-chip" style={{ marginLeft: "8px" }}>
                              Pending
                            </span>
                          )}
                        </span>
                        {member.email && <span className="v3-member-email">{member.email}</span>}
                      </div>
                      <div className="v3-member-controls">
                        {member.pending && member.inviteUrl && (
                          <button
                            type="button"
                            className="v3-btn v3-btn--ghost-xs"
                            onClick={() =>
                              void handleCopyInviteLink(member.userId, member.inviteUrl!)
                            }
                          >
                            {copiedInviteId === member.userId ? (
                              <>
                                <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
                                <span>Copy invite link</span>
                              </>
                            )}
                          </button>
                        )}
                        {currentRole === "owner" && member.role !== "owner" ? (
                          <>
                            <select
                              aria-label={`Role for ${member.name}`}
                              className="v3-select v3-select--compact"
                              disabled={memberBusyId === member.userId}
                              value={member.role}
                              onChange={(e) =>
                                void onChangeMemberRole(
                                  member.userId,
                                  e.target.value as "editor" | "member" | "viewer",
                                )
                              }
                            >
                              <option value="editor">Co-editor</option>
                              <option value="member">Team member</option>
                              <option value="viewer">Viewer</option>
                            </select>
                            <button
                              type="button"
                              className="v3-icon-btn"
                              aria-label={`Remove ${member.name}`}
                              disabled={memberBusyId === member.userId}
                              onClick={() => void onRemoveMember(member.userId)}
                            >
                              <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          </>
                        ) : (
                          <span className="v3-role-chip">{roleLabel(member.role)}</span>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>

              {currentRole === "owner" && (
                <form className="v3-invite-form" onSubmit={(e) => void onInviteMember(e)}>
                  <label className="v3-sr-only" htmlFor="v3-invite-email">
                    Teammate email or user ID
                  </label>
                  <input
                    id="v3-invite-email"
                    type="text"
                    className="v3-input"
                    placeholder="Email or user ID"
                    value={inviteEmail}
                    onChange={(e) => onInviteEmailChange(e.target.value)}
                    disabled={inviteBusy}
                  />
                  <select
                    aria-label="Invited role"
                    className="v3-select v3-select--compact"
                    value={inviteRole}
                    onChange={(e) =>
                      onInviteRoleChange(e.target.value as "editor" | "member" | "viewer")
                    }
                    disabled={inviteBusy}
                  >
                    <option value="editor">Co-editor</option>
                    <option value="member">Team member</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button
                    type="submit"
                    className="v3-btn v3-btn--primary-xs"
                    disabled={inviteBusy || !inviteEmail.trim()}
                  >
                    {inviteBusy ? "Inviting" : "Invite"}
                  </button>
                </form>
              )}
            </div>
          )}

          {currentRole === "owner" && activeDocument && (
            <div className="v3-popover-section">
              <h2 className="v3-popover-heading">Card Access</h2>
              <ul className="v3-card-access-list">
                {activeDocument.cards.map((card) => (
                  <li
                    key={card.id}
                    className="v3-card-access-row"
                    style={{ flexDirection: "column", alignItems: "stretch", gap: "8px" }}
                  >
                    <span className="v3-card-toggle-title">{card.title}</span>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                        gap: "8px",
                      }}
                    >
                      {cardAccessRoles.map((role) => (
                        <label
                          key={role}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: "4px",
                            fontSize: "0.75rem",
                            color: "var(--v3-body)",
                          }}
                        >
                          <span>{roleLabel(role)}</span>
                          <select
                            aria-label={`${roleLabel(role)} access for ${card.title}`}
                            className="v3-select v3-select--compact"
                            value={card.permissions[role] ?? "none"}
                            onChange={(e) =>
                              void onUpdateCardAccess(
                                card,
                                role,
                                e.target.value as CardAccessLevel,
                              )
                            }
                          >
                            {(["none", "view", "use", "shape"] as const).map((lvl) => (
                              <option key={lvl} value={lvl}>
                                {accessLabel(lvl)}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {spaceDetail && (
            <div className="v3-popover-section">
              <h2 className="v3-popover-heading">
                <Link2 size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Share Link</span>
              </h2>
              {canShapeRole(currentRole) && (
                <div className="v3-share-creator">
                  <div className="v3-share-options">
                    <select
                      aria-label="Link access level"
                      className="v3-select v3-select--compact"
                      value={shareAccess}
                      onChange={(e) => onShareAccessChange(e.target.value as "view" | "use")}
                    >
                      <option value="view">Can view</option>
                      <option value="use">Can use</option>
                    </select>
                    <label className="v3-checkbox-inline">
                      <input
                        type="checkbox"
                        checked={shareRemixable}
                        onChange={(e) => onShareRemixableChange(e.target.checked)}
                      />
                      <span>Allow Make it yours</span>
                    </label>
                  </div>
                  {shareRemixable && (
                    <label className="v3-checkbox-inline">
                      <input
                        type="checkbox"
                        checked={includeSampleData}
                        onChange={(e) => {
                          const next = e.target.checked
                          setLocalIncludeSampleData(next)
                          onShareIncludeSampleDataChange?.(next)
                        }}
                      />
                      <span>Include starter rows when copied</span>
                    </label>
                  )}
                  <button
                    type="button"
                    className="v3-btn v3-btn--primary"
                    disabled={shareBusy}
                    onClick={() => void onCreateShareLink({ includeSampleData })}
                  >
                    {shareBusy ? "Creating" : "Create link"}
                  </button>
                </div>
              )}

              {spaceDetail.shareLinks.length > 0 && (
                <ul className="v3-share-links-list">
                  {spaceDetail.shareLinks.map((link) => {
                    const hasRealPath = Boolean(link.urlPath && !link.urlPath.startsWith("/s/shr_"))
                    const linkWithSample = link as ShareLinkInfo & { includeSampleData?: boolean }
                    const fullUrl =
                      hasRealPath && typeof window !== "undefined"
                        ? new URL(link.urlPath, window.location.origin).toString()
                        : link.urlPath || ""
                    return (
                      <li key={link.id} className="v3-share-link-row">
                        <div className="v3-share-link-meta">
                          {hasRealPath ? (
                            <a
                              href={fullUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="v3-share-link-url"
                            >
                              <code>{fullUrl}</code>
                            </a>
                          ) : (
                            <span className="v3-muted-note">
                              Active link (click Create link for a fresh copyable URL)
                            </span>
                          )}
                          <span>
                            {link.access === "use" ? "Can use" : "Can view"}
                            {link.remixable ? " · Make it yours on" : ""}
                            {linkWithSample.includeSampleData ? " · With starter rows" : ""}
                          </span>
                        </div>
                        <div className="v3-row-btn-group">
                          {hasRealPath && (
                            <button
                              type="button"
                              className="v3-btn v3-btn--ghost-xs"
                              onClick={() => void onCopyLink(link)}
                            >
                              {copiedLinkId === link.id ? (
                                <>
                                  <Check size={16} strokeWidth={1.5} aria-hidden="true" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
                                  <span>Copy Link</span>
                                </>
                              )}
                            </button>
                          )}
                          {canShapeRole(currentRole) && (
                            <button
                              type="button"
                              className="v3-icon-btn v3-icon-btn--danger"
                              aria-label="Revoke share link"
                              onClick={() => void onRevokeShareLink(link.id)}
                            >
                              <X size={16} strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}

              {(activeDocument?.remixable || isShareView) && (
                <div className="v3-remix-preview">
                  <div>
                    <span className="v3-remix-badge">Made with Space Mango</span>
                    <p className="v3-remix-copy">
                      Friends with this link can clone the layout without seeing your private data.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="v3-btn v3-btn--soft"
                    disabled={remixBusy}
                    onClick={() => void onMakeItYours()}
                  >
                    <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>{remixBusy ? "Cloning" : "Make it yours"}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
