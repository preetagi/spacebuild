import { useEffect, useState } from "react"
import { Award, Flame, Heart, ThumbsUp } from "lucide-react"
import type { SpaceCompanionSpec } from "@space-mango/spec"
import type { ReactionSummary } from "./desk/ui-types"

export type CompanionCelebrationType = "cheer" | "dance" | "high-five"

export const COMPANION_CELEBRATION_META: Record<
  CompanionCelebrationType,
  { emoji: string; actionLabel: string; buttonLabel: string }
> = {
  cheer: { emoji: "🎉", actionLabel: "You cheered", buttonLabel: "Cheer" },
  dance: { emoji: "🔥", actionLabel: "Dancing celebration", buttonLabel: "Dance" },
  "high-five": { emoji: "🙌", actionLabel: "High five sent", buttonLabel: "High five" },
}

export function resolveCompanionCelebrationCount({
  reactions,
  reactionCount,
  companion,
}: {
  reactions?: ReactionSummary
  reactionCount?: number
  companion?: SpaceCompanionSpec
}): number {
  if (reactions) {
    if (typeof reactions.totalCheers === "number") return reactions.totalCheers
    if (reactions.counts) {
      return Object.values(reactions.counts).reduce((sum, n) => sum + (Number(n) || 0), 0)
    }
  }
  if (typeof reactionCount === "number") return reactionCount
  return companion?.cheersCount ?? 0
}

export type CompanionCardProps = {
  spaceId: string
  cardId?: string
  companion?: SpaceCompanionSpec
  reactions?: ReactionSummary
  reactionCount?: number
  readOnly?: boolean
  onToggleReaction?: (cardId: string, emoji: string, cheer?: boolean) => Promise<void> | void
  onCelebrate?: (type: CompanionCelebrationType) => void
}

export function CompanionCard({
  cardId,
  companion,
  reactions,
  reactionCount,
  readOnly = false,
  onToggleReaction,
  onCelebrate,
}: CompanionCardProps) {
  const name = companion?.name || "Sol"
  const avatarIcon = companion?.avatarIcon || "/assets/agent-icons/sun.svg"
  const prompt = companion?.prompt || "Ready for today? Take a breath, check your space, and celebrate small wins."
  const disclosure = companion?.disclosure || "Virtual companion · not a clinician or advisor"

  const resolvedCardId = cardId || reactions?.cardId || "companion"
  const persistedCount = resolveCompanionCelebrationCount({ reactions, reactionCount, companion })

  const [cheerCount, setCheerCount] = useState(persistedCount)
  const [lastAction, setLastAction] = useState<string | null>(null)
  const [busyType, setBusyType] = useState<CompanionCelebrationType | null>(null)

  useEffect(() => {
    setCheerCount(persistedCount)
  }, [persistedCount])

  const handleAction = async (type: CompanionCelebrationType) => {
    if (busyType) return
    const meta = COMPANION_CELEBRATION_META[type]
    const bannerLabel = type === "cheer" ? `${meta.actionLabel} ${name}` : meta.actionLabel
    setLastAction(bannerLabel)

    if (readOnly) {
      onCelebrate?.(type)
      return
    }

    const previousCount = cheerCount
    setCheerCount((c) => c + 1)

    if (onToggleReaction) {
      setBusyType(type)
      try {
        await onToggleReaction(resolvedCardId, meta.emoji, true)
      } catch {
        setCheerCount(previousCount)
      } finally {
        setBusyType(null)
      }
    }

    onCelebrate?.(type)
  }

  return (
    <div className="v3-companion-card" data-card-surface="default">
      <div className="v3-companion-header">
        <div className="v3-companion-avatar-wrap">
          <img
            src={avatarIcon}
            alt={name}
            className="v3-companion-avatar"
            onError={(e) => {
              // fallback to brand orbit
              e.currentTarget.src = "/brand/space-mango-orbit.png"
            }}
          />
          <span className="v3-companion-status-dot" aria-hidden="true" />
        </div>
        <div className="v3-companion-titles">
          <div className="v3-companion-name-row">
            <h3 className="v3-companion-name">{name}</h3>
            <span className="v3-companion-badge">Companion</span>
          </div>
          <p className="v3-companion-disclosure">{disclosure}</p>
        </div>
      </div>

      <div className="v3-companion-body">
        <div className="v3-companion-bubble">
          <p className="v3-companion-prompt">{prompt}</p>
        </div>

        {lastAction && (
          <div className="v3-companion-celebration-banner" role="status">
            <Award className="v3-sparkle-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>{lastAction}</span>
          </div>
        )}

        <div className="v3-companion-actions" role="group" aria-label="Celebrate with companion">
          <button
            type="button"
            className="v3-companion-btn cheer-btn"
            disabled={busyType !== null}
            aria-pressed={reactions?.viewerEmojis?.includes(COMPANION_CELEBRATION_META.cheer.emoji) ?? false}
            onClick={() => handleAction("cheer")}
            aria-label="Send cheer"
          >
            <Award className="v3-btn-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Cheer</span>
            {(reactions?.counts?.[COMPANION_CELEBRATION_META.cheer.emoji] ?? 0) > 0 && (
              <span className="v3-companion-btn-count tabular-nums">
                {reactions?.counts?.[COMPANION_CELEBRATION_META.cheer.emoji]}
              </span>
            )}
          </button>
          <button
            type="button"
            className="v3-companion-btn dance-btn"
            disabled={busyType !== null}
            aria-pressed={reactions?.viewerEmojis?.includes(COMPANION_CELEBRATION_META.dance.emoji) ?? false}
            onClick={() => handleAction("dance")}
            aria-label="Dance celebration"
          >
            <Flame className="v3-btn-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Dance</span>
            {(reactions?.counts?.[COMPANION_CELEBRATION_META.dance.emoji] ?? 0) > 0 && (
              <span className="v3-companion-btn-count tabular-nums">
                {reactions?.counts?.[COMPANION_CELEBRATION_META.dance.emoji]}
              </span>
            )}
          </button>
          <button
            type="button"
            className="v3-companion-btn highfive-btn"
            disabled={busyType !== null}
            aria-pressed={reactions?.viewerEmojis?.includes(COMPANION_CELEBRATION_META["high-five"].emoji) ?? false}
            onClick={() => handleAction("high-five")}
            aria-label="High five"
          >
            <ThumbsUp className="v3-btn-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>High five</span>
            {(reactions?.counts?.[COMPANION_CELEBRATION_META["high-five"].emoji] ?? 0) > 0 && (
              <span className="v3-companion-btn-count tabular-nums">
                {reactions?.counts?.[COMPANION_CELEBRATION_META["high-five"].emoji]}
              </span>
            )}
          </button>
        </div>

        <div className="v3-companion-footer">
          <span className="v3-cheers-counter tabular-nums">
            <Heart className="v3-heart-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
            {cheerCount} celebrations shared
          </span>
        </div>
      </div>
    </div>
  )
}
