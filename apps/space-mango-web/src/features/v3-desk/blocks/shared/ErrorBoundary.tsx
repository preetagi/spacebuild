import { Component, type ErrorInfo, type ReactNode } from "react"

type BlockErrorBoundaryProps = {
  blockType: string
  children: ReactNode
}

type BlockErrorBoundaryState = {
  hasError: boolean
}

/**
 * Isolates rendering errors to a single block so sibling blocks stay interactive.
 */
export class BlockErrorBoundary extends Component<BlockErrorBoundaryProps, BlockErrorBoundaryState> {
  state: BlockErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): BlockErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[BlockErrorBoundary:${this.props.blockType}]`, error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="v3-block-empty" role="status">
          This section could not be displayed right now.
        </div>
      )
    }
    return this.props.children
  }
}
