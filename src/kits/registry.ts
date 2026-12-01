import type { ASTNode, ComponentType } from '../types.js';
import type { ComponentKit, ComponentKitDefinition } from './types.js';

/** Runtime index for only the component kits explicitly imported by the host. */
export class ComponentKitRegistry {
  private readonly kits = new Map<string, ComponentKit>();
  private readonly definitions = new Map<ComponentType, ComponentKitDefinition>();
  private readonly owners = new Map<ComponentType, string>();

  constructor(kits: readonly ComponentKit[] = []) {
    for (const kit of kits) this.register(kit);
  }

  register(kit: ComponentKit): void {
    if (!kit || !/^[a-z][a-z0-9_-]{0,63}$/.test(kit.name) || !Array.isArray(kit.components) || !Array.isArray(kit.definitions)) {
      throw new Error('A component kit needs a valid name, component list, and definition list.');
    }
    if (this.kits.has(kit.name)) throw new Error(`Component kit '${kit.name}' is already registered.`);
    const definitions = new Map(kit.definitions.map((definition) => [definition.type, definition]));
    if (definitions.size !== kit.definitions.length) throw new Error(`Component kit '${kit.name}' defines a component more than once.`);
    for (const type of kit.components) {
      const definition = definitions.get(type);
      if (!definition) throw new Error(`Component kit '${kit.name}' has no implementation for '${type}'.`);
      if (this.definitions.has(type)) throw new Error(`Component '${type}' is already registered by another kit.`);
    }
    for (const definition of kit.definitions) {
      if (!kit.components.includes(definition.type)) throw new Error(`Component '${definition.type}' is not declared by kit '${kit.name}'.`);
    }
    this.kits.set(kit.name, kit);
    for (const definition of kit.definitions) { this.definitions.set(definition.type, definition); this.owners.set(definition.type, kit.name); }
  }

  get(type: ComponentType): ComponentKitDefinition | undefined { return this.definitions.get(type); }
  has(name: string): boolean { return this.kits.has(name); }
  names(): string[] { return [...this.kits.keys()]; }
  types(): ComponentType[] { return [...this.definitions.keys()]; }

  requiredNames(nodes: ASTNode[]): string[] {
    const required = new Set<string>();
    const visit = (items: ASTNode[]) => {
      for (const node of items) {
        if (node.type === 'card' || node.type === 'row' || node.type === 'col') visit(node.children);
        else { const owner = this.owners.get(node.type); if (owner) required.add(owner); }
      }
    };
    visit(nodes);
    return [...required];
  }

  assert(nodes: ASTNode[], allowedNames: readonly string[] = this.names()): void {
    const allowed = new Set(allowedNames);
    for (const node of nodes) {
      if (node.type === 'card' || node.type === 'row' || node.type === 'col') this.assert(node.children, allowedNames);
      else if (OPTIONAL_COMPONENT_TYPES.has(node.type)) {
        const owner = this.owners.get(node.type);
        if (owner && allowed.has(owner)) continue;
        const kit = node.type === 'icon' || node.type === 'link' || node.type === 'search' || node.type === 'tabs' || node.type === 'list' || node.type === 'dialog' || node.type === 'resource' ? 'General App Kit' : 'Business App Kit';
        throw new Error(`Component '${node.type}' requires the ${kit}.`);
      }
    }
  }
}

const OPTIONAL_COMPONENT_TYPES = new Set<ComponentType>([
  'icon', 'link', 'search', 'tabs', 'list', 'dialog', 'resource',
  'input', 'range', 'textarea', 'toggle', 'checkbox', 'select', 'metric', 'progress', 'table', 'chart'
]);

export type { ComponentKit, ComponentKitDefinition } from './types.js';
