import { fieldControl, grammarString } from '../task-spec.js';
import { reportFields } from '../report-query.js';
import { screenRequirements } from './app-build-contract.js';

const button = (label, event, variant = 'secondary') => `button-${grammarString(label)};${event};${variant}`;

/** Inherit routine controls from semantic contracts. No domain names or per-app templates. */
export function composeInheritedScreen(blueprint, descriptor) {
  const contract = screenRequirements(blueprint, descriptor);
  const parts = [`heading-${grammarString(descriptor.title)};1`];
  const writeEntities = new Set(contract.actions.filter((action) => ['create', 'update', 'google_calendar.create'].includes(action.operation)).map((action) => action.entity));
  // The existing input runtime has one field map per screen. Split multi-entity forms in the blueprint.
  if (writeEntities.size > 1) return null;
  for (const entity of contract.entities) {
    const entityActions = contract.actions.filter((action) => action.entity === entity.name);
    const formOnly = entityActions.length > 0 && entityActions.every((action) => ['create', 'google_calendar.create'].includes(action.operation));
    const reportOnly = entityActions.length > 0 && entityActions.every((action) => ['report', 'export'].includes(action.operation));
    const columns = entity.fields.slice(0, 6).map((field) => field.name).join(',');
    if (!formOnly && !reportOnly) {
      parts.push(`search-${grammarString('Find ' + entity.label)};${entity.name}_query;viewModel.${entity.name};${grammarString(columns)}`);
      parts.push(`table-${grammarString(entity.label)};viewModel.${entity.name};${grammarString(columns || 'id')}`);
      parts.push(`metric-${grammarString(entity.label)};${grammarString('{{viewModel.' + entity.name + '.length}}')}`);
    }
    if (writeEntities.has(entity.name)) {
      if (!formOnly) parts.push(`heading-${grammarString('Edit ' + entity.label)};2`);
      parts.push(...entity.fields.map(fieldControl));
    }
  }
  const reportKeys = new Set();
  for (const action of contract.actions) {
    const entity = contract.entities.find((item) => item.name === action.entity);
    if (action.operation === 'ai.run' && action.aiTask) {
      const schema = action.aiTask.inputSchema;
      const required = new Set(schema.required || []);
      const injected = new Set(Object.keys(action.inputBindings || {}));
      for (const [field, definition] of Object.entries(schema.properties || {})) {
        if ((!required.has(field) && field !== action.aiTask.imageField) || injected.has(field)) continue;
        const label = definition.description || field.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
        if (field === action.aiTask.imageField) parts.push(`input-${grammarString(label)};${field};image`);
        else if (Array.isArray(definition.enum) && definition.enum.every((item) => typeof item === 'string')) parts.push(`select-${grammarString(label)};${field};${grammarString(definition.enum.join(','))}`);
        else if (definition.type === 'boolean') parts.push(`checkbox-${grammarString(label)};${field};false`);
        else if (['string', 'number', 'integer'].includes(definition.type)) parts.push(`input-${grammarString(label)};${field};${definition.format === 'date' ? 'date' : ['number', 'integer'].includes(definition.type) ? 'number' : 'text'}`);
        else return null;
      }
      const taskId = action.taskId;
      const emitOutput = (definition, path, label, depth = 0) => {
        if (depth > 8) return;
        if (definition.type === 'object') {
          for (const [key, child] of Object.entries(definition.properties || {})) emitOutput(child, `${path}.${key}`, child.description || key.replaceAll('_', ' '), depth + 1);
        } else if (definition.type === 'array' && definition.items?.type === 'string') {
          parts.push(`list-${grammarString(label)};viewModel.aiTasks.${taskId}.${path}`);
        } else if (['string', 'number', 'integer', 'boolean'].includes(definition.type)) {
          parts.push(`box-${grammarString(`${label}: {{viewModel.aiTasks.${taskId}.${path}}}`)}`);
        }
      };
      for (const [field, definition] of Object.entries(action.aiTask.outputSchema.properties || {})) {
        emitOutput(definition, field, definition.description || field.replaceAll('_', ' '));
      }
    }
    if (action.query && action.resultKey && entity && !reportKeys.has(action.resultKey)) {
      reportKeys.add(action.resultKey);
      const columns = reportFields(action.query, entity).map((field) => field.name).join(',');
      parts.push(`table-${grammarString(entity.label + ' report')};viewModel.reports.${action.resultKey};${grammarString(columns)}`);
      parts.push(`box-${grammarString('Matching records: {{viewModel.reportInfo.' + action.resultKey + '.matched}}. More results: {{viewModel.reportInfo.' + action.resultKey + '.hasMore}}')}`);
      parts.push("input-'Page offset';_reportOffset;number");
    }
    const route = contract.outgoing.find((item) => item.event.replace(/\.(succeeded|failed)$/, '') === action.event);
    const target = blueprint.screens.find((screen) => screen.id === route?.to);
    const labels = {
      none: target?.title || blueprint.screens.find((screen) => screen.id === action.successScreen)?.title || 'Continue',
      list: 'Refresh', get: 'Open selected', create: 'Add', update: 'Save changes', archive: 'Archive selected',
      report: 'Run report', export: 'Export', 'google_calendar.list': 'Refresh calendar',
      'google_calendar.create': 'Add event', 'google_tasks.list': 'Refresh tasks',
      'google_tasks.get': 'Open selected', 'google_tasks.complete': 'Complete selected',
      'slack.conversations.list': 'Refresh conversations', 'notion.search': 'Search pages',
      'github.repositories.list': 'Refresh repositories', 'microsoft365.calendar.list': 'Refresh calendar',
      'google_drive.files.list': 'Refresh files', 'dropbox.files.list': 'Refresh files',
      'linear.issues.list': 'Refresh issues', 'trello.boards.list': 'Refresh boards',
      'jira.issues.search': 'Search issues', 'airtable.bases.list': 'Refresh bases',
      'hubspot.contacts.list': 'Refresh contacts', 'zoom.meetings.list': 'Refresh meetings',
      'ai.run': 'Run',
    };
    const operationLabel = labels[action.operation];
    if (!operationLabel) return null;
    const label = action.operation === 'none' ? operationLabel : `${operationLabel}${entity ? ' ' + entity.label : ''}`;
    parts.push(button(label, action.event, ['archive'].includes(action.operation) ? 'danger' : ['create', 'ai.run'].includes(action.operation) ? 'primary' : 'secondary'));
  }
  return { id: descriptor.id, title: descriptor.title, intent: 'card-[ ' + parts.join(' ') + ' ]' };
}
