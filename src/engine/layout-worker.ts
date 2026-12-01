import type { ASTNode, LayoutFrame } from '../types.js';
import type { CompilerOptions } from './layout-compiler.js';
import { VirtualLayoutCompiler } from './layout-compiler.js';
import { AgentOutputValidator } from '../agent/validator.js';
import { LayoutParser } from '../parser/parser.js';
import { bindIntentAst } from '../interface/bindings.js';
import { ComponentKitRegistry } from '../kits/registry.js';
import type { ComponentKit } from '../kits/types.js';

export interface WorkerValidationPolicy {
  allowedActions?: string[];
  requireRegisteredActions?: boolean;
  requireRegisteredExtensions?: boolean;
  maxBytes?: number;
  maxTokens?: number;
  maxNesting?: number;
  maxFieldChars?: number;
}

export type LayoutWorkerRequest =
  | { id: number; type: 'layout'; nodes: ASTNode[]; options: CompilerOptions }
  | { id: number; type: 'compile-screen'; intent: string; viewModel: Record<string, unknown>; options: CompilerOptions; kits: string[]; collectionPages?: Record<string, number>; validation?: WorkerValidationPolicy };
type LayoutWorkerPayload =
  | { type: 'layout'; nodes: ASTNode[]; options: CompilerOptions }
  | { type: 'compile-screen'; intent: string; viewModel: Record<string, unknown>; options: CompilerOptions; kits: string[]; collectionPages?: Record<string, number>; validation?: WorkerValidationPolicy };
export interface LayoutWorkerResponse { id: number; frame?: LayoutFrame; error?: string; }
let nextLayoutRequestId = 1;
export interface WorkerMessageScope {
  addEventListener(type: 'message', listener: (event: MessageEvent<LayoutWorkerRequest>) => void): void;
  postMessage(message: LayoutWorkerResponse): void;
}

/** Call from a worker entry point; validation, parsing, binding, and layout stay off the UI thread. */
export function installLayoutWorker(scope: WorkerMessageScope, kits: ComponentKit[] = []): void {
  const kitRegistry = new ComponentKitRegistry(kits);
  const compiler = new VirtualLayoutCompiler(undefined, undefined, kitRegistry);
  const parser = new LayoutParser();
  scope.addEventListener('message', (event) => {
    const request = event.data;
    if (!request || (request.type !== 'layout' && request.type !== 'compile-screen')) return;
    try {
      let nodes = request.type === 'layout' ? request.nodes : (() => {
        const policy = request.validation;
        const actions = policy?.allowedActions ? { isEnabled: (name: string) => policy.allowedActions!.includes(name) } : undefined;
        const validation = AgentOutputValidator.validate(request.intent, {
          ...(actions ? { actions } : {}),
          requireRegisteredActions: policy?.requireRegisteredActions,
          requireRegisteredExtensions: policy?.requireRegisteredExtensions,
          maxBytes: policy?.maxBytes, maxTokens: policy?.maxTokens, maxNesting: policy?.maxNesting, maxFieldChars: policy?.maxFieldChars
        });
        if (!validation.valid) throw new Error(validation.errors.join(' '));
        const parsed = parser.parse(request.intent).nodes;
        const bound = bindIntentAst(parsed, request.viewModel, request.collectionPages || {});
        kitRegistry.assert(bound, request.kits);
        if (containsExtension(bound)) throw new Error('Custom extensions must be compiled by the host thread.');
        return bound;
      })();
      scope.postMessage({ id: request.id, frame: compiler.compile(nodes, request.options) });
    } catch (error) {
      scope.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
    }
  });
}

function containsExtension(nodes: ASTNode[]): boolean {
  return nodes.some((node) => node.type === 'extension' || ((node.type === 'card' || node.type === 'row' || node.type === 'col') && containsExtension(node.children)));
}

/** Worker is optional; timeouts, worker errors, and unsupported environments fall back locally. */
export class LayoutWorkerClient {
  private pending = new Map<number, { resolve: (frame: LayoutFrame) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  constructor(private worker?: Worker, private timeoutMs = 5000) {
    if (worker) {
      worker.addEventListener('message', this.onMessage as EventListener);
      worker.addEventListener('error', this.onError);
    }
  }
  public compile(nodes: ASTNode[], options: CompilerOptions, fallback: () => LayoutFrame): Promise<LayoutFrame> {
    return this.send({ type: 'layout', nodes, options }, fallback);
  }
  public compileScreen(intent: string, viewModel: Record<string, unknown>, options: CompilerOptions, kits: string[], fallback: () => LayoutFrame, collectionPages: Record<string, number> = {}, validation?: WorkerValidationPolicy): Promise<LayoutFrame> {
    return this.send({ type: 'compile-screen', intent, viewModel, options, kits, collectionPages, validation }, fallback);
  }
  public dispose(): void {
    this.worker?.removeEventListener('message', this.onMessage as EventListener);
    this.worker?.removeEventListener('error', this.onError);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Layout worker disposed.')); }
    this.pending.clear();
  }
  private async send(request: LayoutWorkerPayload, fallback: () => LayoutFrame): Promise<LayoutFrame> {
    if (!this.worker) return fallback();
    const id = nextLayoutRequestId++;
    try {
      return await new Promise<LayoutFrame>((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Layout worker timed out.')); }, this.timeoutMs);
        this.pending.set(id, { resolve, reject, timer });
        this.worker!.postMessage({ id, ...request } as LayoutWorkerRequest);
      });
    } catch { return fallback(); }
  }
  private onMessage = (event: MessageEvent<LayoutWorkerResponse>) => {
    const pending = this.pending.get(event.data.id); if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(event.data.id);
    if (event.data.frame) pending.resolve(event.data.frame); else pending.reject(new Error(event.data.error || 'Layout worker failed.'));
  };
  private onError = () => {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Layout worker failed.')); }
    this.pending.clear();
  };
}
