import { ArrowRight } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function CardLinkBlock({
  block,
  onNavigateCard,
}: BlockComponentProps<SpaceBlockFor<"card-link">>) {
  return (
    <button
      type="button"
      className="v3-card-link-btn"
      onClick={() => onNavigateCard(block.props.targetCardId, block.props.targetViewId)}
    >
      <div>
        <span className="v3-card-link-title">{block.props.label}</span>
        {block.props.description && (
          <span className="v3-card-link-desc">{block.props.description}</span>
        )}
      </div>
      <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}
