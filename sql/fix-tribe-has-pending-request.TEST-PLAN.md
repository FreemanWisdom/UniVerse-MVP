# tribe_has_pending_request — post-apply test plan

Not executed. Run only after the SQL is approved and applied, using disposable
`cc-f3-*` / `cc-r2-*` identities on a non-production database where possible.

| # | Case | Call | Expected |
|---|---|---|---|
| a | Anon is denied | `POST /rest/v1/rpc/tribe_has_pending_request` with only the anon key, `{"p_tribe_id":"…","p_user_id":"…"}` | `401` (no grant) or `403`; never `200` |
| b | User A cannot probe user B | as user A, ask for user B's id on a tribe B has requested | `false` — not `true`, and no error that reveals the row exists |
| c | User A can check their own | as user A, ask for A's own id | `true` if a pending request exists, `false` otherwise |
| d | Tribe creator can check | as the tribe's creator, ask for a requester's id | `true` while the request is pending |
| e | Join flow intact | as a same-campus student, insert a join request twice | first `201`, second blocked by the policy's duplicate guard (the policy still calls the function with `auth.uid()`) |

Sanity check after applying:

```sql
select has_function_privilege('anon','public.tribe_has_pending_request(uuid,uuid)','execute') as anon_can,
       has_function_privilege('authenticated','public.tribe_has_pending_request(uuid,uuid)','execute') as user_can;
-- expected: anon_can = false, user_can = true
```
