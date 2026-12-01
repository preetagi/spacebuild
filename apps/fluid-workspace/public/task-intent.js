const appArtifact = /\b(?:app|application|tool|system|site|website|portal|platform|interface|workflow|dashboard|workspace|tracker|journal|logbook|planner|manager|board|calculator|database)\b/i;
const asksForArtifact = /\b(?:build|create|make|design|set\s+up|need|want|would like|could you|can you|please)\b/i;
const genericBuildRequest = /\b(?:build|create|make|design|set\s+up)\s+(?:me\s+)?(?:something|a\s+way|a\s+place|a\s+workspace)\s+(?:to|where|that)\b/i;
const genericNeedRequest = /\b(?:i|we)\s+(?:need|want|would like)\s+(?:something|a\s+way|a\s+place)\s+(?:to|where|that)\b/i;
const trackingRequest = /\b(?:help me|(?:(?:i|we) )?(?:need|want|would like) to|i'd like to|can you help me|could you help me|let's|let us|please)\s+(?:keep track of|track|monitor|log|record|journal)\b/i;
const keepTracking = /\bkeep (?:a )?(?:track of|log of|record of|journal of)\b/i;
const directTracking = /^\s*(?:please\s+)?(?:track|monitor|log|record|journal)\s+(?:my|our|this|these)\b/i;
const existingWorkspaceData = /\b(?:calendar|calendar events?|email|inbox|commitments?|open tasks?|task list)\b/i;

/** Route explicit app-building requests and ongoing tracking requests to the V2 surface generator. */
export function isTaskAppRequest(prompt) {
  const text = String(prompt || '').trim().slice(0, 4_000);
  if (!text) return false;
  if (appArtifact.test(text) && asksForArtifact.test(text)) return true;
  if (existingWorkspaceData.test(text)) return false;
  if (genericBuildRequest.test(text) || genericNeedRequest.test(text)) return true;
  return trackingRequest.test(text) || keepTracking.test(text) || directTracking.test(text);
}

/** Turn a failed app-generation result into recovery-focused language for the command bar. */
export function taskAppFailureMessage(result) {
  const detail = String(result?.issues?.[0] || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (result?.failureKind === 'needs-input') {
    return `I need one more detail before I can build this: ${detail || 'what you want to track'}`;
  }
  if (result?.failureKind === 'unsupported') {
    return `I can’t build that app with the current tools: ${detail || 'the requested capability is not available'}`;
  }
  if (['provider', 'deadline'].includes(result?.failureKind) && detail) return detail;
  return 'I couldn’t assemble a working app from that request. Try describing the outcome, information, and actions you need.';
}
