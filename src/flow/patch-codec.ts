import type { FlowPatch, FlowRoute, FlowScreen } from './types.js';
import { validateFlowPatch } from './validate.js';

const q = (value: string) => JSON.stringify(value);
const escapeIntentLine = (line: string) => line === 'end-intent' ? '\\end-intent' : line.startsWith('\\') ? `\\${line}` : line;
const unescapeIntentLine = (line: string) => line === '\\end-intent' ? 'end-intent' : line.startsWith('\\\\') ? line.slice(1) : line;
const fields = (line: string, prefix: string, lineNumber: number): string[] => {
  if (!line.startsWith(`${prefix} `)) throw new Error(`Patch line ${lineNumber}: expected ${prefix}.`);
  const result: string[] = []; let rest = line.slice(prefix.length + 1);
  while (rest.length) {
    const match = /^("(?:[^"\\]|\\.)*")(?=\s|$)/.exec(rest);
    if (!match) throw new Error(`Patch line ${lineNumber}: expected JSON-quoted fields.`);
    result.push(JSON.parse(match[1])); rest = rest.slice(match[0].length).trimStart();
  }
  return result;
};

/** Compact, lossless text interchange for agent-generated flow patches. */
export class FlowPatchCodec {
  public static toText(patch: FlowPatch): string {
    this.assertValid(patch);
    const lines = ['!agent-interface-patch 2', `summary ${q(patch.summary)}`];
    for (const id of patch.removeScreens || []) lines.push(`remove-screen ${q(id)}`);
    for (const screen of patch.upsertScreens || []) {
      lines.push(`screen ${q(screen.id)} ${q(screen.title || '')}`, 'intent');
      lines.push(...screen.intent.replace(/\r\n/g, '\n').split('\n').map(escapeIntentLine), 'end-intent');
    }
    if (patch.routes !== undefined) {
      lines.push('routes');
      for (const route of patch.routes) lines.push(`route ${q(route.from)} ${q(route.event)} ${q(route.to)}`);
    }
    lines.push('end-patch'); return lines.join('\n');
  }

  public static fromText(source: string): FlowPatch {
    if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > 4_194_304) throw new Error('Patch text must be a string no larger than 4 MiB.');
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    if (lines[0] !== '!agent-interface-patch 2') throw new Error('Patch must start with !agent-interface-patch 2.');
    let summary: string | undefined;
    const upsertScreens: FlowScreen[] = [], removeScreens: string[] = [], routes: FlowRoute[] = [];
    let routeSetProvided = false, ended = false;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line === 'end-patch') { ended = true; if (lines.slice(i + 1).some((rest) => rest.trim())) throw new Error('Patch has content after end-patch.'); break; }
      if (line.startsWith('summary ')) { if (summary !== undefined) throw new Error('Patch may contain only one summary.'); summary = fields(line, 'summary', i + 1)[0]; }
      else if (line.startsWith('remove-screen ')) { const [id] = fields(line, 'remove-screen', i + 1); if (!id) throw new Error(`Patch line ${i + 1}: screen id is required.`); removeScreens.push(id); }
      else if (line === 'routes') { if (routeSetProvided) throw new Error('Patch may contain only one routes section.'); routeSetProvided = true; }
      else if (line.startsWith('route ')) { if (!routeSetProvided) throw new Error(`Patch line ${i + 1}: add 'routes' before route declarations.`); const [from, event, to] = fields(line, 'route', i + 1); routes.push({ from, event, to }); }
      else if (line.startsWith('screen ')) {
        const [id, title] = fields(line, 'screen', i + 1); if (!id) throw new Error(`Patch line ${i + 1}: screen id is required.`);
        i++; if (lines[i] !== 'intent') throw new Error(`Patch line ${i + 1}: expected intent.`);
        const body: string[] = []; i++;
        while (i < lines.length && lines[i] !== 'end-intent') { body.push(unescapeIntentLine(lines[i])); i++; }
        if (i >= lines.length) throw new Error(`Patch screen '${id}' is unterminated.`);
        const intent = body.join('\n'); if (!intent.trim()) throw new Error(`Patch screen '${id}' cannot be empty.`);
        upsertScreens.push(title ? { id, title, intent } : { id, intent });
      } else if (line.trim()) throw new Error(`Patch line ${i + 1}: unexpected declaration.`);
    }
    if (!ended) throw new Error('Patch is missing end-patch.');
    if (summary === undefined || !summary.trim()) throw new Error('Patch summary is required.');
    const patch: FlowPatch = { summary, ...(upsertScreens.length ? { upsertScreens } : {}), ...(removeScreens.length ? { removeScreens } : {}), ...(routeSetProvided ? { routes } : {}) };
    this.assertValid(patch);
    return patch;
  }

  private static assertValid(patch: unknown): asserts patch is FlowPatch {
    const result = validateFlowPatch(patch);
    if (!result.valid) throw new Error(`Invalid flow patch: ${result.issues.map((issue) => issue.message).join(' ')}`);
  }
}
