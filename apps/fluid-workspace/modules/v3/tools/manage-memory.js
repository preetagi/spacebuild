import { z } from 'zod';
import { tool } from 'ai';
import { rememberFact, recallMemories, forgetMemory } from '../memory.js';

export async function execManageMemory({ store, actor, activeSpaceId = null, collector, args, toolUseId = 'tu_memory' }) {
  const action = args?.action || 'recall';
  let result;
  let message;

  if (action === 'remember') {
    const content = args?.fact || args?.query || '';
    const saved = await rememberFact(store, actor, {
      content,
      spaceId: args?.spaceId ?? activeSpaceId ?? null,
      kind: 'preference',
    });
    if (!saved.ok) {
      return { ok: false, action, error: saved.error, message: saved.message };
    }
    message = `Saved to your memory: "${saved.episode.content}". I will carry this across all your Spaces.`;
    result = {
      ok: true,
      action,
      episode: saved.episode,
      supersededId: saved.supersededId,
      message,
    };
  } else if (action === 'forget') {
    const forgotten = await forgetMemory(store, actor, {
      memoryId: args?.memoryId || null,
      query: args?.query || args?.fact || null,
      spaceId: args?.spaceId || null,
    });
    message = forgotten.ok
      ? 'Removed that from your memory.'
      : 'No matching memory was found to remove.';
    result = {
      ok: forgotten.ok,
      action,
      deletedIds: forgotten.deletedIds,
      message,
    };
  } else {
    const memories = await recallMemories(store, actor, {
      query: args?.query || args?.fact || '',
      spaceId: args?.spaceId || null,
      limit: 3,
    });
    message = memories.length > 0
      ? `Found ${memories.length} remembered detail${memories.length === 1 ? '' : 's'}.`
      : 'I could not find anything saved in your memory about that.';
    result = {
      ok: true,
      action: 'recall',
      memories,
      message,
    };
  }

  if (collector?.emittedBlocks) {
    collector.emittedBlocks.push({
      type: 'tool_result',
      toolUseId,
      toolName: 'manage_memory',
      status: result.ok ? 'completed' : 'failed',
      summary: message,
    });
  }

  return result;
}

export function createManageMemoryTool(ctx) {
  return tool({
    description:
      'Recall, save, update (supersede), or permanently forget personal preferences and facts across Spaces.',
    inputSchema: z.object({
      action: z.enum(['recall', 'remember', 'forget']).describe('Memory operation to perform.'),
      query: z.string().optional().describe('Search query for recall or forget.'),
      fact: z.string().optional().describe('Fact or preference text to remember.'),
      memoryId: z.string().optional().describe('Specific memory ID to forget.'),
      spaceId: z.string().optional().describe('Optional Space ID scope.'),
    }),
    execute: async (args, opts) =>
      execManageMemory({ ...ctx, args, toolUseId: opts?.toolCallId || 'tu_memory' }),
  });
}
