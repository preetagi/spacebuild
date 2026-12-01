import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function ColumnsBlock({ block, renderChild }: BlockComponentProps<SpaceBlockFor<"columns">>) {
  const gapMap = { sm: "0.5rem", md: "0.9rem", lg: "1.4rem" } as const
  const gap = gapMap[block.props.gap ?? "md"]
  const children = block.children ?? []
  const colCount = block.props.columns ?? Math.max(1, Math.min(4, children.length || 2))
  const gridTemplateColumns =
    block.props.ratios && block.props.ratios.length > 0
      ? block.props.ratios.map((r) => `${r}fr`).join(" ")
      : `repeat(auto-fit, minmax(min(100%, ${Math.floor(600 / colCount)}px), 1fr))`

  return (
    <div className="v3-block-columns-wrap">
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      <div
        className="v3-block-columns"
        style={{ display: "grid", gridTemplateColumns, gap, alignItems: "start" }}
      >
        {children.map((child) => (
          <div key={child.id} style={{ minWidth: 0 }}>
            {renderChild(child)}
          </div>
        ))}
      </div>
    </div>
  )
}
