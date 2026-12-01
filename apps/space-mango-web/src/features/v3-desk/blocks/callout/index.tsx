import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function CalloutBlock({ block }: BlockComponentProps<SpaceBlockFor<"callout">>) {
  const variant = block.props.variant ?? "info"
  const text = block.props.body ?? block.props.content ?? ""
  return (
    <div className={`v3-callout v3-callout--${variant}`}>
      {block.props.title && <strong className="v3-callout-title">{block.props.title}</strong>}
      {text && <p className="v3-callout-body">{text}</p>}
    </div>
  )
}
