import Ajv from 'ajv';
import { isValidImageDataUrl } from 'zero-dom-virtual-layout';
import { openRouterCall, resolveProviderProfile } from '../providers/openrouter.js';

const aiSchemaAjv = new Ajv({ allErrors: true, strict: false });
const aiSchemaValidators = new Map();

function validatorForAiSchema(schema) {
  const key = JSON.stringify(schema);
  let validate = aiSchemaValidators.get(key);
  if (!validate) {
    validate = aiSchemaAjv.compile(schema);
    if (aiSchemaValidators.size >= 100) aiSchemaValidators.delete(aiSchemaValidators.keys().next().value);
    aiSchemaValidators.set(key, validate);
  }
  return validate;
}

export function validateAiTaskInput(task, values) {
  if (!task || !task.inputSchema || !task.outputSchema) throw Object.assign(new Error('The AI task contract is unavailable.'), { status: 409 });
  let validate;
  try { validate = validatorForAiSchema(task.inputSchema); }
  catch { throw Object.assign(new Error('The AI task input contract is invalid.'), { status: 409 }); }
  if (!validate(values)) throw Object.assign(new Error('AI task input does not match its declared JSON Schema.'), { status: 400, issues: (validate.errors || []).slice(0, 8).map(({ instancePath, message }) => `${instancePath || '/'} ${message}`) });
  if (task.imageField && !isValidImageDataUrl(values[task.imageField])) throw Object.assign(new Error('Choose a JPEG, PNG, or WebP image smaller than 3 MiB.'), { status: 400 });
}

export async function runAiTask(binding, values, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const task = binding.aiTask;
  validateAiTaskInput(task, values);
  const apiKey = env.FLUID_OPENROUTER_API_KEY;
  const model = env.FLUID_AGENT_MODEL;
  if (typeof apiKey !== 'string' || apiKey.length < 12 || typeof model !== 'string' || !model.trim()) {
    throw Object.assign(new Error('The host LLM provider is not configured.'), { status: 503 });
  }
  const taskInput = { ...values };
  const image = task.imageField ? taskInput[task.imageField] : null;
  if (task.imageField) delete taskInput[task.imageField];
  const userContent = image ? [
    { type: 'text', text: `Task input JSON:\n${JSON.stringify(taskInput)}` },
    { type: 'image_url', image_url: { url: image } },
  ] : JSON.stringify(taskInput);
  const timeoutMsRaw = Number(env.FLUID_AGENT_DEADLINE_MS || 180_000);
  const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw >= 1000 ? Math.min(timeoutMsRaw, 180_000) : 180_000;
  let profile;
  try { profile = await resolveProviderProfile({ model, fetchImpl, timeoutMs: Math.min(timeoutMs, 4000) }); }
  catch (error) { throw Object.assign(new Error(`The AI task provider is unavailable (${error?.code || 'provider'}).`), { status: 502, code: error?.code || 'provider' }); }
  let response;
  try {
    response = await openRouterCall({
      apiKey, model, fetchImpl, profile, timeoutMs,
      schema: task.outputSchema, schemaName: 'fluid_ai_task_result',
      messages: [
        { role: 'system', content: `${task.instructions}\nReturn one JSON object matching this schema exactly. Do not call tools or claim that an action was completed.\n${JSON.stringify(task.outputSchema)}` },
        { role: 'user', content: userContent },
      ],
    });
  } catch (error) {
    if (error?.code) throw Object.assign(new Error(`The AI task failed (${error.code}).`), { status: 502, code: error.code });
    throw error;
  }
  let result;
  try { result = JSON.parse(response.content); }
  catch { throw Object.assign(new Error('The AI task returned invalid JSON.'), { status: 502 }); }
  let validateOutput;
  try { validateOutput = validatorForAiSchema(task.outputSchema); }
  catch { throw Object.assign(new Error('The AI task output contract is invalid.'), { status: 409 }); }
  if (!validateOutput(result)) throw Object.assign(new Error('The AI task result did not match its declared JSON Schema.'), { status: 502 });
  return result;
}
