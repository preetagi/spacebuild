import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function RichTextBlock({ block }: BlockComponentProps<SpaceBlockFor<"rich-text">>) {
  const lines = block.props.content.split(/\r?\n/).filter((line) => line.trim().length > 0)
  return (
    <div
      className={`v3-richtext-block ${
        block.props.tone === "callout" ? "v3-richtext-block--callout" : ""
      }`}
    >
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      <div className="v3-richtext-body">
        {lines.map((line, idx) => (
          <p key={idx}>{line}</p>
        ))}
      </div>
    </div>
  )
}
