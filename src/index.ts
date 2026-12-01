import { LayoutParser } from './parser/parser.js';
import { CompilerOptions, VirtualLayoutCompiler } from './engine/layout-compiler.js';
import { AccessibilityMirror } from './a11y/semantic-tree.js';
import { VirtualCanvasDriver } from './renderer/canvas-driver.js';
import { appLayoutTheme, appRenderTheme, DARK_THEME, type AppThemePreset } from './renderer/theme.js';
import { ComponentKitRegistry } from './kits/registry.js';
import type { ComponentKit } from './kits/types.js';
import { A11ySemanticTree, LayoutFrame, LayoutRecord } from './types.js';

export * from './types.js';
export * from './parser/index.js';
export * from './engine/index.js';
export * from './a11y/index.js';
export * from './renderer/index.js';
export * from './agent/index.js';
export * from './flow/index.js';
export * from './interface/index.js';
export * from './v3/index.js';
export * from './extensions/registry.js';
export { ComponentKitRegistry } from './kits/registry.js';
export type { ComponentKit, ComponentKitDefinition } from './kits/types.js';

export interface RuntimeExecutionResult {
  frame: LayoutFrame;
  a11y: A11ySemanticTree;
}

/**
 * Compatibility facade for direct intent compilation. New agent-driven applications
 * should use InterfaceRuntime with FlowRuntime and an explicit component kit policy.
 */
export class VirtualLayoutRuntime {
  private parser = new LayoutParser();
  private compiler: VirtualLayoutCompiler;
  private a11yMirror: AccessibilityMirror;
  private driver: VirtualCanvasDriver;
  private kitRegistry: ComponentKitRegistry;

  constructor(options: {
    compilerOptions?: CompilerOptions;
    onAction?: (action: string, record: LayoutRecord) => void;
    kits?: ComponentKit[];
    appTheme?: AppThemePreset;
  } = {}) {
    this.kitRegistry = new ComponentKitRegistry(options.kits || []);
    const layoutTheme = { ...appLayoutTheme(options.appTheme), ...options.compilerOptions?.theme };
    this.compiler = new VirtualLayoutCompiler(layoutTheme, undefined, this.kitRegistry);
    this.a11yMirror = new AccessibilityMirror(undefined, this.kitRegistry);
    const renderTheme = options.appTheme ? appRenderTheme(options.appTheme) : DARK_THEME;
    this.driver = new VirtualCanvasDriver({ onAction: options.onAction, kits: this.kitRegistry, theme: { ...renderTheme, font: `${layoutTheme.fontSize ?? 15}px ${layoutTheme.fontFamily ?? 'Inter, system-ui, sans-serif'}` } });
  }

  /**
   * Process and compile a raw layout intent string into layout coordinates and a11y tree.
   */
  public execute(rawStream: string, options: CompilerOptions = {}): RuntimeExecutionResult {
    const ast = this.parser.parse(rawStream);
    const frame = this.compiler.compile(ast.nodes, options);
    const a11y = this.a11yMirror.buildTree(frame);
    this.driver.setFrame(frame);

    return {
      frame,
      a11y
    };
  }

  /**
   * Render current layout frame onto canvas context.
   */
  public renderToCanvas(ctx: any, frame: LayoutFrame): void {
    this.driver.render(ctx, frame);
  }

  /**
   * Dispatch interaction hit test.
   */
  public handlePointerClick(x: number, y: number): LayoutRecord | null {
    return this.driver.handleClick(x, y);
  }
}
