import { drawIcon } from '../renderer/icons.js';
import type { IconName } from '../types.js';
import type { ASTNode, A11yNode, LayoutRecord } from '../types.js';
import type { InterfaceValue } from '../interface/events.js';
import type { ComponentKit, ComponentKitDefinition, KitCanvasContext, KitDOMContext, KitMeasureContext, KitMeasureResult } from './types.js';

function measure(node: ASTNode, context: KitMeasureContext): KitMeasureResult {
  const { theme, availableWidth } = context;
  switch (node.type) {
    case 'icon': return { text: node.label || '', height: 32, width: Math.min(availableWidth, 32), meta: { iconName: node.name, decorative: !node.label } };
    case 'resource': return {
      text: node.label, height: node.resourceType.includes('pdf') || node.resourceType.includes('file') ? 56 : node.resourceType === 'icon' ? 38 : theme.resourceHeight,
      width: node.resourceType === 'avatar' ? Math.min(availableWidth, 130) : node.resourceType === 'icon' ? Math.min(availableWidth, 110) : undefined,
      resourceType: node.resourceType, resourceId: node.sourceUrlOrId
    };
    case 'link': return { text: node.label, actionCallback: node.action, font: `bold 14px ${theme.fontFamily}`, width: Math.min(availableWidth, Math.max(88, context.measureNaturalWidth(node.label, `bold 14px ${theme.fontFamily}`) + theme.buttonPaddingX * 2)), meta: { role: 'link', textWidth: context.measureNaturalWidth(node.label, `bold 14px ${theme.fontFamily}`) } };
    case 'search': return { text: node.placeholder, height: 42, fieldKey: node.fieldKey, meta: { inputType: 'search', dataKey: node.dataKey, filterFields: node.filterFields || [] } };
    case 'tabs': return { text: node.items.join('   •   '), height: 40, fieldKey: node.fieldKey, meta: { options: node.items } };
    case 'dialog': return {
      text: node.content, height: 120, actionCallback: node.closeAction, meta: { title: node.title, lines: context.measureText(node.content, theme.fontSize + 'px ' + theme.fontFamily, Math.max(20, availableWidth - 24), theme.lineHeight).lines, lineHeight: theme.lineHeight }
    };
    case 'list': {
      const pageSize = node.pageSize || 8, page = node.page || 0;
      const items = node.totalItems === undefined ? (node.items || []).slice(page * pageSize, (page + 1) * pageSize) : (node.items || []);
      const dataMessage = node.dataState && node.dataState !== 'ready' ? node.dataMessage : undefined;
      const lineHeight = Math.max(16, Math.round(theme.lineHeight * 0.82));
      const labelLines = context.measureText(node.label, `bold 14px ${theme.fontFamily}`, Math.max(20, availableWidth - 20), 17).lines;
      const dataStateLineHeight = 17;
      const dataStateLines = dataMessage ? context.measureText(dataMessage, `13px ${theme.fontFamily}`, Math.max(20, availableWidth - 24), dataStateLineHeight).lines : [];
      const itemLines = items.map((item) => context.measureText(itemLabel(item), `${theme.fontSize}px ${theme.fontFamily}`, Math.max(20, availableWidth - 24), lineHeight).lines);
      const labelHeight = Math.max(22, labelLines.length * 17 + 4);
      const rowHeights = itemLines.map((lines) => Math.max(30, lines.length * lineHeight + 12));
      return {
        text: node.label, height: Math.max(dataMessage ? 64 : 48, 22 + labelHeight + rowHeights.reduce((sum, value) => sum + value, 0) + (dataMessage ? 34 + dataStateLines.length * dataStateLineHeight : 34)), fieldKey: `page_${node.id}`,
        meta: { label: node.label, dataKey: node.dataKey, items, totalItems: node.totalItems ?? (node.items || []).length, page, pageSize, dataState: node.dataState, dataMessage, dataStateLines, dataStateLineHeight, textLayout: { labelLines, labelHeight, itemLines, rowHeights, lineHeight } }
      };
    }
    default: return {};
  }
}

function render(ctx: any, record: LayoutRecord, kit: KitCanvasContext): boolean {
  const [x, y, w, h] = record.bounds, radius = kit.theme.borderRadius;
  switch (record.type) {
    case 'icon': drawIcon(ctx, record.meta?.iconName as IconName, x + Math.max(0, (w - 24) / 2), y + 4, 24, kit.theme.buttonBackground); return true;
    case 'link': {
      kit.drawRoundedRect(ctx, x, y, w, h, radius);
      ctx.fillStyle = kit.theme.buttonBackground; ctx.font = `bold 14px ${kit.fontFamily()}`; ctx.fillText(record.text || '', x + 12, y + Math.min(h - 4, 24));
      const textWidth = Number(record.meta?.textWidth) || 40; ctx.beginPath(); ctx.moveTo(x + 12, y + 26); ctx.lineTo(x + 12 + textWidth, y + 26); ctx.strokeStyle = kit.theme.buttonBackground; ctx.stroke(); return true;
    }
    case 'resource': {
      const image = record.resourceId && kit.resolveResource?.(record.resourceId, record.resourceType || 'generic');
      if (image && typeof ctx.drawImage === 'function') { ctx.drawImage(image, x, y, w, h); return true; }
      ctx.fillStyle = kit.theme.resourceBackground; ctx.strokeStyle = kit.theme.resourceBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      ctx.fillStyle = kit.theme.resourceText; ctx.font = kit.theme.font; ctx.fillText(`[${record.resourceType?.toUpperCase()}] ${record.text || ''}`, x + 12, y + Math.min(28, h - 8), w - 24); return true;
    }
    case 'search': {
      ctx.fillStyle = kit.theme.background; ctx.strokeStyle = record.fieldKey === kit.focusedField ? (kit.theme.focusRing || kit.theme.buttonBorder) : kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      ctx.fillStyle = kit.theme.resourceText; ctx.font = kit.theme.font; ctx.fillText(String(record.meta?.value ?? record.text ?? ''), x + 12, y + Math.min(26, h - 8), Math.max(0, w - 24)); return true;
    }
    case 'tabs': {
      const options = (record.meta?.options as string[]) || [], selected = String(record.meta?.value ?? options[0] ?? ''), cell = options.length ? w / options.length : w;
      options.forEach((label, index) => {
        const active = label === selected; ctx.fillStyle = active ? kit.theme.buttonBackground : kit.theme.boxBackground; ctx.strokeStyle = active ? (kit.theme.focusRing || kit.theme.buttonBorder) : kit.theme.boxBorder; kit.drawRoundedRect(ctx, x + index * cell, y, cell, h, 6); ctx.fill(); ctx.stroke();
        ctx.fillStyle = active ? kit.theme.buttonText : kit.theme.boxText; ctx.font = `13px ${kit.fontFamily()}`; ctx.fillText(label, x + index * cell + 8, y + h / 2 + 4, cell - 16);
      }); return true;
    }
    case 'list': {
      ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      const items = (record.meta?.items as unknown[]) || [];
      const layout = record.meta?.textLayout as { labelLines: string[]; labelHeight: number; itemLines: string[][]; rowHeights: number[]; lineHeight: number } | undefined;
      ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 14px ${kit.fontFamily()}`; kit.drawLines(ctx, layout?.labelLines || [String(record.meta?.label || '')], x + 10, y + 20, 17, w - 20);
      ctx.font = kit.theme.font; let rowTop = layout?.labelHeight ? layout.labelHeight + 10 : 32;
      items.forEach((item, index) => {
        const lines = layout?.itemLines[index] || [itemLabel(item)], rowHeight = layout?.rowHeights[index] || 30;
        if (Number(record.meta?.selectedIndex) === (Number(record.meta?.page || 0) * Number(record.meta?.pageSize || 8) + index)) { ctx.fillStyle = (kit.theme.selectionBackground || '#1f6feb33'); ctx.fillRect(x + 4, y + rowTop, w - 8, rowHeight); }
        kit.drawLines(ctx, lines, x + 12, y + rowTop + 12, layout?.lineHeight || 18, w - 24);
        if (index < items.length - 1) { ctx.strokeStyle = kit.theme.boxBorder; ctx.beginPath(); ctx.moveTo(x + 8, y + rowTop + rowHeight - 4); ctx.lineTo(x + w - 8, y + rowTop + rowHeight - 4); ctx.stroke(); }
        rowTop += rowHeight;
      });
      if (!items.length && record.meta?.dataState && record.meta.dataState !== 'ready') {
        ctx.fillStyle = record.meta.dataState === 'error' ? (kit.theme.dangerText || '#cf222e') : kit.theme.resourceText; ctx.font = `13px ${kit.fontFamily()}`;
        kit.drawLines(ctx, (record.meta.dataStateLines as string[]) || [], x + 12, y + rowTop + 12, Number(record.meta.dataStateLineHeight) || 17, w - 24);
      }
      drawPagination(ctx, record, kit); return true;
    }
    case 'dialog': {
      if (!record.actionCallback) {
        ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
        ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 16px ${kit.fontFamily()}`; ctx.fillText(String(record.meta?.title || 'Dialog'), x + 12, y + 24, w - 24);
        ctx.font = kit.theme.font; kit.drawLines(ctx, (record.meta?.lines as string[]) || [record.text || ''], x + 12, y + 52, Number(record.meta?.lineHeight) || 20, w - 24); return true;
      }
      const [dx, dy, dw, dh] = dialogBounds(record, kit);
      ctx.fillStyle = 'rgba(0,0,0,0.62)'; ctx.fillRect(0, kit.scrollTop, kit.containerWidth, kit.viewportHeight || dh);
      ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, dx, dy, dw, dh, radius); ctx.fill(); ctx.stroke();
      ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 16px ${kit.fontFamily()}`; ctx.fillText(String(record.meta?.title || 'Dialog'), dx + 16, dy + 28, dw - 58);
      ctx.font = `bold 20px ${kit.fontFamily()}`; ctx.fillText('×', dx + dw - 32, dy + 28); ctx.font = kit.theme.font;
      kit.drawLines(ctx, (record.meta?.lines as string[]) || [record.text || ''], dx + 16, dy + 58, Number(record.meta?.lineHeight) || 20, dw - 32); return true;
    }
    default: return false;
  }
}

function accessibility(record: LayoutRecord): Omit<A11yNode, 'id' | 'bounds' | 'action'> | undefined {
  switch (record.type) {
    case 'icon': return { role: 'image', label: record.text || '' };
    case 'link': return { role: 'link', label: record.text || '' };
    case 'resource': return { role: 'image', label: `${record.resourceType || 'Resource'}: ${record.text || record.resourceId || ''}` };
    case 'search': return { role: 'textbox', label: `Search: ${record.text || ''}` };
    case 'tabs': {
      const options = (record.meta?.options as string[]) || [], selected = String(record.meta?.value ?? options[0] ?? '');
      return { role: 'tablist', label: record.text || 'Tabs', children: options.map((item, index) => ({ id: `a11y_${record.id}_tab_${index}`, role: 'tab', label: item, bounds: record.bounds, value: item === selected ? 'selected' : undefined })) };
    }
    case 'list': {
      const items = (record.meta?.items as unknown[]) || [];
      const [x, y, width] = record.bounds, layout = record.meta?.textLayout as { labelHeight?: number; rowHeights?: number[] } | undefined;
      let rowTop = (layout?.labelHeight || 22) + 10;
      const page = Number(record.meta?.page) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), selected = Number(record.meta?.selectedIndex ?? -1);
      const children = items.map((item, index) => {
        const rowHeight = layout?.rowHeights?.[index] || 30, absoluteIndex = page * pageSize + index;
        const option = { id: `a11y_${record.id}_item_${absoluteIndex}`, role: 'option' as const, label: itemLabel(item), bounds: [x, y + rowTop, width, rowHeight] as [number, number, number, number], value: selected === absoluteIndex ? 'selected' : undefined };
        rowTop += rowHeight;
        return option;
      });
      const label = String(record.meta?.label || 'List');
      if (!children.length && record.meta?.dataMessage) return { role: 'status', label: `${label}: ${String(record.meta.dataMessage)}` };
      return { role: 'listbox', label, children };
    }
    case 'dialog': return { role: 'dialog', label: String(record.meta?.title || record.text || 'Dialog') };
    default: return undefined;
  }
}

function createDOM(record: LayoutRecord, doc: Document, context: KitDOMContext) {
  const label = String(record.text || record.meta?.label || record.meta?.title || record.type);
  switch (record.type) {
    case 'icon': {
      const element = doc.createElement('span');
      if (record.text) { element.setAttribute('role', 'img'); element.setAttribute('aria-label', record.text); }
      else element.setAttribute('aria-hidden', 'true');
      return { element };
    }
    case 'link': {
      const element = doc.createElement('a'); element.href = '#'; element.setAttribute('role', 'link'); element.textContent = label;
      element.dataset.flowAction = record.actionCallback || 'activate'; return { element };
    }
    case 'resource': {
      const element = doc.createElement('span'); element.setAttribute('role', 'img'); element.setAttribute('aria-label', `${record.resourceType || 'Resource'}: ${label}`); element.textContent = label; return { element };
    }
    case 'search': {
      const control = doc.createElement('input'); control.type = 'search'; control.placeholder = label; control.setAttribute('aria-label', label); return { element: control, control };
    }
    case 'tabs': {
      const element = doc.createElement('div'); element.setAttribute('role', 'tablist'); element.setAttribute('aria-label', label);
      const options = (record.meta?.options as string[]) || [], selected = String(context.values[record.fieldKey || ''] ?? record.meta?.value ?? options[0] ?? '');
      for (const [index, value] of options.entries()) {
        const tab = doc.createElement('button'); tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.textContent = value; tab.dataset.value = value;
        tab.dataset.componentId = record.id; tab.dataset.flowTab = value;
        tab.setAttribute('aria-selected', String(value === selected)); tab.tabIndex = value === selected ? 0 : -1;
        element.appendChild(tab);
      }
      return { element };
    }
    case 'list': {
      const wrapper = doc.createElement('div'); wrapper.setAttribute('role', 'group'); wrapper.setAttribute('aria-label', label);
      const list = doc.createElement('div'); list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', label);
      const page = Number(record.meta?.page) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), selected = Number(record.meta?.selectedIndex ?? -1);
      const selectedOnPage = selected >= page * pageSize && selected < page * pageSize + pageSize;
      for (const [index, item] of ((record.meta?.items as unknown[]) || []).entries()) {
        const option = doc.createElement('button'); option.type = 'button'; option.setAttribute('role', 'option'); option.textContent = itemLabel(item);
        option.dataset.componentId = record.id; option.dataset.flowSelection = '';
        option.setAttribute('aria-selected', String(selected === page * pageSize + index)); option.tabIndex = selected === page * pageSize + index || (!selectedOnPage && index === 0) ? 0 : -1;
        option.dataset.selectionIndex = String(page * pageSize + index); option.dataset.selectionValue = JSON.stringify(item) ?? 'null';
        list.appendChild(option);
      }
      if (!((record.meta?.items as unknown[]) || []).length && record.meta?.dataMessage) {
        const status = doc.createElement('span'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.textContent = String(record.meta.dataMessage);
        wrapper.appendChild(status);
      }
      wrapper.appendChild(list); context.appendPagination(wrapper, record); return { element: wrapper };
    }
    case 'dialog': {
      const dialog = doc.createElement('section'); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', String(!!record.actionCallback)); dialog.tabIndex = -1;
      dialog.dataset.flowDialog = '';
      const title = doc.createElement('h2'); title.textContent = String(record.meta?.title || 'Dialog'); title.id = `a11y-${record.id}-title`; dialog.setAttribute('aria-labelledby', title.id);
      const body = doc.createElement('p'); body.textContent = String(record.text || ''); dialog.append(title, body);
      if (record.actionCallback) {
        context.registerModal(dialog);
        const close = doc.createElement('button'); close.type = 'button'; close.textContent = 'Close'; close.setAttribute('aria-label', `Close ${String(record.meta?.title || 'dialog')}`); close.dataset.componentId = record.id; close.dataset.flowAction = record.actionCallback || 'dialog.close'; dialog.appendChild(close);
      }
      return { element: dialog };
    }
    default: return null;
  }
}

function syncDOM(record: LayoutRecord, widget: HTMLElement | undefined, values: Record<string, unknown>): void {
  if (record.type === 'tabs') {
    const options = (record.meta?.options as string[]) || [], selected = String(values[record.fieldKey || ''] ?? record.meta?.value ?? options[0] ?? '');
    widget?.querySelectorAll<HTMLElement>('[role="tab"]').forEach((tab) => { const active = tab.dataset.value === selected; tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; });
  } else if (record.type === 'list') {
    const selected = Number(record.meta?.selectedIndex ?? -1);
    widget?.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) => { const active = Number(option.dataset.selectionIndex) === selected; option.setAttribute('aria-selected', String(active)); option.tabIndex = active ? 0 : -1; });
  }
}

function itemLabel(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return String(item);
  if (typeof item === 'object') { const value = item as Record<string, unknown>; return String(value.label ?? value.name ?? value.title ?? JSON.stringify(item)); }
  return '';
}

function parseSelectionValue(value?: string): InterfaceValue { try { return value ? JSON.parse(value) as InterfaceValue : null; } catch { return null; } }

const definitions: ComponentKitDefinition[] = ['icon', 'resource', 'link', 'search', 'tabs', 'list', 'dialog'].map((type) => ({ type, measure, render, accessibility, createDOM, syncDOM } as ComponentKitDefinition));

/** Optional General kit: import this subpath to register its layout, Canvas and accessibility code. */
export const GENERAL_APP_KIT: ComponentKit = { name: 'general', components: ['icon', 'link', 'search', 'tabs', 'list', 'dialog', 'resource'], definitions };
export type GeneralAppComponent = typeof GENERAL_APP_KIT.components[number];

function drawPagination(ctx: any, record: LayoutRecord, kit: KitCanvasContext): void {
  const total = Number(record.meta?.totalItems) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), pages = Math.ceil(total / pageSize);
  if (pages <= 1) return;
  const [x, y, w, h] = record.bounds, page = (Number(record.meta?.page) || 0) + 1;
  ctx.strokeStyle = kit.theme.boxBorder; ctx.beginPath(); ctx.moveTo(x + 8, y + h - 30); ctx.lineTo(x + w - 8, y + h - 30); ctx.stroke();
  ctx.fillStyle = kit.theme.boxText; ctx.font = `12px ${kit.fontFamily()}`;
  ctx.fillText('‹ Previous', x + 12, y + h - 10); ctx.fillText(`Page ${page} of ${pages}`, x + w / 2 - 34, y + h - 10); ctx.fillText('Next ›', x + w - 52, y + h - 10);
}

function dialogBounds(record: LayoutRecord, kit: KitCanvasContext): [number, number, number, number] {
  const width = kit.containerWidth || record.bounds[2], height = kit.viewportHeight || kit.containerHeight || record.bounds[3];
  const dialogWidth = Math.max(180, Math.min(560, width - 32));
  const lines = (record.meta?.lines as string[]) || [record.text || ''];
  const dialogHeight = Math.max(140, Math.min(height - 32, 80 + Math.max(1, lines.length) * (Number(record.meta?.lineHeight) || 20)));
  return [Math.max(16, (width - dialogWidth) / 2), kit.scrollTop + Math.max(16, (height - dialogHeight) / 2), dialogWidth, dialogHeight];
}
