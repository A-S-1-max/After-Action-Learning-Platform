# What's left to set up before real use

A new copy starts in **demo mode**: anyone with the site's address can choose **Try it** and get in without an account. That's for exploring with made-up incidents. This document lists what your department still has to set up before a real incident goes in, with what we recommend for each.

Work through it in order. The how-to for each item is in the [setup guide](SETUP.md#part-2-reference). The approvals in items 1, 6 and 8 usually take the longest, so start those conversations early.

## 1. Real sign-in

**Recommended:** your county's existing accounts, through **Microsoft 365** or **Google Workspace**. People use the account they already have, your county's multi-factor sign-in applies, and nobody gets a new password to forget or reuse.

- Ask county IT to register the platform. For Microsoft, have them restrict sign-in to your county's tenant so outside accounts can't even try.
- Add only your own site's address to Supabase's redirect URLs.
- If your department has no Microsoft or Google accounts, use the one-time email sign-in **with your own email sender (SMTP)**. Supabase's built-in sender is for testing only.
- **Not recommended for real use:** the email-and-password option. It's there for testing and is labeled that way on screen.

## 2. Your first real admin, and how accounts are created

- Make yourself the first admin with `aalp.bootstrap_admin` (see the setup guide). Once a real admin exists, demo visitors lose admin rights automatically.
- Decide how new members' accounts get created. **Recommended:** leave Supabase's **Allow new users to sign up** on. Signing up alone gives no access, because only invited addresses become members. If you turn it off, an admin has to create each person in Supabase before they can sign in.
- Keep **Confirm email** on.

## 3. Turn demo mode off

**Required before the first real incident.**

1. In the app: **Settings → Sign-in → Turn off demo mode.** This deletes every demo account and every review a demo account wrote. It can't be undone.
2. In Supabase: switch off **Allow anonymous sign-ins**.
3. Check **Settings** and the **Reference library**: demo visitors may have changed them while the copy was new.

Demo visitors never see real reviews, even if demo mode is left on by mistake. Still, turn it off: a public sign-in button doesn't belong on a system holding incident records.

## 4. Make it yours

In **Settings**, set your department name, branding, role titles, incident types, guided questions, report headings and CAD column names. **Recommended:** have two or three Battalion Chiefs agree on the guided questions and headings before the first real review, so every review reads the same way.

## 5. Reference library

Training suggestions are only marked source-checked when they quote your reference library word for word. **Recommended:** start small with the SOGs that come up most, plus a few NIOSH fatality reports on similar incidents. Add only standards your department has the right to use; copyrighted standards never go in the shared code.

## 6. AI: decide, get approval, cap the cost

Everything works with AI off. If you want AI help:

- **Get your county's approval first** for the AI service and its data-use terms. Incident text is sent to the provider.
- **Recommended order of preference:** an AI service your county has already approved; Anthropic; a local model on your own server (keeps data in-house, weaker drafts).
- **Cap the cost twice:** prepay the AI account a fixed amount with auto-reload off, and set `AALP_AI_MONTHLY_BUDGET_USD` so the platform pauses AI first.
- Set `AALP_ALLOWED_ORIGINS` to your site's address.

## 7. Lock down the accounts that control your copy

Whoever controls these accounts controls the platform and its data.

- Turn on multi-factor sign-in for the **GitHub**, **Supabase**, **Netlify** and **AI** accounts.
- Give at least two people owner access to each, so you're never locked out.
- In Supabase, turn on **leaked password protection** if any password sign-in is enabled.
- In GitHub, turn on Dependabot alerts and secret scanning for your copy.

## 8. Records, privacy and retention

- **Ask your records custodian** how drafts, approved reviews, photos and the audit log are treated under your state's public-records law, and which retention schedule applies.
- The platform keeps patient information out by design: CAD imports keep only four columns, photos are confirmed to show no patients or members of the public, and a sensitive-information check runs before submission. Your BCs are still the final check. Make sure they know the rule.
- **Backups:** on Supabase's free plan, backups can't be downloaded and an inactive project can be paused. If your retention rules need downloadable backups or the site must never pause, plan for a paid plan or your own export routine.

## 9. Test before go-live

1. Run the permission tests in the setup guide. Every line should say PASS.
2. With made-up incidents, walk the whole path with real accounts: a BC writes and submits a review, the Deputy Chief returns it once, the BC fixes it, the Deputy Chief approves it, and a crew member reads it.
3. Check that a crew account can't see a draft.

## 10. Keep it updated

- Name the person who keeps your copy updated.
- When a new version comes out, run its upgrade scripts in order, redeploy the AI service if it changed, and let Netlify rebuild. The setup guide's "Updating" section has the steps.
- Report security problems privately (see [SECURITY.md](../SECURITY.md)).

## Go-live checklist

- [ ] Real sign-in works for every role, through your county's accounts
- [ ] A real admin exists, and you know how new accounts get created
- [ ] Demo mode is off, and anonymous sign-ins are off in Supabase
- [ ] Settings and the reference library are checked
- [ ] AI is approved by the county and capped, or it's off
- [ ] Multi-factor sign-in is on for GitHub, Supabase, Netlify and the AI account
- [ ] Your records custodian has confirmed public-records and retention handling
- [ ] The permission tests pass and the end-to-end walk-through works
- [ ] Someone is named to keep the copy updated
