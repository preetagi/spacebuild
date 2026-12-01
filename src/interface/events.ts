export type InterfaceValue = string | number | boolean | null | InterfaceValue[] | { [key: string]: InterfaceValue };

export interface InterfaceEvent {
  kind: 'input' | 'action' | 'submit' | 'navigation' | 'selection' | 'custom';
  name: string;
  invocationId?: string;
  screenId: string;
  componentId?: string;
  revisionId?: string;
  fieldKey?: string;
  value?: InterfaceValue;
  values?: Record<string, InterfaceValue>;
  payload?: Record<string, InterfaceValue>;
}

export interface IntentNeededEvent {
  kind: 'intentNeeded';
  flowId: string;
  revisionId: string;
  screenId: string;
  reason: 'screen-missing' | 'route-unhandled';
  /** Values and payload are intentionally excluded from agent intent context. */
  sourceEvent?: Pick<InterfaceEvent, 'kind' | 'name' | 'screenId' | 'componentId' | 'revisionId'>;
}
