import { createSearchMySpacesTool, execSearchMySpaces } from './search-my-spaces.js';
import { createManageMemoryTool, execManageMemory } from './manage-memory.js';
import { createQueryConnectorTool, execQueryConnector, capOutputTo4KiB } from './query-connector.js';

export function createPersonalAssistantTools(ctx) {
  return {
    search_my_spaces: createSearchMySpacesTool(ctx),
    manage_memory: createManageMemoryTool(ctx),
    query_connector: createQueryConnectorTool(ctx),
  };
}

export {
  createSearchMySpacesTool,
  execSearchMySpaces,
  createManageMemoryTool,
  execManageMemory,
  createQueryConnectorTool,
  execQueryConnector,
  capOutputTo4KiB,
};
