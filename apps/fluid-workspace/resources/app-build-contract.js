import Ajv from 'ajv';
import { LayoutParser } from 'zero-dom-virtual-layout';
import { compileSurfaceProposal, normalizeAiInputBindings, normalizeAiTaskDeclarations, CONNECTOR_OPERATIONS, TOOL_OPERATIONS } from '../domain.js';
import { SURFACE_PROPOSAL_SCHEMA } from '../surface-schema.js';

const ajv = new Ajv({ allErrors: true, strict: false });
const blueprintValidators = new Map();
const flowIdPattern = '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$';
const eventPattern = '^[a-z][a-z0-9_.:-]{0,127}$';
export const APP_SCREEN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['id', 'title', 'intent'],
  properties: {
    id: { type: 'string', pattern: flowIdPattern },
    title: { type: 'string', minLength: 1, maxLength: 512 },
    intent: { type: 'string', minLength: 1, maxLength: 8192 },
  },
};
export const APP_BLUEPRINT_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'summary', 'screens', 'routes', 'entities', 'actionBindings'],
  properties: {
    name: SURFACE_PROPOSAL_SCHEMA.properties.name,
    theme: SURFACE_PROPOSAL_SCHEMA.properties.theme,
    appIcon: SURFACE_PROPOSAL_SCHEMA.properties.appIcon,
    summary: SURFACE_PROPOSAL_SCHEMA.properties.summary,
    aiTasks: SURFACE_PROPOSAL_SCHEMA.properties.aiTasks,
    screens: {
      type: 'array', minItems: 1, maxItems: 32,
      items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'title', 'purpose', 'actions', 'entities'],
        properties: {
          id: { type: 'string', pattern: flowIdPattern },
          title: { type: 'string', minLength: 1, maxLength: 512 },
          purpose: { type: 'string', minLength: 1, maxLength: 1600, description: 'Describe the user outcome and any screen-specific behavior. Routine browse, list, create/edit form, report, navigation, and empty-state screens are composed by the host.' },
          layout: { type: 'string', enum: ['inherited', 'custom'], description: 'Omit this field or choose inherited for routine data, form, report, navigation, and empty-state screens; the host composes them without a screen-model call. Choose custom only when the screen needs a distinct composition that cannot be expressed by those standard blocks. Domain-specific fields, actions, and copy do not by themselves require custom layout.' },
          actions: { type: 'array', uniqueItems: true, maxItems: 128, items: { type: 'string', pattern: eventPattern }, description: 'User-triggered action events this screen must expose, including navigation and CRUD controls.' },
          entities: { type: 'array', uniqueItems: true, maxItems: 32, items: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' }, description: 'Exact entity names this screen reads or writes.' },
        },
      },
    },
    routes: SURFACE_PROPOSAL_SCHEMA.properties.routes,
    entities: SURFACE_PROPOSAL_SCHEMA.properties.entities,
    actionBindings: SURFACE_PROPOSAL_SCHEMA.properties.actionBindings,
  },
};
const screenValidator = ajv.compile(APP_SCREEN_SCHEMA);

export function blueprintSchemaFor(providerCapabilities = []) {
  const schema = structuredClone(APP_BLUEPRINT_SCHEMA);
  const provider = new Set(providerCapabilities);
  schema.properties.actionBindings.items.properties.operation.enum = [...TOOL_OPERATIONS]
    .filter((operation) => CONNECTOR_OPERATIONS.has(operation) ? provider.has(operation) : !operation.startsWith('google_') || provider.has(operation));
  return schema;
}

export const placeholderScreen = (screen) => ({ id: screen.id, title: screen.title, intent: "card-[ heading-'Preparing this screen';1 box-'This part of your app is still being built.' ]" });
export function completeSurface(blueprint, screens = {}) {
  return {
    name: blueprint.name, summary: blueprint.summary,
    ...(blueprint.theme !== undefined ? { theme: blueprint.theme } : {}),
    ...(blueprint.appIcon !== undefined ? { appIcon: blueprint.appIcon } : {}),
    ...(blueprint.aiTasks !== undefined ? { aiTasks: blueprint.aiTasks } : {}),
    screens: blueprint.screens.map((screen) => screens[screen.id] || placeholderScreen(screen)),
    routes: blueprint.routes, entities: blueprint.entities, actionBindings: blueprint.actionBindings,
  };
}
export function compileAppSurface(blueprint, screens, flowId) {
  return compileSurfaceProposal(completeSurface(blueprint, screens), { flowId });
}
export function screenNodes(intent) {
  const nodes = [];
  const visit = (items) => {
    for (const node of items) {
      nodes.push(node);
      if (Array.isArray(node.children)) visit(node.children);
    }
  };
  try { visit(new LayoutParser().parse(intent).nodes); } catch {}
  return nodes;
}
export function buttonEvents(intent) {
  return new Set(screenNodes(intent).flatMap((node) => node.type === 'button' ? [node.actionCallback] : node.type === 'link' ? [node.action] : node.type === 'dialog' && node.closeAction ? [node.closeAction] : []));
}
const baseEvent = (event) => event.replace(/\.(succeeded|failed)$/, '');

export function routeDiagnostics(blueprint, screens = null) {
  const issues = [];
  const ids = new Set(blueprint.screens.map((screen) => screen.id));
  const bindings = new Map(blueprint.actionBindings.map((binding) => [binding.event, binding]));
  const events = new Map(blueprint.screens.map((screen) => [screen.id, screens ? buttonEvents(screens[screen.id]?.intent || '') : null]));
  const keys = new Set();
  const validRoutes = [];
  for (const route of blueprint.routes) {
    const key = route.from + '\u0000' + route.event;
    if (keys.has(key)) issues.push({ code: 'duplicate-route', ...route });
    keys.add(key);
    if (!ids.has(route.from) || !ids.has(route.to)) {
      issues.push({ code: 'unknown-screen', ...route });
      continue;
    }
    const event = baseEvent(route.event);
    const bound = bindings.has(route.event) || bindings.has(event);
    const buttons = events.get(route.from);
    const linked = !screens || buttons.has(route.event) || buttons.has(event);
    if (!bound) issues.push({ code: 'unbound-route', ...route });
    if (!linked) issues.push({ code: 'missing-screen-link', ...route });
    if (bound && linked) validRoutes.push(route);
  }
  const start = blueprint.screens[0]?.id;
  const reachable = new Set(start ? [start] : []);
  let changed = true;
  while (changed) {
    changed = false;
    for (const route of validRoutes) if (reachable.has(route.from) && !reachable.has(route.to)) {
      reachable.add(route.to); changed = true;
    }
  }
  for (const screen of blueprint.screens) if (!reachable.has(screen.id)) {
    issues.push({ code: 'unreachable-screen', from: start, event: null, to: screen.id });
  }
  return issues;
}

export function describeRouteIssue(issue) {
  const link = `${issue.from || 'a screen'} / ${issue.event || 'navigation'}`;
  if (issue.code === 'unreachable-screen') return `Screen '${issue.to}' cannot be reached from the first screen. Preserve it and add a registered navigation path.`;
  if (issue.code === 'missing-screen-link') return `${link} needs a visible button to reach '${issue.to}'.`;
  if (issue.code === 'unbound-route') return `${link} has no registered action binding.`;
  if (issue.code === 'duplicate-route') return `${link} has multiple destinations; use distinct event names.`;
  return `${link} references an unknown screen.`;
}

export function validateAppBlueprint(blueprint, { providerCapabilities = [], flowId = 'build_preflight' } = {}) {
  const key = [...new Set(providerCapabilities.filter((operation) => TOOL_OPERATIONS.has(operation)))].sort().join(',');
  let schemaCheck = blueprintValidators.get(key);
  if (!schemaCheck) {
    schemaCheck = ajv.compile(blueprintSchemaFor(providerCapabilities));
    blueprintValidators.set(key, schemaCheck);
  }
  if (!schemaCheck(blueprint)) {
    return { valid: false, routeIssues: [], issues: (schemaCheck.errors || []).map((error) => `${error.instancePath || '/'}: ${error.message}`) };
  }
  const issues = [];
  const ids = blueprint.screens.map((screen) => screen.id);
  if (new Set(ids).size !== ids.length) issues.push('Screen identifiers must be unique.');
  const entities = new Set(blueprint.entities.map((entity) => entity.name));
  const bindings = new Map(blueprint.actionBindings.map((binding) => [binding.event, binding]));
  const assigned = new Set();
  for (const screen of blueprint.screens) {
    for (const entity of screen.entities) if (!entities.has(entity)) issues.push(`Screen '${screen.id}' uses undeclared entity '${entity}'.`);
    for (const event of screen.actions) {
      assigned.add(event);
      const binding = bindings.get(event);
      if (!binding) issues.push(`Screen '${screen.id}' assigns unregistered action '${event}'.`);
      else if (binding.entity && !screen.entities.includes(binding.entity)) issues.push(`Screen '${screen.id}' must declare action '${event}' entity '${binding.entity}'.`);
    }
    for (const route of blueprint.routes.filter((route) => route.from === screen.id)) {
      if (!screen.actions.includes(baseEvent(route.event))) issues.push(`Screen '${screen.id}' must expose route action '${baseEvent(route.event)}'.`);
    }
  }
  for (const event of bindings.keys()) if (!assigned.has(event)) issues.push(`Action '${event}' has no assigned screen control.`);
  const routeIssues = routeDiagnostics(blueprint);
  const compiled = compileAppSurface(blueprint, {}, flowId);
  issues.push(...routeIssues.map(describeRouteIssue), ...(compiled.issues || []));
  return { valid: issues.length === 0, routeIssues, issues: [...new Set(issues)] };
}

export function screenRequirements(blueprint, descriptor) {
  const tasks = new Map(normalizeAiTaskDeclarations(blueprint.aiTasks).tasks.map((task) => [task.id, task]));
  const actions = blueprint.actionBindings.filter((binding) => descriptor.actions.includes(binding.event)).map((binding) => binding.operation === 'ai.run'
    ? { ...binding, aiTask: tasks.get(binding.taskId) || null, inputBindings: normalizeAiInputBindings(binding.inputBindings) }
    : binding);
  return {
    outgoing: blueprint.routes.filter((route) => route.from === descriptor.id),
    incoming: blueprint.routes.filter((route) => route.to === descriptor.id),
    allowedEvents: descriptor.actions,
    actions,
    aiTasks: [...new Map(actions.filter((action) => action.operation === 'ai.run' && action.aiTask).map((action) => [action.taskId, action.aiTask])).values()],
    entities: blueprint.entities.filter((entity) => descriptor.entities.includes(entity.name)),
  };
}

export function validateAppScreen(blueprint, screen, flowId = 'screen_preflight') {
  const descriptor = blueprint.screens.find((item) => item.id === screen.id);
  if (!descriptor) return { valid: false, issues: ['Screen identifier is not in the blueprint.'] };
  if (!screenValidator(screen)) return { valid: false, issues: (screenValidator.errors || []).map((error) => `${error.instancePath}: ${error.message}`) };
  const compiled = compileAppSurface(blueprint, { [screen.id]: screen }, flowId);
  const issues = [...(compiled.issues || [])];
  const events = buttonEvents(screen.intent);
  for (const event of events) if (!descriptor.actions.includes(event)) issues.push(`Button '${event}' is not assigned to this screen.`);
  for (const event of descriptor.actions) if (!events.has(event)) issues.push(`Add a visible control for assigned action '${event}'.`);
  const controls = new Set(screenNodes(screen.intent).filter((node) => ['input', 'textarea', 'select', 'range', 'checkbox', 'toggle'].includes(node.type)).map((node) => node.fieldKey));
  const nodes = screenNodes(screen.intent);
  for (const action of screenRequirements(blueprint, descriptor).actions) if (action.operation === 'create') {
    const entity = blueprint.entities.find((item) => item.name === action.entity);
    for (const field of entity?.fields || []) if (field.required && !controls.has(field.name)) {
      issues.push(`Create action '${action.event}' needs an input for required field '${field.name}' (${field.type}).`);
    }
  }
  for (const action of screenRequirements(blueprint, descriptor).actions) if (action.operation === 'ai.run' && action.aiTask) {
    const required = action.aiTask.inputSchema.required || [];
    for (const field of required) {
      if (Object.hasOwn(action.inputBindings || {}, field)) continue;
      const property = action.aiTask.inputSchema.properties?.[field];
      const control = nodes.find((node) => node.fieldKey === field && ['input', 'textarea', 'select', 'range', 'checkbox', 'toggle'].includes(node.type));
      if (field === action.aiTask.imageField) {
        if (!nodes.some((node) => node.type === 'input' && node.fieldKey === field && node.inputType === 'image')) issues.push(`AI task '${action.taskId}' needs image input '${field}' using input-<label>;<field>;image.`);
      } else if (!control) issues.push(`AI task '${action.taskId}' needs an input control or inputBinding for required field '${field}'.`);
      else {
        const fieldType = property?.type;
        const compatible = fieldType === 'string' ? ['input', 'textarea', 'select'].includes(control.type) && !(control.type === 'input' && control.inputType === 'image')
          : ['number', 'integer'].includes(fieldType) ? control.type === 'range' || control.type === 'input' && control.inputType === 'number'
            : fieldType === 'boolean' ? control.type === 'checkbox' || control.type === 'toggle' : false;
        if (!compatible) issues.push(`AI task '${action.taskId}' input '${field}' needs a control compatible with schema type '${fieldType}'.`);
      }
    }
  }
  return { valid: issues.length === 0, issues: [...new Set(issues)] };
}

export function compatibleScreens(blueprint, screens, flowId) {
  return Object.fromEntries(Object.entries(screens || {}).filter(([, screen]) => validateAppScreen(blueprint, screen, flowId).valid));
}
export function nextScreenIndex(blueprint, screens) {
  const next = blueprint.screens.findIndex((screen) => !screens[screen.id]);
  return next < 0 ? blueprint.screens.length : next;
}
