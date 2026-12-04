import { useState } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function SectionBlock({ block, renderChild }: BlockComponentProps<SpaceBlockFor<"section">>) {
  const [collapsed, setCollapsed] = useState(Boolean(block.props.defaultCollapsed))
  const children = block.children ?? []
  const surface = block.props.surface ?? "default"
  const surfaceStyle =
    surface === "subtle"
      ? { background: "var(--sm-surface-subtle)", padding: "0.75rem", borderRadius: "10px" }
      : surface === "tinted"
        ? { background: "var(--sm-surface-tinted)", padding: "0.75rem", borderRadius: "10px" }
        : undefined

  return (
    <section className="v3-block-section" style={surfaceStyle}>
      {(block.props.title || block.props.subtitle || block.props.collapsible) && (
        <div className="v3-block-section-head">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
            {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
            {block.props.collapsible && (
              <button
                type="button"
                className="v3-btn v3-btn-ghost"
                onClick={() => setCollapsed((prev) => !prev)}
                aria-expanded={!collapsed}
              >
                {collapsed ? "Expand" : "Collapse"}
              </button>
            )}
          </div>
          {block.props.subtitle && <p className="v3-muted-note">{block.props.subtitle}</p>}
        </div>
      )}
      {!collapsed && children.length > 0 && (
        <div className="v3-block-section-body" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          {children.map((child) => renderChild(child))}
        </div>
      )}
    </section>
  )
}
