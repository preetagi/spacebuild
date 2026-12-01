import { validateReportQuery, reportFields } from './report-query.js';
import { selectAppTheme } from './app-appearance.js';
import { isAppIconId, selectAppIcon } from './resources/app-icon-catalog.js';
import {
  ActionCapabilityRegistry,
  AgentOutputValidator,
  LayoutParser,
  FlowRuntime,
  isAppThemePreset,
  validateFlowDocument
} from 'zero-dom-virtual-layout';

const ENTITY_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const FIELD_NAME = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const FLOW_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const FIELD_TYPES = new Set(['string', 'number', 'boolean', 'date']);
export const CONNECTOR_OPERATION_ENTITIES = new Map([
  ['slack.conversations.list', 'slack_conversations'], ['notion.search', 'notion_pages'],
  ['github.repositories.list', 'github_repositories'], ['microsoft365.calendar.list', 'microsoft_calendar_events'],
  ['google_drive.files.list', 'google_drive_files'], ['dropbox.files.list', 'dropbox_files'],
  ['linear.issues.list', 'linear_issues'], ['trello.boards.list', 'trello_boards'],
  ['jira.issues.search', 'jira_issues'], ['airtable.bases.list', 'airtable_bases'],
  ['hubspot.contacts.list', 'hubspot_contacts'], ['zoom.meetings.list', 'zoom_meetings'],
]);
export const CONNECTOR_OPERATIONS = new Set(CONNECTOR_OPERATION_ENTITIES.keys());
export const TOOL_OPERATIONS = new Set(['none', 'list', 'get', 'create', 'update', 'archive', 'report', 'export', 'ai.run', 'google_calendar.list', 'google_calendar.create', 'google_tasks.list', 'google_tasks.get', 'google_tasks.complete', ...CONNECTOR_OPERATIONS]);
const GOOGLE_OPERATION_ENTITIES = new Map([
  ['google_calendar.list', 'calendar_events'], ['google_calendar.create', 'calendar_events'],
  ['google_tasks.list', 'google_tasks'], ['google_tasks.get', 'google_tasks'], ['google_tasks.complete', 'google_tasks']
]);
const RECORD_SYSTEM_FIELDS = new Set(['id', 'archived', 'version', 'createdAt', 'updatedAt']);

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const hasOnlyKeys = (value, keys) => isRecord(value) && Object.keys(value).every((key) => keys.includes(key));
const SYSTEM_VIEW_MODEL_FIELDS = new Set(['selectedItem', 'actionError']);

const AI_TASK_ID = /^[a-z][a-z0-9_-]{0,63}$/;
const AI_SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const AI_SCHEMA_KEYS = new Set(['type', 'description', 'properties', 'required', 'items', 'additionalProperties', 'enum', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']);
const AI_OUTPUT_REF = /^viewModel\.aiTasks\.([a-z][a-z0-9_-]{0,63})\.([a-z][a-zA-Z0-9_.-]{0,255})$/;

function normalizeAiJsonSchema(schema, path = 'schema', depth = 0) {
  const issues = [];
  if (!isRecord(schema) || depth > 8 || !AI_SCHEMA_TYPES.has(schema.type) || !hasOnlyKeys(schema, [...AI_SCHEMA_KEYS])) {
    return { schema: null, issues: [`${path} must use the bounded JSON Schema subset (depth at most 8).`] };
  }
  const shapeKeys = {
    object: ['type', 'description', 'properties', 'required', 'additionalProperties', 'enum'],
    array: ['type', 'description', 'items', 'minItems', 'maxItems', 'enum'],
    string: ['type', 'description', 'minLength', 'maxLength', 'enum'],
    number: ['type', 'description', 'minimum', 'maximum', 'enum'],
    integer: ['type', 'description', 'minimum', 'maximum', 'enum'],
    boolean: ['type', 'description', 'enum'],
    null: ['type', 'description', 'enum']
  }[schema.type];
  for (const key of Object.keys(schema)) if (!shapeKeys.includes(key)) issues.push(`${path}.${key} is not valid for ${schema.type} schemas.`);
  const result = { type: schema.type };
  if (schema.description !== undefined) {
    if (typeof schema.description !== 'string' || schema.description.length > 240) issues.push(`${path}.description must be at most 240 characters.`);
    else result.description = schema.description;
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || schema.enum.length < 1 || schema.enum.length > 64 || schema.enum.some((item) => item !== null && !['string', 'number', 'boolean'].includes(typeof item)) || schema.enum.some((item) => typeof item === 'string' && item.length > 256) || new Set(schema.enum.map((item) => JSON.stringify(item))).size !== schema.enum.length) issues.push(`${path}.enum must contain 1–64 unique primitive values.`);
    else result.enum = structuredClone(schema.enum);
  }
  if (schema.type === 'object') {
    if (!isRecord(schema.properties) || Object.keys(schema.properties).length > 32 || schema.additionalProperties !== false) issues.push(`${path} objects need at most 32 properties and additionalProperties:false.`);
    const properties = {};
    if (isRecord(schema.properties)) for (const [name, child] of Object.entries(schema.properties)) {
      if (!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(name)) issues.push(`${path} has invalid property '${name}'.`);
      const checked = normalizeAiJsonSchema(child, `${path}.properties.${name}`, depth + 1);
      issues.push(...checked.issues);
      if (checked.schema) properties[name] = checked.schema;
    }
    const required = schema.required ?? [];
    if (!Array.isArray(required) || required.some((name) => typeof name !== 'string' || !Object.hasOwn(properties, name)) || new Set(required).size !== required.length) issues.push(`${path}.required must contain unique declared property names.`);
    result.properties = properties;
    result.required = Array.isArray(required) ? [...required] : [];
    result.additionalProperties = false;
  } else if (schema.type === 'array') {
    if (!Object.hasOwn(schema, 'items')) issues.push(`${path}.items is required for arrays.`);
    const checked = normalizeAiJsonSchema(schema.items, `${path}.items`, depth + 1);
    issues.push(...checked.issues);
    if (checked.schema) result.items = checked.schema;
    result.maxItems = schema.maxItems === undefined ? 128 : schema.maxItems;
    if (!Number.isInteger(result.maxItems) || result.maxItems < 0 || result.maxItems > 128) issues.push(`${path}.maxItems must be from 0 to 128.`);
    if (schema.minItems !== undefined) {
      if (!Number.isInteger(schema.minItems) || schema.minItems < 0 || schema.minItems > result.maxItems) issues.push(`${path}.minItems must be between 0 and maxItems.`);
      else result.minItems = schema.minItems;
    }
  } else if (schema.type === 'string') {
    result.maxLength = schema.maxLength === undefined ? 8192 : schema.maxLength;
    if (!Number.isInteger(result.maxLength) || result.maxLength < 0 || result.maxLength > 4_300_000) issues.push(`${path}.maxLength must be from 0 to 4300000.`);
    if (schema.minLength !== undefined) {
      if (!Number.isInteger(schema.minLength) || schema.minLength < 0 || schema.minLength > result.maxLength) issues.push(`${path}.minLength must be between 0 and maxLength.`);
      else result.minLength = schema.minLength;
    }
  } else if (['number', 'integer'].includes(schema.type)) {
    if (schema.minimum !== undefined) {
      if (typeof schema.minimum !== 'number' || !Number.isFinite(schema.minimum)) issues.push(`${path}.minimum must be finite.`);
      else result.minimum = schema.minimum;
    }
    if (schema.maximum !== undefined) {
      if (typeof schema.maximum !== 'number' || !Number.isFinite(schema.maximum) || schema.minimum !== undefined && schema.maximum < schema.minimum) issues.push(`${path}.maximum must be finite and no less than minimum.`);
      else result.maximum = schema.maximum;
    }
  }
  return { schema: issues.length ? null : result, issues };
}

function parseAiTaskList(value) {
  const issues = [];
  if (value === undefined) return { tasks: [], issues };
  if (!Array.isArray(value) || value.length > 16) return { tasks: [], issues: ['AI tasks must be an array of at most 16 definitions.'] };
  const ids = new Set(); const tasks = []; let totalSchemaChars = 0;
  for (const [index, task] of value.entries()) {
    const path = `AI task at index ${index}`;
    if (!isRecord(task) || !hasOnlyKeys(task, ['id', 'instructions', 'inputSchemaJson', 'outputSchemaJson', 'imageField']) || !AI_TASK_ID.test(task.id || '') || !isText(task.instructions, 2000) || typeof task.inputSchemaJson !== 'string' || task.inputSchemaJson.length > 8192 || typeof task.outputSchemaJson !== 'string' || task.outputSchemaJson.length > 8192 || task.imageField !== undefined && !FIELD_NAME.test(task.imageField)) {
      issues.push(`${path} needs a valid id, concise instructions, bounded JSON-encoded schemas, and optional imageField.`); continue;
    }
    if (ids.has(task.id)) issues.push(`AI task '${task.id}' is duplicated.`);
    ids.add(task.id); totalSchemaChars += task.inputSchemaJson.length + task.outputSchemaJson.length;
    let inputRaw; let outputRaw;
    try { inputRaw = JSON.parse(task.inputSchemaJson); outputRaw = JSON.parse(task.outputSchemaJson); }
    catch { issues.push(`${path} schemas must contain valid JSON.`); continue; }
    const input = normalizeAiJsonSchema(inputRaw, `${path}.inputSchema`);
    const output = normalizeAiJsonSchema(outputRaw, `${path}.outputSchema`);
    issues.push(...input.issues, ...output.issues);
    if (input.schema?.type !== 'object' || output.schema?.type !== 'object') issues.push(`${path} input and output schemas must have object roots.`);
    if (output.schema?.type === 'object') issues.push(...strictOutputSchemaIssues(output.schema, `${path}.outputSchema`));
    if (task.imageField !== undefined) {
      const field = input.schema?.properties?.[task.imageField];
      if (!field || field.type !== 'string' || !input.schema.required.includes(task.imageField)) issues.push(`${path}.imageField must name a required top-level string input property.`);
      else if (inputRaw.properties?.[task.imageField]?.maxLength === undefined) field.maxLength = 4_300_000;
    }
    if (input.schema && output.schema) tasks.push({ id: task.id, instructions: task.instructions.trim(), inputSchema: input.schema, outputSchema: output.schema, ...(task.imageField ? { imageField: task.imageField } : {}) });
  }
  if (totalSchemaChars > 65_536) issues.push('Combined AI task schemas must be at most 65536 characters.');
  return { tasks, issues };
}
export function normalizeAiTaskDeclarations(value) { return parseAiTaskList(value); }

function schemaAtPath(schema, path) {
  let current = schema;
  for (const part of path.split('.')) {
    if (current?.type !== 'object' || !isRecord(current.properties) || !Object.hasOwn(current.properties, part)) return null;
    current = current.properties[part];
  }
  return current;
}

function strictOutputSchemaIssues(schema, path = 'outputSchema') {
  if (!isRecord(schema)) return [`${path} must be an object schema.`];
  const issues = [];
  if (schema.type === 'object') {
    if ((schema.required || []).length !== Object.keys(schema.properties || {}).length) issues.push(`${path} must require every property for strict provider output.`);
    for (const [name, child] of Object.entries(schema.properties || {})) issues.push(...strictOutputSchemaIssues(child, `${path}.properties.${name}`));
  } else if (schema.type === 'array') issues.push(...strictOutputSchemaIssues(schema.items, `${path}.items`));
  return issues;
}

function normalizeInputBindings(value, event = 'AI task') {
  const issues = [];
  if (value === undefined || value === null) return { bindings: {}, issues };
  if (!Array.isArray(value) || value.length > 32) return { bindings: {}, issues: [`Action '${event}' inputBindings must contain at most 32 field references.`] };
  const bindings = {};
  for (const entry of value) {
    if (!isRecord(entry) || !hasOnlyKeys(entry, ['inputField', 'sourcePath']) || !FIELD_NAME.test(entry.inputField || '') || typeof entry.sourcePath !== 'string' || !AI_OUTPUT_REF.test(entry.sourcePath)) {
      issues.push(`Action '${event}' has an invalid input binding; use inputField and a viewModel.aiTasks output path.`); continue;
    }
    if (Object.hasOwn(bindings, entry.inputField)) issues.push(`Action '${event}' binds input '${entry.inputField}' more than once.`);
    else bindings[entry.inputField] = entry.sourcePath;
  }
  return { bindings, issues };
}
export function normalizeAiInputBindings(value) { return normalizeInputBindings(value).bindings; }

function validateTaskInputBindings(binding, taskMap) {
  const issues = [];
  const inputBindings = binding.inputBindings ?? {};
  if (!isRecord(inputBindings) || Object.keys(inputBindings).length > 32) return [`Action '${binding.event}' inputBindings must be an object with at most 32 entries.`];
  for (const [target, source] of Object.entries(inputBindings)) {
    const targetSchema = binding.aiTask.inputSchema.properties?.[target];
    const match = typeof source === 'string' ? AI_OUTPUT_REF.exec(source) : null;
    const sourceTask = match && taskMap.get(match[1]);
    const sourceSchema = match && sourceTask ? schemaAtPath(sourceTask.outputSchema, match[2]) : null;
    if (!targetSchema || !sourceSchema || match[1] === binding.taskId || target === binding.aiTask.imageField) {
      issues.push(`Action '${binding.event}' input binding '${target}' must reference a declared output path from another AI task.`); continue;
    }
    const compatible = targetSchema.type === sourceSchema.type || targetSchema.type === 'number' && sourceSchema.type === 'integer';
    if (!compatible) issues.push(`Action '${binding.event}' input binding '${target}' has a source type that does not match its task input schema.`);
  }
  return issues;
}

function normalizeStoredAiTask(task) {
  if (!isRecord(task) || !hasOnlyKeys(task, ['id', 'instructions', 'inputSchema', 'outputSchema', 'imageField']) || !AI_TASK_ID.test(task.id || '') || !isText(task.instructions, 2000) || task.imageField !== undefined && !FIELD_NAME.test(task.imageField)) {
    return { task: null, issues: ['AI task contract is malformed.'] };
  }
  const input = normalizeAiJsonSchema(task.inputSchema, `AI task '${task.id}'.inputSchema`);
  const output = normalizeAiJsonSchema(task.outputSchema, `AI task '${task.id}'.outputSchema`);
  const issues = [...input.issues, ...output.issues];
  if (input.schema?.type !== 'object' || output.schema?.type !== 'object') issues.push(`AI task '${task.id}' input and output schemas must have object roots.`);
  if (output.schema?.type === 'object') issues.push(...strictOutputSchemaIssues(output.schema, `AI task '${task.id}'.outputSchema`));
  if (task.imageField !== undefined) {
    const field = input.schema?.properties?.[task.imageField];
    if (!field || field.type !== 'string' || !input.schema.required.includes(task.imageField)) issues.push(`AI task '${task.id}'.imageField must name a required top-level string input property.`);
  }
  return { task: issues.length ? null : { id: task.id, instructions: task.instructions.trim(), inputSchema: input.schema, outputSchema: output.schema, ...(task.imageField ? { imageField: task.imageField } : {}) }, issues };
}

function isValidDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

function isValidFieldOption(type, option) {
  if (typeof option !== 'string' || option.length > 128) return false;
  if (type === 'number') return option.trim().length > 0 && Number.isFinite(Number(option));
  if (type === 'boolean') return option === 'true' || option === 'false';
  if (type === 'date') return isValidDateOnly(option);
  return type === 'string';
}

function fieldOptionKey(type, option) {
  return type === 'number' ? String(Number(option)) : option;
}

function walkNodes(nodes, callback) {
  for (const node of nodes) {
    callback(node);
    if ((node.type === 'card' || node.type === 'row' || node.type === 'col') && Array.isArray(node.children)) walkNodes(node.children, callback);
  }
}

function validateScreenBindings(screens, entities, revisionId, bindings = []) {
  const issues = [];
  const entityMap = new Map(entities.filter(isRecord).map(entity => [entity.name, entity]));
  const collections = new Map(entityMap);
  const aiTasks = new Map(bindings.filter((binding) => binding?.operation === 'ai.run' && isRecord(binding.aiTask)).map((binding) => [binding.aiTask.id, binding.aiTask]));
  for (const binding of bindings) if (binding?.query && binding.resultKey && entityMap.has(binding.entity)) {
    try { collections.set(`reports.${binding.resultKey}`, { name: binding.resultKey, fields: reportFields(binding.query, entityMap.get(binding.entity)) }); } catch {}
  }
  const resolve = path => [...collections.keys()].sort((a, b) => b.length - a.length).find(key => path === key || path.startsWith(`${key}.`));
  const checkPath = raw => {
    const path = raw.replace(/^viewModel\./, ''), parts = path.split('.');
    if (parts.length === 1 && SYSTEM_VIEW_MODEL_FIELDS.has(path)) return;
    if (parts[0] === 'selectedItems' && parts.length === 3 && entityMap.has(parts[1]) && ['id', 'version', 'archived', 'createdAt', 'updatedAt', ...entityMap.get(parts[1]).fields.map(field => field.name)].includes(parts[2])) return;
    if (parts[0] === 'selectedItem' && parts.length === 2 && ['id', 'version', ...entities.flatMap(entity => entity.fields.map(field => field.name))].includes(parts[1])) return;
    if (parts[0] === 'reportInfo' && parts.length === 3 && collections.has(`reports.${parts[1]}`) && ['total', 'matched', 'hasMore', 'offset', 'limit', 'observedAt', 'timeZone'].includes(parts[2])) return;
    if (parts[0] === 'aiTasks' && parts.length >= 3) {
      const task = aiTasks.get(parts[1]);
      const output = task && schemaAtPath(task.outputSchema, parts.slice(2).join('.'));
      if (output && ['string', 'number', 'integer', 'boolean', 'null'].includes(output.type)) return;
      if (output?.type === 'array' && parts.at(-1) === 'length') return;
    }
    const key = resolve(path), rest = key ? path.slice(key.length + 1) : null;
    if (key && (path === key || rest === 'length' || collections.get(key).fields.some(field => field.name === rest))) return;
    issues.push(`Revision '${revisionId}' uses unknown view-model binding 'viewModel.${path}'.`);
  };
  for (const screen of Object.values(screens)) {
    if (!isRecord(screen) || typeof screen.intent !== 'string') continue;
    let nodes;
    try { nodes = new LayoutParser().parse(screen.intent).nodes; } catch { continue; }
    walkNodes(nodes, node => {
      if (!['search', 'list', 'table', 'chart'].includes(node.type) || !node.dataKey) return;
      const path = node.dataKey.replace(/^viewModel\./, '');
      if (node.type === 'list' && path.startsWith('aiTasks.')) {
        const [, taskId, ...fieldPath] = path.split('.');
        const task = aiTasks.get(taskId);
        const output = task && schemaAtPath(task.outputSchema, fieldPath.join('.'));
        if (output?.type === 'array') return;
        issues.push(`Revision '${revisionId}' list binding must resolve to a declared AI task output array.`);
        return;
      }
      const key = node.type === 'chart' ? resolve(path) : collections.has(path) ? path : null;
      const entity = collections.get(key);
      if (!entity) { issues.push(`Revision '${revisionId}' screen '${screen.id}' ${node.type} binds to undeclared collection 'viewModel.${path}'.`); return; }
      if (node.type === 'chart') {
        const field = path === key ? entity.fields.find(field => field.type === 'number') : entity.fields.find(field => field.name === path.slice(key.length + 1));
        if (!field || !['number', 'string', 'boolean'].includes(field.type)) issues.push(`Revision '${revisionId}' chart binding must resolve to a numeric or categorical entity field.`);
      }
      const columns = node.type === 'table' ? node.columns : node.type === 'search' ? node.filterFields || [] : [];
      const available = new Set([...entity.fields.map(field => field.name.toLocaleLowerCase()), ...(!key.startsWith('reports.') ? ['id', 'archived', 'version', 'createdat', 'updatedat'] : [])]);
      for (const column of columns) if (!available.has(column.toLocaleLowerCase())) issues.push(`Revision '${revisionId}' ${node.type} uses an unknown field '${column}' not declared by entity '${entity.name}'.`);
    });
    for (const match of screen.intent.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)) checkPath(match[1]);
  }
  return issues;
}

function validateDocumentBindings(document, entities, bindings) {
  if (!isRecord(document) || !Array.isArray(document.revisions) || !isRecord(document.branches)) return [];
  const revisionId = document.branches[document.defaultBranch];
  const revision = document.revisions.find((candidate) => isRecord(candidate) && candidate.id === revisionId);
  if (!revision || !isRecord(revision.screens)) return [];
  return validateScreenBindings(revision.screens, entities, revision.id, bindings);
}

/** Compile the model-facing surface contract into a host-authored FlowDocument. */
export function compileSurfaceProposal(value, { flowId = `flow_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}` } = {}) {
  const issues = [];
  if (!isRecord(value)) return { valid: false, issues: ['Surface proposal must be an object.'] };
  if (!hasOnlyKeys(value, ['name', 'summary', 'theme', 'appIcon', 'aiTasks', 'screens', 'routes', 'entities', 'actionBindings'])) issues.push('Surface proposal contains unsupported top-level fields.');
  if (value.theme !== undefined && !isAppThemePreset(value.theme)) issues.push('Surface theme must be a registered app preset.');
  if (value.appIcon !== undefined && !isAppIconId(value.appIcon)) issues.push('Surface app icon must be a registered Space Mango app icon.');
  if (!isText(value.name, 80)) issues.push('Surface name is required and must be at most 80 characters.');
  if (!isText(value.summary, 600)) issues.push('Surface summary is required and must be at most 600 characters.');
  if (!Array.isArray(value.screens) || value.screens.length < 1 || value.screens.length > 32) issues.push('Surface screens must contain between 1 and 32 entries.');
  if (!Array.isArray(value.routes) || value.routes.length > 128) issues.push('Surface routes must contain at most 128 entries.');
  if (issues.length) return { valid: false, issues };

  const aiTaskResult = parseAiTaskList(value.aiTasks);
  issues.push(...aiTaskResult.issues);
  const aiTasksById = new Map(aiTaskResult.tasks.map((task) => [task.id, task]));

  const screens = [];
  const screenIds = new Set();
  for (const [index, screen] of value.screens.entries()) {
    if (!hasOnlyKeys(screen, ['id', 'title', 'intent']) || typeof screen.id !== 'string' || !FLOW_ID.test(screen.id) || !isText(screen.title, 512) || typeof screen.intent !== 'string' || !screen.intent.trim() || screen.intent.length > 262_144) {
      issues.push(`Surface screen at index ${index} needs only a valid id, title, and bounded intent string.`);
      continue;
    }
    if (screenIds.has(screen.id)) issues.push(`Surface screen id '${screen.id}' is duplicated.`);
    screenIds.add(screen.id);
    screens.push({ id: screen.id, title: screen.title, intent: screen.intent });
  }

  const routes = [];
  const routeKeys = new Set();
  for (const [index, route] of value.routes.entries()) {
    if (!hasOnlyKeys(route, ['from', 'event', 'to']) || typeof route.from !== 'string' || !FLOW_ID.test(route.from) || typeof route.event !== 'string' || !/^[a-z][a-z0-9_.:-]{0,127}$/.test(route.event) || typeof route.to !== 'string' || !FLOW_ID.test(route.to)) {
      issues.push(`Surface route at index ${index} needs valid from, event, and to values.`);
      continue;
    }
    const key = `${route.from}\u0000${route.event}`;
    if (routeKeys.has(key)) issues.push(`Surface route '${route.from}' + '${route.event}' is duplicated.`);
    routeKeys.add(key);
    routes.push({ from: route.from, event: route.event, to: route.to });
  }

  if (!hasOnlyKeys(value, ['name', 'summary', 'theme', 'appIcon', 'aiTasks', 'screens', 'routes', 'entities', 'actionBindings'])) return { valid: false, issues };
  const normalizedEntities = Array.isArray(value.entities) ? value.entities.map((entity) => {
    if (!isRecord(entity)) return entity;
    return {
      ...entity,
      fields: Array.isArray(entity.fields) ? entity.fields.map((field) => {
        if (!isRecord(field) || field.options !== null) return field;
        const normalized = { ...field };
        delete normalized.options;
        return normalized;
      }) : entity.fields
    };
  }) : value.entities;
  const entityResult = validateEntities(normalizedEntities);
  issues.push(...entityResult.issues);
  const entities = entityResult.entities || [];
  const normalizedBindings = Array.isArray(value.actionBindings) ? value.actionBindings.map((binding) => {
    if (!isRecord(binding)) return binding;
    if (!hasOnlyKeys(binding, ['event', 'operation', 'entity', 'idField', 'filterFields', 'successScreen', 'query', 'resultKey', 'taskId', 'inputBindings'])) issues.push('Action binding contains unsupported fields.');
    const normalized = { ...binding };
    for (const key of ['entity', 'idField', 'filterFields', 'successScreen', 'query', 'resultKey']) if (normalized[key] === null) delete normalized[key];
    if (normalized.operation === 'ai.run') {
      const task = aiTasksById.get(normalized.taskId);
      if (!task) issues.push(`AI action '${normalized.event}' refers to undeclared task '${normalized.taskId}'.`);
      else normalized.aiTask = structuredClone(task);
      const inputBindings = normalizeInputBindings(normalized.inputBindings, normalized.event);
      issues.push(...inputBindings.issues);
      normalized.inputBindings = inputBindings.bindings;
    } else if (normalized.taskId !== undefined || normalized.inputBindings !== undefined) issues.push(`Non-AI action '${normalized.event}' cannot reference an AI task.`);
    return normalized;
  }) : value.actionBindings;
  for (const task of aiTaskResult.tasks) if (!Array.isArray(normalizedBindings) || !normalizedBindings.some((binding) => isRecord(binding) && binding.operation === 'ai.run' && binding.taskId === task.id)) issues.push(`AI task '${task.id}' has no ai.run action.`);
  const bindingResult = validateActionBindings(normalizedBindings, entities);
  issues.push(...bindingResult.issues);
  if (issues.length) return { valid: false, issues };

  const issueDetails = [];
  const capabilities = capabilitiesForBindings(bindingResult.bindings);
  for (const [index, screen] of screens.entries()) {
    const checked = AgentOutputValidator.validate(screen.intent, { actions: capabilities, requireRegisteredActions: true });
    for (const message of checked.errors.slice(0, 16)) issueDetails.push({ code: 'screen-grammar', path: `/screens/${index}/intent`, screenId: screen.id, message });
  }
  for (const [index, route] of routes.entries()) if (!screenIds.has(route.from) || !screenIds.has(route.to)) {
    issueDetails.push({ code: 'route-reference', path: `/routes/${index}`, message: 'Route source and destination must reference existing screens.' });
  }
  if (issueDetails.length) return { valid: false, issues: issueDetails.map(issue => `${issue.path}: ${issue.message}`), issueDetails };
  try {
    const runtime = FlowRuntime.create(flowId, screens, routes, {
      validation: { actions: capabilities, requireRegisteredActions: true }
    });
    const document = runtime.snapshot();
    document.revisions[0].summary = value.summary.trim();
    const checked = validateAppletProposal({
      name: value.name,
      theme: value.theme ?? selectAppTheme([value.name, value.summary].join(' ')),
      appIcon: value.appIcon ?? selectAppIcon([value.name, value.summary].join(' ')),
      summary: value.summary,
      document,
      entities,
      actionBindings: bindingResult.bindings
    });
    return checked;
  } catch {
    return { valid: false, issues: ['Surface proposal could not be compiled into a valid flow.'] };
  }
}

export function validateEntities(value) {
  try {
    const issues = [];
    if (!Array.isArray(value) || value.length > 32) return { valid: false, issues: ['Entities must be an array of at most 32 definitions.'] };
    const entityNames = new Set();
    for (const entity of value) {
      if (!isRecord(entity) || !hasOnlyKeys(entity, ['name', 'label', 'fields']) || !ENTITY_NAME.test(entity.name || '') || !isText(entity.label ?? entity.name, 80) || !Array.isArray(entity.fields) || entity.fields.length > 64) {
        issues.push('Each entity needs a lowercase identifier, label, and up to 64 fields.');
        continue;
      }
      if (entityNames.has(entity.name)) issues.push(`Entity '${entity.name}' is duplicated.`);
      entityNames.add(entity.name);
      const fieldNames = new Set();
      for (const field of entity.fields) {
        if (!isRecord(field) || !hasOnlyKeys(field, ['name', 'label', 'type', 'required', 'options', 'minimum', 'maximum', 'step']) || !FIELD_NAME.test(field.name || '') || RECORD_SYSTEM_FIELDS.has(field.name) || !isText(field.label ?? field.name, 80) || !FIELD_TYPES.has(field.type) || (field.required !== undefined && typeof field.required !== 'boolean')) {
          issues.push(`Entity '${entity.name}' contains an invalid field definition.`);
          continue;
        }
        const hasMinimum = field.minimum !== undefined, hasMaximum = field.maximum !== undefined;
        const step = field.step ?? 1, intervals = hasMinimum ? (field.maximum - field.minimum) / step : 1;
        if (hasMinimum !== hasMaximum || (hasMinimum && (field.type !== 'number' || !Number.isFinite(field.minimum) || !Number.isFinite(field.maximum) || field.maximum <= field.minimum || !Number.isFinite(intervals))) || (field.step !== undefined && (field.type !== 'number' || !hasMinimum || !Number.isFinite(field.step) || field.step <= 0)) || (field.options && hasMinimum)) {
          issues.push(`Field '${entity.name}.${field.name}' has invalid numeric bounds; bounds require a number field, minimum below maximum, and a positive step.`);
        }
        if (fieldNames.has(field.name)) issues.push(`Entity '${entity.name}' duplicates field '${field.name}'.`);
        fieldNames.add(field.name);
        if (field.options !== undefined && field.options !== null) {
          if (!Array.isArray(field.options) || field.options.length < 1 || field.options.length > 64 || field.options.some((option) => !isValidFieldOption(field.type, option))) {
            issues.push(`Field '${entity.name}.${field.name}' has choices that are invalid for its ${field.type} type.`);
          } else if (new Set(field.options.map((option) => fieldOptionKey(field.type, option))).size !== field.options.length) {
            issues.push(`Field '${entity.name}.${field.name}' contains duplicate choices.`);
          }
        }
      }
    }
    return { valid: issues.length === 0, issues, entities: structuredClone(value) };
  } catch {
    return { valid: false, issues: ['Entities contain a malformed or unsupported shape.'] };
  }
}

export function validateActionBindings(value, entities) {
  try {
    const issues = [];
    if (!Array.isArray(value) || value.length > 128) return { valid: false, issues: ['Action bindings must be an array of at most 128 entries.'] };
    const entityList = Array.isArray(entities) ? entities.filter((entity) => isRecord(entity) && typeof entity.name === 'string' && Array.isArray(entity.fields)) : [];
    const entityMap = new Map(entityList.map((entity) => [entity.name, { ...entity, fields: entity.fields.filter(isRecord) }]));
    const events = new Set();
    const taskMap = new Map();
    for (const binding of value) if (isRecord(binding) && binding.operation === 'ai.run' && isRecord(binding.aiTask)) {
      const normalized = normalizeStoredAiTask(binding.aiTask);
      if (normalized.task) {
        const prior = taskMap.get(normalized.task.id);
        if (prior && JSON.stringify(prior) !== JSON.stringify(normalized.task)) issues.push(`AI task '${normalized.task.id}' has conflicting definitions.`);
        taskMap.set(normalized.task.id, normalized.task);
      }
    }
    for (const binding of value) {
      if (!isRecord(binding) || !hasOnlyKeys(binding, ['event', 'operation', 'entity', 'idField', 'filterFields', 'successScreen', 'query', 'resultKey', 'taskId', 'aiTask', 'inputBindings']) || typeof binding.event !== 'string' || !/^[a-z][a-z0-9_.:-]{0,127}$/.test(binding.event) || !TOOL_OPERATIONS.has(binding.operation)) {
        issues.push('Each action binding needs a valid event name and an allowlisted operation.');
        continue;
      }
      if (events.has(binding.event)) issues.push(`Action event '${binding.event}' is bound more than once.`);
      events.add(binding.event);
      if (binding.operation === 'none') {
        if (binding.taskId !== undefined || binding.aiTask !== undefined || binding.inputBindings !== undefined) issues.push(`Navigation event '${binding.event}' cannot declare an AI task.`);
        if (binding.query !== undefined || binding.resultKey !== undefined) issues.push('Navigation cannot define a report.');
        if (binding.entity !== undefined) issues.push(`Navigation event '${binding.event}' cannot declare a data entity.`);
        continue;
      }
      if (binding.operation === 'ai.run') {
        if (binding.entity !== undefined && binding.entity !== null) issues.push(`AI task event '${binding.event}' cannot declare a data entity.`);
        if (binding.idField !== undefined && binding.idField !== null || binding.filterFields !== undefined && binding.filterFields !== null) issues.push(`AI task event '${binding.event}' cannot declare record filter fields.`);
        if (binding.query !== undefined && binding.query !== null || binding.resultKey !== undefined && binding.resultKey !== null) issues.push(`AI task event '${binding.event}' cannot declare a report.`);
        if (typeof binding.taskId !== 'string' || !AI_TASK_ID.test(binding.taskId) || !isRecord(binding.aiTask) || binding.aiTask.id !== binding.taskId) {
          issues.push(`AI task event '${binding.event}' must reference its validated task contract.`);
          continue;
        }
        const normalizedTask = normalizeStoredAiTask(binding.aiTask);
        issues.push(...normalizedTask.issues);
        if (normalizedTask.task) {
          taskMap.set(normalizedTask.task.id, normalizedTask.task);
          issues.push(...validateTaskInputBindings({ ...binding, aiTask: normalizedTask.task }, taskMap));
        }
        continue;
      }
      if (binding.taskId !== undefined || binding.aiTask !== undefined || binding.inputBindings !== undefined) issues.push(`Non-AI action '${binding.event}' cannot declare an AI task.`);
      if (binding.query !== undefined || binding.resultKey !== undefined) {
        if (!['report', 'export'].includes(binding.operation) || !/^[a-z][a-z0-9_]{0,63}$/.test(binding.resultKey || '')) issues.push(`Action '${binding.event}' needs a report/export operation and valid resultKey for its query.`);
        issues.push(...validateReportQuery(binding.query, entityMap.get(binding.entity)));
        const conflict = value.find(other => other !== binding && other?.resultKey === binding.resultKey && (other.entity !== binding.entity || JSON.stringify(other.query) !== JSON.stringify(binding.query)));
        if (conflict) issues.push('A report resultKey cannot name different query contracts.');
      }
      const entity = entityMap.get(binding.entity);
      if (!entity) { issues.push(`Action '${binding.event}' refers to an undeclared entity.`); continue; }
      const googleEntity = GOOGLE_OPERATION_ENTITIES.get(binding.operation);
      const connectorEntity = CONNECTOR_OPERATION_ENTITIES.get(binding.operation);
      if (googleEntity || connectorEntity) {
        const requiredEntity = googleEntity || connectorEntity;
        if (binding.entity !== requiredEntity) issues.push(`Action '${binding.event}' uses ${binding.operation}, which requires entity '${requiredEntity}'.`);
        if (binding.idField !== undefined && (binding.operation !== 'google_tasks.complete' || binding.idField !== 'id')) issues.push(`Action '${binding.event}' has an unsupported provider id field.`);
        if (binding.filterFields !== undefined && (!Array.isArray(binding.filterFields) || binding.filterFields.length > 0)) issues.push(`Action '${binding.event}' does not accept local filter fields.`);
        const fields = new Map(entity.fields.map((field) => [field.name, field]));
        if (binding.operation === 'google_calendar.create') {
          for (const fieldName of ['summary', 'start', 'end']) if (!fields.has(fieldName) || !['string', 'date'].includes(fields.get(fieldName).type) || fields.get(fieldName).required !== true) issues.push(`Google Calendar create action '${binding.event}' requires required string/date field '${fieldName}'.`);
        }
        if (binding.successScreen !== undefined && (typeof binding.successScreen !== 'string' || !FLOW_ID.test(binding.successScreen))) issues.push(`Action '${binding.event}' has an invalid success screen id.`);
        continue;
      }
      if (binding.idField !== undefined && (typeof binding.idField !== 'string' || (binding.idField !== 'id' && !FIELD_NAME.test(binding.idField)))) issues.push(`Action '${binding.event}' uses an invalid id field key.`);
      if (binding.filterFields !== undefined && (!Array.isArray(binding.filterFields) || binding.filterFields.some((field) => typeof field !== 'string' || !entity.fields.some((definition) => definition.name === field)))) issues.push(`Action '${binding.event}' uses an unknown filter field.`);
      if (binding.successScreen !== undefined && (typeof binding.successScreen !== 'string' || !FLOW_ID.test(binding.successScreen))) issues.push(`Action '${binding.event}' has an invalid success screen id.`);
    }
    for (const binding of value) if (isRecord(binding) && binding.operation === 'ai.run' && isRecord(binding.aiTask)) {
      issues.push(...validateTaskInputBindings(binding, taskMap));
    }
    return { valid: issues.length === 0, issues: [...new Set(issues)], bindings: structuredClone(value) };
  } catch {
    return { valid: false, issues: ['Action bindings have a malformed or unsupported shape.'] };
  }
}

export function capabilitiesForBindings(bindings) {
  const capabilities = new ActionCapabilityRegistry();
  if (Array.isArray(bindings)) for (const binding of bindings) {
    if (isRecord(binding) && typeof binding.event === 'string' && /^[a-z][a-z0-9_.:-]{0,127}$/.test(binding.event)) capabilities.register(binding.event);
  }
  return capabilities;
}

export function validateAppletProposal(value) {
  try {
    const issues = [];
    if (!isRecord(value)) return { valid: false, issues: ['Proposal must be an object.'] };
    if (value.theme !== undefined && !isAppThemePreset(value.theme)) issues.push('Proposal theme must be a registered app preset.');
    if (value.appIcon !== undefined && !isAppIconId(value.appIcon)) issues.push('Proposal app icon must be a registered Space Mango app icon.');
    if (!isText(value.name, 80)) issues.push('Proposal name is required and must be at most 80 characters.');
    if (!isText(value.summary, 600)) issues.push('Proposal summary is required and must be at most 600 characters.');
    const entityResult = validateEntities(value.entities);
    issues.push(...entityResult.issues);
    const bindingResult = validateActionBindings(value.actionBindings, entityResult.entities || []);
    issues.push(...bindingResult.issues);
    const capabilities = capabilitiesForBindings(bindingResult.bindings || []);
    const flowResult = validateFlowDocument(value.document, { actions: capabilities, requireRegisteredActions: true });
    if (!flowResult.valid) issues.push(...flowResult.issues.map((issue) => issue.message));
    else issues.push(...validateDocumentBindings(value.document, entityResult.entities || [], bindingResult.bindings || []));
    if (isRecord(value.document) && Array.isArray(value.document.revisions)) {
      for (const revision of value.document.revisions) {
        if (!isRecord(revision) || !isRecord(revision.screens) || !Array.isArray(revision.routes)) continue;
        for (const route of revision.routes) {
          if (!isRecord(route) || typeof route.event !== 'string') continue;
          const hasBinding = bindingResult.bindings?.some((binding) => isRecord(binding) && (
            binding.event === route.event ||
            (binding.operation !== 'none' && [`${binding.event}.succeeded`, `${binding.event}.failed`].includes(route.event))
          ));
          if (!hasBinding) {
            issues.push(`Route event '${route.event}' must refer to a registered host action or result event.`);
          }
        }
      }
    }
    if (issues.length) return { valid: false, issues };
    try {
      return { valid: true, issues: [], proposal: { name: value.name.trim(), summary: value.summary.trim(), theme: value.theme ?? selectAppTheme([value.name, value.summary].join(' ')), appIcon: value.appIcon ?? selectAppIcon([value.name, value.summary].join(' ')), document: structuredClone(value.document), entities: entityResult.entities, actionBindings: bindingResult.bindings } };
    } catch {
      return { valid: false, issues: ['Proposal must contain cloneable JSON data.'] };
    }
  } catch {
    return { valid: false, issues: ['Proposal has a malformed or unsupported shape.'] };
  }
}

export function validateAppletState(value) {
  try {
    const issues = [];
  if (!isRecord(value) || !isText(value.name, 80) || !isText(value.summary, 600) || !isRecord(value.document) || !isRecord(value.bindingsByRevision) || !isRecord(value.entitiesByRevision)) {
      return { valid: false, issues: ['Applet state is missing a name, summary, flow document, or per-revision host contracts.'] };
    }
    if (!Array.isArray(value.document.revisions) || value.document.revisions.length === 0 || value.document.revisions.length > 10_000) {
      return { valid: false, issues: ['Applet flow revisions must contain between 1 and 10000 entries.'] };
    }
    const revisionIds = new Set(value.document.revisions.map((revision) => revision?.id).filter((id) => typeof id === 'string'));
    if (value.appIcon !== undefined && !isAppIconId(value.appIcon)) issues.push('Applet app icon must be a registered Space Mango app icon.');
    if (value.themesByRevision !== undefined) {
      if (!isRecord(value.themesByRevision)) issues.push('Per-revision themes must be an object.');
      else for (const [revisionId, theme] of Object.entries(value.themesByRevision)) {
        if (!revisionIds.has(revisionId) || !isAppThemePreset(theme)) issues.push(`Invalid theme or unknown revision '${revisionId}'.`);
      }
    }
    for (const revisionId of revisionIds) {
      if (!Array.isArray(value.bindingsByRevision[revisionId])) issues.push(`Revision '${revisionId}' is missing its action bindings.`);
      const entityResult = validateEntities(value.entitiesByRevision[revisionId]);
      issues.push(...entityResult.issues.map((issue) => `Revision '${revisionId}': ${issue}`));
      const bindingResult = validateActionBindings(value.bindingsByRevision[revisionId], entityResult.entities || []);
      issues.push(...bindingResult.issues.map((issue) => `Revision '${revisionId}': ${issue}`));
    }
    for (const revisionId of [...Object.keys(value.bindingsByRevision), ...Object.keys(value.entitiesByRevision)]) {
      if (!revisionIds.has(revisionId)) issues.push(`Host contract refers to unknown flow revision '${revisionId}'.`);
    }
    const allBindings = [...new Map(Object.values(value.bindingsByRevision).flat().filter((binding) => isRecord(binding) && typeof binding.event === 'string').map((binding) => [binding.event, binding])).values()];
    const capabilities = capabilitiesForBindings(allBindings);
    const flowResult = validateFlowDocument(value.document, { actions: capabilities, requireRegisteredActions: true });
    if (!flowResult.valid) issues.push(...flowResult.issues.map((issue) => issue.message));
    else for (const revision of value.document.revisions) {
      if (!isRecord(revision) || !isRecord(revision.screens)) continue;
      const entityResult = validateEntities(value.entitiesByRevision[revision.id]);
      issues.push(...validateScreenBindings(revision.screens, entityResult.entities || [], revision.id, Array.isArray(value.bindingsByRevision[revision.id]) ? value.bindingsByRevision[revision.id] : []));
    }
    if (issues.length) return { valid: false, issues };
    try { return { valid: true, issues: [], state: structuredClone(value) }; }
    catch { return { valid: false, issues: ['Applet state must contain cloneable JSON data.'] }; }
  } catch {
    return { valid: false, issues: ['Applet state has a malformed or unsupported shape.'] };
  }
}

export function proposalToState(proposal) {
  const checked = validateAppletProposal(proposal);
  if (!checked.valid) throw Object.assign(new Error(`Proposal rejected: ${checked.issues.join(' ')}`), { status: 400, issues: checked.issues });
  const revision = checked.proposal.document.revisions.find((item) => item.id === checked.proposal.document.branches[checked.proposal.document.defaultBranch]);
  return {
    name: checked.proposal.name,
    summary: checked.proposal.summary,
    appIcon: checked.proposal.appIcon,
    document: checked.proposal.document,
    themesByRevision: { [revision.id]: checked.proposal.theme },
    bindingsByRevision: { [revision.id]: checked.proposal.actionBindings },
    entitiesByRevision: { [revision.id]: checked.proposal.entities }
  };
}

export function validateRecordInput(entity, input, { partial = false } = {}) {
  const issues = [];
  if (!isRecord(input)) return { valid: false, issues: ['Record input must be an object.'] };
  const allowed = new Map(entity.fields.map((field) => [field.name, field]));
  for (const key of Object.keys(input)) if (!allowed.has(key)) issues.push(`Field '${key}' is not declared by the entity schema.`);
  for (const field of entity.fields) {
    if (!Object.hasOwn(input, field.name)) {
      if (!partial && field.required) issues.push(`Field '${field.name}' is required.`);
      continue;
    }
    const value = input[field.name];
    const blankRequiredString = field.required && typeof value === 'string' && value.trim() === '';
    if (value === null || value === '' || blankRequiredString) {
      if (!partial && field.required) issues.push(`Field '${field.name}' is required.`);
      continue;
    }
    const ok = field.type === 'string' ? typeof value === 'string' : field.type === 'number' ? typeof value === 'number' && Number.isFinite(value) : field.type === 'boolean' ? typeof value === 'boolean' : isValidDateOnly(value);
    if (!ok) issues.push(`Field '${field.name}' must be a ${field.type}.`);
    if (ok && field.type === 'number' && field.minimum !== undefined) {
      const step = field.step ?? 1, steps = (value - field.minimum) / step;
      if (value < field.minimum || value > field.maximum) issues.push(`Field '${field.name}' must be between ${field.minimum} and ${field.maximum}.`);
      else if (!Number.isFinite(steps) || Math.abs(steps - Math.round(steps)) > 1e-9 * Math.max(1, Math.abs(steps))) issues.push(`Field '${field.name}' must follow increments of ${step} from ${field.minimum}.`);
    }
    if (typeof value === 'string' && value.length > 8192) issues.push(`Field '${field.name}' exceeds the 8192-character limit.`);
    if (field.options) {
      const matchesOption = field.options.some((option) => field.type === 'number' ? Number(option) === value : field.type === 'boolean' ? option === String(value) : option === value);
      if (!matchesOption) issues.push(`Field '${field.name}' must match one of its declared options.`);
    }
  }
  return { valid: issues.length === 0, issues, data: structuredClone(input) };
}

