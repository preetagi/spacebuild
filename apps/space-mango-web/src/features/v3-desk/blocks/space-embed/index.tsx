import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

/**
 * Legacy space-embed fallback (the 6-component translation shim is retired in V41-15).
 */
export default function LegacySpaceEmbedBlock({ block }: BlockComponentProps<SpaceBlockFor<"space-embed">>) {
  return (
    <div className="v3-callout v3-callout--info" role="status">
      <strong className="v3-callout-title">Live {block.props.component}</strong>
      <p className="v3-callout-body">This element is synced to your Space.</p>
    </div>
  )
}
