# Space Mango Firestore Security Specification

## Scope
Cloud Firestore handles **realtime presence, view-together viewports, and data-change invalidation signals** for Space Mango. All persistent Space records, permissions, and user PII remain in Google Cloud SQL behind authenticated backend APIs.

## Roles & Principals
- **Unauthenticated user**: Zero read/write access anywhere in Firestore.
- **Authenticated user (`request.auth != null`)**: Can read a specific `/spaceRooms/{spaceId}` by ID (no listing) and read subcollections ONLY when their UID is in `spaceRooms/{spaceId}.memberUids`.
- **Verified user (`request.auth != null && request.auth.token.email_verified == true`)**: Can create a room where they are `ownerUid`, self-add their own UID to an existing room's `memberUids`, write their own `presence/{uid}` and `viewports/{uid}` documents, and append `signals/{signalId}` documents attributed to their own UID.
- **Room Owner (`resource.data.ownerUid == request.auth.uid`)**: Can update/delete the room document and clean up stale signal documents.

## Collections & Access Rules
1. `/spaceRooms/{spaceId}`
   - `get`: Signed-in users only.
   - `list`: Denied (`false`) — prevents enumerating Space IDs.
   - `create`: Verified user; `ownerUid == request.auth.uid`, `memberUids == [request.auth.uid]`, `spaceId == spaceId`, server `createdAt == request.time` & `updatedAt == request.time`, strict key allowlist (`hasAll`/`hasOnly`).
   - `update`: Verified user; immutable `ownerUid`, `spaceId`, `createdAt`; `updatedAt == request.time`. Either room owner OR non-owner performing strict self-join (`affectedKeys().hasOnly(['memberUids', 'updatedAt'])`, additive only, only adding `request.auth.uid`, max 50 members).
   - `delete`: Verified room owner only.
2. `/spaceRooms/{spaceId}/presence/{userId}`
   - `get`, `list`: Signed-in room member (`request.auth.uid in room.memberUids`).
   - `create`, `update`: Verified user where `userId == request.auth.uid`, room member, strict schema (`userId`, `displayName` 1..80 chars, `avatarInitials` 1..4 chars, `active` bool, `lastSeenAt == request.time`), zero email/PII fields.
   - `delete`: Verified owner (`userId == request.auth.uid`).
3. `/spaceRooms/{spaceId}/viewports/{userId}`
   - `get`, `list`: Signed-in room member.
   - `create`, `update`: Verified user where `userId == request.auth.uid`, room member, strict schema (`userId`, `focusedCardId` string 0..128 chars, `activeViewMap` map <= 30 keys, `updatedAt == request.time`).
   - `delete`: Verified owner (`userId == request.auth.uid`).
4. `/spaceRooms/{spaceId}/signals/{signalId}`
   - `get`, `list`: Signed-in room member.
   - `create`: Verified room member; `senderUid == request.auth.uid`, `reason` string 1..64 chars, `createdAt == request.time`, strict key allowlist.
   - `update`: Denied (`false`) — signals are immutable.
   - `delete`: Verified signal sender or room owner.
5. Catch-all `/{document=**}`: `allow read, write: if false;`

## Anti-Abuse Invariants
- No blanket reads/lists on root collections.
- No PII (email, phone, tokens) stored in Firestore documents.
- All timestamps enforced with `request.time`.
- All IDs validated with `^[a-zA-Z0-9_-]{1,128}$`.
- Bounded string lengths, list sizes (`memberUids <= 50`), and map sizes (`activeViewMap <= 30`).
