import { useCallback, useReducer, type SetStateAction } from "react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import type { PresenceMember } from "../realtime"
import { detectShareToken } from "./desk-helpers"
import type {
  BackgroundJobInfo,
  ConnectorInfo,
  HomePinItem,
  InboxNotification,
  MemoryPrinciple,
  PollData,
  ShareLinkInfo,
  SpaceDetailResponse,
  SpaceRecord,
  SpaceSummary,
} from "./ui-types"

export type CardTransferModalState = {
  mode: "move" | "copy"
  card: CardSpec
} | null

export type DeskUIState = {
  spaces: SpaceSummary[]
  activeSpaceId: string
  spaceDetail: SpaceDetailResponse | null
  shareToken: string
  activeShareInfo: ShareLinkInfo | null
  loading: boolean
  shapingLabel: string
  bannerError: string
  bannerNotice: string
  spaceMenuOpen: boolean
  shareMenuOpen: boolean
  newSpaceOpen: boolean
  newSpacePrompt: string
  newSpaceBusy: boolean
  selectedRecordsByCard: Record<string, SpaceRecord | null>
  mobileCardIndex: number
  previousViewByCard: Record<string, string>
  cardOptionsOpenId: string | null
  cardTransferModal: CardTransferModalState
  transferTargetSpaceId: string
  transferIncludeData: boolean
  transferBusy: boolean
  homePins: HomePinItem[]
  pinBusyId: string | null
  viewTogether: boolean
  shareAccess: "view" | "use"
  shareRemixable: boolean
  shareBusy: boolean
  copiedLinkId: string | null
  remixBusy: boolean
  inboxNotifications: InboxNotification[]
  pendingApprovalsCount: number
  approvalBusyId: string | null
  chatExpanded: boolean
  pollsById: Record<string, PollData>
  publishBusy: boolean
  rollbackBusyId: string | null
  showChatHistory: boolean
  activeJobs: BackgroundJobInfo[]
  addCardModalOpen: boolean
  newCardKind: "doc" | "tracker" | "checklist"
  newCardTitle: string
  addCardBusy: boolean
  directAddCard: CardSpec | null
  directAddValues: Record<string, unknown>
  directAddBusy: boolean
  onlineMembers: PresenceMember[]
  inviteEmail: string
  inviteRole: "editor" | "member" | "viewer"
  inviteBusy: boolean
  memberBusyId: string | null
  joinBusy: boolean
  connectors: ConnectorInfo[]
  memoryPrinciples: MemoryPrinciple[]
  memoryForgetBusyId: string | null
  themeBusy: boolean
  commandPaletteOpen: boolean
  shortcutHelpOpen: boolean
}

export type DeskAction =
  | { type: "SET_FIELD"; field: keyof DeskUIState; value: DeskUIState[keyof DeskUIState] }
  | { type: "PATCH"; patch: Partial<DeskUIState> }
  | { type: "UPDATE_SPACE_DETAIL"; updater: SetStateAction<SpaceDetailResponse | null> }
  | { type: "UPDATE_SPACES"; updater: SetStateAction<SpaceSummary[]> }
  | { type: "UPDATE_POLLS"; updater: SetStateAction<Record<string, PollData>> }
  | { type: "UPDATE_SELECTED_RECORDS"; updater: SetStateAction<Record<string, SpaceRecord | null>> }
  | { type: "UPDATE_PREVIOUS_VIEWS"; updater: SetStateAction<Record<string, string>> }
  | { type: "UPDATE_DIRECT_ADD_VALUES"; updater: SetStateAction<Record<string, unknown>> }
  | { type: "UPDATE_ACTIVE_JOBS"; updater: SetStateAction<BackgroundJobInfo[]> }
  | { type: "UPDATE_MOBILE_CARD_INDEX"; updater: SetStateAction<number> }
  | { type: "MERGE_POLLS"; polls: PollData[] }

function resolveNext<T>(prev: T, updater: SetStateAction<T>): T {
  return typeof updater === "function" ? (updater as (current: T) => T)(prev) : updater
}

export function createInitialDeskState(
  initialSpaceId?: string,
  initialShareToken?: string,
  initialChatExpanded = false,
): DeskUIState {
  return {
    spaces: [],
    activeSpaceId: initialSpaceId ?? "",
    spaceDetail: null,
    shareToken: detectShareToken(initialShareToken),
    activeShareInfo: null,
    loading: true,
    shapingLabel: "",
    bannerError: "",
    bannerNotice: "",
    spaceMenuOpen: false,
    shareMenuOpen: false,
    newSpaceOpen: false,
    newSpacePrompt: "",
    newSpaceBusy: false,
    selectedRecordsByCard: {},
    mobileCardIndex: 0,
    previousViewByCard: {},
    cardOptionsOpenId: null,
    cardTransferModal: null,
    transferTargetSpaceId: "",
    transferIncludeData: true,
    transferBusy: false,
    homePins: [],
    pinBusyId: null,
    viewTogether: false,
    shareAccess: "use",
    shareRemixable: true,
    shareBusy: false,
    copiedLinkId: null,
    remixBusy: false,
    inboxNotifications: [],
    pendingApprovalsCount: 0,
    approvalBusyId: null,
    chatExpanded: initialChatExpanded,
    pollsById: {},
    publishBusy: false,
    rollbackBusyId: null,
    showChatHistory: false,
    activeJobs: [],
    addCardModalOpen: false,
    newCardKind: "doc",
    newCardTitle: "",
    addCardBusy: false,
    directAddCard: null,
    directAddValues: {},
    directAddBusy: false,
    onlineMembers: [],
    inviteEmail: "",
    inviteRole: "member",
    inviteBusy: false,
    memberBusyId: null,
    joinBusy: false,
    connectors: [],
    memoryPrinciples: [],
    memoryForgetBusyId: null,
    themeBusy: false,
    commandPaletteOpen: false,
    shortcutHelpOpen: false,
  }
}

export function deskReducer(state: DeskUIState, action: DeskAction): DeskUIState {
  switch (action.type) {
    case "SET_FIELD":
      return { ...state, [action.field]: action.value }
    case "PATCH":
      return { ...state, ...action.patch }
    case "UPDATE_SPACE_DETAIL":
      return { ...state, spaceDetail: resolveNext(state.spaceDetail, action.updater) }
    case "UPDATE_SPACES":
      return { ...state, spaces: resolveNext(state.spaces, action.updater) }
    case "UPDATE_POLLS":
      return { ...state, pollsById: resolveNext(state.pollsById, action.updater) }
    case "UPDATE_SELECTED_RECORDS":
      return {
        ...state,
        selectedRecordsByCard: resolveNext(state.selectedRecordsByCard, action.updater),
      }
    case "UPDATE_PREVIOUS_VIEWS":
      return {
        ...state,
        previousViewByCard: resolveNext(state.previousViewByCard, action.updater),
      }
    case "UPDATE_DIRECT_ADD_VALUES":
      return {
        ...state,
        directAddValues: resolveNext(state.directAddValues, action.updater),
      }
    case "UPDATE_ACTIVE_JOBS":
      return { ...state, activeJobs: resolveNext(state.activeJobs, action.updater) }
    case "UPDATE_MOBILE_CARD_INDEX":
      return { ...state, mobileCardIndex: resolveNext(state.mobileCardIndex, action.updater) }
    case "MERGE_POLLS": {
      if (action.polls.length === 0) return state
      const next = { ...state.pollsById }
      for (const poll of action.polls) {
        next[poll.id] = poll
      }
      return { ...state, pollsById: next }
    }
    default:
      return state
  }
}

export function useDeskState(
  initialSpaceId?: string,
  initialShareToken?: string,
  initialChatExpanded = false,
) {
  const [state, dispatch] = useReducer(
    deskReducer,
    { initialSpaceId, initialShareToken, initialChatExpanded },
    ({ initialSpaceId: sId, initialShareToken: sTok, initialChatExpanded: chatExp }) =>
      createInitialDeskState(sId, sTok, chatExp),
  )

  const setField = useCallback(<K extends keyof DeskUIState>(field: K, value: DeskUIState[K]) => {
    dispatch({ type: "SET_FIELD", field, value })
  }, [])

  const patch = useCallback((nextPatch: Partial<DeskUIState>) => {
    dispatch({ type: "PATCH", patch: nextPatch })
  }, [])

  return { state, dispatch, setField, patch }
}
