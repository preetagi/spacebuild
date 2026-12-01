import { createMemorySpacesCore } from './spaces-memory.js';
import { createPostgresSpacesCore } from './spaces-pg.js';
import { createMemorySpaceSharingDomain, createPostgresSpaceSharingDomain } from './space-sharing.js';

export function createMemorySpacesDomain(ctx) {
  const core = createMemorySpacesCore(ctx);
  const sharing = createMemorySpaceSharingDomain({
    ...ctx,
    formatSpaceForActor: ctx.formatSpaceForActor,
    getSpaceDetail: core.getSpaceDetail,
  });
  return { ...core, ...sharing, _sharing: sharing };
}

export function createPostgresSpacesDomain(ctx) {
  const core = createPostgresSpacesCore(ctx);
  const sharing = createPostgresSpaceSharingDomain({
    ...ctx,
    createSpace: core.createSpace,
    getSpaceDetail: core.getSpaceDetail,
  });
  return { ...core, ...sharing, _sharing: sharing };
}
