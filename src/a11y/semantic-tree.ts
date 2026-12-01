import { A11yNode, A11ySemanticTree, LayoutFrame, LayoutRecord } from '../types.js';
import type { ComponentRegistry } from '../extensions/registry.js';
import type { ComponentKitRegistry } from '../kits/registry.js';

export class AccessibilityMirror {
  constructor(private components?: ComponentRegistry, private kits?: ComponentKitRegistry) {}

  public buildTree(frame: LayoutFrame): A11ySemanticTree {
    const children: A11yNode[] = frame.records.filter((rec) => rec.type !== 'icon' || !!rec.text).map((rec) => this.recordToA11yNode(rec));

    const root: A11yNode = {
      id: 'root_virtual_layout',
      role: 'region',
      label: 'Virtual Layout Viewport',
      bounds: [0, 0, frame.containerWidth, frame.containerHeight],
      children
    };

    let totalCount = 1;
    const countNodes = (nodes?: A11yNode[]) => {
      if (!nodes) return;
      for (const n of nodes) {
        totalCount++;
        countNodes(n.children);
      }
    };
    countNodes(children);

    return {
      root,
      nodeCount: totalCount,
      generatedAt: Date.now()
    };
  }

  public hitTest(tree: A11ySemanticTree, x: number, y: number): A11yNode | null {
    if (!tree.root.children) return null;
    return this.findChildAtPoint(tree.root.children, x, y);
  }

  private findChildAtPoint(nodes: A11yNode[], x: number, y: number): A11yNode | null {
    for (const node of nodes) {
      const [bx, by, bw, bh] = node.bounds;
      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
        if (node.children && node.children.length > 0) {
          const inner = this.findChildAtPoint(node.children, x, y);
          if (inner) return inner;
        }
        return node;
      }
    }
    return null;
  }

  public serializeForScreenReader(tree: A11ySemanticTree): string {
    if (!tree.root.children) return '';
    return this.serializeNodes(tree.root.children).join(' | ');
  }

  private serializeNodes(nodes: A11yNode[]): string[] {
    const lines: string[] = [];
    for (const node of nodes) {
      if (node.role === 'heading') {
        lines.push(`[Heading L${node.level || 1}: ${node.label}]`);
      } else if (node.role === 'button') {
        lines.push(`[Button: ${node.label}, Action: ${node.action}]`);
      } else if (node.role === 'textbox') {
        lines.push(`[Input: ${node.label}]`);
      } else if (node.role === 'slider') {
        lines.push(`[Slider: ${node.label}, Value: ${node.value}, Range: ${node.valueMin} to ${node.valueMax}]`);
      } else if (node.role === 'switch') {
        lines.push(`[Toggle: ${node.label}, State: ${node.value}]`);
      } else if (node.role === 'checkbox') {
        lines.push(`[Checkbox: ${node.label}, State: ${node.value}]`);
      } else if (node.role === 'combobox') {
        lines.push(`[Select: ${node.label}]`);
      } else if (node.role === 'progressbar') {
        lines.push(`[Progress: ${node.label}, Value: ${node.value}]`);
      } else if (node.role === 'status') {
        lines.push(`[Badge: ${node.label}]`);
      } else if (node.role === 'separator') {
        lines.push(`[Divider]`);
      } else if (node.role === 'image') {
        lines.push(`[Resource: ${node.label}]`);
      } else if (node.role === 'group') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[Group: ${inner}]`);
      } else if (node.role === 'tab') {
        lines.push(`[Tab: ${node.label}${node.value === 'selected' ? ', selected' : ''}]`);
      } else if (node.role === 'option') {
        lines.push(`[Option: ${node.label}${node.value === 'selected' ? ', selected' : ''}]`);
      } else if (node.role === 'row') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[Row: ${node.label}${node.value === 'selected' ? ', selected' : ''}${inner ? `, ${inner}` : ''}]`);
      } else if (node.role === 'listitem') {
        lines.push(`[List item: ${node.label}]`);
      } else if (node.role === 'dialog') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[Dialog: ${node.label}${inner ? `, ${inner}` : ''}]`);
      } else if (node.role === 'list') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[List: ${inner}]`);
      } else if (node.role === 'listbox') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[Listbox: ${inner}]`);
      } else if (node.role === 'table') {
        const inner = node.children ? this.serializeNodes(node.children).join(', ') : '';
        lines.push(`[Table: ${inner}]`);
      } else {
        lines.push(`[Text: ${node.label}]`);
      }
    }
    return lines;
  }

  private recordToA11yNode(record: LayoutRecord): A11yNode {
    const kitSemantics = this.kits?.get(record.type)?.accessibility?.(record);
    if (kitSemantics) return { ...kitSemantics, id: `a11y_${record.id}`, bounds: record.bounds, action: record.actionCallback };
    let role: A11yNode['role'] = 'text';
    let label = record.text || '';
    let level: number | undefined;
    let value: string | number | undefined;

    switch (record.type) {
      case 'icon': role = 'image'; break;
      case 'heading':
        role = 'heading';
        level = (record.meta?.level as number) || 1;
        break;
      case 'button':
        role = 'button';
        break;
      case 'badge':
        role = 'status';
        break;
      case 'extension': {
        const semantic = record.extensionType ? this.components?.get(record.extensionType)?.accessibility?.(record) : undefined;
        role = semantic?.role || 'group';
        label = semantic?.label || record.extensionType || 'Custom component';
        value = semantic?.value;
        break;
      }
      case 'divider':
        role = 'separator';
        label = 'Divider';
        break;
      case 'card':
      case 'row':
      case 'col':
        role = 'group';
        label = record.meta?.semanticRole ? `${String(record.meta.semanticRole)} section` : record.type.toUpperCase();
        break;
    }

    let children = record.children ? record.children.filter((c) => c.type !== 'icon' || !!c.text).map((c) => this.recordToA11yNode(c)) : undefined;
    return {
      id: `a11y_${record.id}`,
      role,
      label,
      bounds: record.bounds,
      action: record.actionCallback,
      level,
      value,
      children
    };
  }
}
