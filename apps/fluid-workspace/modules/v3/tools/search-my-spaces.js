import { z } from 'zod';
import { tool } from 'ai';
import { searchMySpaces } from '../search-service.js';

export async function execSearchMySpaces({ store, actor, collector, args, toolUseId = 'tu_search' }) {
  const res = await searchMySpaces(store, actor, {
    query: args?.query || '',
    mode: args?.mode || 'search',
    horizonDays: args?.horizonDays ?? 30,
    spaceIds: args?.spaceIds || null,
    limit: 50,
  });

  const itemCount = res.items?.length || 0;
  const docCount = res.docExcerpts?.length || 0;
  const dueCount = res.dueItems?.length || 0;

  let message;
  if (res.mode === 'briefing') {
    message = itemCount > 0 || docCount > 0
      ? `Found ${dueCount} upcoming item${dueCount === 1 ? '' : 's'} and ${docCount} note${docCount === 1 ? '' : 's'} across ${res.spacesSearched} Space${res.spacesSearched === 1 ? '' : 's'}.`
      : `Nothing urgent is due in the next ${args?.horizonDays ?? 30} days across your Spaces.`;
  } else {
    message = itemCount > 0 || docCount > 0
      ? `Found ${itemCount} item${itemCount === 1 ? '' : 's'} and ${docCount} note${docCount === 1 ? '' : 's'} across ${res.spacesSearched} Space${res.spacesSearched === 1 ? '' : 's'}.`
      : 'No matching items or notes were found across your Spaces.';
  }

  if (collector?.emittedBlocks) {
    collector.emittedBlocks.push({
      type: 'tool_result',
      toolUseId,
      toolName: 'search_my_spaces',
      status: 'completed',
      summary: message,
    });
  }

  return {
    ...res,
    message,
  };
}

export function createSearchMySpacesTool(ctx) {
  return tool({
    description:
      'Search across all of the user’s authorized Spaces or get a cross-Space personal briefing of upcoming due items and notes.',
    inputSchema: z.object({
      query: z.string().optional().describe('Optional search keywords across Spaces, items, and notes.'),
      mode: z.enum(['search', 'briefing']).default('search').describe('Use briefing for upcoming due items across Spaces, or search for keyword lookup.'),
      horizonDays: z.number().int().min(1).max(90).optional().describe('Number of days ahead to include in a briefing (default 7).'),
      spaceIds: z.array(z.string()).optional().describe('Optional list of Space IDs to scope the search.'),
    }),
    execute: async (args, opts) =>
      execSearchMySpaces({ ...ctx, args, toolUseId: opts?.toolCallId || 'tu_search' }),
  });
}
