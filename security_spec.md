# Security Specification — LPhim Firestore Rules

## 1. Data Invariants
1. **Strict PII Isolation**: `/users/{userId}` contains email and profile data; only the authenticated owner (`request.auth.uid == userId`) can `get`, `create`, or `update` their own profile. Collection listing on `/users` is denied (`allow list: if false`).
2. **Master Gate on Subcollections**: `/users/{userId}/bookmarks/{movieSlug}` can only be written if the parent `/users/{userId}` document exists and belongs to the authenticated, verified user.
3. **Strict Schema & No Shadow Fields**: Both `UserProfile` and `SavedMovie` validate `keys().hasAll(...) && keys().hasOnly(...)`, strict primitive types, string `.size()` limits, and `isValidId()` regexes (`^[a-zA-Z0-9_\-]+$`).
4. **Temporal & Identity Integrity**: `uid`/`userId` must equal `request.auth.uid`; `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on update.
5. **Verified Email Gate**: All writes require `request.auth.token.email_verified == true`.

## 2. Dirty Dozen Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: `get /users/u1` with `auth == null`.
2. **Cross-User PII Read**: User `u2` attempting `get /users/u1`.
3. **Users Collection Scraping**: User `u1` attempting `list /users`.
4. **Shadow Field Injection on Profile**: User `u1` creating `/users/u1` with `{ ..., isAdmin: true }`.
5. **Identity Spoofing on Profile**: User `u1` creating `/users/u1` with `{ uid: "u2", ... }`.
6. **Unverified Email Write**: User `u1` with `email_verified: false` creating `/users/u1`.
7. **Forged Client Timestamp**: User `u1` creating `/users/u1` with client-supplied `createdAt != request.time`.
8. **Immutable Field Tampering**: User `u1` updating `/users/u1` modifying `email` or `createdAt`.
9. **Denial-of-Wallet Oversized String**: User `u1` setting `displayName` to a 5,000-char string.
10. **ID Poisoning on Bookmark**: User `u1` creating `/users/u1/bookmarks/bad$slug!with/spaces`.
11. **Orphaned Bookmark (Missing Parent)**: User `u1` creating `/users/u1/bookmarks/film-1` when `/users/u1` does not exist.
12. **Cross-User Bookmark List / Spoof**: User `u2` listing `/users/u1/bookmarks` or creating a bookmark with `userId: "u1"`.
