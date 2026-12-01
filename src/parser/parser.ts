import { StreamLexer } from './stream-lexer.js';
import { Token, TokenType } from './tokens.js';
import { AgentOutputValidator } from '../agent/validator.js';
import {
  ASTNode,
  BadgeNode,
  BoxNode,
  ButtonNode,
  ContainerNode,
  DividerNode,
  HeadingNode,
  InputNode,
  LayoutAST,
  MetricNode,
  ProgressNode,
  ResourceNode,
  SelectNode,
  ToggleNode, LinkNode, SearchNode, TextareaNode, CheckboxNode, TabsNode, ListNode, TableNode, ChartNode, DialogNode, ExtensionNode
} from '../types.js';

export class LayoutParser {
  private lexer = new StreamLexer();
  private nodeCounter = 0;

  public parse(input: string): LayoutAST {
    const validation = AgentOutputValidator.validate(input);
    if (!validation.valid) throw new Error(`Invalid layout intent: ${validation.errors.join(' ')}`);
    this.lexer.reset();
    this.nodeCounter = 0;
    const tokens = [...this.lexer.push(input), ...this.lexer.flush()];

    const rootNodes: ASTNode[] = [];
    const containerStack: ContainerNode[] = [];

    for (const token of tokens) {
      if (
        token.type === TokenType.CARD_START ||
        token.type === TokenType.SECTION_START ||
        token.type === TokenType.ROW_START ||
        token.type === TokenType.COL_START
      ) {
        const type =
          token.type === TokenType.CARD_START || token.type === TokenType.SECTION_START
            ? 'card'
            : token.type === TokenType.ROW_START
            ? 'row'
            : 'col';

        const container: ContainerNode = {
          id: `node_${++this.nodeCounter}`,
          type,
          ...(token.type === TokenType.SECTION_START ? { semanticRole: token.parts[0] as ContainerNode['semanticRole'] } : {}),
          children: []
        };

        if (containerStack.length > 0) {
          containerStack[containerStack.length - 1].children.push(container);
        } else {
          rootNodes.push(container);
        }
        containerStack.push(container);
        continue;
      }

      if (token.type === TokenType.CONTAINER_END) {
        if (containerStack.length === 0) throw new Error("Invalid layout intent: unmatched closing container bracket ']'.");
        containerStack.pop();
        continue;
      }

      const node = this.transformTokenWithCounter(token, ++this.nodeCounter);
      if (node) {
        if (containerStack.length > 0) {
          containerStack[containerStack.length - 1].children.push(node);
        } else {
          rootNodes.push(node);
        }
      }
    }

    if (containerStack.length) throw new Error(`Invalid layout intent: ${containerStack.length} unclosed container bracket(s).`);
    return {
      nodes: rootNodes,
      rawStream: input
    };
  }

  private transformTokenWithCounter(token: Token, idNum: number): ASTNode | null {
    const id = `node_${idNum}`;
    switch (token.type) {
      case TokenType.BOX:
        return {
          id,
          type: 'box',
          content: token.parts[0] || ''
        } as BoxNode;

      case TokenType.HEADING:
        return {
          id,
          type: 'heading',
          content: token.parts[0] || '',
          level: parseInt(token.parts[1], 10) || 1
        } as HeadingNode;

      case TokenType.BUTTON:
        return {
          id,
          type: 'button',
          label: token.parts[0] || '',
          actionCallback: token.parts[1] || 'default_action',
          variant: (token.parts[2] as any) || 'primary'
        } as ButtonNode;

      case TokenType.ICON:
        return { id, type: 'icon', name: token.parts[0] as any, label: token.parts[1] || undefined };

      case TokenType.RESOURCE:
        return {
          id,
          type: 'resource',
          resourceType: token.parts[0] || 'generic',
          label: token.parts[1] || token.parts[0] || 'Resource',
          sourceUrlOrId: token.parts[2] || ''
        } as ResourceNode;

      case TokenType.BADGE:
        return {
          id,
          type: 'badge',
          label: token.parts[0] || '',
          variant: (token.parts[1] as any) || 'neutral'
        } as BadgeNode;

      case TokenType.INPUT:
        return {
          id,
          type: 'input',
          placeholder: token.parts[0] || '',
          fieldKey: token.parts[1] || `field_${idNum}`,
          inputType: (token.parts[2] as any) || 'text'
        } as InputNode;

      case TokenType.RANGE:
        return {
          id,
          type: 'range',
          label: token.parts[0] || '',
          fieldKey: token.parts[1] || `range_${idNum}`,
          min: Number(token.parts[2]),
          max: Number(token.parts[3]),
          value: Number(token.parts[4]),
          step: token.parts[5] === undefined ? 1 : Number(token.parts[5])
        };

      case TokenType.TOGGLE:
        return {
          id,
          type: 'toggle',
          label: token.parts[0] || '',
          fieldKey: token.parts[1] || `toggle_${idNum}`,
          checked: token.parts[2] === 'true'
        } as ToggleNode;

      case TokenType.SELECT:
        return {
          id,
          type: 'select',
          label: token.parts[0] || '',
          fieldKey: token.parts[1] || `select_${idNum}`,
          options: (token.parts[2] || '').split(',').map((s) => s.trim())
        } as SelectNode;

      case TokenType.METRIC:
        return {
          id,
          type: 'metric',
          label: token.parts[0] || '',
          value: token.parts[1] || '0',
          delta: token.parts[2] || undefined
        } as MetricNode;

      case TokenType.PROGRESS:
        return {
          id,
          type: 'progress',
          label: token.parts[0] || '',
          current: parseFloat(token.parts[1]) || 0,
          max: parseFloat(token.parts[2]) || 100
        } as ProgressNode;

      case TokenType.DIVIDER:
        return { id, type: 'divider' } as DividerNode;

      case TokenType.LINK:
        return { id, type: 'link', label: token.parts[0] || '', action: token.parts[1] || '' } as LinkNode;
      case TokenType.SEARCH:
        return {
          id, type: 'search', placeholder: token.parts[0] || '', fieldKey: token.parts[1] || `search_${idNum}`,
          dataKey: token.parts[2] || undefined,
          filterFields: token.parts[3] ? token.parts[3].split(',').map((field) => field.trim()).filter(Boolean) : undefined
        } as SearchNode;
      case TokenType.TEXTAREA:
        return { id, type: 'textarea', placeholder: token.parts[0] || '', fieldKey: token.parts[1] || `field_${idNum}` } as TextareaNode;
      case TokenType.CHECKBOX:
        return { id, type: 'checkbox', label: token.parts[0] || '', fieldKey: token.parts[1] || `check_${idNum}`, checked: token.parts[2] === 'true' } as CheckboxNode;
      case TokenType.TABS:
        return { id, type: 'tabs', fieldKey: token.parts[0] || `tabs_${idNum}`, items: (token.parts[1] || '').split(',').map((s) => s.trim()).filter(Boolean) } as TabsNode;
      case TokenType.LIST:
        return { id, type: 'list', label: token.parts[0] || '', dataKey: token.parts[1] || '' } as ListNode;
      case TokenType.TABLE:
        return { id, type: 'table', label: token.parts[0] || '', dataKey: token.parts[1] || '', columns: (token.parts[2] || '').split(',').map((s) => s.trim()).filter(Boolean) } as TableNode;
      case TokenType.CHART:
        return { id, type: 'chart', chartType: (['bar', 'line', 'donut'].includes(token.parts[0]) ? token.parts[0] : 'bar') as ChartNode['chartType'], label: token.parts[1] || '', dataKey: token.parts[2] || '' } as ChartNode;
      case TokenType.DIALOG:
        return { id, type: 'dialog', title: token.parts[0] || '', content: token.parts[1] || '', closeAction: token.parts[2] || undefined } as DialogNode;
      case TokenType.EXTENSION: {
        let props: Record<string, unknown> = {};
        try { const parsed: unknown = JSON.parse(token.parts[1] || '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) props = parsed as Record<string, unknown>; } catch {}
        return { id, type: 'extension', extensionType: token.parts[0] || '', props } as ExtensionNode;
      }

      default:
        throw new Error(`Unsupported token '${token.type}' encountered while parsing validated intent.`);
    }
  }
}
