import { createHash } from 'node:crypto';

export function workspaceOwnerId(principal) {
  const identity = principal ? `${principal.issuer}\u0000${principal.subject}` : 'local\u0000loopback-development-user';
  return createHash('sha256').update(identity).digest('hex');
}

export function workspaceSchemaName(ownerId) {
  if (typeof ownerId !== 'string' || !/^[a-f0-9]{64}$/.test(ownerId)) throw new TypeError('Workspace owner hash is invalid.');
  return `ws_${ownerId.slice(0, 48)}`;
}
