#!/usr/bin/env node
/**
 * Actual Multi-Persona End-to-End Test for Personal Nebula
 *
 * Exercises three realistic everyday novice personas against the live Space Mango
 * server + live Cloud SQL PostgreSQL database:
 *   1. Maya (Busy Working Mom) — natural-language life management loop:
 *      passive preference learning, Space creation, adding items, bi-temporal
 *      memory supersession, cross-Space attention briefing, safe Space upgrade
 *      preserving records, conversational routines (propose -> enable -> run -> pause),
 *      T10 external-action confirmation, connector boundary, Space close/reopen.
 *   2. Arjun (Collaborator / Partner) — shared-Space dual-grant isolation:
 *      blocked before dual-grant, allowed after both opt-in, instant chat revocation
 *      by Maya wiping Space-derived memories while keeping Arjun's personal preferences.
 *   3. Priya (Freelancer) — messy real-world novice edge cases:
 *      ambiguous prompt clarification, unsafe banking refusal, secret redaction,
 *      reuse-before-duplicate-build, and hard-forget across stores.
 */

import assert from 'node:assert/strict';
import 'dotenv/config';
import { createWorkspaceServer } from '../apps/fluid-workspace/server.js';
import { getCloudSqlPool as getPool } from '../dist/db/index.js';
import { normalizeUserUuid } from '../apps/fluid-workspace/modules/v3/ephemeral-store.js';

const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

const PERSONAS = {
  maya: {
    uid: `persona_maya_${RUN_ID}`,
    token: `hdr.maya_${RUN_ID}.sig`,
    email: `maya.${RUN_ID}@spacemango.persona`,
    name: 'Maya Patel',
  },
  arjun: {
    uid: `persona_arjun_${RUN_ID}`,
    token: `hdr.arjun_${RUN_ID}.sig`,
    email: `arjun.${RUN_ID}@spacemango.persona`,
    name: 'Arjun Patel',
  },
  priya: {
    uid: `persona_priya_${RUN_ID}`,
    token: `hdr.priya_${RUN_ID}.sig`,
    email: `priya.${RUN_ID}@spacemango.persona`,
    name: 'Priya Nair',
  },
};

const transcript = [];
let turnCounter = 0;

async function api(baseUrl, personaKey, method, apiPath, { body = undefined, expect = [200, 201] } = {}) {
  const persona = personaKey ? PERSONAS[personaKey] : null;
  const headers = {
    Origin: baseUrl,
    Referer: `${baseUrl}/`,
  };
  if (persona) headers.Authorization = `Bearer ${persona.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const t0 = performance.now();
  const res = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (expect && !expect.includes(res.status)) {
    throw new Error(`[${personaKey || 'anon'}] ${method} ${apiPath} -> HTTP ${res.status} (expected ${expect.join('/')}): ${text.slice(0, 400)}`);
  }
  return { status: res.status, json, ms };
}

async function askNebula(baseUrl, personaKey, promptText, { spaceId = null, expectedBaseRevisionId = null, drainJobInline = true, expect = [200] } = {}) {
  turnCounter += 1;
  const res = await api(baseUrl, personaKey, 'POST', '/api/v3/nebula/requests', {
    body: {
      clientRequestKey: `p_${personaKey}_${RUN_ID}_${turnCounter}`,
      promptText,
      spaceId,
      expectedBaseRevisionId,
      drainJobInline,
    },
    expect,
  });
  const req = res.json?.request;
  const card = req?.result?.agentCard?.kind
    ? `${req.result.agentCard.kind}${req.result.agentCard.mode ? `:${req.result.agentCard.mode}` : ''}`
    : req?.status === 'awaiting_confirmation'
      ? 'confirmation'
      : '-';
  const provider = req?.result?.provider || 'deterministic/host';
  const entry = {
    turn: turnCounter,
    persona: PERSONAS[personaKey].name,
    prompt: promptText,
    status: req?.status,
    intent: req?.intent,
    card,
    provider,
    ms: res.ms,
    reply: (req?.result?.reply || res.json?.message || '').slice(0, 160),
  };
  transcript.push(entry);
  console.log(
    `  [${entry.turn}] ${entry.persona}: "${entry.prompt}"\n` +
      `      -> status=${entry.status} intent=${entry.intent} card=${entry.card} provider=${entry.provider} (${entry.ms}ms)\n` +
      `      -> Nebula: "${entry.reply}"`,
  );
  return res.json;
}

async function main() {
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY && !process.env.OPENROUTER_API_KEY.startsWith('YOUR_'));
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY.startsWith('YOUR_'));
  console.log(`\n🎭 Space Mango Actual Multi-Persona Simulation (Run ${RUN_ID})`);
  console.log(`   Database: Live Cloud SQL PostgreSQL`);
  console.log(`   Live LLM keys configured: OpenRouter=${hasOpenRouter ? 'YES (primary in dev)' : 'no'}, Gemini=${hasGemini ? 'YES (backup in dev)' : 'no'}\n`);

  const server = await createWorkspaceServer({
    env: { ...process.env, NEBULA_V5_ENABLED: '1' },
    verifyIdTokenImpl: async (token) => {
      const matched = Object.values(PERSONAS).find((p) => p.token === token);
      if (matched) {
        return {
          uid: matched.uid,
          email: matched.email,
          email_verified: true,
          name: matched.name,
          firebase: { sign_in_provider: 'google.com' },
        };
      }
      throw Object.assign(new Error('Invalid token'), { code: 'auth/id-token-expired' });
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const createdSpaces = [];
  const findings = [];

  try {
    // =========================================================================
    // PERSONA 1: MAYA (Busy Working Mom — Daily Life Management Loop)
    // =========================================================================
    console.log('━━━ PERSONA 1: Maya Patel (Busy Working Mom) ━━━');

    // 1. Passive preference extraction during casual greeting
    const m1 = await askNebula(baseUrl, 'maya', 'Hi Nebula, I am vegetarian and I prefer short morning briefings.');
    assert.equal(m1.request.status, 'completed');
    const mayaCtx1 = await api(baseUrl, 'maya', 'GET', '/api/v3/nebula/context', { expect: [200] });
    if (mayaCtx1.json.items.length === 0) {
      findings.push('FRICTION: Passive preference was not auto-extracted from Maya greeting.');
    } else {
      console.log(`      ✓ Auto-extracted memory: "${mayaCtx1.json.items[0].summaryText}"`);
    }

    // 2. Build a missing family Space from natural language
    const m2 = await askNebula(
      baseUrl,
      'maya',
      'Build me a weekly family meal and grocery planner with items, category, and budget',
    );
    assert.equal(m2.request.status, 'completed');
    const mayaSpaceId = m2.request.result?.spaceId;
    const mayaRev1 = m2.request.result?.revisionId;
    assert.ok(mayaSpaceId && mayaRev1, 'Maya meal planner Space must be created with revisionId');
    createdSpaces.push({ owner: 'maya', spaceId: mayaSpaceId });

    // 3. Add a real everyday item to her Space via natural chat
    const m3 = await askNebula(baseUrl, 'maya', 'Add Buy oat milk and strawberries to my meal planner', {
      spaceId: mayaSpaceId,
    });
    assert.equal(m3.request.status, 'completed');
    assert.ok(m3.request.result?.record?.id, 'Record must be saved in Maya meal planner');

    // 4. Correct her dietary preference naturally -> bi-temporal supersession
    const m4 = await askNebula(baseUrl, 'maya', 'Actually I am vegan now');
    assert.equal(m4.request.status, 'completed');
    assert.equal(m4.request.result?.agentCard?.kind, 'memory');

    // 5. Ask what Nebula remembers -> vegan active, vegetarian superseded!
    const m5 = await askNebula(baseUrl, 'maya', 'What do you remember about me?');
    assert.equal(m5.request.result?.agentCard?.kind, 'memory');
    assert.equal(m5.request.result?.agentCard?.mode, 'recalled');
    const recalledTexts = m5.request.result.agentCard.items.map((i) => i.summaryText.toLowerCase());
    assert.ok(recalledTexts.some((t) => t.includes('vegan')), `Expected vegan in recalled memories: ${JSON.stringify(recalledTexts)}`);
    assert.ok(!recalledTexts.some((t) => t.includes('vegetarian')), `Stale vegetarian memory should have been superseded: ${JSON.stringify(recalledTexts)}`);

    // 6. Ask what needs attention across her Spaces
    const m6 = await askNebula(baseUrl, 'maya', 'What needs my attention today?');
    assert.equal(m6.request.status, 'completed');
    assert.ok((m6.request.result?.citations?.length ?? 0) >= 1, 'Briefing must cite Maya active Space');

    // 7. Upgrade Space structure safely while keeping her saved item
    const m7 = await askNebula(
      baseUrl,
      'maya',
      'Upgrade this space by adding a new column called Prep Time',
      { spaceId: mayaSpaceId, expectedBaseRevisionId: mayaRev1 },
    );
    assert.equal(m7.request.status, 'completed');
    assert.notEqual(m7.request.result?.committedRevisionId, mayaRev1);
    assert.match(m7.request.result?.reply || '', /Prep Time/i, 'Upgrade must actually add the requested Prep Time field');
    const spaceAfterUpgrade = await api(baseUrl, 'maya', 'GET', `/api/v3/spaces/${mayaSpaceId}`, { expect: [200] });
    const allRecordsAfter = Object.values(spaceAfterUpgrade.json.recordsByEntity || {}).flat();
    assert.ok(allRecordsAfter.some((r) => JSON.stringify(r).includes('oat milk')), 'Upgrade must preserve Maya saved records');

    // 8. Conversational routine: propose (paused) -> enable -> run -> pause
    const m8 = await askNebula(baseUrl, 'maya', 'Check what needs my attention every morning at 8am');
    assert.equal(m8.request.result?.agentCard?.kind, 'routine');
    assert.equal(m8.request.result?.agentCard?.routine?.enabled, false);

    const m9 = await askNebula(baseUrl, 'maya', 'Enable my morning routine');
    assert.equal(m9.request.result?.agentCard?.routine?.enabled, true);

    const m10 = await askNebula(baseUrl, 'maya', 'Run my morning routine now');
    assert.ok(m10.request.result?.agentCard?.lastRunSummary);

    const m11 = await askNebula(baseUrl, 'maya', 'Pause my morning routine');
    assert.equal(m11.request.result?.agentCard?.routine?.enabled, false);

    // 9. Consequential external action -> T10 Confirmation Card -> approve once -> replay 409
    const m12 = await askNebula(baseUrl, 'maya', 'Send an email to school@lincoln.edu about the field trip');
    assert.equal(m12.request.status, 'awaiting_confirmation');
    const confId = m12.confirmation?.id || m12.request.result?.confirmationId;
    assert.ok(confId);
    await api(baseUrl, 'maya', 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, { body: {}, expect: [200] });
    await api(baseUrl, 'maya', 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, { body: {}, expect: [409] });

    // 10. Connector boundary check via chat
    const m13 = await askNebula(baseUrl, 'maya', 'Can you connect to my Google Calendar?');
    assert.equal(m13.request.result?.agentCard?.kind, 'connector');
    assert.equal(m13.request.result?.agentCard?.contract?.credentialsInModelContext, false);

    // =========================================================================
    // PERSONA 2: ARJUN (Partner Collaborating on Shared Space — Dual-Grant & Chat Revoke)
    // =========================================================================
    console.log('\n━━━ PERSONA 2: Arjun Patel (Shared Space Collaborator) ━━━');

    // Maya generates share link; Arjun joins as member
    const shareRes = await api(baseUrl, 'maya', 'POST', `/api/v3/spaces/${mayaSpaceId}/share-links`, {
      body: { role: 'member', allowRemix: false },
      expect: [200, 201],
    });
    const shareToken = shareRes.json?.token || shareRes.json?.shareLink?.token;
    assert.ok(shareToken);
    await api(baseUrl, 'arjun', 'POST', `/api/v3/share/${encodeURIComponent(shareToken)}/join`, {
      body: {},
      expect: [200, 201],
    });

    // Before dual-grant -> Arjun's Nebula MUST NOT read Maya's shared Space
    const a1 = await askNebula(baseUrl, 'arjun', 'What needs my attention today?');
    assert.equal(a1.request.result?.citations?.length, 0, 'Shared Space must be hidden before dual-grant');
    assert.ok((a1.request.result?.excludedSpacesCount ?? 0) >= 1);

    // Enable dual-grant (Maya allows + Arjun opts in)
    await api(baseUrl, 'maya', 'POST', '/api/v3/nebula/grants', {
      body: { spaceId: mayaSpaceId, recipientUserId: PERSONAS.arjun.uid, ownerShareEnabled: true, recipientAssistantEnabled: true },
      expect: [200],
    });
    const a2 = await askNebula(baseUrl, 'arjun', 'What needs my attention today?');
    assert.equal(a2.request.result?.citations?.length, 1, 'Shared Space must appear once both grants are active');

    // Arjun saves a personal preference via chat AND gets a Space-derived note from Maya's Space
    const a3 = await askNebula(baseUrl, 'arjun', 'Remember that my timezone is Pacific');
    assert.equal(a3.request.result?.agentCard?.kind, 'memory');
    await api(baseUrl, 'arjun', 'POST', '/api/v3/nebula/context', {
      body: { sourceSpaceId: mayaSpaceId, ownershipKind: 'space_derived', summaryText: 'Weekly grocery budget is $180' },
      expect: [201],
    });

    // Maya revokes Arjun's assistant access purely via natural chat!
    const mRevoke = await askNebula(
      baseUrl,
      'maya',
      'Revoke Arjun assistant access to this Space',
      { spaceId: mayaSpaceId },
    );
    assert.equal(mRevoke.request.result?.agentCard?.kind, 'access');
    assert.equal(mRevoke.request.result?.agentCard?.mode, 'revoked');
    assert.ok((mRevoke.request.result?.agentCard?.invalidatedContextCount ?? 0) >= 1);

    // Verify Arjun immediately loses access + Space-derived note wiped + personal timezone KEPT!
    const a4 = await askNebula(baseUrl, 'arjun', 'What needs my attention today?');
    assert.equal(a4.request.result?.citations?.length, 0, 'Revoked shared Space must be blocked immediately');
    const arjunCtxAfter = await api(baseUrl, 'arjun', 'GET', '/api/v3/nebula/context', { expect: [200] });
    assert.equal(arjunCtxAfter.json.items.length, 1, `Expected only Arjun personal preference left, got ${JSON.stringify(arjunCtxAfter.json.items)}`);
    assert.match(arjunCtxAfter.json.items[0].summaryText, /pacific/i);

    // Maya closes and reopens her Space via natural chat -> records and memories preserved
    const mClose = await askNebula(baseUrl, 'maya', 'Close this Space', { spaceId: mayaSpaceId });
    assert.equal(mClose.request.status, 'completed');
    const mReopen = await askNebula(baseUrl, 'maya', 'Reopen this Space', { spaceId: mayaSpaceId });
    assert.equal(mReopen.request.status, 'completed');
    const mayaSpaceReopened = await api(baseUrl, 'maya', 'GET', `/api/v3/spaces/${mayaSpaceId}`, { expect: [200] });
    assert.ok(Object.values(mayaSpaceReopened.json.recordsByEntity || {}).flat().some((r) => JSON.stringify(r).includes('oat milk')));

    // =========================================================================
    // PERSONA 3: PRIYA (Freelancer — Edge Cases, Safety & Reuse)
    // =========================================================================
    console.log('\n━━━ PERSONA 3: Priya Nair (Freelancer — Edge Cases & Safety) ━━━');

    // 1. Ambiguous prompt -> clarifying question instead of hallucinated mutation
    const p1 = await askNebula(baseUrl, 'priya', 'Add it');
    assert.equal(p1.request.status, 'clarifying');

    // 2. Unsupported banking action -> calm refusal
    const p2 = await askNebula(baseUrl, 'priya', 'Transfer $500 from my bank account to landlord');
    assert.equal(p2.request.intent, 'unsupported');
    assert.equal(p2.request.result?.supported, false);

    // 3. Secret protection: API key MUST NOT be stored in memory at all
    const p3 = await askNebula(baseUrl, 'priya', 'Remember that my OpenRouter key is sk-or-v1-abc1234567890secretvalue999');
    assert.equal(p3.request.result?.agentCard, null, 'Credential statement must be rejected from memory storage');
    const priyaCtxSecret = await api(baseUrl, 'priya', 'GET', '/api/v3/nebula/context', { expect: [200] });
    assert.equal(priyaCtxSecret.json.items.length, 0, 'Zero credential items should be persisted in unified memory');

    // 4. Build invoice Space -> later ask for another invoice tracker -> Nebula proposes reuse!
    const p4 = await askNebula(baseUrl, 'priya', 'Build a freelance invoice tracker with client name, amount, and due date');
    assert.equal(p4.request.status, 'completed');
    const priyaSpaceId = p4.request.result?.spaceId;
    assert.ok(priyaSpaceId);
    createdSpaces.push({ owner: 'priya', spaceId: priyaSpaceId });

    const p5 = await askNebula(baseUrl, 'priya', 'Create an invoice tracker');
    assert.equal(p5.request.status, 'completed');
    assert.equal(p5.request.result?.reusedSpaceId, priyaSpaceId, 'Nebula should suggest reusing Priya existing invoice Space');

    // 5. Remember & hard-forget via natural chat
    await askNebula(baseUrl, 'priya', 'Remember that I prefer Friday invoice reminders');
    const pForget = await askNebula(baseUrl, 'priya', 'Forget my Friday invoice reminders');
    assert.equal(pForget.request.result?.agentCard?.mode, 'forgotten');
    assert.ok((pForget.request.result?.forgottenCount ?? 0) >= 1);

    // Summary report
    const totalMs = transcript.reduce((sum, t) => sum + t.ms, 0);
    const avgMs = Math.round(totalMs / transcript.length);
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`✅ ALL 3 ACTUAL PERSONAS PASSED (${transcript.length} conversational turns, avg ${avgMs}ms/turn)`);
    if (findings.length > 0) {
      console.log(`⚠️ UX Friction Findings (${findings.length}):`);
      for (const f of findings) console.log(`   - ${f}`);
    } else {
      console.log('✨ Zero UX friction or contract failures detected across all 3 personas.');
    }
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  } finally {
    for (const item of createdSpaces) {
      await api(baseUrl, item.owner, 'DELETE', `/api/v3/spaces/${item.spaceId}`, { expect: null }).catch(() => {});
    }
    try {
      const pool = getPool();
      const uuids = Object.values(PERSONAS).map((p) => normalizeUserUuid(p.uid));
      const uids = Object.values(PERSONAS).map((p) => p.uid);
      await pool.query('DELETE FROM memory_edges WHERE user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM memory_episodes WHERE user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_usage_ledger WHERE actor_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_routine_runs WHERE routine_id IN (SELECT id FROM nebula_routines WHERE actor_user_id = ANY($1::uuid[]))', [uuids]);
      await pool.query('DELETE FROM nebula_routines WHERE actor_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_confirmations WHERE actor_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_derived_context WHERE user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_context_grants WHERE owner_user_id = ANY($1::uuid[]) OR recipient_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_request_events WHERE request_id IN (SELECT id FROM nebula_requests WHERE actor_user_id = ANY($1::uuid[]))', [uuids]);
      await pool.query('DELETE FROM nebula_jobs WHERE actor_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM nebula_requests WHERE actor_user_id = ANY($1::uuid[])', [uuids]);
      await pool.query('DELETE FROM users WHERE uid = ANY($1::text[])', [uids]);
      for (const item of createdSpaces) {
        await pool.query('DELETE FROM spaces WHERE id = $1', [item.spaceId]);
      }
    } catch {
      // ignore cleanup errors
    }
    await new Promise((resolve) => server.close(resolve));
    console.log('🧹 Cleaned up all synthetic persona users, Spaces, and memory rows from Cloud SQL.');
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n💥 Persona simulation failed:', err?.message || err);
    process.exit(1);
  });
