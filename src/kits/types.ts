import type { ASTNode, A11yNode, ComponentType, LayoutRecord, ThemeConfig } from '../types.js';
import type { RenderTheme } from '../renderer/theme.js';
import type { InterfaceValue } from '../interface/events.js';

export interface KitTextMeasurement { lines: string[]; height: number; }

export interface KitMeasureContext {
  theme: ThemeConfig;
  availableWidth: number;
  fontSpec: string;
  measureText(text: string, font: string, maxWidth: number, lineHeight: number): KitTextMeasurement;
  measureNaturalWidth(text: string, font: string): number;
}

export interface KitMeasureResult {
  text?: string;
  height?: number;
  width?: number;
  font?: string;
  lineHeight?: number;
  fieldKey?: string;
  actionCallback?: string;
  variant?: string;
  resourceType?: string;
  resourceId?: string;
  meta?: Record<string, unknown>;
}

export interface KitCanvasContext {
  theme: RenderTheme;
  scrollTop: number;
  viewportHeight?: number;
  containerWidth: number;
  containerHeight: number;
  focusedField: string;
  baseFontSize(): number;
  fontFamily(): string;
  drawRoundedRect(ctx: any, x: number, y: number, width: number, height: number, radius: number): void;
  drawLines(ctx: any, lines: string[], x: number, baseline: number, lineHeight: number, maxWidth: number): void;
  resolveResource?(resourceId: string, resourceType: string): CanvasImageSource | undefined;
}

export interface KitDOMContext {
  values: Record<string, InterfaceValue>;
  emitAction(record: LayoutRecord, name: string): void;
  emitInput(record: LayoutRecord, value: InterfaceValue): void;
  emitSelection(record: LayoutRecord, value: InterfaceValue, index: number): void;
  appendPagination(parent: HTMLElement, record: LayoutRecord): void;
  registerModal(dialog: HTMLElement): void;
}

export type KitDOMControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
export interface KitDOMResult { element: HTMLElement; control?: KitDOMControl; }

export interface ComponentKitDefinition {
  type: ComponentType;
  measure?(node: ASTNode, context: KitMeasureContext): KitMeasureResult;
  render?(ctx: any, record: LayoutRecord, context: KitCanvasContext): boolean;
  accessibility?(record: LayoutRecord): Omit<A11yNode, 'id' | 'bounds' | 'action'> | undefined;
  createDOM?(record: LayoutRecord, doc: Document, context: KitDOMContext): KitDOMResult | null;
  syncDOM?(record: LayoutRecord, widget: HTMLElement | undefined, values: Record<string, InterfaceValue>): void;
}

/** Executable kit code is imported explicitly by the host from its optional subpath. */
export interface ComponentKit {
  name: string;
  components: readonly ComponentType[];
  definitions: readonly ComponentKitDefinition[];
}
