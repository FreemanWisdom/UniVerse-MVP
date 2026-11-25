# Open decisions — owner only

Five decisions gate R2. Each one is stated with the options and what happens if it is
left alone.

## 1. Appeal contact

A banned user needs somewhere to go. Options: a verified support email on the
`universeicos.app` domain, a form endpoint, or "contact your campus admin" (no address at
all). It must be an address the owner actually monitors; a dead inbox is worse than none,
because the screen promises a response.

**If deferred:** the restricted screen ships with no appeal path, which is a product
regression for the people it affects.

## 2. Visibility of banned users' existing content

Recommended earlier and not objected to: **keep** existing content for moderation, block
new posting. The alternative is a soft-hide (`moderation_status = 'hidden'`) at ban time,
which is reversible but touches other users' conversations and replies.

**If deferred:** content stays visible. That is the current recommendation, so deferral is
safe but should be a decision, not an accident.

## 3. Public bucket handling

Four of five buckets are `public = true`: `avatars` (2 objects), `lodge-photos` (16),
`orbit-images` (88), `profile-photos` (8). Their objects are served by the CDN with no RLS
check, so no R2 policy can retract them. Options:

- **Accept** the exposure and document it (current recommendation).
- **Migrate** the buckets to private and serve through signed URLs — a storage migration
  touching every image URL in the app.
- **Gate writes only** (upload/update/delete), which is what R2 can do today.

**If deferred:** the "banned users cannot access protected data" guarantee has a
documented hole for images already public.

## 4. When to release F3

F3 (session scopes) is committed on `fix/quick-security` and not merged. R2's session
enforcement (migration 9) assumes scoped sign-out behaviour exists, so F3 should land
before migration 9 — but merging is a separate approval and a separate deploy.

**If deferred:** migration 9's tests will pass against the current build but the
"sign out everywhere" journey stays unshipped.

## 5. Does the dashboard permit a free second project?

Only the owner can answer: the org reports no paid plan, and the free-tier project limit
is not visible through the API. Check Settings → Billing/Usage and try the create flow
without confirming.

- **If yes:** a free hosted project is available for the auth-specific checks.
- **If no:** the local Docker stack is the only free option, and hosted GoTrue behaviour
  (ban, refresh revocation) stays unverified until a project exists.

## Also outstanding, smaller

- **`is_whisper_moderator` reads a JWT claim.** A banned moderator keeps the power until
  the token expires. Clearing `app_metadata` is an owner/Auth action, not SQL.
- **The exposed super-admin password.** Whether it was ever rotated is still unverified;
  leaked-password protection is disabled (advisor WARN). This outranks everything in R2.
- **`tsconfig.json` / `eslint.config.mjs` exclusions** for `tests/` are on
  `fix/quick-security` awaiting review.
