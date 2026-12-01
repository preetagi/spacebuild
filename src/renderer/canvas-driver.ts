import { LayoutFrame, LayoutRecord } from '../types.js';
import { DARK_THEME, RenderTheme } from './theme.js';
import type { ComponentRegistry } from '../extensions/registry.js';
import type { ComponentKitRegistry } from '../kits/registry.js';

export interface CanvasDriverOptions {
  theme?: RenderTheme;
  dpr?: number;
  onAction?: (action: string, record: LayoutRecord) => void;
  onInput?: (fieldKey: string, value: unknown, record: LayoutRecord) => void;
  extensions?: ComponentRegistry;
  kits?: ComponentKitRegistry;
  onCollectionPage?: (record: LayoutRecord, page: number) => void;
  onSelection?: (record: LayoutRecord, value: unknown, index: number) => void;
  resolveResource?: (resourceId: string, resourceType: string) => CanvasImageSource | undefined;
}

export class VirtualCanvasDriver {
  private theme: RenderTheme;
  private dpr: number;
  private onAction?: (action: string, record: LayoutRecord) => void;
  private onInput?: (fieldKey: string, value: unknown, record: LayoutRecord) => void;
  private extensions?: ComponentRegistry;
  private kits?: ComponentKitRegistry;
  private onCollectionPage?: (record: LayoutRecord, page: number) => void;
  private onSelection?: (record: LayoutRecord, value: unknown, index: number) => void;
  private resolveResource?: CanvasDriverOptions['resolveResource'];
  private currentFrame: LayoutFrame | null = null;
  private viewportHeight?: number;
  private scrollTop = 0;
  private focusedField = '';
  private managedCanvasStyles = new WeakMap<object, { ownsWidth: boolean; ownsHeight: boolean; width?: string; height?: string }>();

  constructor(options: CanvasDriverOptions = {}) {
    this.theme = options.theme || DARK_THEME;
    this.dpr = Math.max(1, options.dpr ?? globalThis.devicePixelRatio ?? 1);
    this.onAction = options.onAction;
    this.onInput = options.onInput;
    this.extensions = options.extensions;
    this.kits = options.kits;
    this.onCollectionPage = options.onCollectionPage;
    this.onSelection = options.onSelection;
    this.resolveResource = options.resolveResource;
  }
  public setTheme(theme: RenderTheme): void { this.theme = theme; }
  public setFrame(frame: LayoutFrame): void { this.currentFrame = frame; }
  public setViewportHeight(height?: number): void { this.viewportHeight = height && Number.isFinite(height) ? Math.max(1, height) : undefined; }
  public setScrollTop(value: number): void {
    const max = Math.max(0, (this.currentFrame?.containerHeight || 0) - (this.viewportHeight || this.currentFrame?.containerHeight || 0));
    this.scrollTop = Math.min(max, Math.max(0, Number.isFinite(value) ? value : 0));
  }
  public getScrollTop(): number { return this.scrollTop; }
  public setFocusedField(fieldKey = ''): void { this.focusedField = fieldKey; }
  public setSelectedIndex(componentId: string, index: number): void {
    const visit = (records: LayoutRecord[]): boolean => {
      for (const record of records) {
        if (record.id === componentId && (record.type === 'list' || record.type === 'table')) {
          record.meta = { ...(record.meta || {}), selectedIndex: index };
          return true;
        }
        if (record.children && visit(record.children)) return true;
      }
      return false;
    };
    visit(this.currentFrame?.records || []);
  }
  public setFieldValue(fieldKey: string, value: unknown): void {
    const record = this.findField(this.currentFrame?.records || [], fieldKey);
    if (!record) return;
    record.meta = { ...(record.meta || {}) };
    if (record.type === 'checkbox' || record.type === 'toggle') record.meta.checked = !!value;
    else if (record.type === 'input' && record.meta.inputType === 'image') record.meta.value = typeof value === 'string' && value ? 'Image selected' : '';
    else record.meta.value = value;
  }

  public render(ctx: CanvasRenderingContext2D | any, frame: LayoutFrame): void {
    this.currentFrame = frame;
    this.setScrollTop(this.scrollTop);
    const canvas = ctx.canvas as HTMLCanvasElement | undefined;
    this.dpr = Math.max(1, canvas?.ownerDocument?.defaultView?.devicePixelRatio || globalThis.devicePixelRatio || this.dpr);
    const viewHeight = this.viewportHeight || frame.containerHeight;
    if (canvas) {
      const pixelWidth = Math.max(1, Math.round(frame.containerWidth * this.dpr));
      const pixelHeight = Math.max(1, Math.round(viewHeight * this.dpr));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      if (canvas.style) {
        let managed = this.managedCanvasStyles.get(canvas);
        if (!managed) {
          managed = { ownsWidth: !canvas.style.width, ownsHeight: !canvas.style.height };
          this.managedCanvasStyles.set(canvas, managed);
        }
        if (managed.ownsWidth && (!managed.width || canvas.style.width === managed.width)) {
          canvas.style.width = `${frame.containerWidth}px`;
          managed.width = canvas.style.width;
        } else if (managed.ownsWidth) managed.ownsWidth = false;
        if (managed.ownsHeight && (!managed.height || canvas.style.height === managed.height)) {
          canvas.style.height = `${viewHeight}px`;
          managed.height = canvas.style.height;
        } else if (managed.ownsHeight) managed.ownsHeight = false;
      }
    }
    ctx.save?.();
    if (typeof ctx.setTransform === 'function') ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.background;
    ctx.fillRect(0, 0, frame.containerWidth, viewHeight);
    ctx.beginPath?.(); ctx.rect?.(0, 0, frame.containerWidth, viewHeight); ctx.clip?.();
    if (this.scrollTop) ctx.translate?.(0, -this.scrollTop);
    for (const record of frame.records) this.renderRecord(ctx, record, true);
    for (const record of this.collectDialogs(frame.records)) this.renderRecord(ctx, record);
    ctx.restore?.();
  }

  public handleClick(x: number, y: number): LayoutRecord | null {
    if (!this.currentFrame) return null;
    const canvasY = y + this.scrollTop;
    const dialog = this.collectDialogs(this.currentFrame.records).at(-1);
    if (dialog?.actionCallback) {
      const rect = this.dialogBounds(dialog);
      const inside = x >= rect[0] && x <= rect[0] + rect[2] && canvasY >= rect[1] && canvasY <= rect[1] + rect[3];
      const close = x >= rect[0] + rect[2] - 42 && canvasY <= rect[1] + 44;
      if (!inside || close) { if (dialog.actionCallback) this.onAction?.(dialog.actionCallback, dialog); return dialog; }
      return dialog;
    }
    return this.findHitRecord(this.currentFrame.records, x, canvasY);
  }

  private findHitRecord(records: LayoutRecord[], x: number, y: number): LayoutRecord | null {
    for (let i = records.length - 1; i >= 0; i--) {
      const record = records[i];
      const [rx, ry, rw, rh] = record.bounds;
      if (x < rx || x > rx + rw || y < ry || y > ry + rh) continue;
      if (record.children?.length) {
        const child = this.findHitRecord(record.children, x, y);
        if (child) return child;
      }
      if ((record.type === 'button' || record.type === 'link') && record.actionCallback) this.onAction?.(record.actionCallback, record);
      if ((record.type === 'toggle' || record.type === 'checkbox') && record.fieldKey) this.onInput?.(record.fieldKey, !record.meta?.checked, record);
      if (record.type === 'range' && record.fieldKey && y >= ry + 28 && y <= ry + 52) {
        const min = Number(record.meta?.min ?? 0), max = Number(record.meta?.max ?? 1), step = Number(record.meta?.step) || 1;
        const left = rx + 8, right = rx + Math.max(16, rw - 8);
        const raw = min + Math.max(0, Math.min(1, (x - left) / (right - left))) * (max - min);
        const next = Math.max(min, Math.min(max, min + Math.round((raw - min) / step) * step));
        const [mantissa, exponentText] = String(step).toLowerCase().split('e');
        const precision = Math.max(0, Math.min(8, (mantissa.split('.')[1] || '').length - (Number(exponentText) || 0)));
        this.onInput?.(record.fieldKey, Number(next.toFixed(precision)), record);
      }
      if (record.type === 'tabs' && record.fieldKey) {
        const [rx0, , rw0] = record.bounds;
        const options = (record.meta?.options as string[]) || [];
        if (options.length) {
          const option = Math.min(options.length - 1, Math.floor(((x - rx0) / rw0) * options.length));
          this.onInput?.(record.fieldKey, options[option], record);
        }
      }
      if ((record.type === 'list' || record.type === 'table') && this.onCollectionPage) {
        const page = Number(record.meta?.page) || 0;
        const pageSize = Math.max(1, Number(record.meta?.pageSize) || 1);
        const pageCount = Math.max(1, Math.ceil(Number(record.meta?.totalItems || 0) / pageSize));
        if (pageCount > 1 && y >= ry + rh - 30) {
          const nextPage = x < rx + rw / 2 ? Math.max(0, page - 1) : Math.min(pageCount - 1, page + 1);
          if (nextPage !== page) this.onCollectionPage(record, nextPage);
        } else {
          const layout = record.meta?.textLayout as { labelHeight?: number; rowHeights?: number[]; headerHeight?: number } | undefined;
          const rows = (record.type === 'list' ? record.meta?.items : record.meta?.rows) as unknown[] || [];
          let rowTop = record.type === 'list' ? (layout?.labelHeight || 22) + 10 : 20 + (layout?.headerHeight || 24) - 16;
          const rowHeights = layout?.rowHeights || [];
          for (let index = 0; index < rows.length; index++) {
            const rowHeight = rowHeights[index] || 30;
            if (y >= ry + rowTop && y < ry + rowTop + rowHeight) {
              this.onSelection?.(record, rows[index], page * pageSize + index);
              break;
            }
            rowTop += rowHeight;
          }
        }
      }
      return record;
    }
    return null;
  }

  private renderRecord(ctx: any, record: LayoutRecord, skipDialogs = false): void {
    if (skipDialogs && record.type === 'dialog') return;
    if (record.type === 'extension') {
      const extension = record.extensionType ? this.extensions?.get(record.extensionType) : undefined;
      if (extension?.render) extension.render(ctx, record, this.theme);
      return;
    }
    const kitRender = this.kits?.get(record.type)?.render;
    if (kitRender?.(ctx, record, {
      theme: this.theme,
      scrollTop: this.scrollTop,
      viewportHeight: this.viewportHeight,
      containerWidth: this.currentFrame?.containerWidth || record.bounds[2],
      containerHeight: this.currentFrame?.containerHeight || record.bounds[3],
      focusedField: this.focusedField,
      baseFontSize: () => this.baseFontSize(),
      fontFamily: () => this.fontFamily(),
      drawRoundedRect: (target, x, y, width, height, radius) => this.drawRoundedRect(target, x, y, width, height, radius),
      drawLines: (target, lines, x, baseline, lineHeight, maxWidth) => this.drawLines(target, lines, x, baseline, lineHeight, maxWidth),
      resolveResource: this.resolveResource
    })) return;
    const [x, y, w, h] = record.bounds;
    const radius = this.theme.borderRadius;
    switch (record.type) {
      case 'card':
        {
        const role = record.meta?.semanticRole;
        ctx.fillStyle = role === 'primary' ? (this.theme.sectionPrimaryBackground ?? this.theme.boxBackground)
          : role === 'supporting' ? (this.theme.sectionSupportingBackground ?? this.theme.boxBackground)
          : role === 'secondary' ? (this.theme.sectionSecondaryBackground ?? this.theme.background)
          : this.theme.boxBackground;
        ctx.strokeStyle = role === 'primary' ? (this.theme.sectionPrimaryBorder ?? this.theme.buttonBackground ?? this.theme.boxBorder) : this.theme.boxBorder;
        this.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill();
        if (role === 'primary' || (role !== 'secondary' && !this.theme.cardBorderless)) ctx.stroke();
        for (const child of record.children || []) this.renderRecord(ctx, child, skipDialogs);
        return;
        }
      case 'row': case 'col':
        for (const child of record.children || []) this.renderRecord(ctx, child, skipDialogs);
        return;
      case 'heading': {
        ctx.fillStyle = this.theme.boxText;
        const level = Number(record.meta?.level) || 1; const scale = level === 1 ? 1.35 : level === 2 ? 1.2 : 1.1;
        ctx.font = `bold ${Math.round(this.baseFontSize() * scale)}px ${this.fontFamily()}`;
        this.drawLines(ctx, (record.meta?.lines as string[]) || [record.text || ''], x + 4, y + 20, Number(record.meta?.lineHeight) || 22, w - 8);
        return;
      }
      case 'box':
        ctx.fillStyle = this.theme.boxBackground; ctx.strokeStyle = this.theme.boxBorder;
        this.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); if (!this.theme.cardBorderless) ctx.stroke();
        ctx.fillStyle = this.theme.boxText; ctx.font = this.theme.font;
        this.drawLines(ctx, (record.meta?.lines as string[]) || [record.text || ''], x + 12, y + 20, Number(record.meta?.lineHeight) || 20, w - 24);
        return;
      case 'button': {
        ctx.fillStyle = record.variant === 'danger' ? (this.theme.dangerBackground || '#da3633') : record.variant === 'secondary' ? this.theme.resourceBackground : this.theme.buttonBackground;
        ctx.strokeStyle = this.theme.buttonBorder;
        this.drawRoundedRect(ctx, x, y, w, h, radius); ctx.fill(); ctx.stroke();
        ctx.fillStyle = record.variant === 'danger' ? '#ffffff' : record.variant === 'secondary' ? this.theme.boxText : this.theme.buttonText; ctx.font = `bold 14px ${this.fontFamily()}`;
        ctx.fillText(record.text || '', x + 12, y + Math.min(h - 4, 24));
        return;
      }
      case 'badge':
        ctx.fillStyle = this.theme.resourceBackground; ctx.strokeStyle = record.variant === 'success' ? (this.theme.successText || '#2ea043') : record.variant === 'danger' ? (this.theme.dangerText || '#da3633') : this.theme.boxBorder;
        this.drawRoundedRect(ctx, x, y, w, h, 13); ctx.fill(); ctx.stroke(); ctx.fillStyle = record.variant === 'success' ? (this.theme.successText || '#3fb950') : record.variant === 'danger' ? (this.theme.dangerText || '#da3633') : this.theme.resourceText; ctx.font = `12px ${this.fontFamily()}`; ctx.fillText(record.text || '', x + 9, y + 17); return;
      case 'divider': ctx.strokeStyle = this.theme.boxBorder; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.stroke(); return;
    }
  }

  private dialogBounds(record: LayoutRecord): [number, number, number, number] {
    const width = this.currentFrame?.containerWidth || record.bounds[2];
    const height = this.viewportHeight || this.currentFrame?.containerHeight || record.bounds[3];
    const dialogWidth = Math.max(180, Math.min(560, width - 32));
    const lines = (record.meta?.lines as string[]) || [record.text || ''];
    const dialogHeight = Math.max(140, Math.min(height - 32, 80 + Math.max(1, lines.length) * (Number(record.meta?.lineHeight) || 20)));
    return [Math.max(16, (width - dialogWidth) / 2), this.scrollTop + Math.max(16, (height - dialogHeight) / 2), dialogWidth, dialogHeight];
  }
  private collectDialogs(records: LayoutRecord[]): LayoutRecord[] {
    const dialogs: LayoutRecord[] = [];
    for (const record of records) { if (record.type === 'dialog') dialogs.push(record); if (record.children) dialogs.push(...this.collectDialogs(record.children)); }
    return dialogs;
  }
  private findField(records: LayoutRecord[], fieldKey: string): LayoutRecord | undefined {
    for (const record of records) {
      if (record.fieldKey === fieldKey) return record;
      const nested = record.children && this.findField(record.children, fieldKey);
      if (nested) return nested;
    }
    return undefined;
  }
  private baseFontSize(): number { const size = /^(?:bold\s+)?(\d+(?:\.\d+)?)px/.exec(this.theme.font); return size ? Number(size[1]) : 15; }
  private fontFamily(): string { return this.theme.font.replace(/^\s*(?:bold\s+)?\d+(?:\.\d+)?px\s+/, ''); }
  private drawLines(ctx: any, lines: string[], x: number, baseline: number, lineHeight: number, maxWidth: number): void { lines.forEach((line, i) => ctx.fillText(line, x, baseline + i * lineHeight, maxWidth)); }
  private drawRoundedRect(ctx: any, x: number, y: number, w: number, h: number, r: number): void {
    if (typeof ctx.roundRect === 'function') { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
}
