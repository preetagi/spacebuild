/**
 * Core type definitions for Zero-DOM Virtual Layout Runtime.
 */

export type ComponentType =
  | 'box'
  | 'button'
  | 'icon'
  | 'resource'
  | 'heading'
  | 'badge'
  | 'input'
  | 'range'
  | 'toggle'
  | 'select'
  | 'metric'
  | 'progress'
  | 'divider'
  | 'card'
  | 'row'
  | 'col'
  | 'link'
  | 'search'
  | 'textarea'
  | 'checkbox'
  | 'tabs'
  | 'list'
  | 'table'
  | 'chart'
  | 'dialog'
  | 'extension';

export interface BaseNode {
  id: string;
  type: ComponentType;
}

export interface BoxNode extends BaseNode {
  type: 'box';
  content: string;
}

export interface HeadingNode extends BaseNode {
  type: 'heading';
  content: string;
  level: number; // 1, 2, or 3
}

export interface ButtonNode extends BaseNode {
  type: 'button';
  label: string;
  actionCallback: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
}

export interface IconNode extends BaseNode { type: 'icon'; name: IconName; label?: string; }
export type { IconName } from './renderer/icons.js';
import type { IconName } from './renderer/icons.js';

export interface ResourceNode extends BaseNode {
  type: 'resource';
  resourceType: string;
  label: string;
  sourceUrlOrId: string;
}

export interface BadgeNode extends BaseNode {
  type: 'badge';
  label: string;
  variant?: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
}

export interface InputNode extends BaseNode {
  type: 'input';
  placeholder: string;
  fieldKey: string;
  inputType?: 'text' | 'number' | 'email' | 'password' | 'date' | 'image';
}

export interface RangeNode extends BaseNode {
  type: 'range';
  label: string;
  fieldKey: string;
  min: number;
  max: number;
  value: number;
  step: number;
}

export interface ToggleNode extends BaseNode {
  type: 'toggle';
  label: string;
  fieldKey: string;
  checked: boolean;
}

export interface SelectNode extends BaseNode {
  type: 'select';
  label: string;
  fieldKey: string;
  options: string[];
}

export interface MetricNode extends BaseNode {
  type: 'metric';
  label: string;
  value: string;
  delta?: string;
}

export interface ProgressNode extends BaseNode {
  type: 'progress';
  label: string;
  current: number;
  max: number;
}

export interface DividerNode extends BaseNode { type: 'divider'; }
export interface LinkNode extends BaseNode { type: 'link'; label: string; action: string; }
export interface SearchNode extends BaseNode { type: 'search'; placeholder: string; fieldKey: string; dataKey?: string; filterFields?: string[]; }
export interface TextareaNode extends BaseNode { type: 'textarea'; placeholder: string; fieldKey: string; }
export interface CheckboxNode extends BaseNode { type: 'checkbox'; label: string; fieldKey: string; checked: boolean; }
export interface TabsNode extends BaseNode { type: 'tabs'; fieldKey: string; items: string[]; }
export interface ListNode extends BaseNode { type: 'list'; label: string; dataKey: string; items?: unknown[]; page?: number; pageSize?: number; totalItems?: number; dataState?: 'missing' | 'loading' | 'error' | 'empty' | 'ready'; dataMessage?: string; }
export interface TableNode extends BaseNode { type: 'table'; label: string; dataKey: string; columns: string[]; rows?: Record<string, unknown>[]; page?: number; pageSize?: number; totalItems?: number; dataState?: 'missing' | 'loading' | 'error' | 'empty' | 'ready'; dataMessage?: string; }
export interface ChartNode extends BaseNode { type: 'chart'; chartType: 'bar' | 'line' | 'donut'; label: string; dataKey: string; values?: number[]; dataState?: 'missing' | 'loading' | 'error' | 'empty' | 'ready'; dataMessage?: string; }
export interface DialogNode extends BaseNode { type: 'dialog'; title: string; content: string; closeAction?: string; }
export interface ExtensionNode extends BaseNode { type: 'extension'; extensionType: string; props: Record<string, unknown>; }

export interface ContainerNode extends BaseNode {
  type: 'card' | 'row' | 'col';
  /** Semantic emphasis for a card-like region; renderer maps this to trusted theme tokens. */
  semanticRole?: 'primary' | 'supporting' | 'secondary';
  children: ASTNode[];
}

export type ASTNode =
  | BoxNode
  | HeadingNode
  | ButtonNode
  | IconNode
  | ResourceNode
  | BadgeNode
  | InputNode
  | RangeNode
  | ToggleNode
  | SelectNode
  | MetricNode
  | ProgressNode
  | DividerNode
  | LinkNode
  | SearchNode
  | TextareaNode
  | CheckboxNode
  | TabsNode
  | ListNode
  | TableNode
  | ChartNode
  | DialogNode
  | ExtensionNode
  | ContainerNode;

export interface LayoutAST {
  nodes: ASTNode[];
  rawStream: string;
}

/**
 * Coordinate Bounding Array: [x, y, width, height]
 */
export type BoundingBox = [x: number, y: number, width: number, height: number];

export interface LayoutRecord {
  id: string;
  type: ComponentType;
  bounds: BoundingBox;
  text?: string;
  actionCallback?: string;
  resourceType?: string;
  resourceId?: string;
  extensionType?: string;
  fieldKey?: string;
  variant?: string;
  meta?: Record<string, unknown>;
  children?: LayoutRecord[];
}

export interface LayoutFrame {
  records: LayoutRecord[];
  containerWidth: number;
  containerHeight: number;
  totalWidth: number;
  totalHeight: number;
  compileTimeMicros: number;
}

export interface ThemeConfig {
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  boxPaddingX: number;
  boxPaddingY: number;
  buttonPaddingX: number;
  buttonPaddingY: number;
  resourceHeight: number;
  resourceWidth: number;
  gap: number;
  borderRadius: number;
}

export interface A11yNode {
  id: string;
  role:
    | 'region'
    | 'text'
    | 'heading'
    | 'button'
    | 'link'
    | 'image'
    | 'textbox'
    | 'slider'
    | 'switch'
    | 'checkbox'
    | 'combobox'
    | 'progressbar'
    | 'status'
    | 'separator'
    | 'group'
    | 'tablist'
    | 'tab'
    | 'listbox'
    | 'option'
    | 'list'
    | 'listitem'
    | 'table'
    | 'row'
    | 'cell'
    | 'dialog';
  label: string;
  bounds: BoundingBox;
  action?: string;
  level?: number;
  value?: string | number;
  valueMin?: number;
  valueMax?: number;
  children?: A11yNode[];
}

export interface A11ySemanticTree {
  root: A11yNode;
  nodeCount: number;
  generatedAt: number;
}
