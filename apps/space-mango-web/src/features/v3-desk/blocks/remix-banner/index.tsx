import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function RemixBannerBlock({ block }: BlockComponentProps<SpaceBlockFor<"remix-banner">>) {
  const title = block.props.title || block.props.label || "Shared Space template"
  return (
    <div className="v3-callout v3-callout--mango">
      <strong className="v3-callout-title">{title}</strong>
      {block.props.description && <p className="v3-callout-body">{block.props.description}</p>}
    </div>
  )
}
