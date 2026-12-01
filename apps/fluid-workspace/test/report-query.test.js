import test from 'node:test';
import assert from 'node:assert/strict';
import { executeReportQuery, validateReportQuery } from '../report-query.js';
import { compileTaskSpec } from '../task-spec.js';
import { taskSpecs } from './fixtures/task-specs.js';
export const query = overrides => ({ where: [], timeZone: 'UTC', groupBy: null, aggregates: [], orderBy: [], offset: 0, limit: 100, ...overrides });
test('numeric low-stock filtering is numeric rather than substring matching and reports paging explicitly', () => {
  const entity = taskSpecs[0].resources[0];
  const result = executeReportQuery([{ name: 'Low', quantity: 2 }, { name: 'High', quantity: 20 }, { name: 'Lowest', quantity: 1 }], query({ where: [{ field: 'quantity', op: 'lt', value: 5 }], orderBy: [{ field: 'quantity', direction: 'asc' }], limit: 1 }), entity);
  assert.equal(result.rows[0].name, 'Lowest');
  assert.equal(result.matched, 2); assert.equal(result.hasMore, true);
});
test('monthly totals and timezone-aware overdue filters match seeded truth', () => {
  const expenses = taskSpecs[1].resources[0];
  const result = executeReportQuery([{ amount: 10, date: '2026-01-31' }, { amount: 15, date: '2026-01-01' }, { amount: 7, date: '2026-02-01' }], query({ groupBy: { field: 'date', bucket: 'month' }, aggregates: [{ op: 'sum', field: 'amount', as: 'total' }], orderBy: [{ field: 'date', direction: 'asc' }] }), expenses);
  assert.deepEqual(result.rows, [{ date: '2026-01', total: 25 }, { date: '2026-02', total: 7 }]);
  const overdue = executeReportQuery([{ name: 'Due yesterday', due: '2026-01-31', status: 'Open' }, { name: 'Today', due: '2026-02-01', status: 'Open' }, { name: 'Finished', due: '2026-01-20', status: 'Done' }], query({ timeZone: 'Asia/Kolkata', where: [{ field: 'due', op: 'lt', value: '$today' }, { field: 'status', op: 'ne', value: 'Done' }] }), taskSpecs[2].resources[0], { now: new Date('2026-01-31T20:00:00Z') });
  assert.deepEqual(overdue.rows.map(row => row.name), ['Due yesterday']);
});
test('report contracts reject invalid types, aliases, date semantics, SQL and out-of-range pages', () => {
  const entity = taskSpecs[1].resources[0];
  for (const invalid of [
    query({ where: [{ field: 'amount', op: 'lt', value: '5' }] }),
    query({ groupBy: { field: 'merchant', bucket: 'month' }, aggregates: [{ op: 'count', field: null, as: 'count' }] }),
    query({ where: [{ field: 'date', op: 'eq', value: '2026-02-30' }] }),
    query({ limit: 1000 }), query({ sql: 'SELECT *' }), query({ timeZone: 'invented/zone' })
  ]) assert.ok(validateReportQuery(invalid, entity).length);
});
test('compiler binds report tables, metrics, chart and export to query output schemas', () => {
  const spec = structuredClone(taskSpecs[1]);
  spec.resources[0].reports = [{ id: 'monthly', label: 'Monthly totals', query: query({ groupBy: { field: 'date', bucket: 'month' }, aggregates: [{ op: 'sum', field: 'amount', as: 'total' }] }) }];
  const result = compileTaskSpec(spec);
  assert.equal(result.valid, true, result.issues.join(' '));
  assert.ok(result.proposal.document.revisions[0].screens['expenses.report.monthly']);
  const binding = result.proposal.actionBindings.find(binding => binding.event === 'report.expenses_monthly');
  assert.equal(binding.resultKey, 'expenses_monthly');
});
