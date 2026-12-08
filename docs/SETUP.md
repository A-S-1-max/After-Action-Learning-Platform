# Setting up your department's copy

This guide is for the person setting up the platform for a fire department, usually someone in IT. Getting a copy running with the one-click **Try it** sign-in takes about 20 minutes. You'll need free accounts on **GitHub**, **Supabase** and **Netlify**.

Try it is for exploring with made-up incidents. Before you load a real incident, work through **[What's left to set up](WHATS-LEFT.md)**.

## Part 1: get it running with Try it

### 1. Copy the code

Fork this repository (or use it as a template) into your own GitHub account or organization. Everything department-specific is a setting in the app, so you shouldn't need to change code.

### 2. Set up the database (Supabase)

1. Create a Supabase project. A project of its own is simplest and keeps the platform separate from anything else. You can also add it to an existing project: it installs into its own `aalp` schema and doesn't touch other tables.
2. Open **SQL Editor**, paste the contents of `supabase/install/aalp_install.sql`, and run it. It creates the tables, permission rules and a private `aalp-media` storage bucket, and starts the copy in demo mode.
3. Open **Project Settings → Data API → Exposed schemas**, add `aalp`, and save. Do this after step 2, not before.
4. Open **Authentication → Sign In / Providers** and switch on **Allow anonymous sign-ins**. This is what the Try it button uses. Also keep **Allow new users to sign up** on (it's on in a new project): Supabase counts each Try it visitor as a new sign-up, and the button stays hidden while sign-ups are off.

**Optional: test the permission rules.** On a computer with Python, run `python3 scripts/build-test-sql.py`, then paste `/tmp/aalp-test.sql` into the SQL Editor and run it. It ends with an error on purpose: the error text is the report, and the error makes sure nothing is saved. Every line should say PASS.

### 3. Put the website online (Netlify)

1. In Netlify, choose **Add new project → Import an existing project** and pick your copy of the repository. The build settings come from `netlify.toml`.
2. Under **Site configuration → Environment variables**, add:

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | Your Supabase project URL (Project Settings → API) |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Your **publishable** key (starts with `sb_publishable_`). Never the secret or service-role key |

3. Deploy, and open the site's address.

The publishable key is meant to be visible in the browser. It can do nothing that the database's permission rules don't allow.

### 4. Try it

The sign-in page shows **Try it**. Pick a role (Battalion Chief, Deputy Chief or Crew member) and you're in, with no account. Switch roles any time from the banner at the top, so one person can write a review, approve it and read it as a crew member.

What demo visitors can and can't do:

- They can write, check, submit, approve and read reviews, and try the settings on a fresh copy.
- They can't upload photos, use AI or invite anyone.
- They only ever see reviews other demo visitors wrote, never a real member's review, name or email.
- On a copy that already has real members, demo visitors lose admin rights, so they can't change the settings.

**Anyone with the site's address can use Try it while demo mode is on.** Use made-up incidents only. Supabase limits anonymous sign-ins to 30 an hour from one network address; you can lower that in **Authentication → Rate Limits**. Don't turn on Supabase's CAPTCHA protection: the app doesn't show a CAPTCHA yet, so every sign-in would fail.

## Part 2: reference

These sections are the how-to for the items in [What's left to set up](WHATS-LEFT.md).

### Real sign-in

Signing in alone doesn't give access: only people an admin has invited get in.

In Supabase, open **Authentication → URL Configuration** and add your website's address to **Redirect URLs**, for example `https://your-site.netlify.app/**`. Add only your own site's address; don't use a wildcard that covers other sites.

Then choose how people sign in, in **Authentication → Sign In / Providers**, and list the same options in the Netlify setting `VITE_SIGN_IN_PROVIDERS` (for example `azure` or `google,email`):

| Option | What it takes | Notes |
| --- | --- | --- |
| **Microsoft 365** (`azure`) | Your county IT registers the app in Microsoft Entra and gives you a client ID and secret | Set the **Azure Tenant URL** to your county's tenant so only county accounts can sign in |
| **Google Workspace** (`google`) | A Google Cloud OAuth client | Use your Workspace domain |
| **One-time email link** (`email`) | Your own email sender (SMTP) for real use | Supabase's built-in email sender only mails people on your Supabase team and only a few emails an hour. The link must be opened in the same browser that asked for it |
| **Email and password** (`password`) | Nothing extra | **For testing only.** It's labeled as testing on screen. Don't use it once real incidents are loaded |

The sign-in page only shows options that are switched on in Supabase **and** listed in `VITE_SIGN_IN_PROVIDERS`. Redeploy after changing the Netlify setting.

Keep **Confirm email** turned on. Invitations rely on confirmed addresses.

Supabase's **Allow new users to sign up** setting decides whether an invited person's account can be created the first time they sign in. If you leave it off, create each person under **Authentication → Users** first.

### Your first real admin

In the SQL Editor run:

```sql
select aalp.bootstrap_admin('you@yourdepartment.gov', 'Your Name', 'bc');
```

The last value is your role: `bc` (writes reviews), `deputy` (final approval) or `crew` (reads). You become a member, and an admin, the first time you sign in with that address. After that, invite everyone else from **Settings → People & invites**.

### Turning demo mode off and on

An admin turns demo mode off in **Settings → Sign-in**. That deletes every demo account and every review a demo account wrote; settings and the reference library are kept. Then switch off **Allow anonymous sign-ins** in Supabase.

Demo mode can only be turned back on by the project owner, in the SQL Editor, and only on a copy with no real reviews:

```sql
select aalp.start_demo();
```

Anonymous sign-in accounts stay in Supabase's user list after demo mode ends. If no other app in the project uses anonymous sign-ins, you can clear them in the SQL Editor:

```sql
delete from auth.users where is_anonymous is true;
```

### AI (optional)

Without AI, everything still works: BCs write each section themselves, and the sensitive-information check runs its rule-based checks.

1. Deploy the AI service. With the Supabase command-line tool: `supabase functions deploy aalp-ai --project-ref YOUR_PROJECT_REF`.
2. In Supabase, open **Edge Functions → Secrets** and add the secrets for your choice:

   | Choice | Secrets |
   | --- | --- |
   | Anthropic | `ANTHROPIC_API_KEY` (optional: `AALP_ANTHROPIC_MODEL`) |
   | A service your county approved (OpenAI-compatible) | `AALP_AI_BASE_URL`, `AALP_AI_MODEL`, and `AALP_AI_API_KEY` if needed |
   | A local model on your own server | `AALP_AI_BASE_URL` (must be https), `AALP_AI_MODEL` |

3. Recommended for every choice:

   | Secret | What it does |
   | --- | --- |
   | `AALP_AI_MONTHLY_BUDGET_USD` | Pauses AI for the rest of the month once estimated spend reaches this amount, for example `10` |
   | `AALP_ALLOWED_ORIGINS` | Your website address, so only your site can call the AI service |
   | `AALP_AI_PRICE_INPUT_PER_MTOK`, `AALP_AI_PRICE_OUTPUT_PER_MTOK` | Prices used for the estimate. Defaults match Claude Sonnet 5.5; set both to `0` for a free local model |

4. In the app, open **Settings → AI** and pick the same option. The page shows whether it's connected and this month's estimated spend.

**For a hard spending stop,** prepay your AI account a fixed amount with auto-reload turned off. When the credit runs out, the provider refuses further requests, and the platform shows a plain "AI is paused" message.

Never type a key into the app, a chat or a file in the repository. Keys go in Supabase secrets only. Demo accounts never use AI, whatever you choose here.

### Make it yours

Sign in and open **Settings**:

- **Department & branding:** name, time zone, accent color, header photo (a station or apparatus photo, with no patients or members of the public), logo, role titles and incident types.
- **People & invites:** invite people by the address they sign in with, and set each person's role.
- **Guided questions and report headings:** match your department's after-action format.
- **CAD import:** the column names in your CAD system's CSV export for time, unit, status and event type. Every other column is dropped on the user's computer.
- **Reference library:** add your SOGs, the standards your department has the right to use, and NIOSH reports, passage by passage, so training suggestions can be source-checked.

### Updating

New versions come with upgrade scripts in `supabase/install/upgrades/`. Run any you haven't run yet in the SQL Editor, in order (each refuses to run twice), redeploy the AI service if it changed, and let Netlify rebuild the site. `select * from aalp.installed_versions;` shows what you have.
