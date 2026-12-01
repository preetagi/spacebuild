// Read-only, scoped grammar discovery and validation. Never returns business records.
import {
  COMPONENT_GRAMMAR, COMPONENT_ARGUMENT_ENUMS, STRUCTURAL_GRAMMAR,
  GRAMMAR_LIMITS, AgentOutputValidator, LayoutParser
} from 'zero-dom-virtual-layout';
import { contractError, digest, OPERATION_PINS } from './contracts.js';

export const WORKSPACE_SURFACE_LIMITS = Object.freeze({ maxBytes: 8192, maxTokens: 512, maxNesting: 16, maxFieldChars: 2048 });
export const WORKSPACE_SURFACE_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false, required: ['title', 'intent'],
  properties: { title: { type: 'string', minLength: 1, maxLength: 80 }, intent: { type: 'string', minLength: 1, maxLength: WORKSPACE_SURFACE_LIMITS.maxBytes } }
});
const topics = ['index', 'components', 'bindings', 'actions', 'examples', 'full'];
const operationIds = new Set(Object.values(OPERATION_PINS).map(pin => pin.id));
const collections = {
  commitments: { type: 'array<object>', coverage: 'authorized current resource page', fields: { id: 'string', title: 'string', due: 'string', status: 'string' } },
  meetings: { type: 'array<object>', coverage: 'authorized observed calendar window; check source status', fields: { id: 'string', title: 'string', when: 'string' } }
};
const scalars = {
  openCount: { type: 'number', meaning: 'open commitments on the loaded resource page' },
  completedCount: { type: 'number', meaning: 'completed commitments on the loaded resource page' },
  calendarSummary: { type: 'string', meaning: 'source availability, freshness and coverage message' },
  selectedTitle: { type: 'string', meaning: 'currently selected commitment title, if any' },
  selectedState: { type: 'string', meaning: 'currently selected commitment status/version, if any' }
};
const clone = value => structuredClone(value);
function policyFor({ availableOperations = [], calendarAllowed = false, canWrite = false } = {}) {
  const offered = Array.isArray(availableOperations) ? availableOperations : [];
  const known = [...new Set(offered.map(item => typeof item === 'string' ? item : item?.id).filter(id => operationIds.has(id)))].sort();
  const effective = known.filter(id => canWrite || ![OPERATION_PINS.create.id, OPERATION_PINS.complete.id, OPERATION_PINS.reschedule.id].includes(id)).filter(id => calendarAllowed || id !== OPERATION_PINS.calendarList.id);
  return { operations: effective, can_write: !!canWrite, calendar_allowed: !!calendarAllowed && effective.includes(OPERATION_PINS.calendarList.id) };
}
function actionCatalog(policy) {
  const actions = [
    { name: 'nav.today', effect: 'local-navigation', meaning: 'Open Today; no model or business mutation.' },
    { name: 'nav.review', effect: 'local-navigation', meaning: 'Open Weekly Review; no model or business mutation.' }
  ];
  if (policy.operations.includes(OPERATION_PINS.get.id)) actions.push({ name: 'nav.detail', effect: 'local-navigation', meaning: 'Open the selected authorized commitment. Selection is required.' });
  if (policy.operations.includes(OPERATION_PINS.create.id)) actions.push({ name: 'nav.capture', effect: 'local-navigation', meaning: 'Open a capture form; does not itself create a resource.' });
  for (const key of ['create', 'complete', 'reschedule']) if (policy.operations.includes(OPERATION_PINS[key].id)) actions.push({ name: `commitment.${key}`, operation: clone(OPERATION_PINS[key]), effect: 'host-local-write', meaning: key === 'create' ? 'Explicitly save title/notes/due/timezone through the host.' : `${key === 'complete' ? 'Complete' : 'Reschedule'} the selected commitment through the host; selection and current-version checks apply.` });
  return actions;
}
function bindingCatalog(policy) {
  const canCreate = policy.operations.includes(OPERATION_PINS.create.id);
  const canReschedule = policy.operations.includes(OPERATION_PINS.reschedule.id);
  const formFields = { ...(policy.operations.includes(OPERATION_PINS.list.id) || policy.calendar_allowed ? { _query: { type: 'string', behavior: 'Transient local search over the explicitly bound collection.' } } : {}),
    ...(canCreate ? { title: { type: 'string', behavior: 'Capture title.' }, notes: { type: 'string', behavior: 'Capture notes.' } } : {}),
    ...(canCreate || canReschedule ? { due: { type: 'string', behavior: 'YYYY-MM-DD or blank; host validates dates.' }, timezone: { type: 'string', behavior: 'IANA timezone; host validates it.' } } : {}) };
  const collectionBindings = {};
  if (policy.operations.includes(OPERATION_PINS.list.id)) collectionBindings.commitments = clone(collections.commitments);
  if (policy.calendar_allowed) collectionBindings.meetings = clone(collections.meetings);
  return {
    prefix: 'viewModel.', collections: collectionBindings, scalars: clone(scalars), form_fields: formFields,
    derived: Object.fromEntries(Object.entries(collectionBindings).map(([name]) => [`${name}.length`, { type: 'number', meaning: 'loaded collection length, not a global total' }])),
    chart_bindings: Object.entries(collectionBindings).flatMap(([name, collection]) => Object.keys(collection.fields).map(field => ({ path: `viewModel.${name}.${field}`, type: 'array<string>', behavior: 'SDK category-frequency chart over the loaded scalar values.' }))),
    rules: ['Collection bindings expose only the declared item fields.', 'Text and metric interpolations require scalar paths, including collection.length.', 'Tables and searches use declared item field names.', 'No record values, raw resource envelopes, source credentials or private notes are part of this catalog.', 'Search is transient and must bind an offered collection explicitly.']
  };
}
function componentCatalog(bindings) {
  const components = COMPONENT_GRAMMAR.map(spec => {
    let unavailableReason;
    if (spec.name === 'custom') unavailableReason = 'No specialist extension registry is enabled in this workspace profile.';
    if (spec.name === 'resource') unavailableReason = 'No media/resource source IDs are registered in this workspace profile.';
    if (['toggle', 'checkbox'].includes(spec.name)) unavailableReason = 'No boolean form fields are registered in this workspace profile.';
    if (spec.name === 'range' && !Object.values(bindings.form_fields).some(field => field.type === 'number')) unavailableReason = 'No numeric form fields are registered in this workspace profile.';
    if (['input', 'select', 'textarea', 'tabs'].includes(spec.name) && !Object.keys(bindings.form_fields).length) unavailableReason = 'No compatible form fields are offered.';
    if (['table', 'list', 'search', 'chart'].includes(spec.name) && !Object.keys(bindings.collections).length) unavailableReason = 'No collection data binding is offered.';
    return { name: spec.name, kit: spec.kit, syntax: `${spec.prefix}${spec.fields.map((field, index) => `${index ? ';' : ''}<${field}>`).join('')}`,
      min_args: spec.minArgs, max_args: spec.maxArgs, fields: [...spec.fields], argument_enums: clone(COMPONENT_ARGUMENT_ENUMS[spec.name] || {}), available: !unavailableReason,
      ...(unavailableReason ? { unavailable_reason: unavailableReason } : {}),
      ...(spec.name === 'progress' ? { binding_note: 'V2 current/max arguments are finite numeric literals; template bindings are not supported here.' } : {}),
      ...(spec.name === 'chart' ? { binding_note: 'Use an offered collection.field scalar projection. Category frequencies have no rendered category labels yet: include a companion table containing that field or a list of that same projection. Scalar counts and object collections are not chart series.' } : {}),
      ...(spec.name === 'input' ? { binding_note: 'All offered host fields are strings; number input is unavailable for these fields even though it exists in the SDK grammar. Use text for date/timezone/capture/search strings.' } : {}),
      ...(spec.name === 'range' ? { binding_note: 'Requires a host-offered numeric form field; the current commitment workspace offers string fields only.' } : {}),
      ...(spec.name === 'tabs' ? { binding_note: 'Items emit their selected string into an offered form field; tabs do not add flow routes. Use named actions for screen navigation.' } : {}),
      ...(spec.name === 'search' ? { binding_note: 'This host requires _query and an explicit offered collection; filter fields must be declared collection fields.' } : {}) };
  });
  return [...STRUCTURAL_GRAMMAR.filter(spec => spec.name !== 'end').map(spec => ({ name: spec.name, kit: 'core', syntax: spec.name === 'divider' ? spec.prefix : `${spec.prefix} ... ]`, fields: [], min_args: 0, max_args: 0, argument_enums: {}, available: true })), ...components];
}
function examplesFor(bindings, actions) {
  const enabled = new Set(actions.map(action => action.name));
  const result = [{ title: 'Focused task with context', intent: "primary-[ heading-'Main task';1 box-'Complete the core task here.' ] supporting-[ box-'Context needed to complete the task.' ] secondary-[ box-'Optional history or actions.' ]" }];
  if (bindings.collections.commitments) {
    result.push({ title: 'Commitment review', intent: `primary-[ heading-'Commitments';1 row-[ metric-'Open on page';'{{viewModel.openCount}}' metric-'Completed on page';'{{viewModel.completedCount}}' ] ${enabled.has('nav.capture') ? "button-'Add commitment';nav.capture;primary" : ''} ] supporting-[ table-'Commitments';viewModel.commitments;'title,due,status' ]` });
    result.push({ title: 'Status chart', intent: "card-[ heading-'Loaded commitment status';1 chart-'bar';'Status frequency';viewModel.commitments.status table-'Inspect status categories';viewModel.commitments;'title,status' ]" });
    result.push({ title: 'Search commitments', intent: "card-[ search-'Find commitments';_query;viewModel.commitments;'title,status' table-'Matching commitments';viewModel.commitments;'title,due,status' ]" });
  }
  if (bindings.collections.meetings) result.push({ title: 'Meetings', intent: "card-[ heading-'Calendar context';1 box-'{{viewModel.calendarSummary}}' table-'Meetings';viewModel.meetings;'title,when' ]" });
  return result;
}
function fullCatalog(options) {
  const policy = policyFor(options), bindings = bindingCatalog(policy), actions = actionCatalog(policy);
  const body = {
    format: 'flow-grammar-catalog', grammar_version: 2, catalog_version: 1,
    enabled_kits: ['core', 'general', 'business'], extensions: [], policy,
    limits: { sdk: clone(GRAMMAR_LIMITS), workspace_surface: clone(WORKSPACE_SURFACE_LIMITS) },
    structure: clone(STRUCTURAL_GRAMMAR), components: componentCatalog(bindings), bindings, actions,
    semantic_section_contract: { applies_when_used: true, primary_section_count: 1, roles: ['primary', 'supporting', 'secondary'] },
    surface_schema: clone(WORKSPACE_SURFACE_SCHEMA),
    composition_proposal: { view: 'custom', focus: 'open | completed | all', sections: 'nonempty, unique subset of metrics | commitments | calendar; calendar requires its offered operation', title: null, due_date: null, explanation: 'Plain-language explanation, at most 600 characters.', surface: '{title,intent} matching surface_schema', grammar_digest: 'Use this catalog digest. The host validates before rendering.' },
    escaping: { strings: 'Quote string arguments with single or double quotes; positional arguments use semicolons.', escapes: ['\\\\ for a literal backslash', "\\' for a single quote in a single-quoted string", '\\" for a double quote in a double-quoted string', '\\; for a literal semicolon', '\\[ and \\] for literal brackets'], containers: 'Balance card-[, primary-[, supporting-[, secondary-[, row-[, col-[ with ].', interpolation: '{{viewModel.scalarPath}} in supported text/metric fields.', forbidden: ['HTML/CSS/JavaScript/SQL execution', 'Markdown fences in intent', 'CSS dimensions or style attributes', 'Unknown actions, fields, bindings, assets or extensions'] },
    examples: examplesFor(bindings, actions)
  };
  return { ...body, digest: digest(body) };
}

/** Full SDK syntax with effective host policy; the digest is independent of requested topic/subset. */
export function describeGrammar(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw contractError('Grammar options must be an object.');
  const { topic = 'index', components } = options;
  if (!topics.includes(topic)) throw contractError('Unknown grammar topic.');
  if (components !== undefined && (!Array.isArray(components) || components.length > 24 || components.some(name => typeof name !== 'string'))) throw contractError('Grammar components must be a bounded list of component names.');
  const catalog = fullCatalog(options);
  if (components?.some(name => !catalog.components.some(component => component.name === name))) throw contractError('Grammar request includes an unknown component.');
  const envelope = { format: catalog.format, grammar_version: catalog.grammar_version, catalog_version: catalog.catalog_version, digest: catalog.digest, topic };
  if (topic === 'index') return { ...envelope, topics: [...topics], component_names: catalog.components.map(component => component.name), usable_components: catalog.components.filter(component => component.available).map(component => component.name), enabled_kits: catalog.enabled_kits, limits: catalog.limits, discovery: 'Read components, bindings and actions for the current scope; validate a proposed surface before applying it. Grammar discovery never grants capabilities.' };
  if (topic === 'components') return { ...envelope, structure: catalog.structure, components: components ? catalog.components.filter(component => components.includes(component.name)) : catalog.components, escaping: catalog.escaping, limits: catalog.limits };
  if (topic === 'bindings') return { ...envelope, bindings: catalog.bindings };
  if (topic === 'actions') return { ...envelope, actions: catalog.actions, policy: catalog.policy };
  if (topic === 'examples') return { ...envelope, examples: catalog.examples, surface_schema: catalog.surface_schema };
  return { ...catalog, topic, components: components ? catalog.components.filter(component => components.includes(component.name)) : catalog.components };
}

/** Prompt/skill guide generated from exactly the same catalog as discovery and validation. */
export function grammarGuide(options = {}) {
  const catalog = describeGrammar({ ...options, topic: 'full' });
  return [
    `FLOW WORKSPACE GRAMMAR V${catalog.grammar_version}; digest ${catalog.digest}`,
    'Return a surface object {title,intent}; it composes the existing authorized view model and named actions. A surface does not grant permissions, fetch data or execute writes.',
    'For a workspace assistant composition plan use view=custom, focus=open|completed|all, a nonempty unique sections array (metrics|commitments|calendar), title=null, due_date=null, explanation (at most 600 characters), surface={title,intent}, and grammar_digest from this guide. Calendar sections require an offered calendar binding.',
    'Structure: '+catalog.structure.map(item => item.name === 'end' ? ']' : item.name === 'divider' ? 'divider' : `${item.prefix} ... ]`).join(' | '),
    'Usable components:',
    ...catalog.components.filter(component => component.available && component.fields.length).map(component => `- ${component.syntax}${Object.keys(component.argument_enums).length ? ' ['+Object.entries(component.argument_enums).map(([field, values]) => `${component.fields[Number(field)]}=${values.join('|')}`).join('; ')+']' : ''}${component.binding_note ? ' '+component.binding_note : ''}`),
    'Unavailable in this scope: '+catalog.components.filter(component => !component.available).map(component => `${component.name} (${component.unavailable_reason})`).join('; '),
    'Collections: '+Object.entries(catalog.bindings.collections).map(([name, collection]) => `viewModel.${name} fields ${Object.entries(collection.fields).map(([field,type])=>`${field}:${type}`).join(',')}`).join('; '),
    'Scalars: '+Object.entries(catalog.bindings.scalars).map(([name,spec])=>`viewModel.${name}:${spec.type}`).concat(Object.keys(catalog.bindings.derived).map(name=>`viewModel.${name}:number`)).join(', '),
    'Form fields: '+Object.entries(catalog.bindings.form_fields).map(([name,spec])=>`${name}:${spec.type}`).join(', '),
    'Chart series: '+catalog.bindings.chart_bindings.map(binding=>binding.path).join(', '),
    'Allowed actions: '+catalog.actions.map(action=>action.name).join(', '),
    'Bindings refer to the current loaded page/window; never invent global totals. Text interpolation must be scalar. Search uses _query with an explicit offered collection. Checkbox/toggle need boolean fields, which this profile does not offer. Resource/custom need registered sources/extensions, which this profile does not offer.',
    catalog.escaping.strings,...catalog.escaping.escapes,catalog.escaping.containers,
    'A field ending ? is optional. Comma-separated options/items/columns/filter-fields occupy a single quoted argument. Field names, action names and binding paths are identifiers; use only those offered above.',
    'Intent contains no Markdown fences, HTML/CSS/JS/SQL, dimensions or invented field/action names.',
    'Limits: '+JSON.stringify(catalog.limits.workspace_surface),
    'Example surface: '+JSON.stringify(catalog.examples.find(example=>example.title==='Commitment review')||catalog.examples[0])
  ].join('\n');
}
export const describeGrammarMarkdown = grammarGuide;
export const grammarMarkdown = catalog => {
  if (!catalog || catalog.topic !== 'full') throw contractError('Markdown rendering requires a full grammar catalog.');
  return ['# Flow workspace grammar',`Grammar V${catalog.grammar_version}; digest \`${catalog.digest}\`.`,...catalog.components.map(component=>`- \`${component.syntax}\` (${component.kit}; ${component.available?'available':component.unavailable_reason})${Object.entries(component.argument_enums).map(([field,values])=>` ${component.fields[Number(field)]}: ${values.join(' | ')}`).join(';')}`),'\n## Bindings\n',JSON.stringify(catalog.bindings,null,2),'\n## Actions\n',catalog.actions.map(action=>`- \`${action.name}\`: ${action.meaning}`).join('\n'),'\n## Composition proposal\n',JSON.stringify(catalog.composition_proposal,null,2),'\n## Escaping\n',catalog.escaping.strings,...catalog.escaping.escapes].join('\n');
};

/** Structural and scope checks are total; no partial AST is accepted. */
export function validateWorkspaceSurface(surface, options = {}) {
  options = options && typeof options === 'object' && !Array.isArray(options) ? options : {};
  const catalog = fullCatalog(options);
  const result = { valid: false, issues: [], grammar_version: 2, grammar_digest: catalog.digest };
  const issue = (code,path,message) => { if (result.issues.length < 32) result.issues.push({code,path,message}); };
  try {
    if (!surface || typeof surface !== 'object' || Array.isArray(surface) || ![Object.prototype,null].includes(Object.getPrototypeOf(surface)) || Object.keys(surface).some(key=>!['title','intent'].includes(key)) || typeof surface.title!=='string' || !surface.title.trim() || surface.title.length>80 || typeof surface.intent!=='string') { issue('INVALID_SURFACE','/surface','A surface needs only a nonempty title (at most 80 characters) and bounded intent string.'); return result; }
    const requestedDigest = options.grammar_digest ?? options.grammarDigest;
    if (requestedDigest !== undefined && requestedDigest !== catalog.digest) { issue('STALE_GRAMMAR','/grammar_digest','Refresh grammar discovery for the current scope before proposing a surface.'); return result; }
    const enabled = new Set(catalog.actions.map(action=>action.name));
    const checked = AgentOutputValidator.validate(surface.intent,{...WORKSPACE_SURFACE_LIMITS,actions:{isEnabled:name=>enabled.has(name)},requireRegisteredActions:true,requireRegisteredExtensions:true,components:{isAllowed:()=>false}});
    if (!checked.valid) { for (const error of checked.errors) issue('INVALID_INTENT','/surface/intent',error); return result; }
    const ast = new LayoutParser().parse(surface.intent).nodes;
    const offered = new Map(catalog.components.map(component=>[component.name,component]));
    const collectionEntries = catalog.bindings.collections;
    const formFields = catalog.bindings.form_fields;
    const scalarPaths = new Set([...Object.keys(catalog.bindings.scalars),...Object.keys(catalog.bindings.derived)]);
    const normalize = path => path.replace(/^viewModel\./,'');
    const textBindings = (text,path) => {
      if (typeof text !== 'string') return;
      const regex=/\{\{\s*([^{}]*?)\s*\}\}/g;let match;
      while((match=regex.exec(text))) if(!scalarPaths.has(normalize(match[1].trim()))) issue('UNKNOWN_BINDING',path,`Text binding '${match[1].trim()}' is not an offered scalar.`);
      const remainder=text.replace(regex,'');
      if(remainder.includes('{{')||remainder.includes('}}'))issue('INVALID_BINDING',path,'Text contains an unbalanced or malformed interpolation.');
    };
    const getCollection = (key,path,allowProjection=false) => {
      const parts=normalize(key||'').split('.'), collection=Object.hasOwn(collectionEntries,parts[0]) ? collectionEntries[parts[0]] : null;
      if(!collection || parts.length>(allowProjection?2:1)){issue('UNKNOWN_BINDING',path,`Collection binding '${key}' is not offered in this scope.`);return null;}
      if(allowProjection && parts.length===2 && !Object.hasOwn(collection.fields,parts[1])){issue('UNKNOWN_FIELD',path,`Field '${parts[1]}' is not declared by '${parts[0]}'.`);return null;}
      return {name:parts[0],definition:collection,field:parts[1]};
    };
    // SDK charts currently retain frequency values but not category labels. Require an
    // inspectable companion rather than implying that unlabeled bars identify categories.
    const inspectableCategories = new Set();
    const collectCompanions = nodes => {
      for (const node of nodes) {
        if (['card','row','col'].includes(node.type)) { collectCompanions(node.children); continue; }
        if (!['table','list'].includes(node.type)) continue;
        const parts=normalize(node.dataKey||'').split('.');
        const collection=Object.hasOwn(collectionEntries,parts[0]) ? collectionEntries[parts[0]] : null;
        if (!collection) continue;
        if (node.type==='table'&&parts.length===1) for (const field of node.columns) if (Object.hasOwn(collection.fields,field)) inspectableCategories.add(`${parts[0]}.${field}`);
        if (node.type==='list'&&parts.length===2&&Object.hasOwn(collection.fields,parts[1])) inspectableCategories.add(parts.join('.'));
      }
    };
    collectCompanions(ast);
    const walk = (nodes,path='/surface/intent') => {
      nodes.forEach((node,index)=>{
        const current=`${path}/${index}`;
        if(['card','row','col'].includes(node.type)){walk(node.children,`${current}/children`);return;}
        const name=node.type==='extension'?'custom':node.type;
        if(!offered.get(name)?.available){issue('COMPONENT_UNAVAILABLE',current,`Component '${name}' is unavailable in the current workspace profile.`);return;}
        for(const key of ['content','label','placeholder','title','value','delta'])textBindings(node[key],`${current}/${key}`);
        if(['list','table','search'].includes(node.type)){
          if(node.type==='search'&&!node.dataKey){issue('UNKNOWN_BINDING',current,'Search requires an explicit offered collection.');}
          else {
            const binding=getCollection(node.dataKey,`${current}/binding`,node.type==='list');
            if(binding){for(const field of node.type==='table'?node.columns:node.type==='search'?(node.filterFields||[]):[])if(!Object.hasOwn(binding.definition.fields,field))issue('UNKNOWN_FIELD',`${current}/fields`,`Field '${field}' is not declared by '${binding.name}'.`);}
          }
        }
        if(node.type==='chart'){
          const binding=getCollection(node.dataKey,`${current}/binding`,true);
          if(binding&&!binding.field)issue('INVALID_BINDING',`${current}/binding`,'Charts require an offered collection.field scalar projection, not object records.');
          if(binding?.field&&!inspectableCategories.has(`${binding.name}.${binding.field}`))issue('MISSING_CATEGORY_CONTEXT',current,'Category charts require a companion table containing the projected field or a list of that same projection; category labels are not rendered yet.');
        }
        if('fieldKey' in node){
          const key=node.fieldKey;
          if(!Object.hasOwn(formFields,key))issue('UNKNOWN_FIELD',`${current}/field`,`Input field '${key}' is not registered in this scope.`);
          else if(node.type==='input'&&node.inputType==='number')issue('FIELD_TYPE_MISMATCH',`${current}/field`,`Input field '${key}' is a string, not a numeric field.`);
          else if(node.type==='range'&&formFields[key]?.type!=='number')issue('FIELD_TYPE_MISMATCH',`${current}/field`,`Range field '${key}' is not a numeric field.`);
          if(node.type==='search'&&key!=='_query')issue('FIELD_TYPE_MISMATCH',`${current}/field`,'Workspace search must use the transient _query field.');
        }
        if(node.type==='progress'&&node.current>node.max)issue('INVALID_VALUE',current,'Progress current cannot exceed maximum.');
      });
    };
    walk(ast);
    result.valid=result.issues.length===0;
  } catch { issue('INVALID_SURFACE','/surface','Surface could not be validated.'); }
  return result;
}

export const grammarTools = Object.freeze([
  { name:'flow_describe_grammar',description:'Read versioned Flow V2 component syntax, typed bindings and currently permitted UI actions. Metadata only; does not grant capabilities or read business records.',inputSchema:{type:'object',additionalProperties:false,properties:{topic:{type:'string',enum:topics},components:{type:'array',maxItems:24,uniqueItems:true,items:{type:'string'}}}} },
  { name:'flow_validate_surface',description:'Validate a proposed resource-bound Flow surface against current grammar and host policy without rendering, saving or executing it.',inputSchema:{type:'object',additionalProperties:false,required:['surface'],properties:{surface:WORKSPACE_SURFACE_SCHEMA,grammar_digest:{type:'string',pattern:'^[a-f0-9]{64}$'}}} }
]);
