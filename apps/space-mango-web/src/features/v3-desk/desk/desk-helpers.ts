import type { CardAccess as CardAccessLevel, SpaceCardDefinition as CardSpec, SpaceRole } from "@space-mango/spec"
import type { NebulaMessage, NebulaMessageBlock } from "./ui-types"

export const STARTER_IDEAS = [
  "Weekly meal plan and grocery list",
  "Daily store stock and supplier orders",
  "Weekend trip budget and packing checklist",
]

const BUNDLED_APP_ICONS = new Set([
  "accommodation", "ai-agent", "analytics", "animal-care", "api", "art", "audio", "automation",
  "baking", "beach", "booking", "bookmarks", "browser", "camping", "celebrations", "childcare",
  "cleaning", "cloud-storage", "coding", "coffee", "collaboration", "commerce", "contacts",
  "cooking", "crafts", "crm", "cycling", "dashboard", "database", "decor", "design", "dining",
  "documents", "email", "family", "feedback", "files", "finance", "fitness", "flights",
  "food-delivery", "forms", "gallery", "games", "gardening", "gifting", "groceries", "hiking",
  "home", "hydration", "integrations", "invoicing", "knowledge-base", "laundry", "learning",
  "marketing", "meal-planning", "meditation", "meetings", "messaging", "monitoring", "movies",
  "moving", "music", "navigation", "notes", "notifications", "nutrition", "outdoors", "passwords",
  "payments", "personal-budgeting", "personal-care", "pets", "photography", "presentations",
  "projects", "publishing", "reading", "recipes", "repairs", "research", "road-trips", "sales",
  "scheduling", "security", "settings", "sleep", "sports", "spreadsheet", "support", "swimming",
  "tasks", "terminal", "time-tracking", "travel", "video", "walking", "wellness", "yoga",
])

const APP_ICON_ALIASES: Record<string, string> = {
  "palm-tree": "beach",
  "wallet": "personal-budgeting",
  "file-text": "notes",
  "sparkles": "home",
  "utensils": "dining",
  "package": "commerce",
  "calendar": "scheduling",
  "check-square": "tasks",
}

export function resolveAppIconSrc(
  primarySlug?: string | null,
  secondarySlug?: string | null,
  fallbackSrc = "/brand/space-mango-orbit.png",
): string {
  for (const raw of [primarySlug, secondarySlug]) {
    if (!raw || typeof raw !== "string") continue
    const slug = raw.trim().toLowerCase()
    if (!slug || slug === "mango") continue
    const resolved = APP_ICON_ALIASES[slug] ?? slug
    if (BUNDLED_APP_ICONS.has(resolved)) {
      return `/assets/app-icons/${resolved}.svg`
    }
  }
  return fallbackSrc
}

export function detectShareToken(propToken?: string): string {
  if (propToken) return propToken
  if (typeof window === "undefined") return ""
  const match = /^\/s\/([a-zA-Z0-9_-]+)/.exec(window.location.pathname)
  if (match) return match[1]
  return new URLSearchParams(window.location.search).get("share") ?? ""
}

export function cardAccessForRole(card: CardSpec, role: SpaceRole): CardAccessLevel {
  return card.permissions[role] ?? "none"
}

export function canWriteAccess(access: CardAccessLevel): boolean {
  return access === "use" || access === "shape"
}

export function canShapeRole(role: SpaceRole | undefined): boolean {
  return role === "owner" || role === "editor"
}

export function roleLabel(role: SpaceRole): string {
  if (role === "owner") return "Owner"
  if (role === "editor") return "Co-editor"
  if (role === "member") return "Team member"
  return "Viewer"
}

export function accessLabel(level: CardAccessLevel): string {
  if (level === "shape") return "Can edit layout"
  if (level === "use") return "Can use"
  if (level === "view") return "Can view"
  return "Hidden"
}

export function makeLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export function isRetryableMessageStatus(status: NebulaMessage["status"]): boolean {
  return status === "cancelled" || status === "failed" || status === "error"
}

export function isStreamingMessageStatus(status: NebulaMessage["status"]): boolean {
  return status === "streaming" || status === "in_progress"
}

export function upsertBlockInList(
  blocks: NebulaMessageBlock[] | undefined,
  incoming: NebulaMessageBlock,
): NebulaMessageBlock[] {
  const list = Array.isArray(blocks) ? blocks : []
  const idx = list.findIndex((b) => b.id === incoming.id)
  if (idx >= 0) {
    return list.map((b, i) => (i === idx ? incoming : b))
  }
  return [...list, incoming]
}

export function mergeEmittedBlocks(
  base: NebulaMessageBlock[] | undefined,
  emitted: NebulaMessageBlock[] | undefined,
): NebulaMessageBlock[] | undefined {
  if (!emitted || emitted.length === 0) return base
  let next = Array.isArray(base) ? [...base] : []
  for (const blk of emitted) {
    next = upsertBlockInList(next, blk)
  }
  return next
}

export function syncStreamingTextIntoBlocks(
  blocks: NebulaMessageBlock[] | undefined,
  fullText: string,
  textBlockId: string,
): NebulaMessageBlock[] | undefined {
  if (!blocks || blocks.length === 0) return blocks
  if (!fullText) return blocks
  const idx = blocks.findIndex((b) => b.type === "text")
  if (idx >= 0) {
    return blocks.map((b, i) => (i === idx ? { ...b, text: fullText } : b))
  }
  return [{ id: textBlockId, type: "text", text: fullText }, ...blocks]
}
