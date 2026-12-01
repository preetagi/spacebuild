// Host-only intent selection. Returned capture plans prefill an interface; they never execute a write.
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { resolveProviderProfile, openRouterCall } from '../providers/openrouter.js';
import { describeGrammar, grammarGuide, validateWorkspaceSurface } from './grammar.js';
import { contractError, parseStrictJson, OPERATION_PINS } from './contracts.js';

export const ASSISTANT_PLAN_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['view', 'focus', 'sections', 'title', 'due_date', 'explanation'],
  properties: {
    view: { type: 'string', enum: ['today', 'weekly-review', 'capture', 'custom'] },
    focus: { type: 'string', enum: ['open', 'completed', 'all'] },
    sections: { type: 'array', minItems: 1, maxItems: 3, uniqueItems: true, items: { type: 'string', enum: ['metrics', 'commitments', 'calendar'] } },
    title: { type: ['string', 'null'], minLength: 1, maxLength: 512 },
    due_date: { type: ['string', 'null'], format: 'date' },
    explanation: { type: 'string', minLength: 1, maxLength: 600 },
    surface: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['title','intent'], properties: { title: { type: 'string', minLength: 1, maxLength: 80 }, intent: { type: 'string', minLength: 1, maxLength: 8192 } } }] },
    grammar_digest: { anyOf: [{type:'null'},{type:'string',pattern:'^[a-f0-9]{64}$'}] }
  }
};
const ajv = new Ajv2020({ strict: false, allErrors: true }); addFormats(ajv);
const validPlan = ajv.compile(ASSISTANT_PLAN_SCHEMA);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const operationIds = operations => [...new Set((operations === undefined ? Object.values(OPERATION_PINS) : Array.isArray(operations) ? operations : []).map(value => typeof value === 'string' ? value : value?.id).filter(value => Object.values(OPERATION_PINS).some(pin => pin.id === value)))].sort();
function datesAt(now, timeZone) {
  const date = new Date(now);
  if (!Number.isFinite(date.getTime())) throw contractError('Assistant evaluation time is invalid.');
  let parts;
  try { parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).map(part => [part.type, part.value])); }
  catch { throw contractError('Timezone must be an IANA timezone.'); }
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  return { today, tomorrow: new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10) };
}
function mockPlan(prompt, dates, offered) {
  const focus = /\b(?:show|list|view)\s+(?:my\s+)?completed\b|\bcompleted commitments?\b/i.test(prompt) ? 'completed'
    : /\ball\s+(?:my\s+)?(?:tasks|commitments)\b|\beverything\b/i.test(prompt) ? 'all' : 'open';
  const calendar = offered.includes(OPERATION_PINS.calendarList.id) && /calendar|meeting|tomorrow|prepare/i.test(prompt);
  const sections = ['metrics', 'commitments', ...(calendar ? ['calendar'] : [])];
  const capture = /^(?:remember(?:\s+me)?(?:\s+to)?|add(?:\s+(?:a\s+)?(?:commitment|task))?(?:\s+to)?|capture)\s+(.+)$/i.exec(prompt);
  if (capture && offered.includes(OPERATION_PINS.create.id)) {
    let title = capture[1].trim(), due_date = null;
    const due = /(?:\s+(?:by|on|for))?\s+(tomorrow|today|\d{4}-\d{2}-\d{2})\b/i.exec(title);
    if (due) {
      due_date = dates[due[1].toLowerCase()] || due[1];
      if (!validDate(due_date)) throw contractError('The requested due date is invalid.');
      title = (title.slice(0, due.index) + title.slice(due.index + due[0].length)).trim();
    }
    if (title && title.length <= 512) return { view: 'capture', focus, sections: ['commitments'], title, due_date, explanation: 'Review the commitment and save it explicitly. This deterministic connector recognizes simple capture and date phrases.' };
  }
  if (capture) return { view: 'today', focus, sections: ['commitments'], title: null, due_date: null, explanation: 'A compatible commitment-create capability or a clear title is required. No record was created.' };
  const supported = /today|tomorrow|week|review|plan|commitment|task|meeting|calendar|completed|unfinished|open/i.test(prompt);
  return { view: /week|review/i.test(prompt) ? 'weekly-review' : 'today', focus, sections, title: null, due_date: null,
    explanation: supported ? 'Showing the supported commitment workspace. Known actions run locally; calendar coverage is reported separately.'
      : 'The deterministic connector supports commitment capture, today/week views and open/completed filters. Use a compatible live connector for broader intent interpretation.' };
}
function validatePlan(plan, offered, policy, grammar, mode) {
  if (!validPlan(plan)) throw contractError('Assistant returned an invalid interface plan.');
  if (!plan.explanation.trim() || plan.title !== null && !plan.title.trim()) throw contractError('Assistant returned an empty plan field.');
  if (plan.view === 'custom') {
    if(mode==='navigate')throw contractError('Custom composition is unavailable in navigation-only mode.');
    if(plan.title!==null||plan.due_date!==null||!plan.surface)throw contractError('Custom plans require a surface and no capture-prefill values.');
    if(plan.grammar_digest!==grammar.digest)throw contractError('Grammar changed or its digest is missing. Refresh discovery.', 'GRAMMAR_STALE',409);
    const checked=validateWorkspaceSurface(plan.surface,policy);
    if(!checked.valid)throw Object.assign(contractError('Custom interface failed grammar validation.'),{issues:checked.issues});
  } else if(plan.surface!=null||plan.grammar_digest!=null)throw contractError('Only custom plans may carry a surface and grammar digest.');
  if(mode==='compose'&&plan.view!=='custom')throw contractError('Composition mode requires a custom surface.');
  if (plan.view === 'capture') {
    if (!plan.title) throw contractError('A capture plan requires a commitment title.');
    if (!offered.includes(OPERATION_PINS.create.id)) throw contractError('Assistant proposed an unavailable capture operation.', 'CAPABILITY_UNAVAILABLE', 409);
  } else if (plan.title !== null || plan.due_date !== null) throw contractError('Only a capture plan may contain new commitment fields.');
  if (plan.sections.includes('calendar') && !offered.includes(OPERATION_PINS.calendarList.id)) throw contractError('Assistant proposed an unavailable calendar operation.', 'CAPABILITY_UNAVAILABLE', 409);
  if(plan.surface===null)delete plan.surface;if(plan.grammar_digest===null)delete plan.grammar_digest;
  return plan;
}

export function grammarProfile(prompt,mode='auto'){
  if(!['auto','compose','navigate'].includes(mode))throw contractError('Unknown grammar mode.');
  if(mode!=='auto')return mode;
  return /^(?:remember|add|capture)\b|^(?:show|open|list|view)?\s*(?:my\s+)?(?:today|weekly review|completed commitments|open commitments|commitments)\s*[.!?]?$/i.test(prompt.trim())?'navigate':'compose';
}

export async function planAssistant({ prompt, connector = 'mock', apiKey, model, signal, fetchImpl = globalThis.fetch, timeZone = 'UTC', now = new Date(), availableOperations, mode='auto', contextSummary, deadlineMs = 15000 }) {
  const start = performance.now();
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 || Buffer.byteLength(prompt, 'utf8') > 16000) throw contractError('Enter an assistant request of at most 4,000 characters.');
  if (signal?.aborted) throw contractError('Assistant request cancelled.', 'CANCELLED', 499);
  const dates = datesAt(now, timeZone), offered = operationIds(availableOperations);
  if(contextSummary!==undefined&&(!contextSummary||typeof contextSummary!=='object'||Array.isArray(contextSummary)||Object.keys(contextSummary).some(key=>!['loadedCount','openCount','completeness','calendarAvailability','calendarCompleteness'].includes(key))||JSON.stringify(contextSummary).length>512))throw contractError('Invalid host context summary.');
  const profileName=grammarProfile(prompt,mode),policy={availableOperations:offered,calendarAllowed:offered.includes(OPERATION_PINS.calendarList.id),canWrite:[OPERATION_PINS.create,OPERATION_PINS.complete,OPERATION_PINS.reschedule].some(pin=>offered.includes(pin.id))};
  const grammar=describeGrammar({topic:profileName==='compose'?'full':'index',...policy});
  if (connector === 'mock') {
    let mock=mockPlan(prompt.trim(),dates,offered);
    if (mode === 'compose') {
      const surface = grammar.examples.find(example => example.title === 'Commitment review') || grammar.examples.find(example => example.title === 'Meetings') || grammar.examples[0];
      mock = { view: 'custom', focus: 'open', sections: offered.includes(OPERATION_PINS.list.id) ? ['metrics', 'commitments'] : offered.includes(OPERATION_PINS.calendarList.id) ? ['calendar'] : ['metrics'], title: null, due_date: null, surface, grammar_digest: grammar.digest, explanation: 'Deterministic composition fixture over registered data; use a live agent for arbitrary design intent.' };
    }
    const plan = validatePlan(mock, offered, policy, grammar, mode);
    return { plan, timings: { connector: 'mock', grammarProfile:profileName, grammarDigest:grammar.digest, generationMs: 0, validationMs: performance.now() - start, totalMs: performance.now() - start, attempts: [] } };
  }
  if (connector !== 'openrouter') throw contractError('Unsupported assistant connector.');
  if (typeof apiKey !== 'string' || apiKey.length < 12 || apiKey.length > 512) throw contractError('Enter a valid OpenRouter key.');
  if (typeof model !== 'string' || !/^[a-zA-Z0-9_.:/-]{1,200}$/.test(model)) throw contractError('Enter a valid OpenRouter model ID.');
  const budget = Number.isFinite(deadlineMs) ? Math.max(10, Math.min(30000, Math.floor(deadlineMs))) : 15000;
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(budget)]) : AbortSignal.timeout(budget);
  const providerSchema=structuredClone(ASSISTANT_PLAN_SCHEMA);providerSchema.required=Object.keys(providerSchema.properties);
  if(mode==='compose')providerSchema.properties.view={type:'string',enum:['custom']};
  else if(profileName==='navigate')providerSchema.properties.view={type:'string',enum:['today','weekly-review','capture']};
  const grammarContext=profileName==='compose'?`
COMPOSITION CONTRACT
For a novel interface choose view custom and provide surface {title,intent}, title:null,due_date:null and grammar_digest:${grammar.digest}. Use the scoped V2 grammar below. You may compose any usable registered component over the offered bindings/actions, never invent source data or capabilities. Non-custom plans use surface:null,grammar_digest:null.
${grammarGuide(policy)}`:`
Navigation profile: choose only known today, weekly-review or capture. Use surface:null,grammar_digest:null. No full component manual is needed for known navigation.`;
  const messages = [
    { role: 'system', content: `Propose a supported Flow interface plan, never execute actions. Offered operation IDs: ${JSON.stringify(offered)}. Timezone ${timeZone}; today ${dates.today}; tomorrow ${dates.tomorrow}. Known views are today and weekly-review for reading, capture only to prefill a new local commitment that the user must explicitly save. Capture has a title and optional day-level due_date; other views must use title:null,due_date:null. Custom composition is allowed only by the grammar profile below. Show calendar only when offered. Sections are metrics, commitments, calendar. Unsupported requests need an honest explanation; do not claim data was fetched, records changed, messages sent or capabilities installed. Do not generate code, SQL, handlers, credentials or unregistered component types. Return only the constrained JSON plan.${grammarContext}` },
    { role: 'user', content: prompt.trim() }
  ];
  if(contextSummary)messages[0].content+=`\nHost-selected context coverage (not individual records): ${JSON.stringify(contextSummary)}. Counts describe only the loaded page. Preserve unavailable/partial source states.`;
  let profile, provider;
  const preflightStart = performance.now();
  try {
    profile = await resolveProviderProfile({ model, fetchImpl, signal: combined, timeoutMs: Math.min(4000, budget) });
    const preflightMs = performance.now() - preflightStart;
    const generationStart = performance.now();
    provider = await openRouterCall({ apiKey, model, messages, schema: providerSchema, schemaName: 'flow_assistant_plan', timeoutMs: Math.max(1, budget - (performance.now() - start)), signal: combined, profile, fetchImpl });
    const generationMs = performance.now() - generationStart;
    const validationStart = performance.now();
    const plan = validatePlan(parseStrictJson(provider.content, { maxBytes: 24 * 1024 }), offered, policy, grammar, profileName === 'navigate' ? 'navigate' : mode);
    return { plan, timings: { connector, grammarProfile:profileName,grammarDigest:grammar.digest,promptChars:messages.reduce((n,m)=>n+m.content.length,0),outputMode: profile.mode, preflightMs, generationMs, validationMs: performance.now() - validationStart, totalMs: performance.now() - start, attempts: [{ ...provider.diagnostics, outcome: 'accepted', durationMs: generationMs }] } };
  } catch (error) {
    if (signal?.aborted) throw contractError('Assistant request cancelled.', 'CANCELLED', 499);
    if (combined.aborted || error?.code === 'deadline' || error?.name === 'TimeoutError') throw contractError('Assistant generation exceeded its deadline.', 'DEADLINE_EXCEEDED', 504);
    if (error?.status) throw error;
    const code = error?.code === 'authentication' ? 'PROVIDER_AUTHENTICATION' : 'PROVIDER_UNAVAILABLE';
    throw Object.assign(contractError(error?.code === 'authentication' ? 'The model provider rejected the credential.' : 'The assistant provider could not complete a valid request.', code, 502), { diagnostics: { code: error?.code || 'provider', outputMode: profile?.mode } });
  }
}
