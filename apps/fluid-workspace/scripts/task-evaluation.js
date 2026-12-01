import { executeReportQuery } from '../report-query.js';
const simple = [
  ['assets', 'office equipment', ['name', 'quantity', 'location']],
  ['books', 'books I lend to friends', ['title', 'borrower', 'due']],
  ['contacts', 'professional contacts', ['name', 'email', 'company']],
  ['expenses', 'my expenses', ['merchant', 'amount', 'date']],
  ['habits', 'daily habits', ['name', 'date', 'done']],
  ['tasks', 'team tasks', ['title', 'owner', 'status']],
  ['plants', 'houseplants', ['name', 'location', 'watered']],
  ['orders', 'small shop orders', ['customer', 'quantity', 'status']],
  ['equipment', 'equipment repairs', ['name', 'issue', 'status']],
  ['candidates', 'job candidates', ['name', 'role', 'stage']],
  ['supplies', 'office supplies', ['name', 'quantity', 'category']],
  ['customers', 'customer follow-ups', ['name', 'due', 'status']],
  ['events', 'local event planning', ['title', 'date', 'location']],
  ['subscriptions', 'subscriptions I track manually', ['name', 'amount', 'due']],
  ['projects', 'project milestones', ['title', 'owner', 'date']],
  ['courses', 'courses I am taking', ['title', 'status', 'progress']],
  ['tickets', 'support tickets stored locally', ['title', 'priority', 'status']]
].map(([id, description, fields]) => ({ id, prompt: `Create a local workspace to track ${description}. Use fields ${fields.join(', ')}. I need to add records, browse and select one to edit, and export them.`, fields, operations: ['list', 'create', 'get', 'update', 'export'] }));
export const TASK_EVALUATION_SUITE = [...simple,
  { id: 'low-stock', prompt: 'Create a local inventory workspace with name and numeric quantity. Let me add and update items, and show a low-stock report of items with quantity below 5.', fields: ['name', 'quantity'], operations: ['list', 'create', 'update'], report: 'low-stock' },
  { id: 'monthly-expenses', prompt: 'Create a local expense workspace with merchant, numeric amount, and date. Let me add expenses and show monthly totals of amount grouped by date.', fields: ['merchant', 'amount', 'date'], operations: ['list', 'create'], report: 'monthly' },
  { id: 'overdue-followups', prompt: 'Create a local follow-up workspace with name, due date, and status (Open or Done). Let me add and update records. Show overdue open follow-ups before today, using UTC.', fields: ['name', 'due', 'status'], operations: ['list', 'create', 'update'], report: 'overdue' }
];
export function evaluateTaskContract(proposal, task) {
  const issues = [];
  const entity = proposal?.entities?.find(entity => task.fields.every(name => entity.fields.some(field => field.name.toLowerCase() === name)));
  if (!entity) return { passed: false, issues: ['Expected explicitly requested fields are absent.'] };
  for (const operation of task.operations) if (!proposal.actionBindings.some(binding => binding.entity === entity.name && binding.operation === operation)) issues.push(`Missing requested ${operation} operation.`);
  if (task.report) {
    const queries = proposal.actionBindings.filter(binding => binding.entity === entity.name && binding.operation === 'report' && binding.query);
    let matched = false;
    for (const binding of queries) {
      try {
        const rows = task.report === 'low-stock' ? [{ name: 'Low', quantity: 2 }, { name: 'High', quantity: 20 }]
          : task.report === 'monthly' ? [{ merchant: 'A', date: '2026-01-01', amount: 10 }, { merchant: 'B', date: '2026-01-31', amount: 15 }, { merchant: 'C', date: '2026-02-01', amount: 7 }]
            : [{ name: 'Overdue', due: '2026-01-01', status: 'Open' }, { name: 'Future', due: '2026-03-01', status: 'Open' }, { name: 'Done', due: '2026-01-01', status: 'Done' }];
        const result = executeReportQuery(rows, binding.query, entity, { now: new Date('2026-02-01T12:00:00Z') }).rows;
        matched ||= task.report === 'low-stock' ? result.length === 1 && result[0].name === 'Low'
          : task.report === 'overdue' ? result.length === 1 && result[0].name === 'Overdue'
            : result.length === 2 && result.some(row => Object.values(row).includes(25)) && result.some(row => Object.values(row).includes(7));
      } catch {}
    }
    if (!matched) issues.push('No report produced the expected seeded business result.');
  }
  return { passed: issues.length === 0, issues };
}
