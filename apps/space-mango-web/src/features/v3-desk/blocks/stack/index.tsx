import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function StackBlock({ block, renderChild }: BlockComponentProps<SpaceBlockFor<"stack">>) {
  const gapMap = { sm: "0.5rem", md: "0.9rem", lg: "1.4rem" } as const
  const alignMap = {
    start: "flex-start",
    center: "center",
    end: "flex-end",
    stretch: "stretch",
  } as const
  const gap = gapMap[block.props.gap ?? "md"]
  const alignItems = alignMap[block.props.align ?? "stretch"]

  return (
    <div
      className="v3-block-stack"
      style={{ display: "flex", flexDirection: "column", gap, alignItems }}
    >
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      {(block.children ?? []).map((child) => renderChild(child))}
    </div>
  )
}
