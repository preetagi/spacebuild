const field = (name, type = 'string', options = null) => ({ name, label: name[0].toUpperCase() + name.slice(1), type, required: true, options });
export const taskSpecs = [
  { name: 'Inventory', entity: 'assets', fields: [field('name'), field('quantity', 'number'), field('location')] },
  { name: 'Expenses', entity: 'expenses', fields: [field('merchant'), field('amount', 'number'), field('date', 'date'), field('approved', 'boolean')] },
  { name: 'Follow-ups', entity: 'customers', fields: [field('name'), field('due', 'date'), field('status', 'string', ['Open', 'Done'])] }
].map(({ name, entity, fields }) => ({ version: 1, status: 'ready', name, summary: `Manage ${name.toLowerCase()}`, resources: [{ name: entity, label: name, source: 'local', reports: [], fields, operations: ['list', 'get', 'create', 'update', 'archive', 'export'] }], initialResource: entity, initialView: 'list' }));

export const kneePainTaskSpec = {
  version: 1, status: 'ready', name: 'Knee pain check-ins', summary: 'Record knee pain and review monthly averages.',
  resources: [{
    name: 'knee_checkins', label: 'Knee pain check-ins', source: 'local', operations: ['list', 'get', 'create', 'update', 'archive', 'export'],
    fields: [
      field('reported_on', 'date'),
      { name: 'pain_score', label: 'Pain score (0 = no pain, 10 = worst pain)', type: 'number', required: true, options: null, minimum: 0, maximum: 10, step: 1 },
      { name: 'activity', label: 'Activity', type: 'string', required: false, options: null },
      { name: 'notes', label: 'Notes', type: 'string', required: false, options: null }
    ],
    reports: [{
      id: 'monthly', label: 'Monthly pain trend',
      query: {
        where: [], timeZone: 'UTC', groupBy: { field: 'reported_on', bucket: 'month' },
        aggregates: [{ op: 'avg', field: 'pain_score', as: 'average_pain' }, { op: 'count', field: null, as: 'check_ins' }],
        orderBy: [{ field: 'reported_on', direction: 'asc' }], offset: 0, limit: 100
      }
    }]
  }],
  initialResource: 'knee_checkins', initialView: 'create'
};
