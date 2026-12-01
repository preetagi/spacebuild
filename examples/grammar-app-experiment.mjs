import {
  ActionCapabilityRegistry,
  AgentOutputValidator,
  FlowRuntime,
  InterfaceRuntime,
  LayoutParser
} from '../dist/index.js';
import { BUSINESS_APP_KIT } from '../dist/kits/business.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';
import { GRAMMAR_APP_SCENARIOS } from './grammar-app-scenarios.mjs';

const widths = [360, 760];
const kits = [GENERAL_APP_KIT, BUSINESS_APP_KIT];

function fakeCanvas() {
  return {
    fillRect() {}, strokeRect() {}, beginPath() {}, rect() {}, clip() {}, roundRect() {}, closePath() {},
    moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, fill() {}, stroke() {}, save() {},
    restore() {}, setTransform() {}, translate() {}, fillText() {}, drawImage() {},
    measureText(value) { return { width: String(value).length * 7 }; }
  };
}

function flatten(records, result = []) {
  for (const record of records) {
    result.push(record);
    if (record.children) flatten(record.children, result);
  }
  return result;
}

function flattenAst(nodes, result = []) {
  for (const node of nodes) {
    result.push(node.type);
    if (node.children) flattenAst(node.children, result);
  }
  return result;
}

function createActions(names) {
  const actions = new ActionCapabilityRegistry();
  for (const name of names) actions.register(name);
  return actions;
}

function runAtWidth(scenario, width) {
  const actions = createActions(scenario.actions);
  const flow = FlowRuntime.create(scenario.id, [{ id: 'home', title: scenario.title, intent: scenario.intent }]);
  const emitted = [];
  const runtime = new InterfaceRuntime({
    flow,
    kits,
    actionCapabilities: actions,
    onEvent: (event) => emitted.push(event.name)
  });
  const validation = AgentOutputValidator.validate(scenario.intent, { actions, requireRegisteredActions: true });
  if (!validation.valid) return { width, valid: false, grammarValid: false, errors: validation.errors };

  const frame = runtime.renderScreen(fakeCanvas(), 'home', { containerWidth: width, viewModel: scenario.viewModel });
  if (!frame) return { width, valid: false, grammarValid: true, errors: ['Runtime returned no frame.'] };
  const records = flatten(frame.records);
  const tree = runtime.getAccessibilityTree();
  const buttons = records.filter((record) => record.type === 'button' && record.actionCallback);
  for (const button of buttons) runtime.handlePointerClick(button.bounds[0] + button.bounds[2] / 2, button.bounds[1] + button.bounds[3] / 2);

  const overflow = records.filter((record) => record.bounds[0] < -0.5 || record.bounds[0] + record.bounds[2] > width + 0.5);
  const cards = records.filter((record) => record.type === 'card');
  const cardWidths = cards.map((record) => Math.round(record.bounds[2]));
  const narrowCards = cards.filter((record) => record.bounds[2] < 220);
  const rowLayouts = records.filter((record) => record.type === 'row' && record.children?.length > 1).map((record) => ({
    width: Math.round(record.bounds[2]),
    children: record.children.map((child) => ({ type: child.type, x: Math.round(child.bounds[0]), y: Math.round(child.bounds[1]), width: Math.round(child.bounds[2]), height: Math.round(child.bounds[3]) }))
  }));
  const layoutErrors = [
    ...(overflow.length ? [`${overflow.length} records overflow the ${width}px viewport.`] : []),
    ...(narrowCards.length ? [`${narrowCards.length} cards are narrower than the 220px readability floor.`] : [])
  ];
  const result = {
    width,
    valid: layoutErrors.length === 0,
    grammarValid: true,
    layoutErrors,
    tokens: validation.tokenCount,
    intentCharacters: scenario.intent.length,
    nodeCount: records.length,
    componentTypes: [...new Set(records.map((record) => record.type))].sort(),
    fields: records.filter((record) => record.fieldKey).map((record) => ({ type: record.type, key: record.fieldKey })),
    buttons: buttons.map((record) => ({ label: record.text, action: record.actionCallback })),
    actionsEmitted: [...emitted],
    a11yNodeCount: tree?.nodeCount || 0,
    canvasHeight: Math.round(frame.containerHeight),
    cardWidths,
    minimumCardWidth: cardWidths.length ? Math.min(...cardWidths) : null,
    narrowCards: narrowCards.length,
    rowLayouts,
    horizontalOverflowRecords: overflow.length
  };
  runtime.dispose();
  return result;
}

const results = GRAMMAR_APP_SCENARIOS.map((scenario) => {
  const parsed = new LayoutParser().parse(scenario.intent);
  return {
    id: scenario.id,
    title: scenario.title,
    category: scenario.category,
    question: scenario.question,
    capabilityLevel: scenario.capabilityLevel,
    comparison: scenario.comparison,
    astTypes: [...new Set(flattenAst(parsed.nodes))].sort(),
    limits: scenario.limits,
    widths: widths.map((width) => runAtWidth(scenario, width))
  };
});

const failed = results.some((scenario) => scenario.widths.some((width) => !width.valid));
const renderedRuns = results.flatMap((scenario) => scenario.widths);
console.log(JSON.stringify({
  experiment: 'space-mango-v2-grammar-app-coverage',
  runtime: 'Canvas SDK + General and Business kits',
  modelUsed: false,
  externalServicesUsed: false,
  widths,
  summary: {
    scenarioCount: results.length,
    successfulRenders: renderedRuns.filter((run) => run.valid).length,
    totalRenders: renderedRuns.length,
    scenariosWithFailedChecks: results.filter((scenario) => scenario.widths.some((run) => !run.valid)).map((scenario) => scenario.id),
    scenariosWithGrammarValidationErrors: results.filter((scenario) => scenario.widths.some((run) => run.grammarValid === false)).map((scenario) => scenario.id),
    minimumMeasuredCardWidth: Math.min(...renderedRuns.flatMap((run) => run.cardWidths)),
    cardsBelow220px: renderedRuns.reduce((total, run) => total + run.narrowCards, 0),
    measuredHorizontalOverflowRecords: renderedRuns.reduce((total, run) => total + (run.horizontalOverflowRecords || 0), 0)
  },
  scenarios: results
}, null, 2));
if (failed) process.exitCode = 1;
