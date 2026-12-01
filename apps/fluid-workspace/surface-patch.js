import { checkSchema } from './schema-check.js';
import { SURFACE_PROPOSAL_SCHEMA } from './surface-schema.js';
import { compileSurfaceProposal } from './domain.js';
const source = SURFACE_PROPOSAL_SCHEMA.properties;
const id = { type: 'string', minLength: 1, maxLength: 128 };
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const array = (items, maxItems = 128) => ({ type: 'array', maxItems, items });
export const KEYED_PATCH_SCHEMA = object({
  version: { type: 'integer', enum: [1] }, baseRevisionId: id,
  name: { type: ['string', 'null'], minLength: 1, maxLength: 80 }, summary: source.summary,
  upsertScreens: array(source.screens.items, 32), removeScreens: array(id, 32),
  upsertRoutes: source.routes, removeRoutes: array(object({ from: id, event: id })),
  upsertEntities: source.entities, removeEntities: array(id, 32),
  upsertFields: array(object({ entity: id, field: source.entities.items.properties.fields.items })),
  removeFields: array(object({ entity: id, field: id })),
  upsertActions: source.actionBindings, removeActions: array(id)
});
// Optional for old clients; null preserves the inherited appearance.
KEYED_PATCH_SCHEMA.properties.theme = { ...source.theme, type: ['string', 'null'], enum: [...source.theme.enum, null] };
const routeKey = route => `${route.from}\u0000${route.event}`;

export function buildPatchContext(current, maxChars = 24000) {
  const context = { baseRevisionId: current.baseRevisionId, name: current.name, theme: current.theme ?? 'midnight', activeScreenId: current.activeScreenId, manifest: {
    screens: current.screens.map(screen => screen.id), entities: current.entities.map(entity => entity.name),
    actions: current.actionBindings.map(action => action.event), routes: current.routes.map(({ from, event }) => ({ from, event }))
  }, screens: [], entities: [], actionBindings: [], routes: [], omitted: {} };
  if (JSON.stringify(context).length > maxChars / 2) throw new Error('Flow manifest exceeds the refinement context budget. Use a smaller flow.');
  const active = current.screens.find(screen => screen.id === current.activeScreenId);
  const prioritize = (values, predicate) => [...values.filter(predicate), ...values.filter(value => !predicate(value))];
  const candidates = {
    screens: prioritize(current.screens, screen => screen.id === current.activeScreenId),
    entities: prioritize(current.entities, entity => active?.intent.includes(`viewModel.${entity.name}`)),
    actionBindings: prioritize(current.actionBindings, action => active?.intent.includes(`;${action.event}`)),
    routes: prioritize(current.routes, route => route.from === current.activeScreenId)
  };
  // Round-robin exact objects; never truncate a screen string or a field contract.
  for (let index = 0; index < 128; index++) for (const [key, values] of Object.entries(candidates)) {
    if (!values[index]) continue;
    context[key].push(structuredClone(values[index]));
    if (JSON.stringify(context).length > maxChars - 1000) context[key].pop();
  }
  for (const key of Object.keys(candidates)) context.omitted[key] = candidates[key].length - context[key].length;
  return context;
}

export function compileKeyedPatch(patch, current, context = buildPatchContext(current)) {
  const reject = message => { throw new Error(message); };
  try {
    const schemaIssues = checkSchema(patch, KEYED_PATCH_SCHEMA);
    if (schemaIssues.length) return { valid: false, failureKind: 'validation', issues: schemaIssues };
    if (!patch || typeof patch !== 'object' || !KEYED_PATCH_SCHEMA.required.every(key => Object.hasOwn(patch, key)) || Object.keys(patch).some(key => !Object.hasOwn(KEYED_PATCH_SCHEMA.properties, key)) || patch.version !== 1) reject('Expected the version 1 keyed patch fields.');
    if (patch.baseRevisionId !== current.baseRevisionId) reject('Patch base revision is stale. Reload before refining.');
    for (const [key, schema] of Object.entries(KEYED_PATCH_SCHEMA.properties)) if (schema.type === 'array' && (!Array.isArray(patch[key]) || patch[key].length > schema.maxItems)) reject(`${key} must be a bounded array.`);
    const merge = (original, upserts, removals, key, offered, kind) => {
      const map = new Map(original.map(item => [key(item), structuredClone(item)]));
      const allowed = new Set(offered.map(key));
      const touched = new Set();
      for (const [item, remove] of [...removals.map(item => [item, true]), ...upserts.map(item => [item, false])]) {
        const identifier = remove ? item : key(item);
        if (typeof identifier !== 'string' || touched.has(identifier)) reject(`${kind}: invalid, duplicated or conflicting edit.`);
        touched.add(identifier);
        if (map.has(identifier) && !allowed.has(identifier)) reject(`${kind}: the target was omitted from context. Open its screen before editing.`);
        if (remove) { if (!map.delete(identifier)) reject(`${kind}: cannot remove an unknown target.`); }
        else map.set(identifier, structuredClone(item));
      }
      return [...map.values()];
    };
    const screens = merge(current.screens, patch.upsertScreens, patch.removeScreens, x => x.id, context.screens, 'screen');
    const routes = merge(current.routes, patch.upsertRoutes, patch.removeRoutes.map(routeKey), routeKey, context.routes, 'route');
    const actionBindings = merge(current.actionBindings, patch.upsertActions, patch.removeActions, x => x.event, context.actionBindings, 'action');
    // Entity upserts merge fields by name. Deletion requires removeFields explicitly.
    const entityUpserts = patch.upsertEntities.map(entity => {
      const old = current.entities.find(item => item.name === entity.name);
      if (!old) return entity;
      if (new Set(entity.fields.map(field => field.name)).size !== entity.fields.length) reject('Duplicate entity field edit.');
      const fields = new Map(old.fields.map(field => [field.name, field]));
      for (const field of entity.fields) fields.set(field.name, field);
      return { ...entity, fields: [...fields.values()] };
    });
    const entities = merge(current.entities, entityUpserts, patch.removeEntities, x => x.name, context.entities, 'entity');
    const touchedFields = new Set(patch.upsertEntities.flatMap(entity => entity.fields.map(field => `${entity.name}.${field.name}`)));
    for (const [change, remove] of [...patch.removeFields.map(change => [change, true]), ...patch.upsertFields.map(change => [change, false])]) {
      const entity = entities.find(item => item.name === change.entity);
      if (!entity || !context.entities.some(item => item.name === entity.name)) reject('Field target requires an existing, fully supplied entity contract.');
      const name = remove ? change.field : change.field.name;
      const key = `${entity.name}.${name}`;
      if (touchedFields.has(key)) reject('Field edit is duplicated or conflicts with an entity edit.');
      touchedFields.add(key);
      const index = entity.fields.findIndex(field => field.name === name);
      if (remove) { if (index < 0) reject('Cannot remove an unknown field.'); entity.fields.splice(index, 1); }
      else {
        if (typeof change.field.required !== 'boolean' || !Object.hasOwn(change.field, 'options')) reject('Field edits must include exact required and options contracts.');
        if (index < 0) entity.fields.push(change.field); else entity.fields[index] = change.field;
      }
    }
    for (const entity of patch.upsertEntities) for (const field of entity.fields) if (typeof field.required !== 'boolean' || !Object.hasOwn(field, 'options')) reject('Entity field edits must include exact required and options contracts.');
    return compileSurfaceProposal({ name: patch.name ?? current.name, summary: patch.summary, theme: patch.theme ?? current.theme ?? 'midnight', screens, routes, entities, actionBindings }, { flowId: current.flowId });
  } catch (error) { return { valid: false, issues: [error instanceof Error ? error.message : 'Malformed keyed patch.'], failureKind: 'validation' }; }
}
