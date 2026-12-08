# Security policy

The After-Action Learning Platform holds fire department incident reviews. Please report security problems privately so they can be fixed before anyone else learns of them.

## Reporting a problem

Use GitHub's private reporting: open the **Security** tab of this repository and choose **Report a vulnerability**. Please include what you found, how to reproduce it, and what someone could do with it.

Please don't open a public issue, and don't test against a department's live copy or its data.

You can expect an acknowledgement within a week. Fixes are released as new versions with notes on what changed and how to update.

## What's in scope

- The web app (`src/`)
- The database installer, upgrades and permission rules (`supabase/install/`)
- The AI service (`supabase/functions/aalp-ai/`)
- The hosting configuration (`netlify.toml`)

Each department runs its own copy with its own accounts. Problems in a department's own settings (for example, a sign-in provider set up too broadly) are that department's to fix; tell them directly.

## How the platform is protected

- **Permissions are enforced in the database**, not just in the screens. Every table has row-level security, and the test suite (`supabase/tests/permissions_test.sql`) checks that, for example, crews can't read drafts or edit anything even by calling the database directly.
- **Only invited people get in.** Signing in alone gives no access; an admin must invite the address first.
- **Demo mode is fenced off.** A new copy offers a one-click Try it sign-in for exploring. Demo accounts only ever see reviews other demo accounts wrote, never a real member's review or email; they can't upload photos, use AI or invite anyone; and they lose admin rights once the copy has real members. Turning demo mode off deletes every demo account and its reviews, and only the project owner can turn it back on.
- **Keys stay on the server.** The browser holds only the publishable key, which can do nothing that row-level security doesn't allow. The AI key and the database service key live only in Supabase secrets.
- **No patient information.** CAD imports keep only time, unit, status and event type, and drop every other column on the user's own computer. Photos are re-drawn on the user's computer before upload, which removes location and camera data. A sensitive-information check runs before submission, and an open flag blocks publication.
- **AI is treated as untrusted.** It can't act on anything; it only returns a draft in a fixed format that the server checks. Training citations must quote the reference library word for word, or they're marked unvalidated. AI use is rate-limited and can be capped with a monthly budget.
- **Every change is logged** by the database, with who, what and when.
- **Security headers and a content security policy** are set on the hosted site.

The platform is not risk-free and does not claim compliance with any framework. The reference baselines are the OWASP Top 10 for LLM Applications and the NIST Secure Software Development Framework (SP 800-218).

- OWASP Top 10 for LLM Applications: https://genai.owasp.org/llm-top-10/
- NIST SSDF: https://csrc.nist.gov/projects/ssdf
