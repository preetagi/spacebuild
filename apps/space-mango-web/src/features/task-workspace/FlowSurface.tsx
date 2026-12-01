import { useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent, type WheelEvent } from "react"
import { ActionCapabilityRegistry, InterfaceRuntime, type InterfaceEvent } from "zero-dom-virtual-layout"
import { BUSINESS_APP_KIT } from "zero-dom-virtual-layout/kits/business"
import { GENERAL_APP_KIT } from "zero-dom-virtual-layout/kits/general"
import type { ActiveTaskApp } from "./types"

type Props = {
  app: ActiveTaskApp | null
  screenId: string
  onEvent: (event: InterfaceEvent) => void
  paused?: boolean
  onResume?: () => void
}

export function FlowSurface({ app, screenId, onEvent, paused = false, onResume }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const accessibilityRef = useRef<HTMLDivElement>(null)
  const runtimeRef = useRef<InterfaceRuntime | null>(null)
  const drawRef = useRef<(() => void) | null>(null)
  const onEventRef = useRef(onEvent)
  const latestRef = useRef({ app, screenId })
  const preset = app?.state.themesByRevision?.[app.revisionId] ?? 'midnight'
  useLayoutEffect(() => {
    onEventRef.current = onEvent
    latestRef.current = { app, screenId }
  }, [onEvent, app, screenId])

  useEffect(() => {
    const active = latestRef.current.app
    if (!active) {
      runtimeRef.current?.dispose()
      runtimeRef.current = null
      return
    }
    const capabilities = new ActionCapabilityRegistry()
    for (const binding of Object.values(active.state.bindingsByRevision).flat()) capabilities.register(binding.event)
    const runtime = new InterfaceRuntime({
      flow: active.flow,
      appTheme: preset,
      kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT],
      actionCapabilities: capabilities,
      requireRegisteredActions: true,
      shouldRouteActionLocally: () => false,
      onEvent: (event) => onEventRef.current(event),
    })
    runtimeRef.current = runtime

    const draw = () => {
      const current = latestRef.current
      const canvas = canvasRef.current
      const stage = stageRef.current
      if (!current.app || !canvas || !stage || runtimeRef.current !== runtime) return
      const narrow = matchMedia("(max-width: 700px)").matches
      const width = Math.max(280, Math.min(1060, stage.clientWidth - 2))
      const height = Math.max(narrow ? 360 : 440, Math.min(narrow ? 620 : 760, innerHeight - (narrow ? 220 : 260)))
      const ratio = Math.max(1, window.devicePixelRatio || 1)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      const context = canvas.getContext("2d")
      if (!context) return
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      const viewModel = buildViewModel(current.app, current.screenId)
      void runtime.renderScreenAsync(context, current.screenId, {
        containerWidth: width,
        viewportHeight: height,
        viewModel,
        viewModelVersion: String(current.app.viewModelVersion),
        accessibilityHost: accessibilityRef.current || undefined,
      })
    }
    drawRef.current = draw
    const observer = new ResizeObserver(draw)
    if (stageRef.current) observer.observe(stageRef.current)
    window.addEventListener("resize", draw)
    draw()

    return () => {
      observer.disconnect()
      window.removeEventListener("resize", draw)
      runtime.dispose()
      if (runtimeRef.current === runtime) runtimeRef.current = null
      if (drawRef.current === draw) drawRef.current = null
    }
  }, [app?.flow, preset])

  useEffect(() => {
    drawRef.current?.()
  }, [app, app?.viewModelVersion, screenId])

  const handleClick = useCallback((event: MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    runtimeRef.current?.handlePointerClick(event.clientX - bounds.left, event.clientY - bounds.top)
  }, [])

  const handleWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const runtime = runtimeRef.current
    const frame = runtime?.getCurrentFrame()
    const canvas = canvasRef.current
    if (!runtime || !frame || !canvas) return
    const viewportHeight = canvas.clientHeight
    const limit = Math.max(0, frame.containerHeight - viewportHeight)
    const current = Number(canvas.dataset.scroll || 0)
    const next = Math.max(0, Math.min(limit, current + event.deltaY))
    if (next !== current) {
      canvas.dataset.scroll = String(next)
      runtime.setScrollTop(next)
      event.preventDefault()
    }
  }, [])

  return (
    <div className="surface-viewport" ref={stageRef} onWheel={handleWheel}>
      {app ? (
        <canvas ref={canvasRef} className="task-canvas" aria-label={`${app.name} app`} onClick={handleClick} />
      ) : paused ? (
        <div className="surface-loading" role="status">
          <p>Your app draft is saved. Continue the build when you’re ready.</p>
          {onResume && <button type="button" onClick={onResume}>Continue building</button>}
        </div>
      ) : (
        <div className="surface-loading" role="status">
          <span className="loading-orbit" aria-hidden="true" />
          <p>Shaping your workspace…</p>
        </div>
      )}
      <div ref={accessibilityRef} className="canvas-accessibility" aria-label="App controls" />
    </div>
  )
}

function buildViewModel(app: ActiveTaskApp, screenId: string): Record<string, unknown> {
  const viewModel = structuredClone(app.viewModel)
  for (const filter of Object.values(app.searchFilters)) {
    const rows = viewModel[filter.collection]
    if (filter.screenId !== screenId || !Array.isArray(rows) || !filter.query.trim()) continue
    const query = filter.query.trim().toLocaleLowerCase()
    const entity = app.entities.find((candidate) => candidate.name === filter.collection)
    const fields = filter.fields.length ? filter.fields : entity?.fields.map((field) => field.name) || []
    viewModel[filter.collection] = rows.filter((row) => row && typeof row === "object" && fields.some((field) => String((row as Record<string, unknown>)[field] ?? "").toLocaleLowerCase().includes(query)))
  }
  if (Object.keys(app.selectedItems).length) viewModel.selectedItems = { ...(viewModel.selectedItems as Record<string, unknown> || {}), ...app.selectedItems }
  const selected = Object.values(app.selectedItems).filter(Boolean).at(-1)
  if (selected) viewModel.selectedItem = selected
  const detail = app.entities.find((entity) => screenId === `${entity.name}.detail`)
  const detailItem = detail && app.selectedItems[detail.name]
  if (detail && detailItem) {
    for (const field of detail.fields) viewModel[field.name] = detailItem[field.name] ?? ""
  }
  return viewModel
}
