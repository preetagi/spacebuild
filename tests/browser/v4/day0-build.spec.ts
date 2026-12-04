import {
  buildNebulaTurnFrames,
  expect,
  installMockBackend,
  test,
  type MockSpaceState,
} from './fixtures';

function buildShapedSpace(spaceId: string, name: string): MockSpaceState {
  return {
    space: {
      id: spaceId,
      name,
      icon: 'mango',
      themeKey: 'warm-mango',
      role: 'owner',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    document: {
      version: 3,
      id: spaceId,
      name,
      entities: {
        meals: {
          id: 'meals',
          label: 'Meals',
          singularLabel: 'Meal',
          fields: {
            title: { id: 'title', label: 'Meal Name', type: 'text', required: true },
            day: { id: 'day', label: 'Day', type: 'text' },
          },
        },
      },
      cards: [
        {
          id: 'card_meals',
          title: 'Weekly Meals',
          subtitle: 'Plan breakfast, lunch, and dinner',
          icon: 'calendar',
          openByDefault: false,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              title: 'Main',
              kind: 'blocks',
              blocks: [
                {
                  id: 'blk_meals_table',
                  type: 'table',
                  props: { entityId: 'meals', title: 'Meals', fieldIds: ['title', 'day'] },
                },
              ],
            },
          ],
        },
      ],
      docs: {},
      queries: {},
      aiTasks: {},
    },
    desk: {
      openCardIds: [],
      minimizedCardIds: ['card_meals'],
      focusedCardId: null,
      activeViewMap: {},
    },
    recordsByEntity: { meals: [] },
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

test('day0-build: Day-0 prompt -> async shaping tile -> Ready tile -> open Card -> add record and persist', async ({
  page,
  context,
  v4Guard,
}) => {
  const shapedSpaceId = 'space_meal_day0';
  const jobId = 'job_meal_day0';

  const backend = await installMockBackend(context, {
    spaces: [],
    onTurn: async ({ prompt, backend: b }) => {
      const shaped = buildShapedSpace(shapedSpaceId, 'Meal Planner');
      b.jobs.push({
        id: jobId,
        spaceId: null,
        spaceName: 'Meal Planner',
        status: 'running',
        label: 'Shaping Meal Planner…',
        onComplete: () => {
          b.addSpace(shaped);
          const j = b.jobs.find((item) => item.id === jobId);
          if (j) j.spaceId = shapedSpaceId;
        },
      });
      const blocks = [
        {
          id: 'blk_tool_1',
          type: 'tool_result',
          toolUseId: 'tu_build_1',
          phase: 'scheduled',
          summary: 'Shaping Meal Planner in the background',
        },
        {
          id: 'blk_build_1',
          type: 'build_card',
          taskId: jobId,
          title: 'Meal Planner',
          spaceId: null,
          status: 'building',
        },
      ];
      return {
        frames: buildNebulaTurnFrames({
          threadId: 'thread_v4_1',
          turnId: 'turn_day0_1',
          messageId: 'msg_day0_a1',
          blocks,
          reply: `Shaping "${prompt}"`,
          dispatchedJobs: [
            {
              id: jobId,
              spaceId: null,
              spaceName: 'Meal Planner',
              status: 'running',
              label: 'Shaping Meal Planner…',
            },
          ],
        }),
        assistantMessage: {
          id: 'msg_day0_a1',
          text: `Shaping "${prompt}"`,
          blocks,
          status: 'complete',
        },
      };
    },
  });

  await page.goto('/?login=1');

  // Verify Day-0 empty hero renders
  await expect(page.getByRole('heading', { name: 'Start with what you want' })).toBeVisible();

  // Open Nebula chat panel and submit prompt to shape a new Space asynchronously
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  const chatInput = page.locator('#v3-chat-textarea');
  await chatInput.fill('Help me plan meals for the week');
  await chatInput.press('Enter');

  // Async shaping tile appears in Nebula chat
  await expect(page.getByText('Meal Planner').first()).toBeVisible();

  // Job polling transitions shaping -> Ready and opens the Space with a Living Tile
  const expandTileBtn = page.getByRole('button', { name: /Expand Weekly Meals living tile/i });
  await expect(expandTileBtn).toBeVisible({ timeout: 10_000 });

  // Expand the Ready tile to open the Card
  await expandTileBtn.click();
  await expect(page.getByRole('heading', { name: 'Weekly Meals' })).toBeVisible();

  // Add a record via the Card's Add button
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.locator('input').nth(0).fill('Avocado Toast');
  await dialog.locator('input').nth(1).fill('Monday');
  await dialog.getByRole('button', { name: /Save|Add/i }).click();

  // Verify record renders in the table and persisted in backend
  await expect(page.getByText('Avocado Toast').locator('visible=true').first()).toBeVisible();
  const persisted = backend.spaces.get(shapedSpaceId)?.recordsByEntity.meals ?? [];
  expect(persisted.length).toBe(1);
  expect(persisted[0].values.title).toBe('Avocado Toast');

  // Reload and verify persistence across page reload
  await page.reload();
  await expect(page.getByText('Avocado Toast').locator('visible=true').first()).toBeVisible();

  v4Guard.assertClean();
});
