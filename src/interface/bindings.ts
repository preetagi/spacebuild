import type { ASTNode, LayoutFrame, LayoutRecord } from '../types.js';
import { GRAMMAR_LIMITS } from '../agent/schema.js';

/** Host-supplied state for an asynchronously loaded view-model value. */
export type ViewDataSource<T> =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error'; message?: string }
  | { status: 'ready'; data: T };

export type ViewDataStatus = 'missing' | 'loading' | 'error' | 'empty' | 'ready';

interface ResolvedViewData {
  status: ViewDataStatus;
  data?: unknown[];
  message?: string;
}

const defaultViewDataMessage: Record<ViewDataStatus, string> = {
  missing: 'Data is unavailable.',
  loading: 'Loading…',
  error: 'Could not load data. Try again.',
  empty: 'No records yet.',
  ready: ''
};

function sourceStatus(value: unknown): 'loading' | 'missing' | 'error' | 'ready' | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const envelope = value as { status?: unknown; data?: unknown; message?: unknown };
  const keys = Object.keys(value);
  if ((envelope.status === 'loading' || envelope.status === 'missing') && keys.length === 1 && keys[0] === 'status') return envelope.status;
  if (envelope.status === 'error' && keys.every((key) => key === 'status' || key === 'message')) return 'error';
  if (envelope.status === 'ready' && Object.hasOwn(value, 'data') && keys.every((key) => key === 'status' || key === 'data')) return 'ready';
  return null;
}

function publicMessage(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const message = (value as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() ? message.trim().slice(0, 160) : undefined;
}

function resolveCollectionSource(model: Record<string, unknown>, key: string): ResolvedViewData {
  let value: unknown = model;
  let first = true;
  const parts = key.replace(/^viewModel\./, '').split('.');
  for (const part of parts) {
    const status = first ? null : sourceStatus(value);
    if (status) {
      if (status !== 'ready') return { status, message: status === 'error' ? publicMessage(value) : undefined };
      value = (value as { data?: unknown }).data;
    }
    if (Array.isArray(value)) value = part === 'length' ? value.length : value.map((item) => item && typeof item === 'object' ? (item as Record<string, unknown>)[part] : undefined);
    else value = value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined;
    first = false;
  }

  const status = sourceStatus(value);
  if (status && status !== 'ready') return { status, message: status === 'error' ? publicMessage(value) : undefined };
  if (status === 'ready') value = (value as { data?: unknown }).data;
  if (value === undefined || value === null) return { status: 'missing' };
  if (!Array.isArray(value)) return { status: 'error', message: 'Expected a collection of records.' };
  return value.length ? { status: 'ready', data: value } : { status: 'empty', data: [] };
}

export function resolveViewValue(model: Record<string, unknown>, key: string): unknown {
  return key.replace(/^viewModel\./, '').split('.').reduce<unknown>((value, part) => {
    const status = sourceStatus(value);
    if (status) {
      if (status !== 'ready') return undefined;
      value = (value as { data?: unknown }).data;
    }
    if (Array.isArray(value)) return part === 'length' ? value.length : value.map((item) => item && typeof item === 'object' ? (item as Record<string, unknown>)[part] : undefined);
    return value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined;
  }, model);
}

const VIEW_BINDING = /^(?:viewModel\.)?[a-zA-Z_][a-zA-Z0-9_-]*(?:\.[a-zA-Z_][a-zA-Z0-9_-]*)*$/;
const FORBIDDEN_BINDING_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function safeViewValue(value: unknown, depth = 0): unknown {
  if (depth > GRAMMAR_LIMITS.maxComponentPropDepth) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) return value.length <= GRAMMAR_LIMITS.maxCollectionItems ? value.map((item) => safeViewValue(item, depth + 1)) : undefined;
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > GRAMMAR_LIMITS.maxComponentPropKeys || entries.some(([key]) => FORBIDDEN_BINDING_KEYS.has(key))) return undefined;
  return Object.fromEntries(entries.map(([key, item]) => [key, safeViewValue(item, depth + 1)]));
}

function resolveSafeBinding(model: Record<string, unknown>, path: string): unknown {
  const pathSegments = path.replace(/^viewModel\./, '').split('.');
  if (!VIEW_BINDING.test(path) || pathSegments.some((segment) => FORBIDDEN_BINDING_KEYS.has(segment))) return undefined;
  return safeViewValue(resolveViewValue(model, path));
}

function bindExtensionProps(value: unknown, model: Record<string, unknown>, depth = 0): unknown {
  if (depth > GRAMMAR_LIMITS.maxComponentPropDepth) return undefined;
  if (typeof value === 'string') {
    const exact = value.match(/^\{\{\s*([^{}]*?)\s*\}\}$/);
    if (exact) return resolveSafeBinding(model, exact[1].trim());
    return value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, path: string) => {
      const bound = resolveSafeBinding(model, path);
      return typeof bound === 'string' || typeof bound === 'number' || typeof bound === 'boolean' ? String(bound) : '';
    });
  }
  if (Array.isArray(value)) return value.map((item) => bindExtensionProps(item, model, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.some(([key]) => FORBIDDEN_BINDING_KEYS.has(key))) return value;
  return Object.fromEntries(entries.map(([key, item]) => [key, bindExtensionProps(item, model, depth + 1)]));
}

export function bindIntentAst(nodes: ASTNode[], model: Record<string, unknown>, collectionPages: Record<string, number> = {}): ASTNode[] {
  const bindText = (value: string): string => value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) => {
    const resolved = resolveViewValue(model, key);
    return resolved === undefined || resolved === null ? '' : typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
  });
  return nodes.map((node) => {
    if (node.type === 'card' || node.type === 'row' || node.type === 'col') return { ...node, children: bindIntentAst(node.children, model, collectionPages) };
    const next = { ...node } as ASTNode;
    if (next.type === 'list' || next.type === 'table') { next.pageSize = next.type === 'list' ? 8 : 6; next.page = Math.max(0, Math.floor(collectionPages[next.id] || 0)); }
    if ('content' in next && typeof next.content === 'string') next.content = bindText(next.content);
    if ('label' in next && typeof next.label === 'string') next.label = bindText(next.label);
    if ('placeholder' in next && typeof next.placeholder === 'string') next.placeholder = bindText(next.placeholder);
    if (next.type === 'extension') next.props = bindExtensionProps(next.props, model) as Record<string, unknown>;
    if (next.type === 'metric') { next.value = bindText(next.value); if (next.delta) next.delta = bindText(next.delta); }
    if (next.type === 'dialog') { next.title = bindText(next.title); next.content = bindText(next.content); }
    if ((next.type === 'list' || next.type === 'table' || next.type === 'chart') && typeof next.dataKey === 'string') {
      const source = resolveCollectionSource(model, next.dataKey);
      next.dataState = source.status;
      next.dataMessage = source.message || defaultViewDataMessage[source.status];
      const data = source.data || [];
      if (next.type === 'list') {
        const items = data;
        next.totalItems = items.length;
        next.items = items.slice(next.page! * next.pageSize!, (next.page! + 1) * next.pageSize!);
      }
      if (next.type === 'table') {
        const allRows = data as Record<string, unknown>[];
        next.totalItems = allRows.length;
        next.rows = allRows.slice(next.page! * next.pageSize!, (next.page! + 1) * next.pageSize!).map((row) => {
          const normalized = { ...row };
          for (const column of next.columns) {
            if (Object.prototype.hasOwnProperty.call(normalized, column)) continue;
            const key = Object.keys(row).find((candidate) => candidate.toLocaleLowerCase() === column.toLocaleLowerCase());
            if (key !== undefined) normalized[column] = row[key];
          }
          return normalized;
        });
      }
      if (next.type === 'chart') {
        if (source.status !== 'ready') next.values = [];
        else {
          const numeric = data.map((item) => typeof item === 'number' ? item : Number((item as Record<string, unknown>)?.value)).filter(Number.isFinite);
          if (numeric.length === data.length) next.values = numeric;
          else {
            const categories = new Map<string, number>();
            for (const item of data) {
              const label = String(item ?? '');
              if (label) categories.set(label, (categories.get(label) || 0) + 1);
            }
            next.values = [...categories.values()];
          }
        }
      }
    }
    return next;
  });
}

export function bindFrameFieldValues(frame: LayoutFrame, values: Record<string, unknown>): LayoutFrame {
  const bind = (records: LayoutRecord[]): LayoutRecord[] => records.map((record) => {
    const value = record.fieldKey ? resolveViewValue(values, record.fieldKey) : undefined;
    const meta = { ...(record.meta || {}) };
    const selectedIndex = values[`selection_${record.id}`];
    if (typeof selectedIndex === 'number') meta.selectedIndex = selectedIndex;
    if (value !== undefined) {
      if (record.type === 'toggle' || record.type === 'checkbox') meta.checked = !!value;
      else meta.value = value;
    }
    return { ...record, meta, children: record.children ? bind(record.children) : undefined };
  });
  return { ...frame, records: bind(frame.records) };
}
