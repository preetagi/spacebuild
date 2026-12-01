import type { FlowDocument, FlowRevision, FlowScreen } from './types.js';
import { FLOW_FORMAT, FLOW_VERSION } from './types.js';
import { validateFlowDocument } from './validate.js';

const quote = (value: string) => JSON.stringify(value);
const escapeIntentLine = (line: string) => line === 'end-intent' ? '\\end-intent' : line.startsWith('\\') ? `\\${line}` : line;
const unescapeIntentLine = (line: string) => line === '\\end-intent' ? 'end-intent' : line.startsWith('\\\\') ? line.slice(1) : line;
const unquote = (value: string, line: number) => {
  try { const parsed: unknown = JSON.parse(value); if (typeof parsed !== 'string') throw new Error(); return parsed; }
  catch { throw new Error(`Flow text line ${line}: expected a JSON-quoted string.`); }
};

export class FlowCodec {
  public static toJSON(document: FlowDocument, pretty = false): string {
    this.assertValid(document);
    return JSON.stringify(document, null, pretty ? 2 : 0);
  }
  public static fromJSON(source: string): FlowDocument {
    let value: unknown;
    try { value = JSON.parse(source); } catch { throw new Error('Flow JSON is not valid JSON.'); }
    this.assertValid(value);
    return value as FlowDocument;
  }

  /** Text form is line-oriented metadata plus unchanged compact screen intent blocks. */
  public static toText(document: FlowDocument): string {
    this.assertValid(document);
    const lines = ['!agent-interface-flow 2', `flow ${quote(document.id)}`, `default ${quote(document.defaultBranch)}`];
    for (const [name, head] of Object.entries(document.branches)) lines.push(`branch ${quote(name)} ${quote(head)}`);
    for (const revision of document.revisions) {
      lines.push(`revision ${quote(revision.id)} ${quote(JSON.stringify(revision.parentIds))} ${quote(revision.createdAt)} ${quote(revision.summary)}`);
      for (const screen of Object.values(revision.screens)) {
        lines.push(`screen ${quote(screen.id)} ${quote(screen.title ?? '')}`);
        lines.push('intent');
        lines.push(...screen.intent.replace(/\r\n/g, '\n').split('\n').map(escapeIntentLine));
        lines.push('end-intent');
      }
      for (const route of revision.routes) lines.push(`route ${quote(route.from)} ${quote(route.event)} ${quote(route.to)}`);
      lines.push('end-revision');
    }
    lines.push('end-flow');
    return lines.join('\n');
  }

  public static fromText(source: string): FlowDocument {
    if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 4_194_304) throw new Error('Flow text must be a string no larger than 4 MiB.');
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    if (lines[0] !== '!agent-interface-flow 2') throw new Error('Flow text must start with !agent-interface-flow 2.');
    let flowId = '', defaultBranch = '';
    const branches: Record<string, string> = {};
    const revisions: FlowRevision[] = [];
    let i = 1;
    const readTuple = (line: string, prefix: string, count: number): string[] => {
      if (!line.startsWith(`${prefix} `)) throw new Error(`Flow text line ${i + 1}: expected '${prefix}'.`);
      const values: string[] = [];
      let rest = line.slice(prefix.length + 1);
      while (rest.length && values.length < count) {
        const match = /^("(?:[^"\\]|\\.)*")(?=\s|$)/.exec(rest);
        if (!match) throw new Error(`Flow text line ${i + 1}: invalid ${prefix} fields.`);
        values.push(unquote(match[1], i + 1));
        rest = rest.slice(match[0].length).trimStart();
      }
      if (values.length !== count || rest.trim()) throw new Error(`Flow text line ${i + 1}: invalid ${prefix} field count.`);
      return values;
    };
    while (i < lines.length) {
      const line = lines[i];
      if (line === 'end-flow') break;
      if (line.startsWith('flow ')) flowId = readTuple(line, 'flow', 1)[0];
      else if (line.startsWith('default ')) defaultBranch = readTuple(line, 'default', 1)[0];
      else if (line.startsWith('branch ')) { const [name, head] = readTuple(line, 'branch', 2); branches[name] = head; }
      else if (line.startsWith('revision ')) {
        const [id, parentJson, createdAt, summary] = readTuple(line, 'revision', 4);
        let parentIds: string[];
        try { parentIds = JSON.parse(parentJson); } catch { throw new Error(`Flow text line ${i + 1}: parent ids must be a JSON array.`); }
        const screens: Record<string, FlowScreen> = {};
        const routes: FlowRevision['routes'] = [];
        i++;
        while (i < lines.length && lines[i] !== 'end-revision') {
          if (lines[i].startsWith('screen ')) {
            const [screenId, title] = readTuple(lines[i], 'screen', 2);
            i++;
            if (lines[i] !== 'intent') throw new Error(`Flow text line ${i + 1}: expected intent block.`);
            i++;
            const body: string[] = [];
            while (i < lines.length && lines[i] !== 'end-intent') { body.push(unescapeIntentLine(lines[i])); i++; }
            if (i >= lines.length) throw new Error(`Flow text: unterminated screen '${screenId}'.`);
            screens[screenId] = title ? { id: screenId, title, intent: body.join('\n') } : { id: screenId, intent: body.join('\n') };
          } else if (lines[i].startsWith('route ')) {
            const [from, event, to] = readTuple(lines[i], 'route', 3);
            routes.push({ from, event, to });
          } else throw new Error(`Flow text line ${i + 1}: unexpected revision content.`);
          i++;
        }
        if (lines[i] !== 'end-revision') throw new Error(`Flow text: unterminated revision '${id}'.`);
        revisions.push({ id, parentIds, createdAt, summary, screens, routes });
      } else if (line.trim()) throw new Error(`Flow text line ${i + 1}: unexpected declaration.`);
      i++;
    }
    if (!lines.includes('end-flow')) throw new Error('Flow text is missing end-flow.');
    const endIndex = lines.indexOf('end-flow');
    if (lines.slice(endIndex + 1).some((line) => line.trim())) throw new Error('Flow text has content after end-flow.');
    const document: FlowDocument = { format: FLOW_FORMAT, version: FLOW_VERSION, id: flowId, defaultBranch, branches, revisions };
    this.assertValid(document);
    return document;
  }

  private static assertValid(value: unknown): asserts value is FlowDocument {
    const result = validateFlowDocument(value);
    if (!result.valid) throw new Error(`Invalid flow document: ${result.issues.map((issue) => issue.message).join(' ')}`);
  }
}
