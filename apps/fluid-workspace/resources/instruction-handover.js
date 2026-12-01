const UPDATE_CUE = /\b(add|include|remove|delete|rename|change|update|modify|support|also|continue|resume|theme|icon|field|screen|button|share|invite|chat|copy|collaborat\w*)\b/i;
const NEW_TASK_CUE = /\b(?:new|another|separate|different)\s+(?:app|task|workspace)|\bstart\s+(?:a\s+)?new\s+(?:app|task)|\bcreate\s+another\s+(?:app|workspace)|\bforget\s+this\s+app|\bstart\s+over\b/i;
const VAGUE = /^(?:do it|make it better|change it|fix it|continue|same|yes|no|ok(?:ay)?)[.!\s]*$/i;

/**
 * Gate a follow-up before it enters the current app's patch pipeline.
 * The result is deliberately deterministic: a model-generated intent cannot
 * silently redirect a patch into a different app or expand the user's request.
 */
export function verifySecondaryInstruction({ prompt, currentName = 'this app', currentSummary = '' } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4_000) {
    return { disposition: 'halt', reason: 'The follow-up is empty or too long. Please restate the change in one message.' };
  }
  const instruction = prompt.trim();
  if (NEW_TASK_CUE.test(instruction)) {
    return {
      disposition: 'handoff',
      reason: 'This asks for a separate app or task. Keep the current app unchanged and start a new task for it.',
      acknowledgment: 'Got it. I’ll keep this app as-is and hand the new request to a separate task.',
    };
  }
  if (VAGUE.test(instruction) || !UPDATE_CUE.test(instruction)) {
    return {
      disposition: 'halt',
      reason: `I can’t tell what should change in ${currentName}. Please name the screen, field, behavior, or style to change.`,
    };
  }
  return {
    disposition: 'update',
    acknowledgment: `Got it. I’m updating ${currentName} now.`,
    preservedGoal: `${currentName}: ${String(currentSummary).slice(0, 1_000)}`.slice(0, 1_200),
    instruction,
    policy: 'Preserve the current app goal, existing data contracts, and unchanged screens. Apply only this follow-up; stop if it requires a separate task or unsupported capability.',
  };
}
