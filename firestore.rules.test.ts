/**
 * Space Mango Firestore Security Rules — Dirty Dozen Adversarial Specification
 *
 * Documents the exact allow/deny test cases verified during Red Team audit:
 *  1. Unauthenticated read/write on /spaceRooms/{spaceId} -> DENY
 *  2. Authenticated list (collection scan) on /spaceRooms -> DENY
 *  3. Unverified email write on /spaceRooms/{spaceId} -> DENY
 *  4. Impersonated room create (ownerUid != auth.uid) -> DENY
 *  5. Forged timestamp create (createdAt != request.time) -> DENY
 *  6. Extra unvalidated field injection (e.g. role: 'admin', email: 'leak@x.com') -> DENY
 *  7. Non-owner mutating ownerUid or removing other memberUids -> DENY
 *  8. Member list DoS (> 50 UIDs in memberUids) -> DENY
 *  9. Non-member reading /spaceRooms/{spaceId}/presence or /signals -> DENY
 * 10. Cross-user presence spoof (writing /presence/{victimUid} as attacker) -> DENY
 * 11. Oversized displayName (> 80 chars) or activeViewMap (> 30 keys) -> DENY
 * 12. Mutating an existing signal document (update on /signals/{id}) -> DENY
 */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: "Unauthenticated read/write on spaceRooms", expected: "DENY" },
  { id: 2, name: "Authenticated collection list on /spaceRooms", expected: "DENY" },
  { id: 3, name: "Unverified email write to spaceRooms/presence/signals", expected: "DENY" },
  { id: 4, name: "Create spaceRoom with spoofed ownerUid", expected: "DENY" },
  { id: 5, name: "Create or update with backdated/client timestamp", expected: "DENY" },
  { id: 6, name: "Inject unexpected fields (role, email, isAdmin)", expected: "DENY" },
  { id: 7, name: "Non-owner overwriting ownerUid or removing members", expected: "DENY" },
  { id: 8, name: "Exceeding memberUids cap (> 50)", expected: "DENY" },
  { id: 9, name: "Non-member reading presence, viewports, or signals", expected: "DENY" },
  { id: 10, name: "Writing presence or viewport under another userId", expected: "DENY" },
  { id: 11, name: "Oversized string or activeViewMap payload", expected: "DENY" },
  { id: 12, name: "Updating immutable signal document", expected: "DENY" },
] as const;
