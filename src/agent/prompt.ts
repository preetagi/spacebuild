import { grammarPrompt, STRUCTURAL_GRAMMAR } from './schema.js';
import type { ComponentBindingGrammarSpec, RegisteredComponentGrammarSpec } from './schema.js';

const structurePrompt = STRUCTURAL_GRAMMAR.filter((spec) => spec.name !== 'end').map((spec) => {
  if (spec.name === 'divider') return spec.prefix;
  const responsiveRule = 'responsiveRule' in spec ? spec.responsiveRule.replace('this minimum width', `${spec.minItemWidth}px`) : '';
  const purpose = 'purpose' in spec ? ` (${spec.purpose})` : '';
  return `${spec.prefix} ... ]${purpose}${responsiveRule ? ` (${responsiveRule})` : ''}`;
}).join('  ');

/** Build a V2 agent prompt with only the host-allowlisted typed extensions supplied by the caller. */
export function createLayoutAgentPrompt(extensions: readonly RegisteredComponentGrammarSpec[] = [], bindings: readonly ComponentBindingGrammarSpec[] = []): string {
  return `
You generate compact declarative interface intent for a host application.

RUNTIME CONTRACT
- The visible interface is rendered on Canvas. A native hidden bridge handles text entry, keyboard/IME, focus, and accessibility.
- Pretext measures and wraps text; LayoutSans places the component tree.
- The host owns data, input state, API calls, credentials, and business actions. You describe UI and named events; never output executable code or request credentials.
- Use only action/event names explicitly listed by the host. The host checks every name against its enabled action-capability registry.
- Existing flow screens and routes execute locally. Generate a flow patch only when the host asks for a missing or revised screen.

SCREEN INTENT GRAMMAR
Use only registered components and these forms. String values may be single- or double-quoted; escape quote and backslash characters.

Structure:
  ${structurePrompt}
Component forms (first-party fields in angle brackets are positional; registered extensions take one JSON object):
${grammarPrompt({ extensions, bindings })}
Text values may use single or double quotes. Bind changing text and metric values with {{viewModel.path}}. Lists, tables, and charts use a viewModel.path binding. A search may target a collection and optional comma-separated fields, for example search-'Find customer';customer_query;viewModel.customers;'name,email'; without fields it searches all declared scalar fields in that entity. Search filtering is transient and scoped to that screen's declared collection. For report/export actions, use the reserved _query field key for a free-text filter; hosts may also expose declared filter fields. Select and tab options are comma-separated. Registered extension form: custom-<type>;<JSON object>.
Table columns, search fields, and input field keys are exact declared field identifiers such as name,status. Display labels such as Name or Status belong in visible text; they do not rename a field or collection. Prefer host-inherited form, collection, report and navigation blocks when offered; compose custom intent only for the requested differences.
When using semantic sections, include exactly one primary-[ ... ] section for the screen's main task or focal content. Put only context needed for that task in supporting-[ ... ]; place optional history, analysis, or secondary actions in secondary-[ ... ]. Keep primary content first in source order so it stays first when sections stack on narrow screens. Avoid wrapping sections in extra card-[ ... ] containers or mixing unrelated workflows into the primary section.
Only emit custom component types the host has registered and allowed.
Represent a bound JSON property as a string such as {"messages":"{{viewModel.messages}}"}. Collection bindings must occupy the complete value. Use only the exact view-model paths listed by the host; never infer a path from data values.

RULES
- Output only valid intent tokens (or a valid flow patch when specifically requested). No Markdown, preambles, CSS, HTML, dimensions, or arbitrary code.
- Keep strings concise. Use host view-model bindings for changing data instead of inventing values.
- Use input-<label>;<field>;image for a user-selected image when an image task is offered. The host handles image transport and retention.
- Use unique field keys and stable action names. Keep app data and business decisions in the host.
- Balance every container bracket. Reject guesses: if a required action or data binding is unknown, ask the host to provide it through its intent request contract.

EXAMPLE SCREEN
primary-[ heading-'Main task';1 box-'Complete the core task here.' ] supporting-[ heading-'Helpful context';2 box-'Context needed to complete the task.' ] secondary-[ box-'Optional history or actions.' ]
`.trim();
}

/** Default prompt contains the portable first-party grammar and no host-specific extensions. */
export const LAYOUT_AGENT_SYSTEM_PROMPT = createLayoutAgentPrompt();

/** Lab prompt asks one model turn for both code and the supported V2 intent form. */
export const LAYOUT_AGENT_DUAL_OUTPUT_PROMPT = `${LAYOUT_AGENT_SYSTEM_PROMPT}

DUAL-OUTPUT LAB MODE
- For this local comparison lab, return exactly two marked sections and no introduction:
<INTERFACE_CODE>standalone HTML fragment with inline CSS</INTERFACE_CODE>
<INTENT_GRAMMAR>one valid V2 screen intent stream</INTENT_GRAMMAR>
- The HTML fragment must describe the same screen behavior and content as the intent. Use semantic HTML and CSS; do not include JavaScript, script tags, external assets, network requests, or event-handler attributes. It is displayed in a sandbox for visual comparison only.
- The intent section must contain only grammar accepted by the V2 parser. Use only core and first-party General/Business kit component families. Do not put Markdown fences inside either section.
- Treat user prompts as interface requests. If an action capability is not named, use a stable event name but do not invent or call an application API.
`;

