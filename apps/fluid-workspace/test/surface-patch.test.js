import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockProposal } from '../agent.js';
import { buildPatchContext, compileKeyedPatch } from '../surface-patch.js';
function setup() {
  const proposal = createMockProposal('Tracker');
  const revision = proposal.document.revisions[0];
  const current = { flowId: proposal.document.id, baseRevisionId: revision.id, name: proposal.name, summary: proposal.summary, activeScreenId: 'overview', screens: Object.values(revision.screens), routes: revision.routes, entities: proposal.entities, actionBindings: proposal.actionBindings };
  const patch = { version: 1, baseRevisionId: revision.id, name: null, summary: 'Edit only one label', upsertScreens: [], removeScreens: [], upsertRoutes: [], removeRoutes: [], upsertEntities: [], removeEntities: [], upsertFields: [], removeFields: [], upsertActions: [], removeActions: [] };
  return { current, patch };
}
test('keyed field edit preserves unrelated screens, routes, choices and action parameters', () => {
  const { current, patch } = setup();
  patch.upsertFields = [{ entity: 'items', field: { ...current.entities[0].fields[0], label: 'Item title', options: null } }];
  const before = structuredClone(current);
  const result = compileKeyedPatch(patch, current);
  assert.equal(result.valid, true, result.issues.join(' '));
  assert.deepEqual(result.proposal.document.revisions[0].routes, current.routes);
  assert.deepEqual(result.proposal.actionBindings, current.actionBindings);
  assert.deepEqual(result.proposal.entities[0].fields[1], current.entities[0].fields[1]);
  assert.equal(result.proposal.entities[0].fields[0].required, true);
  assert.deepEqual(current, before);
});
test('stale revisions, conflicting edits and edits to omitted context are rejected atomically', () => {
  const { current, patch } = setup();
  assert.equal(compileKeyedPatch({ ...patch, baseRevisionId: 'old' }, current).valid, false);
  const context = buildPatchContext(current);
  context.screens = context.screens.filter(screen => screen.id !== 'overview');
  assert.equal(compileKeyedPatch({ ...patch, upsertScreens: [current.screens[0]] }, current, context).valid, false);
  assert.equal(compileKeyedPatch({ ...patch, removeScreens: ['overview'], upsertScreens: [current.screens[0]] }, current).valid, false);
  assert.equal(compileKeyedPatch({ ...patch, upsertFields: [{ entity: 'items', field: { name: 'name', label: 'New', type: 'string' } }] }, current).valid, false);
});
test('bounded patch context contains exact objects or explicit omissions, never truncated grammar', () => {
  const { current } = setup();
  for (let i = 0; i < 20; i++) current.screens.push({ id: `long_${i}`, title: 'Long screen', intent: `box-'${'long '.repeat(1500)}'` });
  const context = buildPatchContext(current);
  assert.ok(JSON.stringify(context).length <= 24000);
  assert.ok(context.omitted.screens > 0);
  for (const screen of context.screens) assert.deepEqual(screen, current.screens.find(item => item.id === screen.id));
  assert.deepEqual(context.entities[0], current.entities[0]);
});
