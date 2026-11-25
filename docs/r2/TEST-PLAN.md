# R2 test plan

Disposable identities only. Every fixture is prefixed `cc-r2-`, created through the real
signup API (raw `auth.users` inserts break GoTrue login), and removed by a global
teardown even when a test fails.

## Fixtures

| Fixture | Purpose | Created as |
|---|---|---|
| `cc-r2-active` | control: unaffected user | signup, `account_status='active'` |
| `cc-r2-banned` | hard block | signup, then restriction row `blocked=true` |
| `cc-r2-susp` | suspended: reads yes, writes no | signup, capabilities false, `blocked=false` |
| `cc-r2-exp` | expired restriction | signup, `blocked=true` with `expires_at = now() - 1h` |
| `cc-r2-soon` | expires mid-test | signup, `blocked=true` with `expires_at = now() + 2m` |
| `cc-r2-admin` | active super admin | signup + `admin.members` row |
| `cc-r2-admin-ban` | banned super admin | same, then banned |
| `cc-r2-amb` | ambassador | `admin.members` role `campus_ambassador` |
| `cc-r2-mod` | whisper moderator | `app_metadata.role = 'moderator'` |
| `cc-r2-reg` | registry admin | `private.student_registry_admins` row |
| `cc-r2-content` | owns a post, a message, an upload | for cross-user probes |

Cleanup: `cc-r2-*` identities deleted via the Auth admin API; rows they created removed
in FK order; storage objects deleted by prefix. Teardown runs in `globalTeardown` and
sweeps by prefix, so a crashed run leaves nothing behind.

## Expected results — the part that is usually wrong

RLS does not return 403 for everything. Under PostgREST:

| Operation | Denied result | Why |
|---|---|---|
| `SELECT` | **200 with `[]`** | rows are filtered, not rejected |
| `UPDATE` | **204 with zero rows affected** | `USING` hides the row |
| `DELETE` | **204 with zero rows affected** | same |
| `INSERT` | **403** (`42501`) | `WITH CHECK` violation is an error |
| RPC with an entry gate | **403** if it raises `42501`, else 400 | depends on `errcode` |
| Edge function | **401** / **403** | explicit `return json(..., 401)` |

A test that asserts 403 on `SELECT` will pass while enforcement is broken. Every case
below therefore asserts **data effects** as well: read back the row with the service role
and prove it did not change.

## Matrix

### A. Ban lifecycle

| ID | Action | Expected |
|---|---|---|
| A1 | Sign in `cc-r2-banned` before the ban | 200, session issued |
| A2 | Ban, then sign in again | non-2xx ban error; no session |
| A3 | Existing session, `GET /rest/v1/orbit_feed` | 200 `[]` |
| A4 | Existing session, `POST /rest/v1/orbit_feed` | 403 |
| A5 | Existing session, `PATCH` own post | 204, zero rows; service-role read shows the old body |
| A6 | Existing session, `DELETE` own post | 204, zero rows; row still present |
| A7 | Refresh-token exchange after ban | non-2xx; no new access token |
| A8 | `GET /auth/v1/user` with the pre-ban access token | 200 (the JWT is still valid — this is expected and is why RLS is the gate) |
| A9 | Unban, sign in, read, write | all 200/201; A3–A6 reversed |

### B. Suspension

| ID | Action | Expected |
|---|---|---|
| B1 | `cc-r2-susp` reads `orbit_feed` | 200 with rows |
| B2 | `cc-r2-susp` inserts a post | 403 |
| B3 | `cc-r2-susp` sends a message | 403 |

### C. Expiry

| ID | Action | Expected |
|---|---|---|
| C1 | `cc-r2-exp` reads | 200 with rows (block expired) |
| C2 | `cc-r2-exp` writes | 201 |
| C3 | `cc-r2-soon` before expiry | denied |
| C4 | `cc-r2-soon` after expiry (no manual change) | allowed; no row update needed |

### D. Cross-user and direct surfaces

| ID | Action | Expected |
|---|---|---|
| D1 | `cc-r2-banned` reads another user's messages | 200 `[]` |
| D2 | `cc-r2-banned` updates another user's profile | 204, zero rows |
| D3 | `cc-r2-banned` calls `campus_chat_discover_students` | 403 `account_restricted` |
| D4 | `cc-r2-banned` calls `tribe_has_pending_request` for another user | `false`, not an error |
| D5 | `cc-r2-banned` uploads to `study-resources` | 403 |
| D6 | `cc-r2-banned` uploads to `orbit-images` | 403 |
| D7 | `cc-r2-banned` fetches a public bucket URL obtained earlier | 200 — **documented limitation** |
| D8 | anon calls `tribe_has_pending_request` | 401/403 (already fixed 21 Nov) |
| D9 | `cc-r2-banned` calls `study-ai-tutor` with a live JWT | 401/403 after the R2 gate lands; today it succeeds |
| D10 | `cc-r2-banned` attempts to set `profiles.account_status` directly | 204/403, value unchanged (guard trigger) |

### E. Privileged surfaces

| ID | Action | Expected |
|---|---|---|
| E1 | `cc-r2-admin` calls `admin_bootstrap` | `authorized: true` |
| E2 | Ban `cc-r2-admin`, then `admin_bootstrap` | `authorized: false` |
| E3 | Banned admin calls `admin_list_users`, `admin_grant_role`, `admin_set_feature_flag` | all denied |
| E4 | `cc-r2-amb` banned → `ambassador_list_reports` | denied |
| E5 | `cc-r2-mod` banned → `get_whisper_moderation_queue` | denied **only after the whisper RPC gate**; the JWT claim survives the ban |
| E6 | `cc-r2-reg` banned → `import_student_rows` | denied |
| E7 | Break-glass procedure on a fully locked-out admin | restores `is_admin`, `is_super_admin`, `_is_active_super_admin`, `account_active` |

### F. Compatibility

| ID | Action | Expected |
|---|---|---|
| F1 | Every existing active user's `account_active()` | `true` |
| F2 | The pre-existing restriction row (all flags true, no expiry) | unchanged `updated_at`; its subject still allowed |
| F3 | Signup as a new user after all migrations | succeeds (proves `profiles_own_insert` is still ungated) |
| F4 | `tribe_join_requests` insert by a same-campus student | 201, then the duplicate guard blocks the second |

## Evidence to keep

For each case: HTTP status, response body (redacted), the service-role read-back proving
the data did or did not change, and the `admin.audit_log` row for any admin action.
A run is not evidence without the read-back.
