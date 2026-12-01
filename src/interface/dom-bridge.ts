import type { LayoutFrame, LayoutRecord } from '../types.js';
import type { InterfaceEvent, InterfaceValue } from './events.js';
import type { ComponentRegistry } from '../extensions/registry.js';
import type { ComponentKitRegistry } from '../kits/registry.js';
import type { KitDOMControl } from '../kits/types.js';

export const MAX_IMAGE_INPUT_BYTES = 3 * 1024 * 1024;
const SUPPORTED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/;

/** Validate the bounded image data URL emitted by the native image input. */
export function isValidImageDataUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = IMAGE_DATA_URL_PATTERN.exec(value);
  if (!match) return false;
  const encoded = match[2];
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  return encoded.length > 0 && (encoded.length * 3 / 4 - padding) <= MAX_IMAGE_INPUT_BYTES;
}

/** Convert a user-selected raster image into the transient data URL sent in an input event. */
export async function imageFileToDataUrl(file: Pick<File, 'type' | 'size' | 'arrayBuffer'>): Promise<string> {
  const mime = String(file?.type || '').toLowerCase();
  if (!SUPPORTED_IMAGE_TYPES.has(mime)) throw new Error('Choose a JPEG, PNG, or WebP image.');
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_IMAGE_INPUT_BYTES) throw new Error('Image must be between 1 byte and 3 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== file.size || bytes.byteLength > MAX_IMAGE_INPUT_BYTES) throw new Error('Image could not be read within the size limit.');
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  const dataUrl = `data:${mime};base64,${btoa(binary)}`;
  if (!isValidImageDataUrl(dataUrl)) throw new Error('Image could not be encoded.');
  return dataUrl;
}

export interface DOMBridgeOptions {
  screenId: string;
  revisionId: string;
  values?: Record<string, InterfaceValue>;
  onEvent: (event: InterfaceEvent) => void;
  components?: ComponentRegistry;
  kits?: ComponentKitRegistry;
}

/** Creates only a visually-hidden semantic/input tree; Canvas remains the visible renderer. */
export class AccessibleDOMBridge {
  private host: HTMLElement | null = null;
  private root: HTMLElement | null = null;
  private options: DOMBridgeOptions | null = null;
  private controls = new Map<string, HTMLElement>();
  private widgets = new Map<string, HTMLElement>();
  private records = new Map<string, LayoutRecord>();
  private imageValues = new Map<string, string>();
  private imageReadSequence = new WeakMap<HTMLInputElement, number>();
  private modalFocusReturn: HTMLElement | null = null;
  private hasModal = false;
  private rootScreenId = '';
  private rootRevisionId = '';

  public mount(host: HTMLElement, frame: LayoutFrame, options: DOMBridgeOptions): void {
    if (this.root && this.host === host && this.rootScreenId === options.screenId && this.rootRevisionId === options.revisionId) {
      const previousWidgets = this.widgets;
      this.options = options;
      this.widgets = new Map();
      this.controls = new Map();
      this.records.clear();
      this.indexRecords(frame.records);
      this.resetMissingModal(frame.records);
      this.appendRecords(this.root, frame.records, previousWidgets);
      return;
    }
    this.destroy();
    this.host = host;
    this.options = options;
    this.rootScreenId = options.screenId;
    this.rootRevisionId = options.revisionId;
    if (typeof document === 'undefined') return;
    const root = document.createElement('div');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', options.screenId);
    root.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
    root.addEventListener('click', this.onRootClick);
    root.addEventListener('keydown', this.onRootKeyDown);
    root.addEventListener('input', this.onRootInput);
    root.addEventListener('change', this.onRootInput);
    this.root = root;
    this.indexRecords(frame.records);
    this.resetMissingModal(frame.records);
    this.appendRecords(root, frame.records);
    host.appendChild(root);
  }

  public snapshotValues(): Record<string, InterfaceValue> {
    const values: Record<string, InterfaceValue> = { ...(this.options?.values || {}) };
    for (const [key, element] of this.controls) {
      const field = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
      values[key] = field instanceof HTMLInputElement && field.type === 'file' ? this.imageValues.get(key) ?? null
        : field instanceof HTMLInputElement && field.type === 'checkbox' ? field.checked
          : field instanceof HTMLInputElement && field.type === 'range' ? Number(field.value) : field.value;
    }
    return values;
  }

  public syncFrame(frame: LayoutFrame, values?: Record<string, InterfaceValue>): void {
    if (values && this.options) this.options.values = { ...values };
    const sync = (records: LayoutRecord[]) => {
      for (const record of records) {
        this.options?.kits?.get(record.type)?.syncDOM?.(record, this.widgets.get(record.id), this.options.values || {});
        if (record.children) sync(record.children);
      }
    };
    sync(frame.records);
  }

  public focusField(fieldKey: string): boolean {
    const element = this.controls.get(fieldKey);
    if (!element || typeof (element as HTMLElement).focus !== 'function') return false;
    (element as HTMLElement).focus({ preventScroll: true });
    return true;
  }

  public clickField(fieldKey: string): boolean {
    const element = this.controls.get(fieldKey);
    if (!(element instanceof HTMLInputElement) || element.type !== 'file') return false;
    element.click();
    return true;
  }

  public destroy(): void {
    const restoreFocus = this.hasModal ? this.modalFocusReturn : null;
    this.root?.remove();
    this.root = null; this.host = null; this.options = null; this.controls.clear(); this.widgets.clear(); this.records.clear(); this.imageValues.clear(); this.imageReadSequence = new WeakMap(); this.rootScreenId = ''; this.rootRevisionId = '';
    this.modalFocusReturn = null; this.hasModal = false;
    if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
  }

  private appendRecords(parent: HTMLElement, records: LayoutRecord[], previousWidgets: Map<string, HTMLElement> = new Map()): void {
    const desired = new Set<string>();
    for (const record of records) {
      const fresh = this.createSemanticElement(record);
      if (!fresh) continue;
      desired.add(record.id);
      const previous = previousWidgets.get(record.id);
      let element = fresh;
      if (previous && previous.tagName === fresh.tagName) {
        this.patchElement(previous, fresh);
        element = previous;
        this.widgets.set(record.id, previous);
        if (record.fieldKey && this.isControl(previous)) this.controls.set(record.fieldKey, previous);
      } else if (previous) previous.remove();
      parent.appendChild(element);
      if (record.children?.length) this.appendRecords(element, record.children, previousWidgets);
      if (!previous && record.type === 'dialog' && record.actionCallback) queueMicrotask(() => { if (element.isConnected) element.focus({ preventScroll: true }); });
    }
    for (const [id, stale] of previousWidgets) if (!desired.has(id) && stale.parentElement === parent) stale.remove();
  }

  private patchElement(target: HTMLElement, source: HTMLElement): void {
    for (const attribute of [...target.attributes]) if (!source.hasAttribute(attribute.name)) target.removeAttribute(attribute.name);
    for (const attribute of [...source.attributes]) target.setAttribute(attribute.name, attribute.value);
    const isInput = target instanceof HTMLInputElement;
    const isTextarea = target instanceof HTMLTextAreaElement;
    const isSelect = target instanceof HTMLSelectElement;
    const focused = target === document.activeElement;
    if (!isInput && !isTextarea && !isSelect && source.childElementCount === 0 && target.childElementCount === 0) target.textContent = source.textContent;
    const sourceChildren = [...source.childNodes];
    for (let index = 0; index < sourceChildren.length; index++) {
      const incoming = sourceChildren[index];
      const current = target.childNodes[index];
      if (current && current.nodeType === incoming.nodeType && (!(current instanceof HTMLElement) || !(incoming instanceof HTMLElement) || current.tagName === incoming.tagName)) {
        if (current instanceof HTMLElement && incoming instanceof HTMLElement) this.patchElement(current, incoming);
        else if (!isInput && !isTextarea && !isSelect && current.nodeType === Node.TEXT_NODE) current.textContent = incoming.textContent;
      } else target.insertBefore(incoming.cloneNode(true), current || null);
    }
    while (target.childNodes.length > sourceChildren.length) target.lastChild?.remove();
    if (!focused) {
      if (isInput && source instanceof HTMLInputElement) {
        target.type = source.type;
        if (source.type !== 'file') target.value = source.value;
        target.checked = source.checked;
      }
      else if (isTextarea && source instanceof HTMLTextAreaElement) target.value = source.value;
      else if (isSelect && source instanceof HTMLSelectElement) target.value = source.value;
    }
  }

  private isControl(element: HTMLElement): element is KitDOMControl { return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement; }

  private createSemanticElement(record: LayoutRecord): HTMLElement | null {
    const label = String(record.text || record.meta?.label || record.meta?.title || record.type);
    const kitDOM = this.options?.kits?.get(record.type)?.createDOM?.(record, document, {
      values: this.options?.values || {},
      emitAction: (item, name) => this.emitAction(item, name),
      emitInput: (item, value) => this.emitInput(item, value),
      emitSelection: (item, value, index) => {
        if (!this.options) return;
        this.options.onEvent({ kind: 'selection', name: 'collection.select', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: item.id, fieldKey: `selection_${item.id}`, value, payload: { collectionKey: String(item.meta?.dataKey || ''), index } });
      },
      appendPagination: (parent, item) => this.appendPagination(parent, item),
      registerModal: (dialog) => this.registerModal(dialog)
    });
    if (kitDOM) {
      const element = kitDOM.element;
      element.id = `a11y-${record.id}`;
      element.dataset.componentId = record.id;
      this.widgets.set(record.id, element);
      this.attachControl(record, kitDOM.control || null);
      return element;
    }
    let element: HTMLElement;
    let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null = null;
    switch (record.type) {
      case 'heading': element = document.createElement('h' + Math.max(1, Math.min(6, Number(record.meta?.level) || 1))); element.textContent = label; break;
      case 'button': {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; element = button;
        button.dataset.flowAction = record.actionCallback || 'activate';
        break;
      }
      case 'divider': { element = document.createElement('hr'); break; }
      case 'card': case 'row': case 'col': {
        element = document.createElement('section'); element.setAttribute('role', 'group');
        if (record.type === 'card') element.setAttribute('aria-label', record.meta?.semanticRole ? `${String(record.meta.semanticRole)} section` : label || 'Card');
        else element.setAttribute('aria-label', record.type);
        break;
      }
      case 'extension': {
        const semantics = record.extensionType ? this.options?.components?.get(record.extensionType)?.accessibility?.(record) : undefined;
        element = document.createElement('span');
        if (semantics) { element.setAttribute('role', semantics.role); element.setAttribute('aria-label', semantics.label); if (semantics.value !== undefined) element.setAttribute('aria-valuetext', String(semantics.value)); }
        else { element.setAttribute('role', 'group'); element.setAttribute('aria-label', record.extensionType || 'Custom component'); }
        break;
      }
      default: { element = document.createElement('span'); element.textContent = label; }
    }
    element.id = `a11y-${record.id}`;
    element.dataset.componentId = record.id;
    this.widgets.set(record.id, element);
    this.attachControl(record, input);
    return element;
  }

  private attachControl(record: LayoutRecord, input: KitDOMControl | null): void {
    if (!record.fieldKey || !input) return;
    input.dataset.fieldKey = record.fieldKey;
    const value = this.options?.values?.[record.fieldKey];
    if (value !== undefined) {
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = !!value;
      else if (!(input instanceof HTMLInputElement && input.type === 'file')) input.value = String(value);
    }
    input.dataset.componentId = record.id;
    this.controls.set(record.fieldKey, input);
  }

  private indexRecords(records: LayoutRecord[]): void {
    for (const record of records) {
      this.records.set(record.id, record);
      if (record.children) this.indexRecords(record.children);
    }
  }

  private resetMissingModal(records: LayoutRecord[]): void {
    const hasModal = records.some((record) => record.type === 'dialog' && !!record.actionCallback) || records.some((record) => record.children && this.recordsContainModal(record.children));
    if (hasModal || !this.hasModal) return;
    if (this.modalFocusReturn?.isConnected) this.modalFocusReturn.focus({ preventScroll: true });
    this.modalFocusReturn = null;
    this.hasModal = false;
  }

  private recordsContainModal(records: LayoutRecord[]): boolean {
    return records.some((record) => (record.type === 'dialog' && !!record.actionCallback) || !!record.children && this.recordsContainModal(record.children));
  }

  private onRootClick = (event: MouseEvent): void => {
    const target = event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-flow-action], [data-flow-tab], [data-flow-selection], [data-flow-page-delta]')
      : null;
    if (!target || !this.root?.contains(target)) return;
    const record = this.records.get(target.dataset.componentId || '');
    if (!record) return;
    if (target.dataset.flowAction) {
      if (target instanceof HTMLAnchorElement) event.preventDefault();
      this.emitAction(record, target.dataset.flowAction);
    } else if (target.dataset.flowTab !== undefined) {
      target.parentElement?.querySelectorAll<HTMLElement>('[data-flow-tab]').forEach((tab) => {
        const selected = tab === target;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      });
      this.emitInput(record, target.dataset.flowTab);
    } else if (target.dataset.flowSelection !== undefined) {
      const value = this.parseSelectionValue(target.dataset.selectionValue);
      const index = Number(target.dataset.selectionIndex);
      if (!Number.isInteger(index) || index < 0) return;
      this.emitSelection(record, value, index);
    } else if (target.dataset.flowPageDelta !== undefined) {
      const page = Number(record.meta?.page) || 0;
      const targetPage = page + Number(target.dataset.flowPageDelta);
      if (Number.isInteger(targetPage) && targetPage >= 0) {
        this.options?.onEvent({ kind: 'navigation', name: 'collection.page', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, fieldKey: 'page', value: targetPage });
      }
    }
  };

  private onRootInput = (event: Event): void => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement)) return;
    const fieldKey = input.dataset.fieldKey;
    const record = this.records.get(input.dataset.componentId || '');
    if (!fieldKey || !record) return;
    if (input instanceof HTMLInputElement && input.type === 'file') {
      if (event.type !== 'change') return;
      const sequence = (this.imageReadSequence.get(input) || 0) + 1;
      this.imageReadSequence.set(input, sequence);
      const file = input.files?.[0];
      this.imageValues.delete(fieldKey);
      input.setCustomValidity('');
      if (!file) return;
      void imageFileToDataUrl(file).then((value) => {
        if (this.imageReadSequence.get(input) !== sequence || !this.root?.contains(input)) return;
        this.imageValues.set(fieldKey, value);
        input.value = '';
        this.emitImageInput(record, value);
      }).catch((error: unknown) => {
        if (this.imageReadSequence.get(input) !== sequence || !this.root?.contains(input)) return;
        input.value = '';
        const message = error instanceof Error ? error.message : 'Image could not be read.';
        input.setCustomValidity(message);
        this.options?.onEvent({ kind: 'input', name: 'input.invalid', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, fieldKey, value: null, values: this.snapshotValues(), payload: { message } });
      });
      return;
    }
    const usesChange = input instanceof HTMLSelectElement || (input instanceof HTMLInputElement && input.type === 'checkbox');
    if ((event.type === 'change') !== usesChange) return;
    this.emitInput(record, input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : input instanceof HTMLInputElement && input.type === 'range' ? Number(input.value) : input.value);
  };

  private onRootKeyDown = (event: KeyboardEvent): void => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const tab = target.closest<HTMLElement>('[data-flow-tab]');
    if (tab && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const tabs = [...(tab.parentElement?.querySelectorAll<HTMLElement>('[data-flow-tab]') || [])];
      const index = tabs.indexOf(tab);
      if (tabs.length) { event.preventDefault(); tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]?.click(); }
    }
    const option = target.closest<HTMLElement>('[role="option"][data-flow-selection]');
    if (option && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const options = [...(option.parentElement?.querySelectorAll<HTMLElement>('[role="option"][data-flow-selection]') || [])];
      const index = options.indexOf(option), next = Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      event.preventDefault(); options[next]?.focus(); options[next]?.click();
    }
    const row = target.closest<HTMLElement>('[data-flow-row]');
    if (row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); row.click(); }
    const dialog = target.closest<HTMLElement>('[data-flow-dialog][aria-modal="true"]');
    if (dialog && event.key === 'Escape') {
      const record = this.records.get(dialog.dataset.componentId || '');
      if (record?.actionCallback) { event.preventDefault(); this.emitAction(record, record.actionCallback); }
      return;
    }
    if (dialog && event.key === 'Tab') {
      const focusable = [...dialog.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex="0"]')].filter((item) => !item.hasAttribute('disabled'));
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (!first || !last) { event.preventDefault(); dialog.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };

  private emitSelection(record: LayoutRecord, value: InterfaceValue, index: number): void {
    if (!this.options) return;
    this.options.onEvent({ kind: 'selection', name: 'collection.select', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, fieldKey: `selection_${record.id}`, value, payload: { collectionKey: String(record.meta?.dataKey || ''), index } });
  }

  private parseSelectionValue(value?: string): InterfaceValue {
    try { return value ? JSON.parse(value) as InterfaceValue : null; } catch { return null; }
  }

  private registerModal(_dialog: HTMLElement): void {
    if (this.hasModal) return;
    const active = document.activeElement;
    this.modalFocusReturn = active instanceof HTMLElement && active !== document.body ? active : null;
    this.hasModal = true;
  }

  private emitInput(record: LayoutRecord, value: InterfaceValue): void {
    if (!this.options) return;
    this.options.onEvent({ kind: 'input', name: record.type === 'tabs' ? 'navigation' : 'input.change', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, fieldKey: record.fieldKey, value, values: this.snapshotValues() });
  }

  private emitImageInput(record: LayoutRecord, value: string): void {
    if (!this.options || !record.fieldKey) return;
    this.options.onEvent({ kind: 'input', name: 'input.change', screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, fieldKey: record.fieldKey, value, values: this.snapshotValues() });
  }

  private emitAction(record: LayoutRecord, name: string): void {
    if (!this.options) return;
    this.options.onEvent({ kind: 'action', name, screenId: this.options.screenId, revisionId: this.options.revisionId, componentId: record.id, values: this.snapshotValues() });
  }

  private appendPagination(parent: HTMLElement, record: LayoutRecord): void {
    const total = Number(record.meta?.totalItems) || 0, pageSize = Math.max(1, Number(record.meta?.pageSize) || 1);
    const pageCount = Math.ceil(total / pageSize);
    if (pageCount <= 1) return;
    const page = Number(record.meta?.page) || 0;
    const nav = document.createElement('nav'); nav.setAttribute('aria-label', `${record.type} pages`);
    const previous = document.createElement('button'); previous.type = 'button'; previous.textContent = 'Previous'; previous.disabled = page <= 0;
    const status = document.createElement('span'); status.textContent = `Page ${page + 1} of ${pageCount}`; status.setAttribute('aria-live', 'polite');
    const next = document.createElement('button'); next.type = 'button'; next.textContent = 'Next'; next.disabled = page >= pageCount - 1;
    previous.dataset.componentId = record.id; previous.dataset.flowPageDelta = '-1';
    next.dataset.componentId = record.id; next.dataset.flowPageDelta = '1';
    nav.append(previous, status, next); parent.appendChild(nav);
  }
}
