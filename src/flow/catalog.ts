import type { FlowDocument, FlowRevision } from './types.js';
import { validateFlowDocument } from './validate.js';

export interface FlowCatalogEntry { flowId: string; revisionId: string; title?: string; screenIds: string[]; }

/** Host catalog contract. The SDK never discovers or loads application flows on its own. */
export interface FlowCatalog {
  list(): Promise<FlowCatalogEntry[]>;
  load(flowId: string): Promise<FlowDocument | null>;
}

/** Demo/test catalog. Production hosts should adapt their durable application store. */
export class InMemoryFlowCatalog implements FlowCatalog {
  private documents = new Map<string, FlowDocument>();
  public constructor(documents: FlowDocument[] = []) { documents.forEach((document) => this.add(document)); }
  public add(document: FlowDocument): void {
    const checked = validateFlowDocument(document);
    if (!checked.valid) throw new Error(`Invalid catalog flow: ${checked.issues.map((issue) => issue.message).join(' ')}`);
    this.documents.set(document.id, structuredClone(document));
  }
  public async list(): Promise<FlowCatalogEntry[]> {
    return [...this.documents.values()].map((document) => {
      const revision = this.getHead(document);
      const firstScreen = Object.values(revision.screens)[0];
      return { flowId: document.id, revisionId: revision.id, ...(firstScreen?.title ? { title: firstScreen.title } : {}), screenIds: Object.keys(revision.screens) };
    });
  }
  public async load(flowId: string): Promise<FlowDocument | null> {
    const document = this.documents.get(flowId);
    return document ? structuredClone(document) : null;
  }
  private getHead(document: FlowDocument): FlowRevision {
    const head = document.branches[document.defaultBranch];
    const revision = document.revisions.find((candidate) => candidate.id === head);
    if (!revision) throw new Error(`Catalog flow '${document.id}' has an invalid default branch.`);
    return revision;
  }
}
