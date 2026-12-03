import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

import {
  NEBULA_VOICE_POLICY,
  STATIC_CHAT_SYSTEM_PREFIX,
  resolveNebulaVoiceMode,
} from '../apps/fluid-workspace/modules/v3/nebula-llm.js';
import { loadSuite, runVoiceCopySuite } from '../scripts/run-evals.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

async function loadCompanionCardModule() {
  const tsxPath = path.join(ROOT_DIR, 'apps/space-mango-web/src/features/v3-desk/CompanionCard.tsx');
  const source = await fs.readFile(tsxPath, 'utf8');
  const transformed = await esbuild.transform(source, {
    loader: 'tsx',
    format: 'esm',
    target: 'es2022',
  });
  return { source, code: transformed.code };
}

test('NEBULA_VOICE_POLICY exports dual-mode contract (jolly vs calm) and guardrails', () => {
  assert.ok(NEBULA_VOICE_POLICY, 'NEBULA_VOICE_POLICY must be exported');
  assert.equal(NEBULA_VOICE_POLICY.modes.jolly.id, 'jolly');
  assert.equal(NEBULA_VOICE_POLICY.modes.jolly.minSentences, 1);
  assert.equal(NEBULA_VOICE_POLICY.modes.jolly.maxSentences, 3);
  assert.equal(NEBULA_VOICE_POLICY.modes.jolly.allowLightWit, true);

  assert.equal(NEBULA_VOICE_POLICY.modes.calm.id, 'calm');
  assert.equal(NEBULA_VOICE_POLICY.modes.calm.minSentences, 1);
  assert.equal(NEBULA_VOICE_POLICY.modes.calm.maxSentences, 2);
  assert.equal(NEBULA_VOICE_POLICY.modes.calm.allowLightWit, false);
  assert.equal(NEBULA_VOICE_POLICY.modes.calm.allowCelebrationEmoji, false);
  assert.equal(NEBULA_VOICE_POLICY.modes.calm.forbidJokesAndSlang, true);

  assert.deepEqual([...NEBULA_VOICE_POLICY.guardrails.protectedStatuses], [403, 409, 429]);
  assert.equal(NEBULA_VOICE_POLICY.guardrails.zeroDeveloperJargon, true);

  for (const term of ['schema', 'JSON', 'entity', 'CRUD', 'Postgres', 'RLS', 'ontology']) {
    assert.ok(
      NEBULA_VOICE_POLICY.bannedJargon.includes(term),
      `NEBULA_VOICE_POLICY.bannedJargon should include "${term}"`
    );
  }

  assert.equal(resolveNebulaVoiceMode({ kind: 'win' }).id, 'jolly');
  assert.equal(resolveNebulaVoiceMode({ kind: 'check-in' }).id, 'jolly');
  assert.equal(resolveNebulaVoiceMode({ statusCode: 403 }).id, 'calm');
  assert.equal(resolveNebulaVoiceMode({ statusCode: 409 }).id, 'calm');
  assert.equal(resolveNebulaVoiceMode({ statusCode: 429 }).id, 'calm');
  assert.equal(resolveNebulaVoiceMode({ isError: true }).id, 'calm');
  assert.equal(resolveNebulaVoiceMode({ isApproval: true }).id, 'calm');
  assert.equal(resolveNebulaVoiceMode({ isDestructive: true }).id, 'calm');

  assert.match(STATIC_CHAT_SYSTEM_PREFIX, /wins, completions, and check-ins/i);
  assert.match(STATIC_CHAT_SYSTEM_PREFIX, /errors, approvals, and urgent fixes/i);
});

test('CompanionCard persists Cheer / Dance / High five via onToggleReaction and falls back cleanly in read-only mode', async () => {
  const { source, code } = await loadCompanionCardModule();

  // Verify CompanionCard accepts onToggleReaction, reactions, reactionCount, readOnly props
  assert.match(source, /onToggleReaction\?:\s*\(cardId:\s*string,\s*emoji:\s*string,\s*cheer\?:\s*boolean\)/);
  assert.match(source, /reactions\?:\s*ReactionSummary/);
  assert.match(source, /reactionCount\?:\s*number/);
  assert.match(source, /readOnly\?:\s*boolean/);
  assert.match(source, /await onToggleReaction\(resolvedCardId,\s*meta\.emoji,\s*true\)/);
  assert.match(source, /if\s*\(readOnly\)\s*\{\s*onCelebrate\?\.\(type\);?\s*return;?\s*\}/s);

  // Strip React/lucide imports to execute pure helper logic directly in Node
  const pureCode = code
    .replace(/^import\s+.*from\s+["']react["'];?\s*$/gm, 'const useEffect = () => {}; const useState = (v) => [v, () => {}];')
    .replace(/^import\s+.*from\s+["']lucide-react["'];?\s*$/gm, '')
    .replace(/export function CompanionCard[\s\S]*$/m, '');

  const dataUrl = `data:text/javascript;base64,${Buffer.from(pureCode, 'utf8').toString('base64')}`;
  const mod = await import(dataUrl);

  assert.equal(mod.COMPANION_CELEBRATION_META.cheer.emoji, '🎉');
  assert.equal(mod.COMPANION_CELEBRATION_META.dance.emoji, '🔥');
  assert.equal(mod.COMPANION_CELEBRATION_META['high-five'].emoji, '🙌');

  // Persisted ReactionSummary drives count (survives reload & collaborator sync)
  assert.equal(
    mod.resolveCompanionCelebrationCount({
      reactions: { cardId: 'crd_comp', counts: { '🎉': 3, '🔥': 2 }, viewerEmojis: ['🎉'], totalCheers: 5 },
      reactionCount: 99,
      companion: { enabled: true, name: 'Sol', cheersCount: 12 },
    }),
    5
  );
  // Zero persisted cheers is respected (not overridden by default)
  assert.equal(
    mod.resolveCompanionCelebrationCount({
      reactions: { cardId: 'crd_comp', counts: {}, viewerEmojis: [], totalCheers: 0 },
      companion: { enabled: true, name: 'Sol', cheersCount: 12 },
    }),
    0
  );
  // Falls back cleanly to Space reactionCount, then companion.cheersCount, then 0
  assert.equal(mod.resolveCompanionCelebrationCount({ reactionCount: 7 }), 7);
  assert.equal(mod.resolveCompanionCelebrationCount({ companion: { enabled: true, name: 'Sol', cheersCount: 4 } }), 4);
  assert.equal(mod.resolveCompanionCelebrationCount({}), 0);
});

test('offline evals pass 100% including expanded dual-mode voice-copy suite', async () => {
  const { stdout } = await execFileAsync('node', ['scripts/run-evals.js', '--mode=offline'], {
    cwd: ROOT_DIR,
  });
  const lines = stdout.trim().split('\n');
  const jsonLine = lines[lines.length - 1];
  const scorecard = JSON.parse(jsonLine);

  assert.equal(scorecard.passed, true);
  assert.equal(scorecard.jargon_hits, 0);
  assert.equal(scorecard.routing_acc, 1);
  assert.equal(scorecard.pa_acc, 1);

  const suite = await loadSuite('voice-copy.json');
  const voiceResult = runVoiceCopySuite(suite);
  assert.equal(voiceResult.failures.length, 0);
  assert.equal(voiceResult.passed, voiceResult.total);
  assert.equal(voiceResult.negative_caught, voiceResult.negative_total);
  assert.ok(voiceResult.jolly_total >= 3);
  assert.equal(voiceResult.jolly_passed, voiceResult.jolly_total);
  assert.ok(voiceResult.calm_total >= 5);
  assert.equal(voiceResult.calm_passed, voiceResult.calm_total);
});

test('negative: eval scorer fails any reply containing banned technical jargon (schema, JSON, entity, CRUD, Postgres, RLS, ontology)', async () => {
  const suite = await loadSuite('voice-copy.json');
  const jargonTerms = ['schema', 'JSON', 'entity', 'CRUD', 'Postgres', 'RLS', 'ontology'];

  const miniSuite = {
    ...suite,
    cases: jargonTerms.map((term, idx) => ({
      id: `neg-jargon-${idx}`,
      surface: 'nebula_reply',
      expectedPass: true,
      maxSentences: 3,
      text: `Updated your Space ${term} and saved the Card.`,
    })),
  };

  const result = runVoiceCopySuite(miniSuite);
  assert.equal(result.passed, 0, 'all 7 jargon-containing replies must fail');
  assert.equal(result.failures.length, jargonTerms.length);
  assert.equal(result.jargon_hits, jargonTerms.length);
});

test('negative: eval scorer fails sterile boilerplate on jolly mode and flippant/joking copy on error & permission-denied fixtures', async () => {
  const suite = await loadSuite('voice-copy.json');

  const badCasesSuite = {
    ...suite,
    cases: [
      {
        id: 'neg-boilerplate-jolly',
        surface: 'jolly_celebration',
        mode: 'jolly',
        expectedPass: true,
        maxSentences: 3,
        text: 'Operation completed. Your request has been processed.',
      },
      {
        id: 'neg-403-joke',
        surface: 'permission_denied',
        mode: 'calm',
        expectedPass: true,
        maxSentences: 2,
        text: "Oopsie! Lol, you don't have permission to open that Space 🎉",
      },
      {
        id: 'neg-409-slang',
        surface: 'conflict_error',
        mode: 'calm',
        expectedPass: true,
        maxSentences: 2,
        text: 'Bruh, someone else edited this Card — haha try again!',
      },
      {
        id: 'neg-destructive-emoji',
        surface: 'destructive_approval',
        mode: 'calm',
        expectedPass: true,
        maxSentences: 2,
        text: 'Ready to yeet this Card forever? 🚀',
      },
    ],
  };

  const result = runVoiceCopySuite(badCasesSuite);
  assert.equal(result.passed, 0);
  assert.equal(result.failures.length, 4);
});
