import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const SCHEMA_ROOT = new URL('../../../docs/architecture/contracts/', import.meta.url);
const SCHEMA_NAMES = ['common', 'commitment', 'calendar-event', 'resource', 'command', 'relationship', 'execution-run', 'applet-binding', 'calendar-result'];
const schemas = Object.fromEntries(SCHEMA_NAMES.map(name => [name, JSON.parse(readFileSync(new URL(`${name}.schema.json`, SCHEMA_ROOT), 'utf8'))]));
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true, ownProperties: true });
addFormats(ajv);
for (const schema of Object.values(schemas)) ajv.addSchema(schema);
const validators = Object.fromEntries(SCHEMA_NAMES.filter(name => name !== 'common').map(name => [name, ajv.getSchema(schemas[name].$id)]));

export function contractError(message = 'Resource contract rejected.', code = 'INVALID_ARGUMENT', status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function checkTree(value, { maxBytes = 512 * 1024, maxDepth = 16, maxNodes = 10000 } = {}) {
  const pending = [{ value, depth: 0 }];
  const ancestors = new Set();
  let nodes = 0;
  while (pending.length) {
    const current = pending.pop();
    if (current.exit) { ancestors.delete(current.value); continue; }
    if (++nodes > maxNodes || current.depth > maxDepth) throw contractError('Resource JSON exceeds its complexity limit.');
    const item = current.value;
    if (item === null || typeof item === 'string' || typeof item === 'boolean') continue;
    if (typeof item === 'number' && Number.isFinite(item)) continue;
    if (typeof item !== 'object') throw contractError('Resource JSON contains an unsupported value.');
    if (ancestors.has(item)) throw contractError('Resource JSON cannot contain cyclic objects.');
    ancestors.add(item);
    pending.push({ value: item, exit: true });
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw contractError('Resource JSON must contain ordinary records.');
    for (const key of Object.keys(item)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw contractError('Resource JSON contains an unsafe field.');
      pending.push({ value: item[key], depth: current.depth + 1 });
    }
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxBytes) throw contractError('Resource JSON exceeds its byte limit.', 'INVALID_ARGUMENT', 413);
}

/** Deterministic JSON for artifact and invocation fingerprints; no coercion. */
export function canonicalStringify(value) {
  checkTree(value);
  const encode = item => item === null || typeof item !== 'object' ? JSON.stringify(item)
    : Array.isArray(item) ? `[${item.map(encode).join(',')}]`
      : `{${Object.keys(item).sort().map(key => `${JSON.stringify(key)}:${encode(item[key])}`).join(',')}}`;
  return encode(value);
}
export const digest = value => createHash('sha256').update(typeof value === 'string' ? value : canonicalStringify(value), 'utf8').digest('hex');
const immutable = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) immutable(child); Object.freeze(value); }
  return value;
};
const pin = artifact => immutable({ id: artifact.id, version: artifact.version, sha256: digest(artifact) });

const generatedFieldName = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const generatedValidators = new Map();
function generatedEntitySchema(entity) {
  checkTree(entity,{maxBytes:64*1024,maxDepth:8,maxNodes:1000});
  if (!entity || typeof entity !== 'object' || Array.isArray(entity) || Object.keys(entity).some(key=>!['name','label','fields'].includes(key)) || !generatedFieldName.test(entity.name || '') || typeof entity.label !== 'string' || !entity.label.trim() || entity.label.length > 80 || !Array.isArray(entity.fields) || entity.fields.length < 1 || entity.fields.length > 64) throw contractError('Generated app entity contract is invalid.');
  const properties = {}, required = [], seen = new Set();
  for (const field of entity.fields) {
    if (!field || typeof field !== 'object' || Array.isArray(field) || Object.keys(field).some(key=>!['name','label','type','required','options','minimum','maximum','step'].includes(key)) || !generatedFieldName.test(field.name || '') || ['id','archived','version','createdAt','updatedAt'].includes(field.name) || seen.has(field.name) || typeof field.label !== 'string' || !field.label.trim() || field.label.length > 80 || typeof field.required !== 'boolean' || !['string','number','boolean','date'].includes(field.type)) throw contractError('Generated app field contract is invalid.');
    seen.add(field.name);
    let schema = field.type === 'string' ? { type:'string', minLength:field.required ? 1 : 0, maxLength:8192 }
      : field.type === 'number' ? { type:'number' }
        : field.type === 'boolean' ? { type:'boolean' } : { type:'string', format:'date' };
    if (field.options !== null && field.options !== undefined) {
      if (!Array.isArray(field.options) || !field.options.length || field.options.length > 64 || field.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 128) || new Set(field.options).size !== field.options.length) throw contractError('Generated app choices are invalid.');
      const choices=field.type==='number'?field.options.map(Number):field.type==='boolean'?field.options.map(option=>option==='true'?true:option==='false'?false:null):field.options;
      if(choices.some(choice=>choice===null||field.type==='number'&&!Number.isFinite(choice)))throw contractError('Generated app choices do not match their field type.');
      schema.enum = choices;
    }
    if (field.type === 'number') {
      if ((field.minimum === undefined) !== (field.maximum === undefined) || field.minimum !== undefined && (typeof field.minimum !== 'number' || !Number.isFinite(field.minimum)) || field.maximum !== undefined && (typeof field.maximum !== 'number' || !Number.isFinite(field.maximum)) || field.minimum !== undefined && field.maximum <= field.minimum || field.step !== undefined && (typeof field.step !== 'number' || !Number.isFinite(field.step) || field.step <= 0 || field.minimum === undefined) || field.options != null && field.minimum !== undefined) throw contractError('Generated app number bounds are invalid.');
      if (field.minimum !== undefined) schema.minimum = field.minimum;
      if (field.maximum !== undefined) schema.maximum = field.maximum;
    } else if (field.minimum !== undefined || field.maximum !== undefined || field.step !== undefined) throw contractError('Only numeric generated app fields can have numeric bounds.');
    properties[field.name] = field.required ? schema : { anyOf:[schema,{type:'null'},{const:''}] };
    if (field.required) required.push(field.name);
  }
  return { type:'object', additionalProperties:false, properties, required };
}

/** Compile a user-authored entity into a pinned, declarative resource type. */
export function compileGeneratedEntityContract(appId, entity) {
  if (typeof appId !== 'string' || !/^(?:session|app|flow)_[A-Za-z0-9_-]{8,64}$/.test(appId)) throw contractError('Generated app identity is invalid.');
  const normalizedEntity = {
    ...entity,
    label: entity?.label || entity?.name,
    fields: Array.isArray(entity?.fields) ? entity.fields.map(field => ({ ...field, label: field.label || field.name, required: field.required ?? false, options: field.options ?? null })) : entity?.fields
  };
  const schema = generatedEntitySchema(normalizedEntity);
  const artifact = immutable({ id:`flow.app/${digest(`${appId}:${normalizedEntity.name}`).slice(0,32)}`, version:'1.0.0', schema });
  const typePin = pin(artifact);
  return immutable({ entity:structuredClone(normalizedEntity), artifact, type_pin:typePin });
}

/** Validate stored or proposed app data against its server-compiled entity schema. */
export function validateGeneratedAppData(contract, value, { partial = false } = {}) {
  if (!contract?.artifact?.schema) throw contractError('Generated app data type is unavailable.', 'CAPABILITY_UNAVAILABLE', 409);
  checkTree(value, { maxBytes:512 * 1024, maxDepth:16, maxNodes:10000 });
  const schema = partial ? { ...contract.artifact.schema, required:[] } : contract.artifact.schema;
  const cacheKey = `${contract.type_pin.sha256}:${partial ? 'partial' : 'complete'}`;
  let validator = generatedValidators.get(cacheKey);
  if (!validator) { validator = ajv.compile(schema); if(generatedValidators.size>=512)generatedValidators.delete(generatedValidators.keys().next().value); generatedValidators.set(cacheKey, validator); }
  if (!validator(value)) {
    const issues = validator.errors.slice(0,20).map(error => ({ path:error.instancePath, keyword:error.keyword, message:error.message }));
    throw Object.assign(contractError('Generated app record does not match its declared fields.'), { issues });
  }
  for (const field of contract.entity.fields) {
    if(field.required&&typeof value[field.name]==='string'&&!value[field.name].trim())throw contractError(`Field '${field.name}' is required.`);
    if (field.type === 'number' && Object.hasOwn(value, field.name) && typeof value[field.name]==='number' && field.minimum !== undefined) {
      const step = field.step ?? 1, base = field.minimum, steps = (value[field.name] - base) / step;
      if (!Number.isFinite(steps) || Math.abs(steps - Math.round(steps)) > 1e-9 * Math.max(1, Math.abs(steps))) throw contractError(`Field '${field.name}' must follow increments of ${step} from ${base}.`);
    }
  }
  return value;
}

export const TYPES = immutable({
  commitment: { id: 'flow.core/commitment', version: '1.0.0', authority: 'flow', schema: schemas.commitment, validation_dependencies: { common: schemas.common }, transitions: ['create-open', 'open-complete', 'open-reschedule'] },
  calendar: { id: 'flow.core/calendar-event-reference', version: '1.0.0', authority: 'external', schema: schemas['calendar-event'], validation_dependencies: { common: schemas.common }, source: schemas.common.$defs.source_ref }
});
const commitmentPin = pin(TYPES.commitment), calendarPin = pin(TYPES.calendar);
export const TYPE_PINS = immutable({ commitment: commitmentPin, calendar: calendarPin, calendarEvent: calendarPin });
export const OPERATIONS = immutable(Object.fromEntries([
  ['create', 'commitment.create', 'local-write', 'collection', 'create-open'],
  ['complete', 'commitment.complete', 'local-write', 'resource', 'open-complete'],
  ['reschedule', 'commitment.reschedule', 'local-write', 'resource', 'open-reschedule'],
  ['get', 'commitment.get', 'read', 'resource', 'get-current'],
  ['list', 'commitment.list', 'read', 'collection', 'list-authorized'],
  ['calendarList', 'calendar.list', 'external-read', 'source', 'read-coverage']
].map(([name, id, effect, target, semantics]) => [name, { id: `flow.core/${id}`, version: '1.0.0', effect, target, semantics, validation_dependencies: { common: schemas.common, command: schemas.command, resource: schemas.resource, commitment: schemas.commitment, calendar_event: schemas['calendar-event'], calendar_result: schemas['calendar-result'] }, inputProfile: name === 'calendarList' ? 'calendar-window-v1' : 'commitment-v1', implementation: `host:${id}:v1` }])));
export const OPERATION_PINS = immutable(Object.fromEntries(Object.entries(OPERATIONS).map(([name, artifact]) => [name, pin(artifact)])));
export const RELATIONSHIP_PINS = immutable({ concernsMeeting: pin({ id: 'flow.core/concerns-meeting', version: '1.0.0', schema: schemas.relationship, validation_dependencies: { common: schemas.common }, from: TYPE_PINS.commitment, to: TYPE_PINS.calendar, provenance: 'user_confirmed', cardinality: 'many-to-many' }) });
const exact = (actual, expected) => actual && actual.id === expected.id && actual.version === expected.version && actual.sha256 === expected.sha256;
export function assertTypePin(value) {
  const match = Object.values(TYPE_PINS).find(candidate => exact(value, candidate));
  if (!match) throw contractError('Resource type contract is unavailable.', 'CAPABILITY_UNAVAILABLE', 409);
  return match;
}
export function assertOperationPin(value) {
  const match = Object.values(OPERATION_PINS).find(candidate => exact(value, candidate));
  if (!match) throw contractError('Operation contract is unavailable.', 'CAPABILITY_UNAVAILABLE', 409);
  return match;
}

export function assertRelationshipPin(value) {
  const match = Object.values(RELATIONSHIP_PINS).find(candidate => exact(value, candidate));
  if (!match) throw contractError('Relationship contract is unavailable.', 'CAPABILITY_UNAVAILABLE', 409);
  return match;
}

function checkTimezone(value) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(); }
  catch { throw contractError('Timezone must be an IANA timezone.'); }
}
function checkDue(due) { if (due) checkTimezone(due.time_zone); }
function checkCalendarTime(time) {
  if (time.kind === 'timed') {
    checkTimezone(time.time_zone);
    if (Date.parse(time.end_at) <= Date.parse(time.start_at)) throw contractError('Calendar end must follow its start.');
  } else if (time.end_date_exclusive <= time.start_date) throw contractError('All-day end must follow its start.');
}
export function validate(name, value) {
  if (!validators[name]) throw contractError('Unknown resource schema.');
  checkTree(value, { maxBytes: name === 'command' ? 64 * 1024 : 512 * 1024 });
  if (!validators[name](value)) {
    const issues = validators[name].errors.slice(0, 20).map(error => ({ path: error.instancePath, keyword: error.keyword, message: error.message }));
    throw Object.assign(contractError('Resource contract rejected.'), { issues });
  }
  if (name === 'commitment' || name === 'resource' && value.type.id === TYPE_PINS.commitment.id) {
    const state = name === 'resource' ? value.state : value;
    if (!state.title.trim()) throw contractError('Commitment title is required.');
    checkDue(state.due);
  }
  if (name === 'command') {
    if (Object.hasOwn(value.input, 'title') && !value.input.title.trim()) throw contractError('Commitment title is required.');
    checkDue(value.input.due);
  }
  if (name === 'calendar-event') checkCalendarTime(value.time);
  if (name === 'resource' && value.type.id === TYPE_PINS.calendar.id) checkCalendarTime(value.state.time);
  if (name === 'calendar-result') {
    if (Date.parse(value.coverage.end_at) <= Date.parse(value.coverage.start_at)) throw contractError('Calendar coverage end must follow start.');
    if (value.observed_at && value.expires_at && Date.parse(value.expires_at) <= Date.parse(value.observed_at)) throw contractError('Calendar expiry must follow observation.');
    for (const resource of value.items) {
      validate('resource', resource);
      if (resource.source.account_binding_id !== value.source_binding_id || resource.source.container_id !== value.coverage.container_id) throw contractError('Calendar item does not match requested source.');
    }
  }
  return value;
}
export const validateContract = validate;

/** Strict JSON parser that rejects duplicate keys before they can be overwritten. */
export function parseContractJson(text, { maxBytes = 512 * 1024, maxDepth = 16, maxNodes = 10000 } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > maxBytes) throw contractError('Contract JSON exceeds its byte limit.', 'INVALID_ARGUMENT', 413);
  let index = 0;
  const skip = () => { while (/\s/.test(text[index] || '') && index < text.length) index++; };
  function string() {
    const start = index++;
    while (index < text.length) {
      const char = text[index++];
      if (char === '\\') { index++; continue; }
      if (char === '"') return JSON.parse(text.slice(start, index));
    }
    throw contractError('Contract JSON string is incomplete.');
  }
  function value(depth = 0) {
    if (depth > maxDepth) throw contractError('Contract JSON exceeds nesting limit.');
    skip();
    if (text[index] === '{') {
      index++; skip(); const keys = new Set();
      if (text[index] === '}') { index++; return; }
      while (index < text.length) {
        skip(); if (text[index] !== '"') throw contractError('Contract JSON object is malformed.');
        const key = string(); if (keys.has(key)) throw contractError('Contract JSON contains duplicate keys.'); keys.add(key);
        skip(); if (text[index++] !== ':') throw contractError('Contract JSON object is malformed.');
        value(depth + 1); skip(); const separator = text[index++];
        if (separator === '}') return;
        if (separator !== ',') throw contractError('Contract JSON object is malformed.');
      }
      throw contractError('Contract JSON object is incomplete.');
    }
    if (text[index] === '[') {
      index++; skip(); if (text[index] === ']') { index++; return; }
      while (index < text.length) {
        value(depth + 1); skip(); const separator = text[index++];
        if (separator === ']') return;
        if (separator !== ',') throw contractError('Contract JSON array is malformed.');
      }
      throw contractError('Contract JSON array is incomplete.');
    }
    if (text[index] === '"') { string(); return; }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(index));
    if (!match) throw contractError('Contract JSON value is malformed.');
    index += match[0].length;
  }
  try { value(); skip(); if (index !== text.length) throw contractError('Contract JSON has trailing content.'); const result = JSON.parse(text); checkTree(result, { maxBytes, maxDepth, maxNodes }); return result; }
  catch (error) { if (error?.code) throw error; throw contractError('Contract JSON is invalid.'); }
}

export const parseStrictJson = parseContractJson;

const manifestSchema = {
  type: 'object', additionalProperties: false,
  required: ['format', 'schema', 'id', 'version', 'name', 'summary', 'view', 'bindings', 'optional_operations'],
  properties: {
    format: { const: 'flow-applet' }, schema: { const: 1 },
    id: schemas.common.$defs.pin.properties.id,
    version: schemas.common.$defs.pin.properties.version,
    name: { type: 'string', minLength: 1, maxLength: 80 }, summary: { type: 'string', minLength: 1, maxLength: 600 },
    view: { enum: ['today', 'weekly-review'] },
    bindings: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['alias', 'resource_type', 'required', 'operations'], properties: {
      alias: { const: 'commitments' }, resource_type: { $ref: `${schemas.common.$id}#/$defs/pin` }, required: { const: true },
      operations: { type: 'array', minItems: 1, maxItems: 8, uniqueItems: true, items: { $ref: `${schemas.common.$id}#/$defs/pin` } }
    } } },
    optional_operations: { type: 'array', maxItems: 4, uniqueItems: true, items: { $ref: `${schemas.common.$id}#/$defs/pin` } }
  }
};
const validateManifest = ajv.compile(manifestSchema);
export function compileAppletPackage(text, { files = {} } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 64 * 1024) throw contractError('Applet package exceeds its byte limit.', 'INVALID_ARGUMENT', 413);
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw contractError('Applet files must be a local file map.');
  // This first format is intentionally one self-contained file. Unresolved/remote files cannot be activated.
  if (Object.keys(files).length) throw contractError('Referenced applet files are not supported by this package version.');
  const blocks = [...text.matchAll(/^```flow-applet[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)];
  if (blocks.length !== 1) throw contractError('Applet package requires exactly one flow-applet JSON block.');
  const manifest = parseContractJson(blocks[0][1], { maxBytes: 64 * 1024 });
  if (!validateManifest(manifest)) throw contractError('Applet manifest contains unsupported or missing fields.');
  if (!manifest.name.trim() || !manifest.summary.trim()) throw contractError('Applet name and summary are required.');
  if (manifest.bindings.length !== 1) throw contractError('This applet version requires one explicit commitment binding.');
  for (const binding of manifest.bindings) {
    assertTypePin(binding.resource_type);
    if (!exact(binding.resource_type, TYPE_PINS.commitment)) throw contractError('Applet requires an unsupported resource type.');
    for (const operation of binding.operations) {
      assertOperationPin(operation);
      if (operation.id === OPERATION_PINS.calendarList.id) throw contractError('Calendar is an optional source, not a commitment operation.');
    }
    if (!binding.operations.some(operation => exact(operation, OPERATION_PINS.list))) throw contractError('Applet requires commitment list capability.');
  }
  for (const operation of manifest.optional_operations) {
    assertOperationPin(operation);
    if (!exact(operation, OPERATION_PINS.calendarList)) throw contractError('Unsupported optional operation.');
  }
  const artifact = { format: 'flow-compiled-applet', compiler: 'flow-applet/1', manifest: structuredClone(manifest) };
  const result = { ...artifact, pin: pin({ id: manifest.id, version: manifest.version, artifact }), source: exportManifest(manifest) };
  return immutable(result);
}
function exportManifest(manifest) { return `# ${manifest.name}\n\n${manifest.summary}\n\n\`\`\`flow-applet\n${JSON.stringify(manifest, null, 2)}\n\`\`\`\n`; }
export function exportAppletPackage(compiled) { return compileAppletPackage(exportManifest(compiled.manifest)).source; }
export const publishAppletPackage = exportAppletPackage;
export function forkAppletPackage(compiled, { id, name = compiled.manifest.name, version = '1.0.0' }) {
  return compileAppletPackage(exportManifest({ ...structuredClone(compiled.manifest), id, name, version }));
}
const today = compileAppletPackage(readFileSync(new URL('./applets/today/applet.md', import.meta.url), 'utf8'));
const review = compileAppletPackage(readFileSync(new URL('./applets/weekly-review/applet.md', import.meta.url), 'utf8'));
export const BUILTIN_APPLETS = immutable({ today, review, weeklyReview: review });
export const APPLET_PINS = immutable({ today: today.pin, review: review.pin, weeklyReview: review.pin, 'weekly-review': review.pin });
export const builtInApplets = () => BUILTIN_APPLETS;

/** Normalize only observed provider data; no inference or effect execution. */
export function normalizeCalendarResult({ events = [], scope, collection_id, source_binding_id, account_binding_id = source_binding_id, container_id = 'primary', start_at, end_at, observed_at = new Date().toISOString(), expires_at, availability = 'available', completeness = 'complete', truncated = false, now = new Date() }) {
  const coverage = { container_id, start_at, end_at };
  const denied = availability === 'denied';
  const observed = availability === 'available' ? new Date(observed_at).toISOString() : null;
  const expiry = observed ? expires_at || new Date(Date.parse(observed) + 60_000).toISOString() : null;
  let partial = truncated || completeness !== 'complete', items = [];
  if (!Array.isArray(events)) { events = []; partial = true; }
  if (!denied && availability === 'available') {
    for (const event of events.slice(0, 500)) {
      try {
        if (!event || typeof event.id !== 'string' || !event.id || event.summary !== undefined && typeof event.summary !== 'string' || event.calendarId && event.calendarId !== container_id || event.account_binding_id && event.account_binding_id !== account_binding_id) throw contractError('Invalid source item.');
        const occurrence = event.originalStartTime?.dateTime || event.originalStartTime?.date || event.occurrence_key || null;
        const source = { provider: 'google.calendar', account_binding_id, container_id, external_id: event.id, occurrence_key: occurrence };
        const timed = event.start?.dateTime || typeof event.start === 'string' && event.start.includes('T');
        const time = timed ? { kind: 'timed', start_at: new Date(event.start?.dateTime || event.start).toISOString(), end_at: new Date(event.end?.dateTime || event.end).toISOString(), time_zone: event.start?.timeZone || event.time_zone || 'UTC' }
          : { kind: 'all_day', start_date: event.start?.date || event.start, end_date_exclusive: event.end?.date || event.end };
        const item = {
          ref: { tenant_id: scope.tenant_id, workspace_id: scope.workspace_id, collection_id, resource_id: `rsc_${digest(source).slice(0, 32)}` }, type: TYPE_PINS.calendar,
          record_version: 1, authority: 'external', source, observed_at: observed,
          state: { summary: String(event.summary || '(Untitled event)').slice(0, 512), status: event.status || 'confirmed', provider_version: event.etag || event.updated || null, time }
        };
        validate('resource', item); items.push(item);
      } catch { partial = true; }
    }
    if (events.length > 500) partial = true;
    const unique = new Map(items.map(item => [item.ref.resource_id, item]));
    if (unique.size !== items.length) partial = true;
    items = [...unique.values()];
  }
  const result = {
    source_binding_id, coverage, availability,
    freshness: observed ? Date.parse(expiry) > Number(now) ? 'fresh' : 'stale' : 'unknown',
    completeness: availability === 'available' ? partial ? 'partial' : 'complete' : 'unknown',
    observed_at: observed, expires_at: expiry, items: denied ? [] : items
  };
  validate('calendar-result', result);
  return result;
}
