import { useCallback, useRef, type Dispatch, type FormEvent } from "react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import {
  approveTask,
  copySpaceCard,
  createShareLink,
  forgetMemoryPrinciple,
  getSpace,
  inviteMember,
  joinShareLink,
  listHomePins,
  listSpaces,
  moveSpaceCard,
  pinHomeCard,
  rejectTask,
  remixShareLink,
  removeMember,
  reorderHomePins,
  revokeShareLink,
  unpinHomeCard,
  updateMemberRole,
  type RequestOptions,
} from "../api"
import { canShapeRole } from "./desk-helpers"
import type { DeskAction, DeskUIState } from "./useDeskState"
import type { HomePinItem, PendingTask, ShareLinkInfo } from "./ui-types"

export type UseShareActionsOptions = {
  state: DeskUIState
  dispatch: Dispatch<DeskAction>
  setField: <K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => void
  patch: (nextPatch: Partial<DeskUIState>) => void
  reqOpts: (signal?: AbortSignal) => RequestOptions
  selectSpace: (spaceId: string, focusCardId?: string | null) => Promise<void>
  handleExpandTile: (cardId: string) => void
  refreshInbox: () => Promise<void>
  broadcastDataChange: (reason: string) => void
}

export function useShareActions({
  state,
  dispatch,
  setField,
  patch,
  reqOpts,
  selectSpace,
  handleExpandTile,
  refreshInbox,
  broadcastDataChange,
}: UseShareActionsOptions) {
  const { spaceDetail, shareToken, spaces } = state
  const copyTimerRef = useRef<number | null>(null)

  const refreshHomePins = useCallback(async () => {
    if (shareToken) {
      setField("homePins", [])
      return
    }
    try {
      const pins = await listHomePins(reqOpts())
      setField("homePins", pins)
    } catch {
      // Non-fatal
    }
  }, [reqOpts, setField, shareToken])

  const findCardHomePin = useCallback(
    (spaceId: string, cardId: string): HomePinItem | undefined =>
      state.homePins.find((p) => p.spaceId === spaceId && p.cardId === cardId),
    [state.homePins],
  )

  const handleTogglePinCard = useCallback(
    async (card: CardSpec) => {
      if (!spaceDetail || shareToken || state.pinBusyId) return
      setField("cardOptionsOpenId", null)
      const existingPin = findCardHomePin(spaceDetail.space.id, card.id)
      if (existingPin) {
        setField("pinBusyId", existingPin.id)
        try {
          const res = await unpinHomeCard(existingPin.id, reqOpts())
          patch({
            homePins: res.pins ?? state.homePins.filter((item) => item.id !== existingPin.id),
            bannerNotice: `Removed "${card.title}" from pinned Cards.`,
          })
        } catch (err) {
          setField("bannerError", err instanceof Error ? err.message : "Could not unpin Card.")
        } finally {
          setField("pinBusyId", null)
        }
        return
      }

      setField("pinBusyId", `add:${card.id}`)
      try {
        const res = await pinHomeCard({ spaceId: spaceDetail.space.id, cardId: card.id }, reqOpts())
        patch({ homePins: res.pins, bannerNotice: `Pinned "${card.title}" to Home.` })
      } catch (err) {
        setField("bannerError", err instanceof Error ? err.message : "Could not pin Card.")
      } finally {
        setField("pinBusyId", null)
      }
    },
    [findCardHomePin, patch, reqOpts, setField, shareToken, spaceDetail, state.homePins, state.pinBusyId],
  )

  const handleOpenHomePin = useCallback(
    async (pin: HomePinItem) => {
      if (spaceDetail?.space.id === pin.spaceId) {
        handleExpandTile(pin.cardId)
        return
      }
      await selectSpace(pin.spaceId, pin.cardId)
    },
    [handleExpandTile, selectSpace, spaceDetail?.space.id],
  )

  const handleUnpinHomeCard = useCallback(
    async (pinId: string) => {
      if (state.pinBusyId) return
      setField("pinBusyId", pinId)
      try {
        const res = await unpinHomeCard(pinId, reqOpts())
        setField("homePins", res.pins ?? state.homePins.filter((p) => p.id !== pinId))
      } catch (err) {
        setField("bannerError", err instanceof Error ? err.message : "Could not unpin Card.")
      } finally {
        setField("pinBusyId", null)
      }
    },
    [reqOpts, setField, state.homePins, state.pinBusyId],
  )

  const handleReorderHomePins = useCallback(
    async (orderedPinIds: string[]) => {
      const previous = state.homePins
      const byId = new Map(previous.map((p) => [p.id, p]))
      const optimistic = orderedPinIds
        .map((id, pos) => {
          const item = byId.get(id)
          return item ? { ...item, position: pos } : null
        })
        .filter((x): x is HomePinItem => Boolean(x))
      setField("homePins", optimistic)
      try {
        const saved = await reorderHomePins(orderedPinIds, reqOpts())
        setField("homePins", saved)
      } catch (err) {
        patch({
          homePins: previous,
          bannerError: err instanceof Error ? err.message : "Could not reorder pinned Cards.",
        })
      }
    },
    [patch, reqOpts, setField, state.homePins],
  )

  const handlePopoutCard = useCallback(
    (card: CardSpec) => {
      if (!spaceDetail || typeof window === "undefined") return
      setField("cardOptionsOpenId", null)
      const url = `/popout/${encodeURIComponent(spaceDetail.space.id)}/${encodeURIComponent(card.id)}`
      const popup = window.open(url, "_blank", "noopener")
      if (!popup) window.location.assign(url)
    },
    [setField, spaceDetail],
  )

  const openCardTransferDialog = useCallback(
    (mode: "move" | "copy", card: CardSpec) => {
      const eligible = spaces.filter((s) => {
        if (!canShapeRole(s.role)) return false
        if (mode === "move") return s.id !== spaceDetail?.space.id
        return true
      })
      const firstTarget =
        eligible.find((s) => s.id !== spaceDetail?.space.id)?.id ?? eligible[0]?.id ?? ""
      patch({
        cardOptionsOpenId: null,
        transferTargetSpaceId: firstTarget,
        transferIncludeData: true,
        cardTransferModal: { mode, card },
      })
    },
    [patch, spaceDetail?.space.id, spaces],
  )

  const handleConfirmCardTransfer = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (
        !spaceDetail ||
        !state.cardTransferModal ||
        !state.transferTargetSpaceId ||
        state.transferBusy
      ) {
        return
      }
      patch({ transferBusy: true, bannerError: "" })
      const { mode, card } = state.cardTransferModal
      const targetName =
        spaces.find((s) => s.id === state.transferTargetSpaceId)?.name || "Space"
      try {
        if (mode === "move") {
          const res = await moveSpaceCard(
            spaceDetail.space.id,
            card.id,
            { targetSpaceId: state.transferTargetSpaceId },
            reqOpts(),
          )
          patch({
            spaceDetail: res.sourceSpace,
            cardTransferModal: null,
            bannerNotice: `Moved "${card.title}" to "${targetName}".`,
          })
          void listSpaces(reqOpts()).then((s) => setField("spaces", s)).catch(() => {})
          void refreshHomePins()
        } else {
          const res = await copySpaceCard(
            spaceDetail.space.id,
            card.id,
            {
              targetSpaceId: state.transferTargetSpaceId,
              includeData: state.transferIncludeData,
            },
            reqOpts(),
          )
          patch({
            ...(state.transferTargetSpaceId === spaceDetail.space.id
              ? { spaceDetail: res.targetSpace }
              : {}),
            cardTransferModal: null,
            bannerNotice: `Copied "${card.title}" to "${targetName}".`,
          })
          void listSpaces(reqOpts()).then((s) => setField("spaces", s)).catch(() => {})
        }
      } catch (err) {
        setField(
          "bannerError",
          err instanceof Error
            ? err.message
            : mode === "move"
              ? "Could not move this Card."
              : "Could not copy this Card.",
        )
      } finally {
        setField("transferBusy", false)
      }
    },
    [
      patch,
      refreshHomePins,
      reqOpts,
      setField,
      spaceDetail,
      spaces,
      state.cardTransferModal,
      state.transferBusy,
      state.transferIncludeData,
      state.transferTargetSpaceId,
    ],
  )

  const handleCreateShareLink = useCallback(async () => {
    if (!spaceDetail || state.shareBusy) return
    patch({ shareBusy: true, bannerError: "" })
    try {
      const res = await createShareLink(
        spaceDetail.space.id,
        { access: state.shareAccess, remixable: state.shareRemixable },
        reqOpts(),
      )
      dispatch({
        type: "UPDATE_SPACE_DETAIL",
        updater: (prev) =>
          prev
            ? {
                ...prev,
                shareLinks: [
                  res.shareLink,
                  ...prev.shareLinks.filter(
                    (l) => !(l.access === res.shareLink.access && Boolean(l.remixable) === Boolean(res.shareLink.remixable)),
                  ),
                ],
              }
            : prev,
      })
    } catch (error) {
      setField("bannerError", error instanceof Error ? error.message : "Could not create Share link.")
    } finally {
      setField("shareBusy", false)
    }
  }, [dispatch, patch, reqOpts, setField, spaceDetail, state.shareAccess, state.shareBusy, state.shareRemixable])

  const handleRevokeShareLink = useCallback(
    async (linkId: string) => {
      if (!spaceDetail) return
      try {
        await revokeShareLink(spaceDetail.space.id, linkId, reqOpts())
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) =>
            prev
              ? { ...prev, shareLinks: prev.shareLinks.filter((l) => l.id !== linkId) }
              : prev,
        })
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not revoke link.")
      }
    },
    [dispatch, reqOpts, setField, spaceDetail],
  )

  const handleCopyLink = useCallback(
    async (link: ShareLinkInfo) => {
      const fullUrl =
        typeof window !== "undefined"
          ? new URL(link.urlPath, window.location.origin).toString()
          : link.urlPath
      try {
        await navigator.clipboard.writeText(fullUrl)
        setField("copiedLinkId", link.id)
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setField("copiedLinkId", null), 1800)
      } catch {
        setField("bannerNotice", `Share link: ${fullUrl}`)
      }
    },
    [setField],
  )

  const handleMakeItYours = useCallback(
    async (tokenToClone?: string) => {
      const targetToken = tokenToClone || shareToken || spaceDetail?.shareLinks[0]?.token || ""
      if (!targetToken) {
        setField("bannerNotice", "Create a shareable link first to preview Make it yours.")
        return
      }
      patch({ remixBusy: true, bannerError: "" })
      try {
        const cloned = await remixShareLink(targetToken, {}, reqOpts())
        patch({
          shareToken: "",
          activeShareInfo: null,
          spaceDetail: cloned,
          activeSpaceId: cloned.space.id,
          shareMenuOpen: false,
          bannerNotice: `"${cloned.space.name}" is now yours to shape.`,
        })
        dispatch({
          type: "UPDATE_SPACES",
          updater: (prev) => [cloned.space, ...prev.filter((s) => s.id !== cloned.space.id)],
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : ""
        const status =
          error instanceof Error && "status" in error
            ? (error as { status?: number }).status
            : undefined
        if (status === 401 || msg.toLowerCase().includes("sign in")) {
          window.location.href = `/?login=1&share=${encodeURIComponent(targetToken)}`
          return
        }
        setField("bannerError", msg || "Could not clone this Space.")
      } finally {
        setField("remixBusy", false)
      }
    },
    [dispatch, patch, reqOpts, setField, shareToken, spaceDetail?.shareLinks],
  )

  const handleJoinSharedSpace = useCallback(
    async (tokenToJoin?: string) => {
      const targetToken = tokenToJoin || shareToken
      if (!targetToken || state.joinBusy) return
      patch({ joinBusy: true, bannerError: "" })
      try {
        const joined = await joinShareLink(targetToken, reqOpts())
        patch({
          shareToken: "",
          activeShareInfo: null,
          spaceDetail: joined,
          activeSpaceId: joined.space.id,
          bannerNotice: `Joined "${joined.space.name}".`,
        })
        dispatch({
          type: "UPDATE_SPACES",
          updater: (prev) => [joined.space, ...prev.filter((s) => s.id !== joined.space.id)],
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : ""
        const status =
          error instanceof Error && "status" in error
            ? (error as { status?: number }).status
            : undefined
        if (status === 401 || msg.toLowerCase().includes("sign in")) {
          window.location.href = `/?login=1&share=${encodeURIComponent(targetToken)}`
          return
        }
        setField("bannerError", msg || "Could not join this Space.")
      } finally {
        setField("joinBusy", false)
      }
    },
    [dispatch, patch, reqOpts, setField, shareToken, state.joinBusy],
  )

  const handleInviteMember = useCallback(
    async (e: FormEvent) => {
      e.preventDefault()
      if (!spaceDetail || !state.inviteEmail.trim() || state.inviteBusy) return
      patch({ inviteBusy: true, bannerError: "" })
      try {
        const members = await inviteMember(
          spaceDetail.space.id,
          { email: state.inviteEmail.trim(), role: state.inviteRole },
          reqOpts(),
        )
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, members } : prev),
        })
        patch({ inviteEmail: "", bannerNotice: "Invited member to this Space." })
        broadcastDataChange("members")
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not invite member.")
      } finally {
        setField("inviteBusy", false)
      }
    },
    [broadcastDataChange, dispatch, patch, reqOpts, setField, spaceDetail, state.inviteBusy, state.inviteEmail, state.inviteRole],
  )

  const handleChangeMemberRole = useCallback(
    async (userId: string, role: "editor" | "member" | "viewer") => {
      if (!spaceDetail || state.memberBusyId) return
      patch({ memberBusyId: userId, bannerError: "" })
      try {
        const members = await updateMemberRole(spaceDetail.space.id, userId, role, reqOpts())
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, members } : prev),
        })
        broadcastDataChange("members")
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not update member role.")
      } finally {
        setField("memberBusyId", null)
      }
    },
    [broadcastDataChange, dispatch, patch, reqOpts, setField, spaceDetail, state.memberBusyId],
  )

  const handleRemoveMember = useCallback(
    async (userId: string) => {
      if (!spaceDetail || state.memberBusyId) return
      patch({ memberBusyId: userId, bannerError: "" })
      try {
        const members = await removeMember(spaceDetail.space.id, userId, reqOpts())
        dispatch({
          type: "UPDATE_SPACE_DETAIL",
          updater: (prev) => (prev ? { ...prev, members } : prev),
        })
        broadcastDataChange("members")
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not remove member.")
      } finally {
        setField("memberBusyId", null)
      }
    },
    [broadcastDataChange, dispatch, patch, reqOpts, setField, spaceDetail, state.memberBusyId],
  )

  const handleForgetPrinciple = useCallback(
    async (id: string) => {
      if (state.memoryForgetBusyId) return
      setField("memoryForgetBusyId", id)
      try {
        await forgetMemoryPrinciple(id, reqOpts())
        setField(
          "memoryPrinciples",
          state.memoryPrinciples.filter((p) => p.id !== id),
        )
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not forget memory item.")
      } finally {
        setField("memoryForgetBusyId", null)
      }
    },
    [reqOpts, setField, state.memoryForgetBusyId, state.memoryPrinciples],
  )

  const handleApprovalDecision = useCallback(
    async (task: PendingTask, decision: "approve" | "reject") => {
      if (state.approvalBusyId) return
      patch({ approvalBusyId: task.id, bannerError: "" })
      try {
        if (decision === "approve") {
          await approveTask(task.id, undefined, reqOpts())
          setField("bannerNotice", `Approved: ${task.title}`)
        } else {
          await rejectTask(task.id, undefined, reqOpts())
          setField("bannerNotice", `Declined: ${task.title}`)
        }
        if (spaceDetail) {
          const refreshed = await getSpace(spaceDetail.space.id, reqOpts())
          setField("spaceDetail", refreshed)
        }
        await refreshInbox()
      } catch (error) {
        setField("bannerError", error instanceof Error ? error.message : "Could not process approval.")
      } finally {
        setField("approvalBusyId", null)
      }
    },
    [patch, refreshInbox, reqOpts, setField, spaceDetail, state.approvalBusyId],
  )

  return {
    refreshHomePins,
    findCardHomePin,
    handleTogglePinCard,
    handleOpenHomePin,
    handleUnpinHomeCard,
    handleReorderHomePins,
    handlePopoutCard,
    openCardTransferDialog,
    handleConfirmCardTransfer,
    handleCreateShareLink,
    handleRevokeShareLink,
    handleCopyLink,
    handleMakeItYours,
    handleJoinSharedSpace,
    handleInviteMember,
    handleChangeMemberRole,
    handleRemoveMember,
    handleForgetPrinciple,
    handleApprovalDecision,
  }
}
