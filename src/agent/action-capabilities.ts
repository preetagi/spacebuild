import type { ActionPolicy } from './validator.js';
import { isValidActionName } from './schema.js';

/** Host-owned allowlist. Registering a name grants the UI permission to emit it, not to execute it. */
export class ActionCapabilityRegistry implements ActionPolicy {
  private enabled = new Set<string>();
  public register(name: string, enabled = true): void {
    if (!isValidActionName(name)) throw new Error(`Invalid action capability '${name}'.`);
    if (enabled) this.enabled.add(name); else this.enabled.delete(name);
  }
  public enable(name: string): void {
    if (!isValidActionName(name)) throw new Error(`Invalid action capability '${name}'.`);
    this.enabled.add(name);
  }
  public disable(name: string): void { this.enabled.delete(name); }
  public isEnabled(name: string): boolean { return this.enabled.has(name); }
  public list(): string[] { return [...this.enabled].sort(); }
}
