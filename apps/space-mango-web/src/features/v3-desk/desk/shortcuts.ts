export type ShortcutId =
  | "quick_jump"
  | "toggle_chat"
  | "add_card"
  | "jump_card_1_9"
  | "prev_tab"
  | "next_tab"
  | "hide_open_card"
  | "focus_mode"
  | "share"
  | "help"
  | "escape"

export type ShortcutDefinition = {
  id: ShortcutId
  /** Display tokens using "Mod" for Cmd/Ctrl */
  keys: string[]
  /** Optional alternate single-key trigger outside inputs */
  altKey?: string
  label: string
  description: string
  scope: "global" | "desk" | "popout"
}

export const DESK_SHORTCUTS: ShortcutDefinition[] = [
  {
    id: "quick_jump",
    keys: ["Mod", "K"],
    label: "Quick Jump",
    description: "Switch Space, open or hide a Card, jump to a Home Pin, or add a Card.",
    scope: "global",
  },
  {
    id: "toggle_chat",
    keys: ["Mod", "J"],
    label: "Open / close Chat",
    description: "Show or hide Nebula Chat and focus the message box.",
    scope: "desk",
  },
  {
    id: "add_card",
    keys: ["Mod", "Shift", "N"],
    label: "Add Card",
    description: "Create a new Note, Tracker, or Checklist Card in this Space.",
    scope: "desk",
  },
  {
    id: "jump_card_1_9",
    keys: ["Mod", "1–9"],
    label: "Jump to Card 1–9",
    description: "Focus open Card 1–9 or expand a minimized Living Tile.",
    scope: "desk",
  },
  {
    id: "prev_tab",
    keys: ["Mod", "["],
    label: "Previous tab",
    description: "Switch to the previous view inside the active Card.",
    scope: "global",
  },
  {
    id: "next_tab",
    keys: ["Mod", "]"],
    label: "Next tab",
    description: "Switch to the next view inside the active Card.",
    scope: "global",
  },
  {
    id: "hide_open_card",
    keys: ["Mod", "Shift", "M"],
    label: "Hide / Open Card",
    description: "Minimize the active Card to a Living Tile or restore it.",
    scope: "desk",
  },
  {
    id: "focus_mode",
    keys: ["Mod", "Shift", "F"],
    label: "Focus mode",
    description: "Expand or exit full-width focus mode on the active Card.",
    scope: "global",
  },
  {
    id: "share",
    keys: ["Mod", "Shift", "S"],
    label: "Share",
    description: "Open Share & View together for this Space.",
    scope: "desk",
  },
  {
    id: "help",
    keys: ["Mod", "/"],
    altKey: "?",
    label: "Keyboard shortcuts",
    description: "Open this keyboard shortcuts guide.",
    scope: "global",
  },
  {
    id: "escape",
    keys: ["Esc"],
    label: "Close top layer",
    description: "Close the topmost modal, palette, drawer, menu, or Chat.",
    scope: "global",
  },
]

const RESERVED_MOD_KEYS = new Set([
  "c",
  "v",
  "x",
  "z",
  "y",
  "a",
  "f",
  "r",
  "w",
  "t",
  "b",
  "i",
  "u",
])

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "")
}

export function formatShortcutKeys(keys: string[], mac = isMacPlatform()): string[] {
  return keys.map((token) => {
    if (token === "Mod") return mac ? "⌘" : "Ctrl"
    if (token === "Shift") return mac ? "⇧" : "Shift"
    return token
  })
}

export function isTextInputOrIframeTarget(target: EventTarget | null): boolean {
  if (typeof document !== "undefined") {
    const active = document.activeElement
    if (active && active.tagName === "IFRAME") return true
  }
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "IFRAME") {
    return true
  }
  if (target.isContentEditable) return true
  if (target.closest("[contenteditable='true'], .ProseMirror")) return true
  return false
}

export function isReservedBrowserOrEditorShortcut(event: KeyboardEvent): boolean {
  const hasMod = event.metaKey || event.ctrlKey
  if (!hasMod || event.altKey || event.shiftKey) return false
  return RESERVED_MOD_KEYS.has(event.key.toLowerCase())
}
