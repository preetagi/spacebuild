import type { ASTNode, A11yNode, LayoutRecord } from '../types.js';
import type { InterfaceValue } from '../interface/events.js';
import type { ComponentKit, ComponentKitDefinition, KitCanvasContext, KitDOMContext, KitMeasureContext, KitMeasureResult } from './types.js';

// Keep data keys exact while giving inherited tables readable default headers.
function columnLabel(key: string): string {
  if (key.toLowerCase() === 'id') return 'ID';
  const text = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function measure(node: ASTNode, context: KitMeasureContext): KitMeasureResult {
  const { theme, availableWidth } = context;
  switch (node.type) {
    case 'input': return { text: node.placeholder, height: 42, fieldKey: node.fieldKey, meta: { inputType: node.inputType || 'text' } };
    case 'range': return { text: node.label, height: 72, fieldKey: node.fieldKey, meta: { min: node.min, max: node.max, value: node.value, step: node.step } };
    case 'textarea': return { text: node.placeholder, height: 86, fieldKey: node.fieldKey, meta: { inputType: 'textarea' } };
    case 'toggle': case 'checkbox': return { text: node.label, height: 36, fieldKey: node.fieldKey, meta: { checked: node.checked, role: node.type } };
    case 'select': return { text: node.label, height: 42, fieldKey: node.fieldKey, meta: { options: node.options } };
    case 'metric': return { text: node.label, height: 64, meta: { label: node.label, value: node.value, delta: node.delta } };
    case 'progress': return { text: node.label, height: 34, meta: { current: node.current, max: node.max } };
    case 'chart': {
      const dataMessage = node.dataState && node.dataState !== 'ready' ? node.dataMessage : undefined;
      const dataStateLineHeight = 17;
      const dataStateLines = dataMessage ? context.measureText(dataMessage, `13px ${theme.fontFamily}`, Math.max(20, availableWidth - 24), dataStateLineHeight).lines : [];
      return { text: node.label, height: 180, meta: { chartType: node.chartType, label: node.label, dataKey: node.dataKey, values: node.values || [], dataState: node.dataState, dataMessage, dataStateLines, dataStateLineHeight } };
    }
    case 'table': {
      const pageSize = node.pageSize || 6, page = node.page || 0;
      const rows = node.totalItems === undefined ? (node.rows || []).slice(page * pageSize, (page + 1) * pageSize) : (node.rows || []);
      const dataMessage = node.dataState && node.dataState !== 'ready' ? node.dataMessage : undefined;
      const dataStateLineHeight = 17;
      const dataStateLines = dataMessage ? context.measureText(dataMessage, `13px ${theme.fontFamily}`, Math.max(20, availableWidth - 16), dataStateLineHeight).lines : [];
      const colWidth = Math.max(20, (availableWidth - 16) / Math.max(1, node.columns.length)), lineHeight = 15;
      const columnLabels = node.columns.map(columnLabel);
      const headerLines = columnLabels.map((label) => context.measureText(label, `bold 12px ${theme.fontFamily}`, Math.max(20, colWidth - 12), lineHeight).lines);
      const cellLines = rows.map((row) => node.columns.map((column) => context.measureText(itemLabel(row[column]), `12px ${theme.fontFamily}`, Math.max(20, colWidth - 12), 14).lines));
      const headerHeight = Math.max(24, ...headerLines.map((lines) => lines.length * lineHeight + 8));
      const rowHeights = cellLines.map((cells) => Math.max(24, ...cells.map((lines) => lines.length * 14 + 8)));
      return {
        text: node.label, height: Math.max(72, 20 + headerHeight + rowHeights.reduce((sum, value) => sum + value, 0) + 34 + (rows.length ? 0 : dataStateLines.length * dataStateLineHeight)), width: undefined, fieldKey: `page_${node.id}`,
        meta: { label: node.label, dataKey: node.dataKey, columns: node.columns, columnLabels, rows, totalItems: node.totalItems ?? (node.rows || []).length, page, pageSize, dataState: node.dataState, dataMessage, dataStateLines, dataStateLineHeight, textLayout: { headerLines, headerHeight, cellLines, rowHeights, lineHeight } }
      };
    }
    default: return {};
  }
}

function render(ctx: any, record: LayoutRecord, kit: KitCanvasContext): boolean {
  const [x, y, w, h] = record.bounds, radius = kit.theme.borderRadius;
  switch (record.type) {
    case 'input': case 'textarea': case 'select': {
      ctx.fillStyle = kit.theme.background; ctx.strokeStyle = record.fieldKey === kit.focusedField ? (kit.theme.focusRing || kit.theme.buttonBorder) : kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      ctx.fillStyle = kit.theme.resourceText; ctx.font = kit.theme.font; const value = String(record.meta?.value ?? record.text ?? ''); ctx.fillText(value + (record.type === 'select' ? '  ▾' : ''), x + 12, y + Math.min(26, h - 8), Math.max(0, w - 24)); return true;
    }
    case 'range': {
      const min = Number(record.meta?.min ?? 0), max = Number(record.meta?.max ?? 1);
      const value = Math.max(min, Math.min(max, Number(record.meta?.value ?? min)));
      const ratio = (value - min) / (max - min), left = x + 8, right = x + Math.max(16, w - 8), trackY = y + 39;
      ctx.fillStyle = kit.theme.resourceText; ctx.font = `12px ${kit.fontFamily()}`; ctx.fillText(record.text || '', x, y + 16, Math.max(0, w - 52));
      ctx.fillStyle = kit.theme.boxText; ctx.textAlign = 'right'; ctx.fillText(String(value), x + w, y + 16); ctx.textAlign = 'left';
      ctx.fillStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, left, trackY - 2, right - left, 4, 2); ctx.fill();
      ctx.fillStyle = kit.theme.buttonBackground; kit.drawRoundedRect(ctx, left, trackY - 2, Math.max(0, (right - left) * ratio), 4, 2); ctx.fill();
      if (typeof ctx.arc === 'function') { ctx.beginPath(); ctx.arc(left + (right - left) * ratio, trackY, 7, 0, Math.PI * 2); ctx.fillStyle = kit.theme.buttonBackground; ctx.fill(); }
      ctx.fillStyle = kit.theme.resourceText; ctx.font = `11px ${kit.fontFamily()}`; ctx.fillText(String(min), left, y + 64); ctx.textAlign = 'right'; ctx.fillText(String(max), right, y + 64); ctx.textAlign = 'left';
      return true;
    }
    case 'toggle': case 'checkbox':
      ctx.fillStyle = kit.theme.background; ctx.strokeStyle = kit.theme.resourceText; kit.drawRoundedRect(ctx, x, y + 5, 24, 24, 4); ctx.fill(); ctx.stroke();
      if (record.meta?.checked) { ctx.strokeStyle = kit.theme.buttonBackground; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x + 5, y + 16); ctx.lineTo(x + 10, y + 21); ctx.lineTo(x + 20, y + 9); ctx.stroke(); ctx.lineWidth = 1; }
      ctx.fillStyle = kit.theme.boxText; ctx.font = kit.theme.font; ctx.fillText(record.text || '', x + 34, y + 22); return true;
    case 'metric':
      ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      ctx.fillStyle = kit.theme.resourceText; ctx.font = `12px ${kit.fontFamily()}`; ctx.fillText(String(record.meta?.label || ''), x + 12, y + 22);
      ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 20px ${kit.fontFamily()}`; ctx.fillText(String(record.meta?.value || ''), x + 12, y + 48);
      if (record.meta?.delta) { ctx.fillStyle = (kit.theme.successText || '#2ea043'); ctx.font = `bold 12px ${kit.fontFamily()}`; ctx.fillText(String(record.meta.delta), x + w - 64, y + 48); } return true;
    case 'progress': {
      ctx.fillStyle = kit.theme.resourceText; ctx.font = `12px ${kit.fontFamily()}`; ctx.fillText(record.text || '', x, y + 12);
      ctx.fillStyle = kit.theme.resourceBackground; kit.drawRoundedRect(ctx, x, y + 18, w, 8, 4); ctx.fill();
      const max = Number(record.meta?.max) || 100, current = Number(record.meta?.current) || 0, progressW = Math.max(0, Math.min(w, (current / max) * w));
      ctx.fillStyle = kit.theme.buttonBackground; kit.drawRoundedRect(ctx, x, y + 18, progressW, 8, 4); ctx.fill(); return true;
    }
    case 'table': {
      ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; kit.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
      const columns = (record.meta?.columns as string[]) || [], rows = (record.meta?.rows as Record<string, unknown>[]) || [];
      const layout = record.meta?.textLayout as { headerLines: string[][]; headerHeight: number; cellLines: string[][][]; rowHeights: number[]; lineHeight: number } | undefined;
      ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 12px ${kit.fontFamily()}`; const colW = w / Math.max(1, columns.length);
      columns.forEach((column, index) => kit.drawLines(ctx, layout?.headerLines[index] || [columnLabel(column)], x + index * colW + 8, y + 20, layout?.lineHeight || 15, colW - 12));
      ctx.font = `12px ${kit.fontFamily()}`; let rowBaseline = y + 20 + (layout?.headerHeight || 24);
      rows.forEach((row, rowIndex) => {
        const rowHeight = layout?.rowHeights[rowIndex] || 24;
        if (Number(record.meta?.selectedIndex) === (Number(record.meta?.page || 0) * Number(record.meta?.pageSize || 6) + rowIndex)) { ctx.fillStyle = (kit.theme.selectionBackground || '#1f6feb33'); ctx.fillRect(x + 2, rowBaseline - 16, w - 4, rowHeight); }
        columns.forEach((column, columnIndex) => kit.drawLines(ctx, layout?.cellLines[rowIndex]?.[columnIndex] || [itemLabel(row[column])], x + columnIndex * colW + 8, rowBaseline, 14, colW - 12)); rowBaseline += rowHeight;
      });
      if (!rows.length && record.meta?.dataState && record.meta.dataState !== 'ready') {
        ctx.fillStyle = record.meta.dataState === 'error' ? (kit.theme.dangerText || '#cf222e') : kit.theme.resourceText; ctx.font = `13px ${kit.fontFamily()}`;
        kit.drawLines(ctx, (record.meta.dataStateLines as string[]) || [], x + 8, rowBaseline + 16, Number(record.meta.dataStateLineHeight) || 17, w - 16);
      }
      drawPagination(ctx, record, kit); return true;
    }
    case 'chart': drawChart(ctx, record, kit); return true;
    default: return false;
  }
}

function accessibility(record: LayoutRecord): Omit<A11yNode, 'id' | 'bounds' | 'action'> | undefined {
  switch (record.type) {
    case 'input': return record.meta?.inputType === 'image'
      ? { role: 'button', label: `Choose image: ${record.text || ''}` }
      : { role: 'textbox', label: `Placeholder: ${record.text || ''}` };
    case 'textarea': return { role: 'textbox', label: `Placeholder: ${record.text || ''}` };
    case 'toggle': return { role: 'switch', label: record.text || '', value: record.meta?.checked ? 'on' : 'off' };
    case 'checkbox': return { role: 'checkbox', label: record.text || '', value: record.meta?.checked ? 'checked' : 'not checked' };
    case 'select': return { role: 'combobox', label: record.text || '' };
    case 'range': return { role: 'slider', label: record.text || '', value: Number(record.meta?.value ?? record.meta?.min), valueMin: Number(record.meta?.min), valueMax: Number(record.meta?.max) };
    case 'metric': return { role: 'text', label: `Metric: ${record.text || ''}` };
    case 'progress': return { role: 'progressbar', label: record.text || '', value: `${record.meta?.current}/${record.meta?.max}` };
    case 'chart': {
      const label = `${record.meta?.chartType || 'Chart'}: ${record.meta?.label || ''}`;
      return record.meta?.dataMessage ? { role: 'status', label: `${label}. ${String(record.meta.dataMessage)}` } : { role: 'image', label };
    }
    case 'table': {
      const columns = (record.meta?.columns as string[]) || [], rows = (record.meta?.rows as Record<string, unknown>[]) || [];
      const [x, y, width] = record.bounds, layout = record.meta?.textLayout as { headerHeight?: number; rowHeights?: number[] } | undefined;
      const page = Number(record.meta?.page) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), selected = Number(record.meta?.selectedIndex ?? -1);
      let rowTop = 20 + (layout?.headerHeight || 24);
      const children = rows.map((row, rowIndex) => {
        const rowHeight = layout?.rowHeights?.[rowIndex] || 24, absoluteIndex = page * pageSize + rowIndex;
        const bounds = [x, y + rowTop - 16, width, rowHeight] as [number, number, number, number];
        const child = {
          id: `a11y_${record.id}_row_${absoluteIndex}`, role: 'row' as const, label: `Row ${absoluteIndex + 1}`, bounds,
          value: selected === absoluteIndex ? 'selected' : undefined,
          children: columns.map((column, columnIndex) => ({ id: `a11y_${record.id}_row_${absoluteIndex}_cell_${columnIndex}`, role: 'cell' as const, label: `${columnLabel(column)}: ${itemLabel(row[column])}`, bounds }))
        };
        rowTop += rowHeight;
        return child;
      });
      if (!rows.length && record.meta?.dataMessage) return { role: 'status', label: `${String(record.meta?.label || 'Table')}: ${String(record.meta.dataMessage)}` };
      return { role: 'table', label: String(record.meta?.label || 'Table'), children };
    }
    default: return undefined;
  }
}

function syncDOM(record: LayoutRecord, widget: HTMLElement | undefined): void {
  if (record.type === 'table') {
    const selected = Number(record.meta?.selectedIndex ?? -1);
    widget?.querySelectorAll<HTMLElement>('tr[data-selection-index]').forEach((row) => row.setAttribute('aria-selected', String(Number(row.dataset.selectionIndex) === selected)));
  } else if (record.type === 'range' && widget?.tagName === 'INPUT') {
    const input = widget as HTMLInputElement, value = String(record.meta?.value ?? record.meta?.min ?? 0);
    if (input.value !== value) input.value = value;
    input.setAttribute('aria-valuetext', value);
  }
}

function createDOM(record: LayoutRecord, doc: Document, context: KitDOMContext) {
  const label = String(record.text || record.meta?.label || record.type);
  switch (record.type) {
    case 'input': {
      const control = doc.createElement('input');
      const inputType = String(record.meta?.inputType || 'text');
      control.type = inputType === 'image' ? 'file' : inputType;
      if (inputType === 'image') control.accept = 'image/jpeg,image/png,image/webp';
      else control.placeholder = label;
      control.setAttribute('aria-label', inputType === 'image' ? `Choose image: ${label}` : label);
      return { element: control, control };
    }
    case 'range': {
      const control = doc.createElement('input'); control.type = 'range';
      control.min = String(record.meta?.min ?? 0); control.max = String(record.meta?.max ?? 1); control.step = String(record.meta?.step ?? 1);
      control.value = String(record.meta?.value ?? control.min); control.setAttribute('aria-label', label);
      control.setAttribute('aria-valuetext', control.value); return { element: control, control };
    }
    case 'textarea': {
      const control = doc.createElement('textarea'); control.placeholder = label; control.setAttribute('aria-label', label); return { element: control, control };
    }
    case 'select': {
      const control = doc.createElement('select'); control.setAttribute('aria-label', label);
      for (const value of (record.meta?.options as string[]) || []) { const option = doc.createElement('option'); option.value = value; option.textContent = value; control.appendChild(option); }
      return { element: control, control };
    }
    case 'toggle': case 'checkbox': {
      const control = doc.createElement('input'); control.type = 'checkbox'; control.checked = !!record.meta?.checked; control.setAttribute('aria-label', label); return { element: control, control };
    }
    case 'progress': {
      const element = doc.createElement('progress'); element.max = Number(record.meta?.max) || 100; element.value = Number(record.meta?.current) || 0; element.setAttribute('aria-label', label); return { element };
    }
    case 'metric': {
      const element = doc.createElement('span'); element.setAttribute('role', 'status'); element.setAttribute('aria-label', `Metric: ${label}`); element.textContent = `${String(record.meta?.value || '')}${record.meta?.delta ? ` ${String(record.meta.delta)}` : ''}`; return { element };
    }
    case 'chart': {
      const element = doc.createElement('span');
      const dataMessage = record.meta?.dataMessage ? String(record.meta.dataMessage) : '';
      element.setAttribute('role', dataMessage ? 'status' : 'img'); element.setAttribute('aria-label', `${record.meta?.chartType || 'Chart'}: ${record.meta?.label || ''}${dataMessage ? `. ${dataMessage}` : ''}`);
      if (dataMessage) element.setAttribute('aria-live', 'polite');
      element.textContent = dataMessage ? `${label}: ${dataMessage}` : label; return { element };
    }
    case 'table': {
      const wrapper = doc.createElement('div'); wrapper.setAttribute('role', 'group'); wrapper.setAttribute('aria-label', label);
      const table = doc.createElement('table'), columns = (record.meta?.columns as string[]) || [], rows = (record.meta?.rows as Record<string, unknown>[]) || [];
      const head = table.createTHead().insertRow(); columns.forEach((column) => { const th = doc.createElement('th'); th.scope = 'col'; th.textContent = columnLabel(column); head.appendChild(th); });
      const body = table.createTBody(), page = Number(record.meta?.page) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), selected = Number(record.meta?.selectedIndex ?? -1);
      rows.forEach((row, index) => {
        const absoluteIndex = page * pageSize + index, tr = body.insertRow(); tr.tabIndex = 0; tr.setAttribute('aria-selected', String(selected === absoluteIndex));
        tr.dataset.componentId = record.id; tr.dataset.flowSelection = ''; tr.dataset.flowRow = '';
        tr.dataset.selectionIndex = String(absoluteIndex); tr.dataset.selectionValue = JSON.stringify(row) ?? 'null';
        columns.forEach((column) => { const td = tr.insertCell(); td.textContent = itemLabel(row[column]); });
      });
      if (!rows.length && record.meta?.dataMessage) {
        const status = doc.createElement('span'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.textContent = String(record.meta.dataMessage);
        wrapper.appendChild(status);
      }
      wrapper.appendChild(table); context.appendPagination(wrapper, record); return { element: wrapper };
    }
    default: return null;
  }
}

function itemLabel(item: unknown): string {
  if (item === null || item === undefined) return '';
  if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return String(item);
  if (typeof item === 'object') { const value = item as Record<string, unknown>; return String(value.label ?? value.name ?? value.title ?? JSON.stringify(item)); }
  return '';
}

function parseSelectionValue(value?: string): InterfaceValue { try { return value ? JSON.parse(value) as InterfaceValue : null; } catch { return null; } }

function drawPagination(ctx: any, record: LayoutRecord, kit: KitCanvasContext): void {
  const total = Number(record.meta?.totalItems) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1), pages = Math.ceil(total / pageSize);
  if (pages <= 1) return;
  const [x, y, w, h] = record.bounds, page = (Number(record.meta?.page) || 0) + 1;
  ctx.strokeStyle = kit.theme.boxBorder; ctx.beginPath(); ctx.moveTo(x + 8, y + h - 30); ctx.lineTo(x + w - 8, y + h - 30); ctx.stroke();
  ctx.fillStyle = kit.theme.boxText; ctx.font = `12px ${kit.fontFamily()}`;
  ctx.fillText('‹ Previous', x + 12, y + h - 10); ctx.fillText(`Page ${page} of ${pages}`, x + w / 2 - 34, y + h - 10); ctx.fillText('Next ›', x + w - 52, y + h - 10);
}

function drawChart(ctx: any, record: LayoutRecord, kit: KitCanvasContext): void {
  const [x, y, w, h] = record.bounds, values = (record.meta?.values as number[]) || [];
  kit.drawRoundedRect(ctx, x, y, w, h, kit.theme.borderRadius); ctx.fillStyle = kit.theme.boxBackground; ctx.strokeStyle = kit.theme.boxBorder; ctx.fill(); ctx.stroke();
  ctx.fillStyle = kit.theme.boxText; ctx.font = `bold 14px ${kit.fontFamily()}`; ctx.fillText(String(record.meta?.label || ''), x + 12, y + 22);
  if (!values.length) {
    if (record.meta?.dataState && record.meta.dataState !== 'ready') {
      ctx.fillStyle = record.meta.dataState === 'error' ? (kit.theme.dangerText || '#cf222e') : kit.theme.resourceText; ctx.font = `13px ${kit.fontFamily()}`;
      kit.drawLines(ctx, (record.meta.dataStateLines as string[]) || [], x + 12, y + 44, Number(record.meta.dataStateLineHeight) || 17, w - 24);
    }
    return;
  }
  const max = Math.max(1, ...values), chartY = y + 38, chartH = h - 50, step = (w - 24) / values.length;
  if (record.meta?.chartType === 'donut' && typeof ctx.arc === 'function') {
    const total = values.reduce((sum, value) => sum + Math.max(0, value), 0); if (!total) return;
    const cx = x + w / 2, cy = chartY + chartH / 2, donutRadius = Math.min(w, chartH) * 0.38;
    const colors = [kit.theme.buttonBackground, '#0969da', '#bf8700', '#8250df', '#da3633', '#1f6feb']; let angle = -Math.PI / 2;
    values.forEach((value, index) => { const next = angle + Math.max(0, value) / total * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, donutRadius, angle, next); ctx.closePath(); ctx.fillStyle = colors[index % colors.length]; ctx.fill(); angle = next; });
    ctx.beginPath(); ctx.arc(cx, cy, donutRadius * 0.52, 0, Math.PI * 2); ctx.fillStyle = kit.theme.boxBackground; ctx.fill(); return;
  }
  if (record.meta?.chartType === 'line') {
    ctx.strokeStyle = kit.theme.buttonBackground; ctx.lineWidth = 2; ctx.beginPath(); values.forEach((value, index) => { const px = x + 12 + index * step + step / 2, py = chartY + chartH - (value / max) * chartH; index ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }); ctx.stroke(); ctx.lineWidth = 1; return;
  }
  values.forEach((value, index) => { const barHeight = Math.max(2, (value / max) * chartH); kit.drawRoundedRect(ctx, x + 12 + index * step + 2, chartY + chartH - barHeight, Math.max(2, step - 4), barHeight, 3); ctx.fillStyle = kit.theme.buttonBackground; ctx.fill(); });
}

const definitions: ComponentKitDefinition[] = ['input', 'range', 'textarea', 'toggle', 'checkbox', 'select', 'metric', 'progress', 'table', 'chart'].map((type) => ({ type, measure, render, accessibility, createDOM, syncDOM } as ComponentKitDefinition));

/** Optional Business kit: import this subpath to register forms, analytics and data controls. */
export const BUSINESS_APP_KIT: ComponentKit = { name: 'business', components: ['input', 'range', 'textarea', 'toggle', 'checkbox', 'select', 'metric', 'progress', 'table', 'chart'], definitions };
export type BusinessAppComponent = typeof BUSINESS_APP_KIT.components[number];
