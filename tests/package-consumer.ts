import { ActionCapabilityRegistry, AgentOutputValidator, COMPONENT_ARGUMENT_ENUMS, ComponentRegistry, compactFlowGraphSnapshot, createLayoutAgentPrompt, FlowGraphRuntime, FlowRuntime, grammarJsonSchema, InterfaceRuntime, LayoutParser, type RangeNode } from 'zero-dom-virtual-layout';
import { FlowCodec } from 'zero-dom-virtual-layout/flow';
import { GENERAL_APP_KIT } from 'zero-dom-virtual-layout/kits/general';
import { BUSINESS_APP_KIT } from 'zero-dom-virtual-layout/kits/business';
import { appRenderTheme, type AppThemePreset } from 'zero-dom-virtual-layout';
const appPreset: AppThemePreset = 'linen';

const actions = new ActionCapabilityRegistry();
actions.register('record.save');
const flow = FlowRuntime.create('consumer', [{ id: 'home', intent: "button-'Save';record.save" }]);
const text = FlowCodec.toText(flow.snapshot());
const valid: boolean = AgentOutputValidator.validate("heading-'Consumer';1").valid;
const inputTypes: readonly string[] = COMPONENT_ARGUMENT_ENUMS.input[2];
const rangeIntent = "range-'Pain score';pain;0;10;4;1";
const rangeValid: boolean = AgentOutputValidator.validate(rangeIntent).valid;
const rangeNode: RangeNode = new LayoutParser().parse(rangeIntent).nodes[0] as RangeNode;
const components = new ComponentRegistry();
components.register({
  type: 'notice',
  agent: {
    description: 'A short notice.',
    propsSchema: {
      type: 'object', additionalProperties: false, required: ['label'],
      properties: { label: { type: 'string', maxLength: 120 }, context: { type: 'string', 'x-binding': 'scalar' } }
    }
  },
  validate: (props) => typeof props.label === 'string',
  measure: () => ({ width: 240, height: 40 })
}, true);
const extensions = components.agentGrammar();
const bindings = [{ path: 'viewModel.notice', kind: 'scalar' }] as const;
const prompt = createLayoutAgentPrompt(extensions, bindings);
const schema = grammarJsonSchema({ extensions, bindings });
const consumerRuntime = new InterfaceRuntime({
  appTheme: appPreset,
  flow, kits: [GENERAL_APP_KIT, BUSINESS_APP_KIT], components,
  componentBindings: { isAllowed: (path, kind) => bindings.some(binding => binding.path === path && binding.kind === kind) }
});
declare const consumerGraph: FlowGraphRuntime;
void consumerGraph.compactHistory('2026-01-01T00:00:00.000Z');
const kits: string[] = [...GENERAL_APP_KIT.components, ...BUSINESS_APP_KIT.components];
void [FlowGraphRuntime, compactFlowGraphSnapshot, consumerRuntime, text, valid, kits, actions, inputTypes, rangeValid, rangeNode, prompt, schema];
