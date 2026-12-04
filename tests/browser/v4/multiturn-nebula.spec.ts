import {
  buildNebulaTurnFrames,
  expect,
  installMockBackend,
  test,
  type MockSpaceState,
} from './fixtures';

function makeExistingSpace(): MockSpaceState {
  return {
    space: {
      id: 'space_existing_notes',
      name: 'Daily Notes',
      icon: 'file-text',
      themeKey: 'warm-mango',
      role: 'owner',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    document: {
      version: 3,
      id: 'space_existing_notes',
      name: 'Daily Notes',
      entities: {
        tasks: {
          id: 'tasks',
          label: 'Tasks',
          singularLabel: 'Task',
          fields: { title: { id: 'title', label: 'Title', type: 'text', required: true } },
        },
      },
      cards: [
        {
          id: 'card_tasks',
          title: 'Daily Tasks',
          icon: 'check-square',
          openByDefault: true,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              title: 'Main',
              kind: 'blocks',
              blocks: [{ id: 'blk_t1', type: 'table', props: { entityId: 'tasks', title: 'Tasks', fieldIds: ['title'] } }],
            },
          ],
        },
      ],
      docs: {},
      queries: {},
      aiTasks: {},
    },
    desk: {
      openCardIds: ['card_tasks'],
      minimizedCardIds: [],
      focusedCardId: 'card_tasks',
      activeViewMap: {},
    },
    recordsByEntity: { tasks: [] },
    docsById: {},
    polls: [],
    members: [
      {
        userId: 'user_owner',
        name: 'Owner',
        email: 'owner@spacemango.local',
        avatarInitials: 'OW',
        role: 'owner',
      },
    ],
    shareLinks: [],
    cardPermissions: {},
  };
}

test('multiturn-nebula: typo prompt -> confirm via "yes" and button without conflating open Space; Stop/Retry leaves 0 duplicates', async ({
  page,
  context,
  v4Guard,
}) => {
  const existing = makeExistingSpace();
  const createdSpaces: string[] = [];
  let turnCounter = 0;
  let shouldDelayForStop = false;
  let delayedTurnStartedResolve: (() => void) | null = null;
  let delayedTurnStarted = Promise.resolve();
  let releaseDelayedTurn: (() => void) | null = null;

  const backend = await installMockBackend(context, {
    spaces: [existing],
    onTurn: async ({ prompt, backend: b }) => {
      turnCounter += 1;
      const lower = prompt.trim().toLowerCase();

      if (shouldDelayForStop) {
        shouldDelayForStop = false;
        delayedTurnStartedResolve?.();
        await new Promise<void>((resolve) => {
          releaseDelayedTurn = resolve;
          setTimeout(resolve, 4000);
        });
        return {
          frames: buildNebulaTurnFrames({
            threadId: 'thread_v4_1',
            turnId: `turn_${turnCounter}`,
            messageId: `msg_a_${turnCounter}`,
            blocks: [],
            status: 'cancelled',
          }),
        };
      }

      if (lower.includes('home renovation all')) {
        const blocks = [
          {
            id: `blk_ac_${turnCounter}`,
            type: 'action_card',
            toolUseId: `tu_confirm_${turnCounter}`,
            confirmationToken: `tok_confirm_${turnCounter}`,
            title: 'Create a new "Home Renovation" Space?',
            description:
              'Did you mean to create a new Home Renovation app? Your open "Daily Notes" Space will stay untouched.',
            confirmLabel: 'Yes, create Home Renovation',
            cancelLabel: 'Keep Daily Notes',
            actionKind: 'create_space',
            actionPayload: { name: 'Home Renovation' },
          },
        ];
        return {
          frames: buildNebulaTurnFrames({
            threadId: 'thread_v4_1',
            turnId: `turn_${turnCounter}`,
            messageId: `msg_a_${turnCounter}`,
            blocks,
          }),
          assistantMessage: {
            id: `msg_a_${turnCounter}`,
            text: 'Did you mean to create a new Home Renovation app?',
            blocks,
            status: 'complete',
          },
        };
      }

      if (lower === 'yes') {
        const newId = `space_reno_yes_${turnCounter}`;
        createdSpaces.push(newId);
        b.addSpace({
          ...makeExistingSpace(),
          space: { ...existing.space, id: newId, name: 'Home Renovation' },
          document: { ...existing.document, id: newId, name: 'Home Renovation' },
        });
        const blocks = [
          {
            id: `blk_txt_${turnCounter}`,
            type: 'text',
            text: 'Created new Space: Home Renovation (Daily Notes unchanged).',
          },
          {
            id: `blk_bc_${turnCounter}`,
            type: 'build_card',
            taskId: `build_yes_${turnCounter}`,
            title: 'Home Renovation',
            spaceId: newId,
            status: 'ready',
          },
        ];
        return {
          frames: buildNebulaTurnFrames({
            threadId: 'thread_v4_1',
            turnId: `turn_${turnCounter}`,
            messageId: `msg_a_${turnCounter}`,
            blocks,
          }),
          assistantMessage: {
            id: `msg_a_${turnCounter}`,
            text: 'Created new Space: Home Renovation (Daily Notes unchanged).',
            blocks,
            status: 'complete',
          },
        };
      }

      const defaultBlocks = [
        { id: `blk_t_${turnCounter}`, type: 'text', text: `Cleanly completed: ${prompt}` },
      ];
      return {
        frames: buildNebulaTurnFrames({
          threadId: 'thread_v4_1',
          turnId: `turn_${turnCounter}`,
          messageId: `msg_a_${turnCounter}`,
          blocks: defaultBlocks,
        }),
        assistantMessage: {
          id: `msg_a_${turnCounter}`,
          text: `Cleanly completed: ${prompt}`,
          blocks: defaultBlocks,
          status: 'complete',
        },
      };
    },
    onDecide: async ({ outcome, backend: b }) => {
      if (outcome === 'confirmed') {
        const newId = `space_reno_btn_${createdSpaces.length + 1}`;
        createdSpaces.push(newId);
        b.addSpace({
          ...makeExistingSpace(),
          space: { ...existing.space, id: newId, name: 'Home Renovation' },
          document: { ...existing.document, id: newId, name: 'Home Renovation' },
        });
      }
      return { ok: true, outcome };
    },
  });

  await page.goto('/?login=1');
  await expect(page.getByRole('heading', { name: 'Daily Tasks' })).toBeVisible();

  // 1) Typo prompt -> confirm via "yes" without conflating open Space
  const chatTextarea = page.locator('#v3-chat-textarea');
  if (!(await chatTextarea.isVisible())) {
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
  }
  await expect(chatTextarea).toBeVisible();
  await chatTextarea.fill('make me home renovation all');
  await chatTextarea.press('Enter');

  await expect(page.getByText('Create a new "Home Renovation" Space?')).toBeVisible();
  // Confirm via typing "yes"
  await chatTextarea.fill('yes');
  await chatTextarea.press('Enter');

  await expect(
    page.getByText('Created new Space: Home Renovation (Daily Notes unchanged).'),
  ).toBeVisible();
  // Open Space remains "Daily Notes" (not conflated)
  expect(backend.spaces.get('space_existing_notes')?.space.name).toBe('Daily Notes');
  expect(createdSpaces.length).toBe(1);

  // 2) Typo prompt again -> confirm via button click
  await chatTextarea.fill('make me home renovation all');
  await chatTextarea.press('Enter');
  const confirmBtn = page.getByRole('button', { name: 'Yes, create Home Renovation' }).last();
  await expect(confirmBtn).toBeVisible();
  await confirmBtn.click();
  expect(createdSpaces.length).toBe(2);

  // 3) Stop & Retry leaves 0 duplicate user or assistant messages
  shouldDelayForStop = true;
  delayedTurnStarted = new Promise<void>((resolve) => {
    delayedTurnStartedResolve = resolve;
  });
  await chatTextarea.fill('Summarize my renovation checklist');
  await chatTextarea.press('Enter');

  const stopBtn = page.getByRole('button', { name: 'Stop generating' });
  await expect(stopBtn).toBeVisible();
  await delayedTurnStarted;
  await stopBtn.click({ force: true });
  releaseDelayedTurn?.();
  await expect(page.getByText('Stopped before finishing')).toBeVisible();

  const retryBtn = page
    .getByRole('complementary', { name: 'Nebula Chat' })
    .getByRole('button', { name: 'Try again' });
  await expect(retryBtn).toBeVisible();
  await retryBtn.click();

  await expect(
    page.getByText('Cleanly completed: Summarize my renovation checklist', { exact: true }),
  ).toBeVisible();
  // Verify user prompt appears exactly once in the thread
  await expect(
    page.getByText('Summarize my renovation checklist', { exact: true }),
  ).toHaveCount(1);

  v4Guard.assertClean();
});
