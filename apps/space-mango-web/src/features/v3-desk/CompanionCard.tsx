import { useState } from "react"
import { Sparkles, Heart, Flame, ThumbsUp } from "lucide-react"
import type { SpaceCompanionSpec } from "@space-mango/spec"

export type CompanionCardProps = {
  spaceId: string
  companion?: SpaceCompanionSpec
  onCelebrate?: (type: "cheer" | "dance" | "high-five") => void
}

export function CompanionCard({
  companion,
  onCelebrate,
}: CompanionCardProps) {
  const name = companion?.name || "Sol"
  const avatarIcon = companion?.avatarIcon || "/assets/agent-icons/sun.svg"
  const prompt = companion?.prompt || "Ready for today? Take a breath, check your space, and celebrate small wins."
  const disclosure = companion?.disclosure || "Virtual companion · not a clinician or advisor"

  const [cheerCount, setCheerCount] = useState(companion?.cheersCount ?? 12)
  const [lastAction, setLastAction] = useState<string | null>(null)
  const [animating, setAnimating] = useState(false)

  const handleAction = (type: "cheer" | "dance" | "high-five", label: string) => {
    setCheerCount((c) => c + 1)
    setLastAction(label)
    setAnimating(true)
    setTimeout(() => setAnimating(false), 1200)
    onCelebrate?.(type)
  }

  return (
    <div className="v3-companion-card" data-card-surface="tinted">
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
          <div className={`v3-companion-celebration-banner ${animating ? "is-active" : ""}`} role="status">
            <Sparkles className="v3-sparkle-icon" aria-hidden="true" />
            <span>{lastAction}!</span>
          </div>
        )}

        <div className="v3-companion-actions" role="group" aria-label="Celebrate with companion">
          <button
            type="button"
            className="v3-companion-btn cheer-btn"
            onClick={() => handleAction("cheer", "You cheered Sol")}
            aria-label="Send cheer"
          >
            <Sparkles className="v3-btn-icon" aria-hidden="true" />
            <span>Cheer</span>
          </button>
          <button
            type="button"
            className="v3-companion-btn dance-btn"
            onClick={() => handleAction("dance", "Dancing celebration")}
            aria-label="Dance celebration"
          >
            <Flame className="v3-btn-icon" aria-hidden="true" />
            <span>Dance</span>
          </button>
          <button
            type="button"
            className="v3-companion-btn highfive-btn"
            onClick={() => handleAction("high-five", "High five sent")}
            aria-label="High five"
          >
            <ThumbsUp className="v3-btn-icon" aria-hidden="true" />
            <span>High five</span>
          </button>
        </div>

        <div className="v3-companion-footer">
          <span className="v3-cheers-counter">
            <Heart className="v3-heart-icon" aria-hidden="true" />
            {cheerCount} celebrations shared
          </span>
        </div>
      </div>
    </div>
  )
}
