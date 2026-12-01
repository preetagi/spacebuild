import { LayoutParser } from '../parser/parser.js';
import { AgentOutputValidator } from '../agent/validator.js';
import { VirtualLayoutCompiler, type CompilerOptions } from '../engine/layout-compiler.js';
import { LayoutWorkerClient } from '../engine/layout-worker.js';
import { AccessibilityMirror } from '../a11y/semantic-tree.js';
import { VirtualCanvasDriver } from '../renderer/canvas-driver.js';
import { appLayoutTheme, appRenderTheme, DARK_THEME, type AppThemePreset, type RenderTheme } from '../renderer/theme.js';
import type { LayoutFrame, ASTNode, ThemeConfig, LayoutRecord } from '../types.js';
import type { FlowRuntime } from '../flow/runtime.js';
import type { FlowPatch, FlowRuntimeEvent } from '../flow/types.js';
import type { InterfaceEvent, IntentNeededEvent, InterfaceValue } from './events.js';
import { AccessibleDOMBridge } from './dom-bridge.js';
import type { ComponentRegistry } from '../extensions/registry.js';
import { ComponentKitRegistry } from '../kits/registry.js';
import type { ComponentKit } from '../kits/types.js';
import type { ActionCapabilityRegistry } from '../agent/action-capabilities.js';
import type { FlowGraphRuntime } from '../flow/graph.js';
import { bindFrameFieldValues, bindIntentAst } from './bindings.js';
import type { WorkerValidationPolicy } from '../engine/layout-worker.js';

export interface InterfaceRuntimeOptions {
  flow: FlowRuntime;
  /** One app-level appearance; explicit theme tokens below override its defaults. */
  appTheme?: AppThemePreset;
  layoutWorker?: Worker;
  components?: ComponentRegistry;
  /** Required to resolve x-binding props on agent-usable component extensions. */
  componentBindings?: ComponentBindingPolicy;
  kits?: ComponentKit[];
  branch?: string;
  theme?: Partial<ThemeConfig>;
  renderTheme?: Partial<RenderTheme>;
  allowAgentExtensions?: boolean;
  maxCacheEntries?: number;
  /** Intent length at or above which async rendering prefers the Worker (default: 1024). */
  workerIntentThreshold?: number;
  /** Collection length above which the host binds a visible page before Worker layout (default: 256). */
  workerCollectionThreshold?: number;
  onEvent?: (event: InterfaceEvent) => void;
  /** Return false for tool-backed actions that should wait for dispatchHostEvent(result). */
  shouldRouteActionLocally?: (event: InterfaceEvent) => boolean;
  onIntentNeeded?: (event: IntentNeededEvent) => void;
  onScreenChange?: (screenId: string) => void;
  canApplyPatch?: (patch: FlowPatch) => boolean;
  actionCapabilities?: ActionCapabilityRegistry;
  requireRegisteredActions?: boolean;
  graph?: FlowGraphRuntime;
  onPolicyViolation?: (message: string) => void;
  onGraphError?: (error: Error) => void;
  resolveResource?: (resourceId: string, resourceType: string) => CanvasImageSource | undefined;
}

export interface ScreenRenderOptions {
  containerWidth: number;
  viewportHeight?: number;
  viewModel?: Record<string, unknown>;
  viewModelVersion?: string;
  collectionPages?: Record<string, number>;
  theme?: Partial<ThemeConfig>;
  accessibilityHost?: HTMLElement;
}

export interface ComponentBindingPolicy {
  isAllowed(path: string, kind: 'scalar' | 'collection'): boolean;
}

/** Renders one screen at a time. Flow routing and app state remain host-owned. */
export class InterfaceRuntime {
  private parser = new LayoutParser();
  private compiler: VirtualLayoutCompiler;
  private driver: VirtualCanvasDriver;
  private a11y: AccessibilityMirror;
  private domBridge = new AccessibleDOMBridge();
  private kitRegistry: ComponentKitRegistry;
  private workerClient: LayoutWorkerClient | null;
  private frameCache = new Map<string, LayoutFrame>();
  private modelIds = new WeakMap<object, number>();
  private nextModelId = 1;
  private activeScreenId = '';
  private activeFrame: LayoutFrame | null = null;
  private activeRevisionId = '';
  private renderSequence = 0;
  private activeValues: Record<string, InterfaceValue> = {};
  private transientValues: Record<string, InterfaceValue> = {};
  private renderTarget: { ctx: CanvasRenderingContext2D | any; options: ScreenRenderOptions } | null = null;
  private readonly options: InterfaceRuntimeOptions;
  private readonly maxCacheEntries: number;
  private readonly workerIntentThreshold: number;
  private readonly workerCollectionThreshold: number;
  private graphTasks = new Set<Promise<unknown>>();

  constructor(options: InterfaceRuntimeOptions) {
    this.options = options;
    this.kitRegistry = new ComponentKitRegistry(options.kits || []);
    this.a11y = new AccessibilityMirror(options.components, this.kitRegistry);
    const layoutTheme = { ...appLayoutTheme(options.appTheme), ...options.theme };
    const baseRenderTheme = options.appTheme ? appRenderTheme(options.appTheme) : DARK_THEME;
    const fontSize = layoutTheme.fontSize ?? 15;
    const fontFamily = layoutTheme.fontFamily ?? 'Inter, system-ui, sans-serif';
    this.compiler = new VirtualLayoutCompiler(layoutTheme, options.components, this.kitRegistry);
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 16);
    this.workerIntentThreshold = Number.isSafeInteger(options.workerIntentThreshold) && options.workerIntentThreshold! >= 0 ? options.workerIntentThreshold! : 1_024;
    this.workerCollectionThreshold = Number.isSafeInteger(options.workerCollectionThreshold) && options.workerCollectionThreshold! >= 0 ? options.workerCollectionThreshold! : 256;
    this.workerClient = options.layoutWorker ? new LayoutWorkerClient(options.layoutWorker) : null;
    this.driver = new VirtualCanvasDriver({
      extensions: options.components,
      kits: this.kitRegistry,
      resolveResource: options.resolveResource,
      theme: { ...baseRenderTheme, ...options.renderTheme, font: options.renderTheme?.font ?? `${fontSize}px ${fontFamily}` },
      onAction: (action, record) => this.emit({ kind: 'action', name: action, screenId: this.activeScreenId, componentId: record.id, revisionId: this.activeRevisionId, values: this.readValues() }),
      onInput: (fieldKey, value, record) => this.emit({
        kind: 'input', name: record.type === 'tabs' ? 'navigation' : 'input.change', screenId: this.activeScreenId,
        componentId: record.id, revisionId: this.activeRevisionId, fieldKey, value: value as InterfaceValue,
        values: { ...this.readValues(), [fieldKey]: value as InterfaceValue },
        ...(record.type === 'search' && typeof record.meta?.dataKey === 'string' ? {
          payload: { dataKey: record.meta.dataKey, filterFields: Array.isArray(record.meta.filterFields) ? record.meta.filterFields as InterfaceValue[] : [] }
        } : {})
      }),
      onCollectionPage: (record, page) => this.setCollectionPage(record.id, page),
      onSelection: (record, value, index) => this.emit({ kind: 'selection', name: 'collection.select', screenId: this.activeScreenId, componentId: record.id, revisionId: this.activeRevisionId, fieldKey: `selection_${record.id}`, value: this.toInterfaceValue(value), payload: { collectionKey: String(record.meta?.dataKey || ''), index } })
    });
  }

  public renderScreen(ctx: CanvasRenderingContext2D | any, screenId: string, options: ScreenRenderOptions): LayoutFrame | null {
    this.renderSequence++;
    this.renderTarget = { ctx, options };
    if (this.activeScreenId && this.activeScreenId !== screenId) this.transientValues = {};
    const revision = this.options.flow.currentRevision(this.options.branch);
    const screen = revision.screens[screenId];
    if (!screen) {
      if (this.options.allowAgentExtensions) this.options.onIntentNeeded?.({ kind: 'intentNeeded', flowId: this.options.flow.snapshot().id, revisionId: revision.id, screenId, reason: 'screen-missing' });
      return null;
    }
    const viewModel = { ...(options.viewModel || {}), ...this.transientValues };
    const displayTransientValues = Object.fromEntries(Object.entries(this.transientValues).filter(([key]) => !key.startsWith('selection_')));
    const modelKey = `${this.modelCacheKey(options)}\u0000${this.stableStringify(displayTransientValues)}`;
    const pageKey = this.stableStringify(options.collectionPages || {});
    const theme = { ...appLayoutTheme(this.options.appTheme), ...this.options.theme, ...options.theme };
    const cacheKey = `${revision.id}\u0000${screenId}\u0000${options.containerWidth}\u0000${this.stableStringify(theme)}\u0000${modelKey}\u0000${pageKey}`;
    let frame = this.frameCache.get(cacheKey);
    if (!frame) {
      const boundAst = this.prepareScreenAst(screen.intent, viewModel, options.collectionPages || {});
      frame = this.compiler.compile(boundAst, { containerWidth: options.containerWidth, theme });
      frame = bindFrameFieldValues(frame, viewModel);
      this.remember(cacheKey, frame);
    } else {
      this.frameCache.delete(cacheKey); this.frameCache.set(cacheKey, frame);
    }
    this.activeScreenId = screenId;
    this.activeRevisionId = revision.id;
    this.activeValues = viewModel as Record<string, InterfaceValue>;
    this.activeFrame = frame;
    this.driver.setFrame(frame);
    this.driver.setViewportHeight(options.viewportHeight);
    this.driver.render(ctx, frame);
    if (options.accessibilityHost) this.domBridge.mount(options.accessibilityHost, frame, {
      screenId, revisionId: revision.id, values: viewModel as Record<string, InterfaceValue>, onEvent: (event) => this.emit(event), components: this.options.components, kits: this.kitRegistry
    });
    this.recordActiveFlow(screenId, revision.id, revision.screens);
    return frame;
  }

  public async renderScreenAsync(ctx: CanvasRenderingContext2D | any, screenId: string, options: ScreenRenderOptions): Promise<LayoutFrame | null> {
    const renderSequence = ++this.renderSequence;
    this.renderTarget = { ctx, options };
    if (this.activeScreenId && this.activeScreenId !== screenId) this.transientValues = {};
    const revision = this.options.flow.currentRevision(this.options.branch);
    const screen = revision.screens[screenId];
    if (!screen) {
      if (this.options.allowAgentExtensions) this.options.onIntentNeeded?.({ kind: 'intentNeeded', flowId: this.options.flow.snapshot().id, revisionId: revision.id, screenId, reason: 'screen-missing' });
      return null;
    }
    const viewModel = { ...(options.viewModel || {}), ...this.transientValues };
    const displayTransientValues = Object.fromEntries(Object.entries(this.transientValues).filter(([key]) => !key.startsWith('selection_')));
    const modelKey = `${this.modelCacheKey(options)}\u0000${this.stableStringify(displayTransientValues)}`;
    const pageKey = this.stableStringify(options.collectionPages || {});
    const theme = { ...appLayoutTheme(this.options.appTheme), ...this.options.theme, ...options.theme };
    const cacheKey = `${revision.id}\u0000${screenId}\u0000${options.containerWidth}\u0000${this.stableStringify(theme)}\u0000${modelKey}\u0000${pageKey}`;
    let frame = this.frameCache.get(cacheKey);
    if (!frame) {
      const compilerOptions = { containerWidth: options.containerWidth, theme };
      if (this.workerClient && this.hasLargeCollectionInput(viewModel)) {
        const boundAst = this.prepareScreenAst(screen.intent, viewModel, options.collectionPages || {});
        if (this.containsExtension(boundAst)) frame = this.compiler.compile(boundAst, compilerOptions);
        else frame = await this.workerClient.compile(boundAst, compilerOptions, () => this.compiler.compile(boundAst, compilerOptions));
      } else if (this.workerClient && screen.intent.length >= this.workerIntentThreshold) {
        frame = await this.workerClient.compileScreen(screen.intent, viewModel, compilerOptions, this.kitRegistry.names(), () => this.compileScreenOnMain(screen.intent, viewModel, compilerOptions, options.collectionPages || {}), options.collectionPages || {}, this.workerValidationPolicy());
      } else {
        frame = this.compileScreenOnMain(screen.intent, viewModel, compilerOptions, options.collectionPages || {});
      }
      if (renderSequence !== this.renderSequence || this.options.flow.currentRevision(this.options.branch).id !== revision.id) return null;
      frame = bindFrameFieldValues(frame, viewModel);
      this.remember(cacheKey, frame);
    } else { this.frameCache.delete(cacheKey); this.frameCache.set(cacheKey, frame); }
    // A worker response may arrive after the user has typed into the existing
    // screen. Rebase field state at activation instead of remounting stale inputs.
    if (this.activeScreenId && this.activeScreenId !== screenId) this.transientValues = {};
    const latestViewModel = { ...(options.viewModel || {}), ...this.transientValues };
    const activeFrame = bindFrameFieldValues(frame, latestViewModel);
    this.activateFrame(ctx, screenId, revision.id, activeFrame, { ...options, viewModel: latestViewModel });
    return activeFrame;
  }

  public handlePointerClick(x: number, y: number): LayoutRecord | null {
    const record = this.driver.handleClick(x, y);
    if (record?.fieldKey && ['input', 'range', 'search', 'textarea', 'select'].includes(record.type)) {
      this.driver.setFocusedField(record.fieldKey);
      if (record.type === 'input' && record.meta?.inputType === 'image') this.domBridge.clickField(record.fieldKey);
      else this.domBridge.focusField(record.fieldKey);
      this.redrawActiveFrame();
    } else if (record?.type === 'button' || record?.type === 'link') { this.driver.setFocusedField(''); }
    return record;
  }

  /** Host supplies a viewport height and can call this from its scroll container. */
  public setScrollTop(value: number): void { this.driver.setScrollTop(value); this.redrawActiveFrame(); }

  /** Host can publish action results; a matching saved route is handled locally. */
  public dispatchHostEvent(event: InterfaceEvent): string | null {
    const revisionId = event.revisionId || this.activeRevisionId;
    const full: InterfaceEvent = { ...event, revisionId };
    this.options.onEvent?.(full);
    // Async host results may arrive after the user changed screens or the flow head.
    // Deliver their metadata to the host, but never let an old result route the new UI.
    if (revisionId !== this.activeRevisionId || revisionId !== this.options.flow.currentRevision(this.options.branch).id || full.screenId !== this.activeScreenId) return null;
    const resolution = this.options.flow.resolve({ name: full.name, screenId: full.screenId, componentId: full.componentId, payload: full.payload as Record<string, unknown> }, this.options.branch);
    if (resolution.revisionId !== revisionId) return null;
    if (resolution.status === 'routed') {
      this.navigateTo(resolution.screen.id, resolution.revisionId);
      return resolution.screen.id;
    }
    if (resolution.status === 'intent-needed' && this.options.allowAgentExtensions) {
      this.options.onIntentNeeded?.({ kind: 'intentNeeded', flowId: this.options.flow.snapshot().id, revisionId: resolution.revisionId, screenId: resolution.screenId, reason: 'screen-missing', sourceEvent: this.safeEventMetadata(full) });
    } else if (resolution.status === 'unhandled' && this.options.allowAgentExtensions && !full.name.endsWith('.failed')) {
      this.options.onIntentNeeded?.({ kind: 'intentNeeded', flowId: this.options.flow.snapshot().id, revisionId: resolution.revisionId, screenId: full.screenId, reason: 'route-unhandled', sourceEvent: this.safeEventMetadata(full) });
    }
    return null;
  }

  public applyAgentPatch(patch: FlowPatch): string {
    if (!this.options.allowAgentExtensions || !(this.options.canApplyPatch?.(patch) ?? false)) throw new Error('Agent flow patches are not permitted by host policy.');
    for (const screen of patch.upsertScreens || []) {
      const validation = AgentOutputValidator.validate(screen.intent, this.validationOptions());
      if (!validation.valid) throw new Error(`Invalid patch screen '${screen.id}': ${validation.errors.join(' ')}`);
      const ast = this.parser.parse(screen.intent).nodes;
      this.kitRegistry.assert(ast);
      this.assertExtensionsAllowed(ast);
    }
    const revision = this.options.flow.applyPatch(patch, this.options.branch);
    this.renderSequence++;
    this.frameCache.clear();
    return revision.id;
  }

  public getCurrentFrame(): LayoutFrame | null { return this.activeFrame; }
  public getAccessibilityTree() { return this.activeFrame ? this.a11y.buildTree(this.activeFrame) : null; }
  public async flushGraphUpdates(): Promise<void> { await Promise.all([...this.graphTasks]); await this.options.graph?.flush(); }
  public dispose(): void { this.renderSequence++; this.domBridge.destroy(); this.workerClient?.dispose(); this.frameCache.clear(); this.activeFrame = null; this.renderTarget = null; }

  private activateFrame(ctx: CanvasRenderingContext2D | any, screenId: string, revisionId: string, frame: LayoutFrame, options: ScreenRenderOptions): void {
    this.activeScreenId = screenId;
    this.activeRevisionId = revisionId;
    this.activeValues = (options.viewModel || {}) as Record<string, InterfaceValue>;
    this.activeFrame = frame;
    this.driver.setFrame(frame);
    this.driver.setViewportHeight(options.viewportHeight);
    this.driver.render(ctx, frame);
    if (options.accessibilityHost) this.domBridge.mount(options.accessibilityHost, frame, {
      screenId, revisionId, values: this.activeValues, onEvent: (event) => this.emit(event), components: this.options.components, kits: this.kitRegistry
    });
    this.recordActiveFlow(screenId, revisionId, this.options.flow.currentRevision(this.options.branch).screens);
  }

  private emit(event: InterfaceEvent): void {
    if (event.kind === 'navigation' && event.name === 'collection.page' && event.componentId && typeof event.value === 'number') {
      this.setCollectionPage(event.componentId, event.value);
      return;
    }
    if (event.kind === 'input') {
      if (event.fieldKey) { this.transientValues[event.fieldKey] = event.value ?? null; this.driver.setFieldValue(event.fieldKey, event.value); }
      this.options.onEvent?.(event);
      if (this.activeFrame) this.domBridge.syncFrame(this.activeFrame, this.readValues());
      this.redrawActiveFrame();
      return;
    }
    if (event.kind === 'selection') {
      if (event.fieldKey && typeof event.payload?.index === 'number') this.transientValues[event.fieldKey] = event.payload.index;
      if (event.componentId && typeof event.payload?.index === 'number') this.driver.setSelectedIndex(event.componentId, event.payload.index);
      if (this.activeFrame) this.domBridge.syncFrame(this.activeFrame, this.readValues());
      this.redrawActiveFrame();
      this.options.onEvent?.(event);
      return;
    }
    const isAction = event.kind === 'action' || event.kind === 'submit';
    const actionEvent = isAction ? { ...event, invocationId: event.invocationId || this.createInvocationId() } : event;
    if (isAction && !this.isActionAllowed(actionEvent.name)) {
      this.options.onPolicyViolation?.(`Action '${actionEvent.name}' is not registered and enabled.`);
      return;
    }
    const graph = this.options.graph;
    const actionNode = isAction && graph ? graph.recordAction({
      invocationId: actionEvent.invocationId,
      flowId: this.options.flow.snapshot().id,
      revisionId: actionEvent.revisionId || this.activeRevisionId,
      screenId: actionEvent.screenId,
      componentId: actionEvent.componentId || 'host',
      actionName: actionEvent.name
    }) : undefined;
    this.options.onEvent?.(actionEvent);
    if (isAction && this.options.shouldRouteActionLocally?.(actionEvent) === false) return;
    // Button/control events are routed by name; host result events use dispatchHostEvent().
    const resolution = this.options.flow.resolve({ name: actionEvent.name, screenId: actionEvent.screenId, componentId: actionEvent.componentId, payload: actionEvent.payload as Record<string, unknown> }, this.options.branch);
    if (resolution.status === 'routed') {
      this.navigateTo(resolution.screen.id, resolution.revisionId);
      if (actionNode) this.trackGraph(actionNode.then((sourceActionId) => this.options.graph!.setActiveFlow({
        flowId: this.options.flow.snapshot().id, revisionId: resolution.revisionId, screenId: resolution.screen.id,
        screenIds: Object.keys(this.options.flow.currentRevision(this.options.branch).screens), sourceActionId
      })));
    } else if (resolution.status === 'unhandled' && this.options.allowAgentExtensions) this.options.onIntentNeeded?.({ kind: 'intentNeeded', flowId: this.options.flow.snapshot().id, revisionId: resolution.revisionId, screenId: actionEvent.screenId, reason: 'route-unhandled', sourceEvent: this.safeEventMetadata(actionEvent) });
  }

  private setCollectionPage(componentId: string, page: number): void {
    if (!this.renderTarget || !this.activeFrame) return;
    const { ctx, options } = this.renderTarget;
    const pages = { ...(options.collectionPages || {}), [componentId]: page };
    const nextOptions = { ...options, collectionPages: pages };
    void this.renderScreenAsync(ctx, this.activeScreenId, nextOptions).catch((error) => this.options.onPolicyViolation?.(error instanceof Error ? error.message : String(error)));
    this.options.onEvent?.({ kind: 'navigation', name: 'collection.page', screenId: this.activeScreenId, componentId, revisionId: this.activeRevisionId, fieldKey: 'page', value: page, payload: { page } });
  }

  private redrawActiveFrame(): void {
    if (!this.renderTarget || !this.activeFrame) return;
    this.driver.setFrame(this.activeFrame);
    this.driver.render(this.renderTarget.ctx, this.activeFrame);
  }

  /** Known routes are rendered locally before notifying the host that navigation completed. */
  private navigateTo(screenId: string, revisionId: string): void {
    if (this.renderTarget) {
      const { ctx, options } = this.renderTarget;
      // Keep interaction-driven transitions synchronous; workers remain available through renderScreenAsync.
      if (!this.renderScreen(ctx, screenId, options)) return;
    } else {
      this.activeScreenId = screenId;
      this.activeRevisionId = revisionId;
    }
    this.options.onScreenChange?.(screenId);
  }

  private readValues(): Record<string, InterfaceValue> { return { ...this.activeValues, ...this.transientValues, ...this.domBridge.snapshotValues() }; }
  private validationOptions() {
    return {
      actions: this.options.actionCapabilities || this.options.graph,
      requireRegisteredActions: this.options.requireRegisteredActions ?? true,
      requireRegisteredExtensions: false
    };
  }
  private workerValidationPolicy(): WorkerValidationPolicy {
    const allowedActions = this.options.actionCapabilities?.list() || this.options.graph?.enabledActionNames();
    return {
      ...(allowedActions ? { allowedActions } : {}),
      requireRegisteredActions: this.options.requireRegisteredActions ?? true,
      requireRegisteredExtensions: false
    };
  }
  private compileScreenOnMain(intent: string, viewModel: Record<string, unknown>, options: CompilerOptions, collectionPages: Record<string, number>): LayoutFrame {
    const ast = this.prepareScreenAst(intent, viewModel, collectionPages);
    return this.compiler.compile(ast, options);
  }
  private prepareScreenAst(intent: string, viewModel: Record<string, unknown>, collectionPages: Record<string, number>): ASTNode[] {
    const validation = AgentOutputValidator.validate(intent, this.validationOptions());
    if (!validation.valid) throw new Error(`Invalid screen: ${validation.errors.join(' ')}`);
    const ast = this.parser.parse(intent).nodes;
    this.assertExtensionBindingsAllowed(ast);
    const boundAst = bindIntentAst(ast, viewModel, collectionPages);
    this.kitRegistry.assert(boundAst);
    this.assertExtensionsAllowed(boundAst);
    return boundAst;
  }
  private hasLargeCollectionInput(value: unknown, seen = new Set<object>(), depth = 0): boolean {
    if (depth > 6 || !value || typeof value !== 'object' || seen.has(value as object)) return false;
    seen.add(value as object);
    if (Array.isArray(value)) return value.length > this.workerCollectionThreshold || value.slice(0, 32).some((item) => this.hasLargeCollectionInput(item, seen, depth + 1));
    return Object.values(value as Record<string, unknown>).some((item) => this.hasLargeCollectionInput(item, seen, depth + 1));
  }
  private modelCacheKey(options: ScreenRenderOptions): string {
    if (options.viewModelVersion !== undefined) return `version:${options.viewModelVersion}`;
    const model = options.viewModel;
    if (!model || typeof model !== 'object') return this.stableStringify(model || {});
    let id = this.modelIds.get(model);
    if (!id) { id = this.nextModelId++; this.modelIds.set(model, id); }
    return `object:${id}`;
  }
  private isActionAllowed(name: string): boolean {
    if (this.options.graph) return this.options.graph.isActionEnabled(name);
    if (this.options.actionCapabilities) return this.options.actionCapabilities.isEnabled(name);
    return this.options.requireRegisteredActions === false;
  }
  private recordActiveFlow(screenId: string, revisionId: string, screens: Record<string, unknown>): void {
    const graph = this.options.graph;
    if (!graph) return;
    this.trackGraph(graph.setActiveFlow({ flowId: this.options.flow.snapshot().id, revisionId, screenId, screenIds: Object.keys(screens) }));
  }
  private trackGraph(task: Promise<unknown>): void {
    const tracked = task.catch((error) => { try { this.options.onGraphError?.(error instanceof Error ? error : new Error(String(error))); } catch { /* observers cannot disrupt UI input */ } });
    this.graphTasks.add(tracked);
    void tracked.finally(() => this.graphTasks.delete(tracked));
  }
  private safeEventMetadata(event: InterfaceEvent): Pick<InterfaceEvent, 'kind' | 'name' | 'screenId' | 'componentId' | 'revisionId' | 'invocationId'> {
    return { kind: event.kind, name: event.name, screenId: event.screenId, componentId: event.componentId, revisionId: event.revisionId, invocationId: event.invocationId };
  }
  private createInvocationId(): string {
    return globalThis.crypto?.randomUUID?.() || `invoke_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
  private toInterfaceValue(value: unknown, depth = 0): InterfaceValue {
    if (depth > 32 || value === undefined) return null;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) return value.map((item) => this.toInterfaceValue(item, depth + 1));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([key]) => key !== '__proto__' && key !== 'constructor').map(([key, item]) => [key, this.toInterfaceValue(item, depth + 1)]));
    return null;
  }
  private remember(key: string, frame: LayoutFrame): void {
    this.frameCache.set(key, frame);
    while (this.frameCache.size > this.maxCacheEntries) this.frameCache.delete(this.frameCache.keys().next().value as string);
  }
  private stableStringify(value: unknown): string {
    if (value === undefined) return '';
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => `${JSON.stringify(key)}:${this.stableStringify(val)}`).join(',')}}`;
  }
  private containsExtension(nodes: ASTNode[]): boolean {
    return nodes.some((node) => node.type === 'extension' || ((node.type === 'card' || node.type === 'row' || node.type === 'col') && this.containsExtension(node.children)));
  }

  private assertExtensionsAllowed(nodes: ASTNode[]): void {
    for (const node of nodes) {
      if (node.type === 'extension') {
        const issues = this.options.components?.validateAgentProps(node.extensionType, node.props);
        if (!issues || issues.length) throw new Error(issues?.join(' ') || `Extension '${node.extensionType}' is unavailable or not permitted.`);
      } else if (node.type === 'card' || node.type === 'row' || node.type === 'col') this.assertExtensionsAllowed(node.children);
    }
  }

  private assertExtensionBindingsAllowed(nodes: ASTNode[]): void {
    for (const node of nodes) {
      if (node.type === 'extension') {
        const issues = this.options.components?.validateAgentBindings(node.extensionType, node.props,
          (path, kind) => this.options.componentBindings?.isAllowed(path, kind) ?? false);
        if (!issues || issues.length) throw new Error(issues?.join(' ') || `Extension '${node.extensionType}' is unavailable or not permitted.`);
      } else if (node.type === 'card' || node.type === 'row' || node.type === 'col') this.assertExtensionBindingsAllowed(node.children);
    }
  }

}
