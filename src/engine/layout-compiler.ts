import { createLayout, type Node as LayoutSansNode, type FlexNode as LayoutFlexNode, type BoxRecord as LayoutSansRecord } from 'layout-sans';
import * as pretext from '@chenglou/pretext';
import { PretextAdapter } from './pretext-adapter.js';
import type { ComponentRegistry } from '../extensions/registry.js';
import { ComponentKitRegistry } from '../kits/registry.js';
import type { KitMeasureResult } from '../kits/types.js';
import { ASTNode, BoundingBox, LayoutFrame, LayoutRecord, ThemeConfig, ContainerNode } from '../types.js';

export const DEFAULT_THEME: ThemeConfig = {
  fontSize: 15, fontFamily: 'Inter, system-ui, sans-serif', lineHeight: 22,
  boxPaddingX: 14, boxPaddingY: 10, buttonPaddingX: 16, buttonPaddingY: 10,
  resourceHeight: 48, resourceWidth: 48, gap: 12, borderRadius: 8
};

const ROW_MIN_ITEM_WIDTH = 220;

export interface CompilerOptions { containerWidth?: number; theme?: Partial<ThemeConfig>; }

export class VirtualLayoutCompiler {
  private pretext = new PretextAdapter();
  private kitMeasurements = new Map<string, KitMeasureResult>();
  private theme: ThemeConfig;
  constructor(theme?: Partial<ThemeConfig>, private extensions?: ComponentRegistry, private kits = new ComponentKitRegistry()) { this.theme = { ...DEFAULT_THEME, ...theme }; }

  public compile(nodes: ASTNode[], options: CompilerOptions = {}): LayoutFrame {
    const startTime = performance.now();
    const containerWidth = Math.max(1, options.containerWidth ?? 480);
    const theme = { ...this.theme, ...options.theme };
    this.kitMeasurements.clear();
    this.kits.assert(nodes);
    const fontSpec = `${theme.fontSize}px ${theme.fontFamily}`;
    const root: LayoutFlexNode = {
      id: '__root', type: 'flex', direction: 'column', width: containerWidth,
      gap: theme.gap, alignItems: 'stretch', children: nodes.map((node) => this.toLayoutNode(node, 'column', containerWidth, theme, fontSpec))
    };
    const engine = createLayout(root).usePretext(pretext);
    const solved = engine.compute();
    const byId = new Map<string, LayoutSansRecord>(solved.map((record) => [record.nodeId, record]));
    const records = nodes.map((node) => this.toRecord(node, byId, engine)).filter((record): record is LayoutRecord => !!record);
    this.normalizeTree(records, theme.gap);
    const totalHeight = Math.max(0, ...records.map((record) => record.bounds[1] + record.bounds[3]));
    const totalWidth = Math.max(0, ...records.map((record) => Math.min(containerWidth, record.bounds[0] + record.bounds[2])));
    return {
      records, containerWidth, containerHeight: totalHeight, totalWidth, totalHeight,
      compileTimeMicros: Math.round((performance.now() - startTime) * 1000)
    };
  }

  private toLayoutNode(node: ASTNode, parentDirection: 'row' | 'column', availableWidth: number, theme: ThemeConfig, fontSpec: string): LayoutSansNode {
    if (node.type === 'card' || node.type === 'row' || node.type === 'col') {
      const container = node as ContainerNode;
      const minimumRowWidth = Math.max(1, container.children.length) * ROW_MIN_ITEM_WIDTH + Math.max(0, container.children.length - 1) * theme.gap;
      const direction = node.type === 'row' && availableWidth >= minimumRowWidth ? 'row' : 'column';
      const padding = node.type === 'card' ? 16 : 0;
      const childWidth = Math.max(20, availableWidth - padding * 2);
      const flexNode: LayoutFlexNode = {
        id: node.id, type: 'flex', direction, width: parentDirection === 'row' ? undefined : availableWidth,
        flex: parentDirection === 'row' ? 1 : 0, gap: theme.gap, padding,
        alignItems: direction === 'row' ? 'center' : 'stretch',
        children: container.children.map((child) => this.toLayoutNode(child, direction, childWidth, theme, fontSpec))
      };
      return flexNode;
    }

    if (node.type === 'extension') {
      const extension = this.extensions?.get(node.extensionType);
      const measured = extension?.measure(node.props, availableWidth, theme) || { width: availableWidth, height: 40 };
      if (!Number.isFinite(measured.width) || !Number.isFinite(measured.height) || measured.width < 0 || measured.height < 0 || measured.width > availableWidth || measured.height > 100_000) {
        throw new Error(`Extension '${node.extensionType}' returned invalid measurement bounds.`);
      }
      return { id: node.id, type: 'flex', direction: 'column', width: parentDirection === 'row' ? Math.min(availableWidth, measured.width) : undefined, flex: parentDirection === 'row' ? 0 : 0, children: [{ id: `${node.id}__size`, type: 'box', height: measured.height }] };
    }
    const measurement = this.measureKit(node, availableWidth, theme, fontSpec);
    if (measurement) this.kitMeasurements.set(node.id, measurement);
    if (node.type === 'icon') return { id: node.id, type: 'flex', direction: 'column', ...(parentDirection === 'row' ? { width: Math.min(32, availableWidth) } : {}), children: [{ id: `${node.id}__size`, type: 'box', height: 32 }] };
    const text = measurement?.text ?? this.primaryText(node);
    if (node.type === 'heading') {
      const level = Math.max(1, Math.min(6, node.level));
      const scale = level === 1 ? 1.35 : level === 2 ? 1.2 : 1.1;
      const size = Math.round(theme.fontSize * scale);
      const font = `bold ${size}px ${theme.fontFamily}`;
      // Use a text node with an explicit prepared handle: LayoutSans' HeadingNode
      // type has no preparedText field and would repeat Pretext preparation.
      return { id: node.id, type: 'text', content: node.content, preparedText: this.pretext.prepareText(node.content, font), font, lineHeight: Math.round(theme.lineHeight * scale), flex: parentDirection === 'row' ? 1 : 0 };
    }

    const fixedRowWidth = measurement?.width ?? this.rowIntrinsicWidth(node, availableWidth, theme, fontSpec);
    const isFixedInRow = parentDirection === 'row' && fixedRowWidth !== undefined;
    const minHeight = measurement?.height ?? this.fixedHeight(node, theme, availableWidth);
    const childFont = measurement?.font ?? this.fontFor(node, theme, fontSpec);
    const childLineHeight = measurement?.lineHeight ?? theme.lineHeight;
    const children: LayoutSansNode[] = text === undefined ? [] : [{
      id: `${node.id}__text`, type: 'text', content: text,
      preparedText: this.pretext.prepareText(text, childFont), font: childFont, lineHeight: childLineHeight
    }];
    if (minHeight) {
      const textHeight = text === undefined ? 0 : this.pretext.measureText(text, childFont, Math.max(20, availableWidth - (node.type === 'box' ? theme.boxPaddingX * 2 : 0)), childLineHeight).height;
      const fillerHeight = Math.max(0, minHeight - textHeight);
      if (fillerHeight > 0) children.push({ id: `${node.id}__size`, type: 'box', height: fillerHeight });
    }
    const flexNode: LayoutFlexNode = {
      id: node.id, type: 'flex', direction: 'column', gap: 0, alignItems: 'stretch',
      flex: parentDirection === 'row' && !isFixedInRow ? 1 : 0,
      ...(isFixedInRow ? { width: fixedRowWidth } : {}),
      ...(node.type === 'box' ? { paddingLeft: theme.boxPaddingX, paddingRight: theme.boxPaddingX, paddingTop: theme.boxPaddingY, paddingBottom: theme.boxPaddingY } : {}),
      children
    };
    return flexNode;
  }

  private toRecord(node: ASTNode, byId: Map<string, LayoutSansRecord>, engine: ReturnType<typeof createLayout>): LayoutRecord | null {
    const layout = byId.get(node.id);
    if (!layout) return null;
    const bounds: BoundingBox = [layout.x, layout.y, layout.width, layout.height];
    if (node.type === 'card' || node.type === 'row' || node.type === 'col') {
      const container = node as ContainerNode;
      return { id: node.id, type: node.type, bounds, ...(container.semanticRole ? { meta: { semanticRole: container.semanticRole } } : {}), children: container.children.map((child) => this.toRecord(child, byId, engine)).filter((record): record is LayoutRecord => !!record) };
    }
    const measurement = this.kitMeasurements.get(node.id);
    const text = measurement?.text ?? this.primaryText(node);
    const base: LayoutRecord = { id: node.id, type: node.type, bounds, text };
    if (measurement?.fieldKey) base.fieldKey = measurement.fieldKey;
    if (measurement?.actionCallback) base.actionCallback = measurement.actionCallback;
    if (measurement?.variant) base.variant = measurement.variant;
    if (measurement?.resourceType) base.resourceType = measurement.resourceType;
    if (measurement?.resourceId) base.resourceId = measurement.resourceId;
    if (measurement?.meta) base.meta = { ...measurement.meta };
    if (node.type === 'extension') { base.extensionType = node.extensionType; base.meta = { props: node.props }; return base; }
    if (text !== undefined && (node.type === 'box' || node.type === 'heading')) {
      const textNodeId = node.type === 'heading' ? node.id : `${node.id}__text`;
      const laidOutText = engine.getTextLineData(textNodeId);
      if (laidOutText) base.meta = { lines: laidOutText.lines.map((line) => line.text), lineHeight: laidOutText.lineHeight };
    }
    switch (node.type) {
      case 'heading': base.meta = { ...base.meta, level: node.level }; break;
      case 'button': base.actionCallback = node.actionCallback; base.variant = node.variant || 'primary'; break;
      case 'badge': base.variant = node.variant || 'neutral'; break;
    }
    return base;
  }

  private measureKit(node: ASTNode, availableWidth: number, theme: ThemeConfig, fontSpec: string): KitMeasureResult | undefined {
    return this.kits.get(node.type)?.measure?.(node, {
      theme, availableWidth, fontSpec,
      measureText: (text, font, maxWidth, lineHeight) => this.pretext.measureText(text, font, maxWidth, lineHeight),
      measureNaturalWidth: (text, font) => this.pretext.measureNaturalWidth(text, font)
    });
  }

  private primaryText(node: ASTNode): string | undefined {
    switch (node.type) {
      case 'box': case 'heading': return node.content;
      case 'button': case 'badge': return node.label;
      case 'extension': return undefined;
      case 'divider': return undefined;
      default: return undefined;
    }
  }

  private fontFor(node: ASTNode, theme: ThemeConfig, fallback: string): string {
    return node.type === 'heading' ? `bold ${Math.round(theme.fontSize * (node.level === 1 ? 1.35 : node.level === 2 ? 1.2 : 1.1))}px ${theme.fontFamily}` : node.type === 'badge' ? `12px ${theme.fontFamily}` : node.type === 'button' ? `bold 14px ${theme.fontFamily}` : fallback;
  }

  private fixedHeight(node: ASTNode, theme: ThemeConfig, availableWidth: number): number | undefined {
    switch (node.type) {
      case 'button': return theme.lineHeight + theme.buttonPaddingY * 2;
      case 'badge': return 26;
      case 'divider': return 1;
      case 'extension': return undefined;
      default: return undefined;
    }
  }

  private rowIntrinsicWidth(node: ASTNode, availableWidth: number, theme: ThemeConfig, fontSpec: string): number | undefined {
    if (node.type === 'button') {
      return Math.min(availableWidth, Math.max(88, this.pretext.measureNaturalWidth(node.label, `bold 14px ${theme.fontFamily}`) + theme.buttonPaddingX * 2));
    }
    if (node.type === 'badge') return Math.min(140, this.pretext.measureNaturalWidth(node.label, `12px ${theme.fontFamily}`) + 20);
    if (node.type === 'extension') { const measure = this.extensions?.get(node.extensionType)?.measure(node.props, availableWidth, theme); return measure ? Math.min(availableWidth, measure.width) : undefined; }
    return undefined;
  }

  /** Repair under-sized flex cross-axis records and prevent subsequent column siblings from overlapping. */
  private normalizeTree(records: LayoutRecord[], gap: number): void {
    for (const record of records) if (record.children) this.normalizeTree(record.children, gap);
    for (const record of records) {
      if (!record.children?.length) continue;
      const [x, y, width, currentHeight] = record.bounds;
      if (record.type === 'row') {
        const rowTop = Math.min(y, ...record.children.map((child) => child.bounds[1]));
        const firstX = record.children[0].bounds[0];
        const isStacked = record.children.every((child) => Math.abs(child.bounds[0] - firstX) < 0.5);
        if (!isStacked) {
          const rowHeight = Math.max(currentHeight, ...record.children.map((child) => child.bounds[3]));
          for (const child of record.children) {
            const alignedY = rowTop + (rowHeight - child.bounds[3]) / 2;
            this.shiftRecord(child, 0, alignedY - child.bounds[1]);
          }
          record.bounds = [x, rowTop, width, rowHeight];
        } else {
          for (let index = 1; index < record.children.length; index++) {
            const previous = record.children[index - 1], child = record.children[index];
            const minimumY = previous.bounds[1] + previous.bounds[3] + gap;
            if (child.bounds[1] < minimumY) this.shiftRecord(child, 0, minimumY - child.bounds[1]);
          }
          const bottom = Math.max(y + currentHeight, ...record.children.map((child) => child.bounds[1] + child.bounds[3]));
          record.bounds = [x, rowTop, width, bottom - rowTop];
        }
      } else if (record.type === 'card' || record.type === 'col') {
        for (let index = 1; index < record.children.length; index++) {
          const previous = record.children[index - 1], child = record.children[index];
          const minimumY = previous.bounds[1] + previous.bounds[3] + gap;
          if (child.bounds[1] < minimumY) this.shiftRecord(child, 0, minimumY - child.bounds[1]);
        }
        const bottom = Math.max(y + currentHeight, ...record.children.map((child) => child.bounds[1] + child.bounds[3]));
        record.bounds = [x, y, width, bottom - y];
      }
    }
    for (let index = 1; index < records.length; index++) {
      const previous = records[index - 1], record = records[index];
      const minimumY = previous.bounds[1] + previous.bounds[3] + gap;
      if (record.bounds[1] < minimumY) this.shiftRecord(record, 0, minimumY - record.bounds[1]);
    }
  }

  private shiftRecord(record: LayoutRecord, dx: number, dy: number): void {
    record.bounds = [record.bounds[0] + dx, record.bounds[1] + dy, record.bounds[2], record.bounds[3]];
    for (const child of record.children || []) this.shiftRecord(child, dx, dy);
  }
}
