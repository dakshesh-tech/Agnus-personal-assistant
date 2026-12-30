# Agnus Security Specification

## Data Invariants
1. Every document under `/users/{userId}` and its subcollections belongs exclusively to `request.auth.uid == userId` with a verified email (`request.auth.token.email_verified == true`).
2. Users cannot read, list, create, update, or delete any other user's profile, conversations, messages, journals, memories, or habits.
3. Document IDs are strictly validated against `^[a-zA-Z0-9_\-]+$` (and `^\d{4}-\d{2}-\d{2}$` for date-keyed conversations and journals) with bounded lengths.
4. All writes enforce exact key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), strict type validation, string size bounds matching `firebase-blueprint.json`, and server timestamps (`request.time`).
5. Completed journals (`/users/{userId}/journals/{date}`) are immutable (`allow update: if false`), guaranteeing a completed journal can never be overwritten automatically.
6. Conversation day documents cannot revert `journalStatus` once it reaches the terminal state `'completed'`.
7. Owner and creation timestamps (`uid`, `ownerId`, `createdAt`, `date`) are immutable after creation.

## Dirty Dozen Adversarial Payloads
1. Cross-user profile read (`GET /users/otherUid` as `userA`). -> Denied.
2. Unverified email spoofing write (`CREATE /users/userA` with `email_verified: false`). -> Denied.
3. Shadow field injection on profile (`CREATE /users/userA` with extra `isAdmin: true`). -> Denied.
4. Invalid ID poisoning (`CREATE /users/userA/memories/<130-char-junk>`). -> Denied.
5. Wrong ownerId spoofing (`CREATE /users/userA/memories/m1` with `ownerId: "userB"`). -> Denied.
6. Oversized message content (`CREATE /users/userA/conversations/2026-12-30/messages/msg1` with 20,000 chars). -> Denied.
7. Client-forged timestamp (`CREATE /users/userA/memories/m1` with `createdAt: "2020-01-01T00:00:00Z"`). -> Denied.
8. Completed journal overwrite (`UPDATE /users/userA/journals/2026-12-29` changing `title`). -> Denied.
9. Journal status downgrade (`UPDATE /users/userA/conversations/2026-12-29` changing `journalStatus: "completed"` -> `"none"`). -> Denied.
10. Invalid enum value (`UPDATE /users/userA` setting `aiIntensity: "aggressive"`). -> Denied.
11. Message mutation (`UPDATE /users/userA/conversations/2026-12-30/messages/msg1` altering `content`). -> Denied.
12. Collection-wide unauthenticated list (`LIST /users/userA/journals` without auth). -> Denied.
