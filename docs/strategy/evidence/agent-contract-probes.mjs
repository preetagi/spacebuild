// Local diagnostic only. All provider responses are synthetic; no network or real keys.
// Run after npm run build: node docs/strategy/evidence/agent-contract-probes.mjs
import { proposeFlow, createMockProposal, SURFACE_PROPOSAL_SCHEMA } from '../../../apps/fluid-workspace/agent.js';
import { compileSurfaceProposal } from '../../../apps/fluid-workspace/domain.js';

function probeFlow(options) {
  const original = options.fetchImpl;
  return proposeFlow({ ...options, generationFormat: 'surface', fetchImpl: (url, init) => String(url).endsWith('/endpoints') ? Promise.resolve(new Response(JSON.stringify({ data: { endpoints: [{ supported_parameters: ['response_format', 'structured_outputs'] }] } }))) : original(url, init) });
}

const seed = createMockProposal('Build a task tracker');
const revision = seed.document.revisions[0];
const fixture = {
  name: seed.name, summary: seed.summary, screens: Object.values(revision.screens), routes: revision.routes,
  entities: seed.entities.map(entity => ({ ...entity, fields: entity.fields.map(field => ({
    ...field, required: !!field.required, options: field.options ?? null
  })) })),
  actionBindings: seed.actionBindings.map(binding => ({ entity: null, idField: null, filterFields: null, successScreen: null, ...binding }))
};
const stream = frames => new Response(
  frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join(''),
  { headers: { 'content-type': 'text/event-stream' } }
);
const request = { prompt: 'Build a task tracker', apiKey: 'synthetic-test-key-not-a-credential', model: 'test/diagnostic' };
let captured;
const success = await probeFlow({ ...request, fetchImpl: async (_url, init) => {
  captured = JSON.parse(init.body);
  return stream([{
    id: 'probe-valid', model: 'test/actual', provider: 'probe',
    choices: [{ delta: { content: JSON.stringify(fixture) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 }
  }, '[DONE]']);
} });
const invalid = structuredClone(fixture);
invalid.screens[0].intent = "card-[ heading-'Broken';1";
let calls = 0;
let repair;
const lost = await probeFlow({ ...request, fetchImpl: async (_url, init) => {
  if (++calls === 1) return stream([{ choices: [{ delta: { content: JSON.stringify(invalid) }, finish_reason: 'stop' }] }, '[DONE]']);
  repair = JSON.parse(init.body).messages.at(-1).content;
  return new Response(JSON.stringify({ error: { message: 'synthetic upstream failure' } }), { status: 502 });
} });
const reasoningOnly = await probeFlow({ ...request, fetchImpl: async () => stream([{
  id: 'probe-reasoning', choices: [{ delta: { reasoning: 'synthetic reasoning omitted by adapter' }, finish_reason: 'length' }],
  usage: { prompt_tokens: 100, completion_tokens: 4000, completion_tokens_details: { reasoning_tokens: 4000 } }
}, '[DONE]']) });
const length = await probeFlow({ ...request, fetchImpl: async () => stream([
  { choices: [{ delta: { content: JSON.stringify(fixture) }, finish_reason: 'length' }] }, '[DONE]'
]) });
console.log(JSON.stringify({
  mode: 'local synthetic fetch injection; no live provider calls',
  request: {
    promptChars: success.timings.promptChars, schemaChars: success.timings.schemaChars,
    maxTokens: captured.max_tokens, providerPreferences: captured.provider ?? null, reasoningControl: captured.reasoning ?? null,
    includesDisconnectedGoogleInstructions: captured.messages.some(message => message.content.includes('For google_calendar.list/create')),
    schemaIntentConstraint: SURFACE_PROPOSAL_SCHEMA.properties.screens.items.properties.intent
  },
  fixture: { screens: fixture.screens.length, routes: fixture.routes.length, actions: fixture.actionBindings.length, outputChars: JSON.stringify(fixture).length, valid: success.valid },
  malformedGrammar: { result: compileSurfaceProposal(invalid), correctionPrompt: repair },
  invalidThenProviderFailure: { failureKind: lost.failureKind, issues: lost.issues, outcomes: lost.timings.attempts.map(attempt => attempt.outcome) },
  reasoningOnlyLength: { failureKind: reasoningOnly.failureKind, issues: reasoningOnly.issues },
  validObjectWithLengthFinish: { valid: length.valid, hasFinishReasonInMetrics: 'finishReason' in length.timings.attempts[0] },
  successfulAttemptMetadata: { keys: Object.keys(success.timings.attempts[0]), hasUsage: 'usage' in success.timings, hasResolvedModel: 'model' in success.timings }
}, null, 2));
