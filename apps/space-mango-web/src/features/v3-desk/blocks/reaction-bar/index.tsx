import { useState } from "react"
import { Award, Flame, Heart, PartyPopper, ThumbsUp } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { ReactionSummary } from "../../desk/ui-types"
import type { BlockComponentProps, BlockRendererProps } from "../shared/types"

const DEFAULT_REACTION_EMOJIS = ["🎉", "🔥", "🙌", "👏"]

const REACTION_LABELS: Record<string, string> = {
  "🎉": "celebrate",
  "🔥": "fire",
  "🙌": "cheer",
  "👏": "applause",
}

function renderReactionIcon(emoji: string) {
  switch (emoji) {
    case "🎉":
      return <PartyPopper size={16} strokeWidth={1.5} aria-hidden="true" />
    case "🔥":
      return <Flame size={16} strokeWidth={1.5} aria-hidden="true" />
    case "🙌":
      return <Heart size={16} strokeWidth={1.5} aria-hidden="true" />
    case "👏":
      return <ThumbsUp size={16} strokeWidth={1.5} aria-hidden="true" />
    default:
      return <Heart size={16} strokeWidth={1.5} aria-hidden="true" />
  }
}

export function ReactionBarBlock({
  block,
  cardId,
  reactions,
  onToggleReaction,
}: {
  block?: SpaceBlockFor<"reaction-bar">
  cardId: string
  reactions?: ReactionSummary
  onToggleReaction: BlockRendererProps["onToggleReaction"]
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [pulseCheer, setPulseCheer] = useState(false)
  const emojis =
    block?.props.emojis && block.props.emojis.length > 0
      ? block.props.emojis
      : DEFAULT_REACTION_EMOJIS

  async function triggerReaction(emoji: string, cheer = false) {
    if (busyKey) return
    setBusyKey(cheer ? "cheer" : emoji)
    if (cheer) {
      setPulseCheer(true)
      window.setTimeout(() => setPulseCheer(false), 550)
    }
    try {
      await onToggleReaction(cardId, emoji, cheer)
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="v3-reaction-bar" aria-label={block?.props.title ?? "Reactions"}>
      <div className="v3-reaction-emojis">
        {emojis.map((emoji) => {
          const count = reactions?.counts[emoji] ?? 0
          const active = reactions?.viewerEmojis.includes(emoji) ?? false
          return (
            <button
              key={emoji}
              type="button"
              className={`v3-emoji-pill ${active ? "v3-emoji-pill--active" : ""}`}
              aria-pressed={active}
              aria-label={`React with ${REACTION_LABELS[emoji] ?? "reaction"}, ${count} so far`}
              disabled={busyKey !== null}
              onClick={() => void triggerReaction(emoji, false)}
            >
              <span aria-hidden="true">{renderReactionIcon(emoji)}</span>
              {count > 0 && <span className="v3-emoji-count tabular-nums">{count}</span>}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        className={`v3-cheer-btn ${pulseCheer ? "v3-cheer-btn--pulse" : ""} ${
          reactions?.viewerEmojis.includes("🙌") ? "v3-cheer-btn--active" : ""
        }`}
        aria-pressed={reactions?.viewerEmojis.includes("🙌") ?? false}
        disabled={busyKey !== null}
        onClick={() => void triggerReaction("🙌", true)}
      >
        <Award size={16} strokeWidth={1.5} aria-hidden="true" />
        <span>Cheer</span>
        {(reactions?.totalCheers ?? 0) > 0 && (
          <span className="v3-cheer-count tabular-nums">{reactions?.totalCheers}</span>
        )}
      </button>
    </div>
  )
}

export default function ReactionBarBlockEntry({
  block,
  cardId,
  reactions,
  onToggleReaction,
}: BlockComponentProps<SpaceBlockFor<"reaction-bar">>) {
  return (
    <ReactionBarBlock
      block={block}
      cardId={cardId}
      reactions={reactions}
      onToggleReaction={onToggleReaction}
    />
  )
}
