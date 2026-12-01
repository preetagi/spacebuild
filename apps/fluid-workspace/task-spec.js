import { REPORT_QUERY_SCHEMA, validateReportQuery, reportFields } from './report-query.js';
import { checkSchema } from './schema-check.js';
import { compileSurfaceProposal, validateEntities } from './domain.js';
import { SURFACE_PROPOSAL_SCHEMA } from './surface-schema.js';

export const TASK_SPEC_VERSION = 1;
export const RESOURCE_CONTRACTS = Object.freeze({
  local: { operations: { list: 'list', get: 'get', create: 'create', update: 'update', archive: 'archive', export: 'export' } },
  google_tasks: { entity: 'google_tasks', operations: { list: 'google_tasks.list', get: 'google_tasks.get', complete: 'google_tasks.complete' }, fields: ['title', 'notes', 'due', 'status'] },
  google_calendar: { entity: 'calendar_events', operations: { list: 'google_calendar.list', create: 'google_calendar.create' }, fields: ['summary', 'start', 'end', 'location', 'description', 'status'] }
});
const fieldSchema = SURFACE_PROPOSAL_SCHEMA.properties.entities.items.properties.fields.items;
const identifier = { type: 'string', pattern: '^[a-z][a-z0-9_]{0,47}$' };
const label = { type: 'string', minLength: 1, maxLength: 80 };
export function taskSpecSchema(capabilities = []) {
  const resources = Object.entries(RESOURCE_CONTRACTS).filter(([source, contract]) => source === 'local' || capabilities.includes(contract.operations.list)).map(([source, contract]) => ({
    type: 'object', additionalProperties: false, required: ['name', 'label', 'source', 'fields', 'operations', 'reports'],
    properties: {
      name: contract.entity ? { type: 'string', enum: [contract.entity] } : identifier,
      reports: { type: 'array', maxItems: source === 'local' ? 3 : 0, items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'query'], properties: { id: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,14}$' }, label, query: REPORT_QUERY_SCHEMA } } },
      label, source: { type: 'string', enum: [source] },
      fields: { type: 'array', minItems: source === 'local' ? 1 : 0, maxItems: source === 'local' ? 16 : 0, items: fieldSchema },
      operations: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', enum: Object.keys(contract.operations).filter(op => source === 'local' || capabilities.includes(contract.operations[op])) } }
    }
  }));
  return {
    type: 'object', additionalProperties: false, required: ['version', 'status', 'name', 'summary', 'resources', 'initialResource', 'initialView'],
    properties: { theme: SURFACE_PROPOSAL_SCHEMA.properties.theme, status: { type: 'string', enum: ['ready', 'unsupported', 'needs-input'] }, version: { type: 'integer', enum: [TASK_SPEC_VERSION] }, name: label, summary: { type: 'string', minLength: 1, maxLength: 600 }, resources: { type: 'array', minItems: 0, maxItems: 8, items: { anyOf: resources } }, initialResource: identifier, initialView: { type: 'string', enum: ['list', 'create'] } }
  };
}
export function taskSpecPrompt(capabilities = []) {
  const offered = Object.entries(RESOURCE_CONTRACTS).filter(([source, contract]) => source === 'local' || capabilities.includes(contract.operations.list)).map(([source, contract]) => ({ source, entity: contract.entity, operations: Object.entries(contract.operations).filter(([, operation]) => source === 'local' || capabilities.includes(operation)).map(([operation]) => operation) }));
  return [
    "Describe the user's task as TaskSpec version 1 using the attached schema. Submit one declarative object. The host compiles complete working screens, fields, routes and actions; do not generate screen grammar, code, SQL or revision metadata.",
    `Offered resources: ${JSON.stringify(offered)}.`,
    'For a new local resource define task-specific fields and operations. For connected resources use the fixed entity name and an empty fields array; the host supplies its schema. Always include list. Include get when update, archive or complete is requested. Choose list or create as the first useful view; include create if selecting it.',
    'For a repeatable check-in or request to monitor a changing measure over time, include the create operation, a required date field and a required typed measure field; use initialView create so the first useful action is available immediately. Add only relevant optional context fields.',
    'Use numeric minimum and maximum only when the user asks for bounded values or a rating scale; include an optional positive step when appropriate. The host renders and validates those bounds on every save. Do not invent units, labels, or limits that the user did not request.',
    'Dates use YYYY-MM-DD and date fields receive a native date input. Choices must be nonempty scalar strings appropriate to the field type; avoid commas in choices.',
    'For a dated numeric measure, include a date-grouped average report and a count when useful. Use reports: [] unless reports are requested or a useful trend can be derived from the requested dated measure. Local reports support typed comparisons, date filters ($today, $monthStart, $nextMonthStart), grouping and count/sum/avg/min/max. Supply an IANA timeZone (UTC if unspecified); month grouping requires a date field. Filters are ANDed. Count uses field null. Set offset 0 and a limit of at most 500; use explicit typed values, never SQL.',
    'Represent the user’s requested information and workflow without adding unsupported conclusions or recommendations. Only request operations the user needs. Connected-resource reports and joins are unavailable.',
    'Choose one app theme from the schema: books/libraries → linen, music/creative → studio, health/log/utility → mono; honor an explicit dark theme request. Omit theme only when no profile fits. Do not emit styling code.',
    'Do not claim data was fetched or actions executed. Use status ready for a complete specification. For an unavailable capability or missing critical information, use status unsupported or needs-input, explain in summary, set resources to [], initialResource to none and initialView to list. Never substitute local empty data for connected data.'
  ].join(' ');
}

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
export const grammarString = value => `'${String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll(';', '\\;').replaceAll('[', '\\[').replaceAll(']', '\\]')}'`;
const button = (text, action, variant = 'secondary') => `button-${grammarString(text)};${action};${variant}`;
const input = field => field.options?.length ? `select-${grammarString(field.label)};${field.name};${grammarString(field.options.join(','))}`
  : field.type === 'number' && field.minimum !== undefined && field.maximum !== undefined ? `range-${grammarString(field.label)};${field.name};${field.minimum};${field.maximum};${field.minimum};${field.step ?? 1}`
  : field.type === 'boolean' ? `checkbox-${grammarString(field.label)};${field.name};false`
    : `input-${grammarString(field.label)};${field.name};${field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}`;

// Shared by TaskSpec and progressive inherited screens; one field-to-widget policy.
export const fieldControl = input;

export function compileTaskSpec(value, { flowId, providerCapabilities = [] } = {}) {
  const issues = [];
  try {
    const schemaIssues = checkSchema(value, taskSpecSchema(providerCapabilities));
    if (schemaIssues.length) return { valid: false, issues: schemaIssues };
    if (value?.version === 1 && ['unsupported', 'needs-input'].includes(value.status) && typeof value.summary === 'string') return { valid: false, failureKind: value.status, issues: [value.summary.slice(0, 600)] };
    if (!only(value, ['status', 'version', 'name', 'summary', 'theme', 'resources', 'initialResource', 'initialView']) || value.version !== 1 || value.status !== 'ready' || !Array.isArray(value.resources) || value.resources.length < 1 || value.resources.length > 8) return { valid: false, issues: ['TaskSpec must be version 1 with 1–8 resources.'] };
    const resources = [];
    for (const [index, resource] of value.resources.entries()) {
      const path = `/resources/${index}`;
      const contract = RESOURCE_CONTRACTS[resource?.source];
      if (!only(resource, ['name', 'label', 'source', 'fields', 'operations', 'reports']) || !contract || !/^[a-z][a-z0-9_]{0,47}$/.test(resource.name) || !Array.isArray(resource.fields) || resource.fields.length > 16 || !Array.isArray(resource.operations) || resource.operations.length > 6 || !resource.operations.includes('list')) { issues.push(`${path}: invalid resource; list operation is required.`); continue; }
      if (new Set(resource.operations).size !== resource.operations.length) issues.push(`${path}/operations: duplicate operations.`);
      for (const operation of resource.operations) if (!Object.hasOwn(contract.operations, operation) || (resource.source !== 'local' && !providerCapabilities.includes(contract.operations[operation]))) issues.push(`${path}/operations: operation is not offered by the host.`);
      if (resource.operations.some(op => ['update', 'archive', 'complete'].includes(op)) && !resource.operations.includes('get')) issues.push(`${path}/operations: get is required to select a record before editing.`);
      if (contract.entity && (resource.name !== contract.entity || resource.fields.length)) issues.push(`${path}: connected resources must use the offered entity and host fields.`);
      const fields = contract.fields ? contract.fields.map(name => ({ name, label: name, type: 'string', required: resource.source === 'google_calendar' && resource.operations.includes('create') && ['summary', 'start', 'end'].includes(name) })) : resource.fields.map(field => ({ ...field, ...(field.options === null ? { options: undefined } : {}) }));
      if (!fields.length) issues.push(`${path}/fields: define at least one field.`);
      if (fields.some(field => field.options?.some(option => typeof option === 'string' && option.includes(',')))) issues.push(`${path}/fields: comma-containing choices require an advanced component.`);
      resources.push({ ...resource, contract, fields });
    }
    const entities = resources.map(({ name, label, fields }) => ({ name, label, fields }));
    issues.push(...validateEntities(entities).issues);
    for (const resource of resources) {
      if (new Set(resource.reports.map(report => report.id)).size !== resource.reports.length) issues.push('Report IDs must be unique within a resource.');
      for (const report of resource.reports) issues.push(...validateReportQuery(report.query, resource));
    }
    const initial = resources.find(resource => resource.name === value.initialResource);
    if (!initial || !['list', 'create'].includes(value.initialView) || !initial.operations.includes(value.initialView)) issues.push('/initialResource: initial resource/view must be offered.');
    if (issues.length) return { valid: false, issues };
    const screens = [], routes = [], actionBindings = [];
    const bind = (event, operation, entity) => { if (!actionBindings.some(binding => binding.event === event)) actionBindings.push({ event, operation, ...(entity ? { entity } : {}) }); };
    const navigate = (from, to, text) => { const event = `nav.${to}`; bind(event, 'none'); routes.push({ from, event, to }); return button(text, event); };
    for (const resource of resources) {
      const { name, label, fields, operations, contract } = resource;
      const listId = `${name}.list`, createId = `${name}.create`, detailId = `${name}.detail`;
      const columns = fields.map(field => field.name).join(',');
      const action = (op, from, text, target) => {
        const event = `${name}.${op}`;
        bind(event, contract.operations[op], name);
        if (target) routes.push({ from, event: `${event}.succeeded`, to: target });
        return button(text, event, op === 'archive' ? 'danger' : op === 'create' || op === 'update' ? 'primary' : 'secondary');
      };
      const links = resources.filter(other => other.name !== name).map(other => navigate(listId, `${other.name}.list`, other.label));
      const controls = [action('list', listId, 'Refresh')];
      for (const report of resource.reports) {
        const key = `${name}_${report.id}`, screenId = `${name}.report.${report.id}`;
        controls.push(navigate(listId, screenId, report.label));
        const fields = reportFields(report.query, resource), columns = fields.map(field => field.name).join(',');
        const event = `report.${key}`, exportEvent = `export.${key}`;
        actionBindings.push({ event, operation: 'report', entity: name, query: report.query, resultKey: key });
        const reportButtons = [button('Run report', event)];
        if (operations.includes('export')) { actionBindings.push({ event: exportEvent, operation: 'export', entity: name, query: report.query, resultKey: key }); reportButtons.push(button('Export page', exportEvent)); }
        reportButtons.push(navigate(screenId, listId, 'Back'));
        const measure = fields.find(field => field.type === 'number');
        screens.push({ id: screenId, title: report.label, intent: `card-[ heading-${grammarString(report.label)};1 metric-'Matching records';'{{viewModel.reportInfo.${key}.matched}}' box-'Result rows: {{viewModel.reportInfo.${key}.total}}. Offset: {{viewModel.reportInfo.${key}.offset}}. Page size: {{viewModel.reportInfo.${key}.limit}}. More: {{viewModel.reportInfo.${key}.hasMore}}' input-'Page offset';_reportOffset;number table-${grammarString(report.label)};viewModel.reports.${key};${grammarString(columns)} ${measure ? `chart-'bar';${grammarString(report.label)};viewModel.reports.${key}.${measure.name}` : ''} row-[ ${reportButtons.join(' ')} ] ]` });
      }
      if (operations.includes('create')) controls.push(navigate(listId, createId, 'Add record'));
      if (operations.includes('get')) controls.push(action('get', listId, 'Open selected record', detailId));
      if (operations.includes('export')) controls.push(action('export', listId, 'Export CSV'));
      screens.push({ id: listId, title: label, intent: `card-[ heading-${grammarString(label)};1 search-'Search';_query;viewModel.${name};${grammarString(columns)} table-${grammarString(label)};viewModel.${name};${grammarString(columns)} row-[ ${controls.join(' ')} ] ${links.length ? `row-[ ${links.join(' ')} ]` : ''} ]` });
      if (operations.includes('create')) screens.push({ id: createId, title: `Add ${label}`, intent: `card-[ heading-${grammarString(`Add ${label}`)};1 ${fields.map(input).join(' ')} row-[ ${action('create', createId, 'Save', listId)} ${navigate(createId, listId, 'Cancel')} ] ]` });
      if (operations.includes('get')) {
        const detail = operations.includes('update') ? fields.map(input).join(' ') : fields.map(field => `box-${grammarString(`${field.label}: {{viewModel.selectedItems.${name}.${field.name}}}`)}`).join(' ');
        const actions = ['update', 'archive', 'complete'].filter(op => operations.includes(op)).map(op => action(op, detailId, op === 'update' ? 'Save changes' : op === 'archive' ? 'Archive record' : 'Mark complete', listId));
        screens.push({ id: detailId, title: `${label} record`, intent: `card-[ heading-${grammarString(`${label} record`)};1 ${detail} row-[ ${actions.join(' ')} ${navigate(detailId, listId, 'Back')} ] ]` });
      }
    }
    const first = `${value.initialResource}.${value.initialView}`;
    screens.sort((a, b) => a.id === first ? -1 : b.id === first ? 1 : 0);
    const result = compileSurfaceProposal({ name: value.name, summary: value.summary, ...(value.theme !== undefined ? { theme: value.theme } : {}), screens, routes, entities, actionBindings }, { flowId });
    return { ...result, ...(result.valid ? { compilation: { format: 'TaskSpec', version: 1, resources: resources.length, screens: screens.length } } : {}) };
  } catch { return { valid: false, issues: ['TaskSpec contains a malformed resource or field.'] }; }
}
