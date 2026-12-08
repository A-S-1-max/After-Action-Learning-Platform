# After-Action Learning Platform

A free, open-source tool for fire departments to turn incidents into standardized after-action reviews that crews can learn from.

A Battalion Chief answers a short set of guided questions, adds photos and CAD events, and gets help (optionally from AI) organizing it under standard headings. The Deputy Chief gives final approval, and the published review lands in one searchable library for crews.

**Learning only.** The platform is built for crew learning, never for discipline, scoring or ranking people. It keeps patient information out by design.

## Screenshots

These use made-up sample data and the placeholder name "Your Department".

**Try it without an account.** A new copy opens in demo mode: pick a role and you're in.

<img src="docs/screenshots/01-sign-in.png" alt="Sign-in page with the Try it demo button and a role picker" width="560">

**One library for crews.** Approved reviews, searchable by type, year and unit, on any screen size.

<img src="docs/screenshots/02-library.png" alt="Incident library listing three approved reviews" width="860">

<img src="docs/screenshots/09-library-phone.png" alt="Incident library on a phone" width="280">

**Every review reads the same way.** Standard headings, a timeline that never invents a time, and training drills that quote your own guidelines word for word.

<img src="docs/screenshots/03-review.png" alt="A published review with sections, event timeline, interpretation and a source-checked training drill" width="860">

**The Battalion Chief answers guided questions** and builds the timeline from CAD plus their own events, marked "BC estimate" or "Time unknown" when that's what's known.

<img src="docs/screenshots/04-editor-questions.png" alt="Guided questions in the review editor" width="860">

<img src="docs/screenshots/05-editor-timeline.png" alt="Timeline with CAD events, a BC estimate and a time-unknown event" width="860">

**A sensitive-information check runs before submission.** Here it caught a patient-transport detail; an open flag blocks approval.

<img src="docs/screenshots/06-safety-check.png" alt="Sensitive-information check flagging a patient transport detail" width="860">

**The Deputy Chief gives final approval** or returns the review with comments.

<img src="docs/screenshots/07-approve.png" alt="Approval screen for the Deputy Chief" width="860">

**Make it yours in Settings:** name, branding, roles, questions, headings, CAD columns, sign-in and AI.

<img src="docs/screenshots/08-settings.png" alt="Settings page showing the guided questions editor" width="860">

## What it does

- **Guided questions** that every review answers the same way, under headings your department chooses.
- **Event timeline** built from your CAD export (CSV) plus events the BC adds. A time is never invented: events are marked "BC estimate" or "Time unknown" when that's what's known.
- **Photos** with location and camera data removed on the user's own device before upload.
- **Sensitive-information check** before submission. Anything flagged blocks publication until it's fixed or dismissed with a reason the approver can see.
- **Two-step approval.** The BC submits; the final approver approves or returns it with comments.
- **AI help, optional.** AI can organize answers, list missing information, offer interpretations and suggest training drills. Each drill must quote your own reference library (SOGs, standards, NIOSH reports) word for word, or it's marked unvalidated. Choose Anthropic, an AI service your county already approved, a local model, or no AI at all.
- **Incident library** with search, filters, tiles or list view, print/PDF and data export.
- **Made yours in settings:** department name, header photo, logo, colors, role titles, questions, headings, incident types and CAD columns. No code changes needed.
- **Audit log** of every change and approval.
- **Try it demo mode** for exploring before real sign-in is set up. Demo visitors only ever see reviews other demo visitors wrote, and they can't upload photos, use AI or invite anyone.

## How it's built

| Part | What it uses |
| --- | --- |
| Website | React + Vite, hosted on Netlify (or any static host) |
| Database, sign-in, photo storage | Supabase (Postgres with row-level security) |
| AI service | One Supabase Edge Function (`supabase/functions/aalp-ai`) |

The database installs into its own `aalp` schema, so it can share an existing Supabase project with another app without touching that app's tables.

## Get started

1. **Try it.** Follow part 1 of **[docs/SETUP.md](docs/SETUP.md)**: install the database, switch on one Supabase setting, and put the site on Netlify. It takes about 20 minutes. Your copy opens with a **Try it** button: pick a role and you're in, with no account, so you can write, approve and read made-up reviews.
2. **Before real use,** work through **[docs/WHATS-LEFT.md](docs/WHATS-LEFT.md)**: real sign-in through your county's accounts, turning demo mode off, AI approval and cost caps, records retention, and a go-live checklist. Start the county approvals early; they take the longest.

## Security

See **[SECURITY.md](SECURITY.md)** for how the platform is protected and how to report a problem privately. Permission rules are tested by `supabase/tests/permissions_test.sql`.

## Your data stays yours

This repository holds code only. Each department runs its own copy with its own database, storage, sign-in and AI account, and carries its own costs. No department's data, settings or policies belong in this repository, and copyrighted standards (such as NFPA documents) are never included. Each department loads its own reference library.

## License

[Apache License 2.0](LICENSE). You may use, change and share it, including commercially, as long as you keep the license and notices.
