# study-ai-tutor — auth verification test plan

Manual checks, run after a **separate deployment approval**. Nothing here is run
automatically, and no real token is ever pasted into this file.

Replace `<PROJECT_REF>` and `<ANON_KEY>` with the project's own values. Keep real
tokens in your shell only, never in a commit.

```bash
URL="https://<PROJECT_REF>.supabase.co/functions/v1/study-ai-tutor"
KEY="<ANON_KEY>"
BODY='{"question":"What is a derivative?","course_code":"MTH101"}'
```

| # | Case | Command | Expected |
|---|---|---|---|
| 1 | No Authorization header | `curl -s -o /dev/null -w '%{http_code}' -X POST "$URL" -H "apikey: $KEY" -H 'Content-Type: application/json' -d "$BODY"` | `401` |
| 2 | Malformed header | same, adding `-H 'Authorization: Bearer garbage'` | `401` |
| 3 | Header with empty token | same, adding `-H 'Authorization: Bearer '` | `401` |
| 4 | Structurally valid but expired JWT | same, with a previously captured token past its `exp` | `401` |
| 5 | JWT signed with the wrong secret | same, with a self-signed token carrying a plausible `sub` | `401` |
| 6 | Valid signed-in user's token | `-H "Authorization: Bearer $USER_TOKEN"` | `200` and an `answer` field |

Notes
- Case 5 is the one that matters: before this change a self-signed token with any
  `sub` passed, because only the header prefix was checked.
- The platform's `verify_jwt` setting stays `true`; this change adds verification
  inside the function so the guarantee no longer depends on gateway config.
- A `503` with "not available right now" means `SUPABASE_URL` / `SUPABASE_ANON_KEY`
  are missing in the function environment: that is a configuration fault, and it
  fails closed rather than open.
