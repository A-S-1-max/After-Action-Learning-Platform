-- After-Action Learning Platform (AALP) — database installer
-- Version 0.1.3 · Apache-2.0
--
-- Installs everything into its own schema, `aalp`, so it can live in a new
-- Supabase project or be added to an existing one without touching that
-- project's tables or its migration history.
--
-- Run it once in the Supabase SQL editor (or with psql) as the project owner.
-- It is safe to re-run: it stops if AALP is already installed. To update an
-- existing installation, run the scripts in supabase/install/upgrades in order.
--
-- Security model in one paragraph: nothing is reachable without an invitation.
-- Every table has row-level security. Status changes (submit, return, approve,
-- publish) only happen through the functions at the bottom, which check the
-- caller's role. Crews can never read drafts. The database itself checks that a
-- training suggestion's quoted passage really exists in the reference library.
-- Every change is written to an append-only audit log.

begin;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'aalp' and table_name = 'installed_versions') then
    raise exception 'AALP is already installed here. To update it, run the scripts in supabase/install/upgrades instead.';
  end if;
end $$;

create schema if not exists aalp;
revoke all on schema aalp from public;
grant usage on schema aalp to authenticated, service_role;

create table aalp.installed_versions (
  version text primary key,
  installed_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------

-- Normalizes text for citation matching: quote marks removed, whitespace collapsed, lower case.
create function aalp.norm(t text) returns text
language sql immutable parallel safe set search_path = ''
as $$ select lower(btrim(regexp_replace(translate(coalesce(t, ''), '“”‘’"''', ''), '\s+', ' ', 'g'))) $$;

create function aalp.try_uuid(t text) returns uuid
language plpgsql immutable set search_path = ''
as $$ begin return t::uuid; exception when others then return null; end $$;

-- ---------------------------------------------------------------------------
-- Department settings (one row per installation)
-- ---------------------------------------------------------------------------

create table aalp.department_settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'Your Department' check (char_length(name) between 1 and 120),
  timezone text not null default 'America/New_York' check (char_length(timezone) between 1 and 64),
  accent_color text not null default '#F2A93B' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  logo_path text check (logo_path is null or logo_path ~ '^department/[A-Za-z0-9_-]+\.(jpg|png|webp)$'),
  header_photo_path text check (header_photo_path is null or header_photo_path ~ '^department/[A-Za-z0-9_-]+\.(jpg|png|webp)$'),
  role_titles jsonb not null default '{"bc":"Battalion Chief","deputy":"Deputy Fire Chief","crew":"Crew","admin":"Admin"}'
    check (jsonb_typeof(role_titles) = 'object' and pg_column_size(role_titles) < 2000),
  headings jsonb not null default '[
    {"key":"overview","title":"Incident overview and context"},
    {"key":"conditions","title":"Conditions and information available"},
    {"key":"actions","title":"Actions taken"},
    {"key":"outcomes","title":"Outcomes"},
    {"key":"timeline","title":"Event timeline"},
    {"key":"lessons","title":"BC observations and lessons"},
    {"key":"training","title":"Interpretation and training"},
    {"key":"resources","title":"Supporting resources"}]'
    check (jsonb_typeof(headings) = 'array' and pg_column_size(headings) < 20000),
  questions jsonb not null default '[
    {"id":"q1","heading":"overview","text":"What was the incident, and what was dispatched?"},
    {"id":"q2","heading":"overview","text":"Why is this incident worth reviewing with crews?"},
    {"id":"q3","heading":"conditions","text":"What did the first-arriving units find?"},
    {"id":"q4","heading":"conditions","text":"What information was available early, and what was missing or wrong?"},
    {"id":"q5","heading":"actions","text":"What were the key actions and decisions, and who made them?"},
    {"id":"q6","heading":"actions","text":"How was command established, and was it transferred?"},
    {"id":"q7","heading":"actions","text":"What additional resources were requested, and when did they arrive?"},
    {"id":"q8","heading":"outcomes","text":"What was the outcome of the incident? Do not include patient or medical details."},
    {"id":"q9","heading":"lessons","text":"What went well that crews should keep doing?"},
    {"id":"q10","heading":"lessons","text":"What would you change next time?"}]'
    check (jsonb_typeof(questions) = 'array' and pg_column_size(questions) < 50000),
  incident_types jsonb not null default '["Structure fire","Vehicle fire","Wildland fire","Hazmat","Technical rescue","MCI","Other"]'
    check (jsonb_typeof(incident_types) = 'array' and pg_column_size(incident_types) < 5000),
  cad_mapping jsonb not null default '{"time":"","unit":"","status":"","event_type":""}'
    check (jsonb_typeof(cad_mapping) = 'object' and pg_column_size(cad_mapping) < 2000),
  sign_in jsonb not null default '{"microsoft":false,"google":true}'
    check (jsonb_typeof(sign_in) = 'object'),
  ai_provider text not null default 'off' check (ai_provider in ('off','anthropic','approved','local')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into aalp.department_settings (id) values (1);

-- ---------------------------------------------------------------------------
-- People: members and invitations. Only invited people get in.
-- ---------------------------------------------------------------------------

create table aalp.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (email = lower(email)),
  display_name text check (char_length(display_name) <= 120),
  role text not null check (role in ('bc','deputy','crew')),
  is_admin boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table aalp.invites (
  email text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  display_name text check (char_length(display_name) <= 120),
  role text not null check (role in ('bc','deputy','crew')),
  is_admin boolean not null default false,
  invited_by uuid,
  created_at timestamptz not null default now()
);

create function aalp.is_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from aalp.members m where m.user_id = auth.uid() and m.active) $$;

create function aalp.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from aalp.members m where m.user_id = auth.uid() and m.active and m.is_admin) $$;

create function aalp.my_role() returns text
language sql stable security definer set search_path = ''
as $$ select m.role from aalp.members m where m.user_id = auth.uid() and m.active $$;

-- ---------------------------------------------------------------------------
-- Incidents and their content
-- ---------------------------------------------------------------------------

create table aalp.incidents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  summary_line text check (char_length(summary_line) <= 300),
  incident_number text check (char_length(incident_number) <= 60),
  incident_type text not null check (char_length(incident_type) between 1 and 60),
  occurred_on date,
  units text check (char_length(units) <= 300),
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) < 200000),
  key_lesson text check (char_length(key_lesson) <= 200),
  cover_photo_id uuid,
  no_phi_confirmed boolean not null default false,
  status text not null default 'draft' check (status in ('draft','submitted','returned','published')),
  created_by uuid not null default auth.uid() references aalp.members (user_id),
  content_updated_at timestamptz not null default now(),
  screened_at timestamptz,
  submitted_at timestamptz,
  return_comment text check (char_length(return_comment) <= 4000),
  approved_by uuid references aalp.members (user_id),
  approved_at timestamptz,
  published_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on aalp.incidents (status, published_at desc);
create index on aalp.incidents (created_by);

-- Who may read an incident: everyone once published; the BC who wrote it;
-- the Deputy once it is submitted; admins.
create function aalp.can_read_incident(iid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.incidents i
    join aalp.members m on m.user_id = auth.uid() and m.active
    where i.id = iid and i.archived_at is null and (
      i.status = 'published'
      or i.created_by = m.user_id
      or (m.role = 'deputy' and i.status in ('submitted','returned','published'))
      or m.is_admin))
$$;

-- Who may change an incident's content: only the BC who wrote it, and only
-- while it is a draft or has been returned for correction.
create function aalp.can_edit_incident(iid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.incidents i
    join aalp.members m on m.user_id = auth.uid() and m.active and m.role = 'bc'
    where i.id = iid and i.created_by = m.user_id and i.archived_at is null
      and i.status in ('draft','returned'))
$$;

create table aalp.sections (
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  heading_key text not null check (heading_key ~ '^[a-z0-9_]{1,40}$'),
  body text not null default '' check (char_length(body) <= 20000),
  source text not null default 'ai' check (source in ('ai','bc')),
  updated_at timestamptz not null default now(),
  primary key (incident_id, heading_key)
);

create table aalp.missing_items (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  heading_key text not null check (heading_key ~ '^[a-z0-9_]{1,40}$'),
  question text not null check (char_length(question) between 1 and 500),
  answer text check (char_length(answer) <= 5000),
  status text not null default 'open' check (status in ('open','answered','unknown')),
  created_at timestamptz not null default now()
);
create index on aalp.missing_items (incident_id);

create table aalp.timeline_events (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  source text not null check (source in ('cad','bc')),
  time_kind text not null check (time_kind in ('exact','estimate','unknown')),
  event_time timestamp, -- department local time, as recorded; never invented
  unit text check (char_length(unit) <= 60),
  event_type text check (char_length(event_type) <= 120),
  description text check (char_length(description) <= 500),
  needs_review boolean not null default false,
  created_at timestamptz not null default now(),
  check ((time_kind = 'unknown') = (event_time is null))
);
create index on aalp.timeline_events (incident_id, event_time);

create table aalp.photos (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  storage_path text not null unique check (storage_path ~ '^incidents/[0-9a-f-]{36}/[A-Za-z0-9_-]+\.(jpg|png|webp)$'),
  caption text check (char_length(caption) <= 300),
  no_people_confirmed boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index on aalp.photos (incident_id, sort_order);

create table aalp.interpretations (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  evidence text check (char_length(evidence) <= 1000),
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  from_ai boolean not null default true,
  created_at timestamptz not null default now()
);
create index on aalp.interpretations (incident_id);

-- Reference library -----------------------------------------------------------

create table aalp.reference_docs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 300),
  publisher text check (char_length(publisher) <= 200),
  edition text check (char_length(edition) <= 120),
  ref_type text not null check (ref_type in ('requirement','guidance','lodd','close_call','policy','other')),
  source_url text check (source_url is null or source_url ~ '^https://'),
  added_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create table aalp.reference_passages (
  id uuid primary key default gen_random_uuid(),
  reference_id uuid not null references aalp.reference_docs (id) on delete cascade,
  locator text not null check (char_length(locator) between 1 and 120),
  content text not null check (char_length(content) between 1 and 8000),
  tsv tsvector generated always as (to_tsvector('english', content)) stored
);
create index on aalp.reference_passages using gin (tsv);
create index on aalp.reference_passages (reference_id);

create table aalp.training_suggestions (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 4000),
  observation text check (char_length(observation) <= 1000),
  passage_id uuid references aalp.reference_passages (id) on delete set null,
  quote text check (char_length(quote) <= 1500),
  -- Filled in by the database from the passage, never trusted from the client:
  reference_id uuid references aalp.reference_docs (id) on delete set null,
  locator text,
  validated boolean not null default false,
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  from_ai boolean not null default true,
  created_at timestamptz not null default now()
);
create index on aalp.training_suggestions (incident_id);

-- A suggestion counts as source-checked only if its quote is found, word for
-- word (ignoring case, curly quotes and spacing), in the cited passage of an
-- active reference. This runs on every insert and update, whoever writes it.
create function aalp.check_citation() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare p record;
begin
  new.validated := false;
  new.reference_id := null;
  new.locator := null;
  if new.passage_id is not null then
    select rp.reference_id, rp.locator, rp.content into p
    from aalp.reference_passages rp
    join aalp.reference_docs r on r.id = rp.reference_id and r.archived_at is null
    where rp.id = new.passage_id;
    if found then
      new.reference_id := p.reference_id;
      new.locator := p.locator;
      new.validated := char_length(aalp.norm(new.quote)) >= 20
        and position(aalp.norm(new.quote) in aalp.norm(p.content)) > 0;
    end if;
  end if;
  return new;
end $$;
create trigger check_citation before insert or update on aalp.training_suggestions
  for each row execute function aalp.check_citation();

-- Sensitive-information flags ---------------------------------------------------

create table aalp.flags (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  location text not null check (char_length(location) between 1 and 120),
  excerpt text check (char_length(excerpt) <= 500),
  reason text not null check (char_length(reason) between 1 and 500),
  status text not null default 'open' check (status in ('open','fixed','dismissed')),
  resolution_note text check (char_length(resolution_note) <= 1000),
  raised_by uuid,
  raised_by_system boolean not null default false,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index on aalp.flags (incident_id, status);

-- Read receipts, used for the "new" tag and the My reviews badge.
create table aalp.reads (
  user_id uuid not null default auth.uid() references aalp.members (user_id) on delete cascade,
  incident_id uuid not null references aalp.incidents (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, incident_id)
);

-- AI usage, for rate limits and cost visibility. Written only by the server.
create table aalp.ai_usage (
  id bigserial primary key,
  user_id uuid not null,
  incident_id uuid,
  action text not null,
  provider text not null,
  model text,
  input_tokens int,
  output_tokens int,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index on aalp.ai_usage (user_id, created_at desc);

-- Append-only audit log: who, what, when for every change.
create table aalp.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_role text,
  table_name text not null,
  row_id text,
  action text not null,
  old_row jsonb,
  new_row jsonb
);
create index on aalp.audit_log (table_name, row_id);
create index on aalp.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Triggers: audit, updated_at, content-change tracking
-- ---------------------------------------------------------------------------

create function aalp.audit() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  rid text;
  claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'updated_at' - 'content_updated_at') = (to_jsonb(old) - 'updated_at' - 'content_updated_at') then
    return new;
  end if;
  if tg_op = 'DELETE' then
    rid := coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'incident_id', to_jsonb(old)->>'user_id', to_jsonb(old)->>'email');
  else
    rid := coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'incident_id', to_jsonb(new)->>'user_id', to_jsonb(new)->>'email');
  end if;
  insert into aalp.audit_log (actor, actor_role, table_name, row_id, action, old_row, new_row)
  values (auth.uid(), coalesce(claims->>'role', current_user), tg_table_name, rid, tg_op,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create function aalp.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end $$;

create function aalp.touch_incident_content() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare iid uuid;
begin
  iid := coalesce((to_jsonb(new)->>'incident_id')::uuid, (to_jsonb(old)->>'incident_id')::uuid);
  update aalp.incidents set content_updated_at = now() where id = iid;
  return coalesce(new, old);
end $$;

create function aalp.incident_content_changed() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.title, new.summary_line, new.incident_number, new.incident_type, new.occurred_on, new.units, new.answers, new.key_lesson, new.cover_photo_id)
     is distinct from
     (old.title, old.summary_line, old.incident_number, old.incident_type, old.occurred_on, old.units, old.answers, old.key_lesson, old.cover_photo_id) then
    new.content_updated_at := now();
  end if;
  return new;
end $$;

create trigger touch before update on aalp.incidents for each row execute function aalp.touch_updated_at();
create trigger content before update on aalp.incidents for each row execute function aalp.incident_content_changed();
create trigger touch before update on aalp.sections for each row execute function aalp.touch_updated_at();
create trigger touch before update on aalp.department_settings for each row execute function aalp.touch_updated_at();

do $$
declare t text;
begin
  foreach t in array array['sections','missing_items','timeline_events','photos','interpretations','training_suggestions'] loop
    execute format('create trigger content_changed after insert or update or delete on aalp.%I for each row execute function aalp.touch_incident_content()', t);
  end loop;
  foreach t in array array['department_settings','members','invites','incidents','sections','missing_items','timeline_events','photos',
                           'interpretations','reference_docs','reference_passages','training_suggestions','flags'] loop
    execute format('create trigger audit after insert or update or delete on aalp.%I for each row execute function aalp.audit()', t);
  end loop;
end $$;

-- An admin cannot remove their own admin rights or deactivate themselves (prevents lock-out).
create function aalp.guard_self_demotion() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.user_id = auth.uid() and old.is_admin and (not new.is_admin or not new.active) then
    raise exception 'You cannot remove your own admin access. Ask another admin.';
  end if;
  return new;
end $$;
create trigger guard_self before update on aalp.members for each row execute function aalp.guard_self_demotion();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table aalp.installed_versions enable row level security;
alter table aalp.department_settings enable row level security;
alter table aalp.members enable row level security;
alter table aalp.invites enable row level security;
alter table aalp.incidents enable row level security;
alter table aalp.sections enable row level security;
alter table aalp.missing_items enable row level security;
alter table aalp.timeline_events enable row level security;
alter table aalp.photos enable row level security;
alter table aalp.interpretations enable row level security;
alter table aalp.reference_docs enable row level security;
alter table aalp.reference_passages enable row level security;
alter table aalp.training_suggestions enable row level security;
alter table aalp.flags enable row level security;
alter table aalp.reads enable row level security;
alter table aalp.ai_usage enable row level security;
alter table aalp.audit_log enable row level security;

create policy read_settings on aalp.department_settings for select to authenticated using (aalp.is_member());
create policy admin_updates_settings on aalp.department_settings for update to authenticated using (aalp.is_admin()) with check (aalp.is_admin());

create policy read_members on aalp.members for select to authenticated using (aalp.is_member());
create policy admin_updates_members on aalp.members for update to authenticated using (aalp.is_admin()) with check (aalp.is_admin());

create policy admin_reads_invites on aalp.invites for select to authenticated using (aalp.is_admin());
create policy admin_adds_invites on aalp.invites for insert to authenticated with check (aalp.is_admin());
create policy admin_removes_invites on aalp.invites for delete to authenticated using (aalp.is_admin());

-- The first condition checks the row itself, so a BC can read back a draft in the same
-- statement that creates it (INSERT ... RETURNING, which the app uses).
create policy read_incidents on aalp.incidents for select to authenticated using (
  (created_by = auth.uid() and archived_at is null and aalp.is_member())
  or aalp.can_read_incident(id));
create policy bc_creates_incidents on aalp.incidents for insert to authenticated
  with check (aalp.my_role() = 'bc' and created_by = auth.uid() and status = 'draft');
create policy bc_edits_incidents on aalp.incidents for update to authenticated
  using (aalp.can_edit_incident(id)) with check (aalp.can_edit_incident(id));

do $$
declare t text;
begin
  foreach t in array array['sections','missing_items','timeline_events','photos','interpretations','training_suggestions'] loop
    execute format('create policy read_%1$s on aalp.%1$I for select to authenticated using (aalp.can_read_incident(incident_id))', t);
    execute format('create policy add_%1$s on aalp.%1$I for insert to authenticated with check (aalp.can_edit_incident(incident_id))', t);
    execute format('create policy change_%1$s on aalp.%1$I for update to authenticated using (aalp.can_edit_incident(incident_id)) with check (aalp.can_edit_incident(incident_id))', t);
    execute format('create policy remove_%1$s on aalp.%1$I for delete to authenticated using (aalp.can_edit_incident(incident_id))', t);
  end loop;
end $$;

-- Flags: readable with the incident; created and resolved only through functions below.
create policy read_flags on aalp.flags for select to authenticated using (aalp.can_read_incident(incident_id));

create policy read_references on aalp.reference_docs for select to authenticated using (aalp.is_member());
create policy admin_adds_references on aalp.reference_docs for insert to authenticated with check (aalp.is_admin());
create policy admin_changes_references on aalp.reference_docs for update to authenticated using (aalp.is_admin()) with check (aalp.is_admin());
create policy read_passages on aalp.reference_passages for select to authenticated using (aalp.is_member());
create policy admin_adds_passages on aalp.reference_passages for insert to authenticated with check (aalp.is_admin());
create policy admin_removes_passages on aalp.reference_passages for delete to authenticated using (aalp.is_admin());

create policy own_reads on aalp.reads for select to authenticated using (user_id = auth.uid());
create policy add_own_reads on aalp.reads for insert to authenticated with check (user_id = auth.uid() and aalp.can_read_incident(incident_id));
create policy update_own_reads on aalp.reads for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy admin_reads_audit on aalp.audit_log for select to authenticated using (aalp.is_admin());
create policy admin_reads_ai_usage on aalp.ai_usage for select to authenticated using (aalp.is_admin());
create policy read_version on aalp.installed_versions for select to authenticated using (aalp.is_member());

-- Table privileges. Status and approval columns are never writable directly.
grant select on all tables in schema aalp to authenticated;
grant update (name, timezone, accent_color, logo_path, header_photo_path, role_titles, headings, questions, incident_types, cad_mapping, sign_in, ai_provider)
  on aalp.department_settings to authenticated;
grant update (display_name, role, is_admin, active) on aalp.members to authenticated;
grant insert, delete on aalp.invites to authenticated;
grant insert (title, summary_line, incident_number, incident_type, occurred_on, units, answers, key_lesson) on aalp.incidents to authenticated;
grant update (title, summary_line, incident_number, incident_type, occurred_on, units, answers, key_lesson, cover_photo_id, no_phi_confirmed) on aalp.incidents to authenticated;
grant insert, delete on aalp.sections to authenticated;
grant update (body, source) on aalp.sections to authenticated;
grant insert, delete on aalp.missing_items to authenticated;
grant update (answer, status) on aalp.missing_items to authenticated;
grant insert, delete on aalp.timeline_events to authenticated;
grant update (source, time_kind, event_time, unit, event_type, description, needs_review) on aalp.timeline_events to authenticated;
grant insert, delete on aalp.photos to authenticated;
grant update (caption, no_people_confirmed, sort_order) on aalp.photos to authenticated;
grant insert, delete on aalp.interpretations to authenticated;
grant update (body, evidence, status) on aalp.interpretations to authenticated;
grant insert, delete on aalp.training_suggestions to authenticated;
grant update (title, body, observation, passage_id, quote, status) on aalp.training_suggestions to authenticated;
grant insert on aalp.reference_docs to authenticated;
grant update (title, publisher, edition, ref_type, source_url, archived_at) on aalp.reference_docs to authenticated;
grant insert (reference_id, locator, content), delete on aalp.reference_passages to authenticated;
grant insert (incident_id, read_at), update (read_at) on aalp.reads to authenticated;
grant all on all tables in schema aalp to service_role;
grant usage, select on all sequences in schema aalp to service_role;

-- ---------------------------------------------------------------------------
-- Functions people call. Each checks the caller itself.
-- ---------------------------------------------------------------------------

-- Turns an invitation into membership the first time the invited person signs in.
create function aalp.accept_invite() returns text
language plpgsql security definer set search_path = ''
as $$
declare
  u record;
  inv record;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  if exists (select 1 from aalp.members where user_id = auth.uid()) then
    return (select role from aalp.members where user_id = auth.uid() and active);
  end if;
  select id, lower(email) as email, email_confirmed_at into u from auth.users where id = auth.uid();
  if u.email is null or u.email_confirmed_at is null then return null; end if;
  select * into inv from aalp.invites where email = u.email;
  if not found then return null; end if;
  insert into aalp.members (user_id, email, display_name, role, is_admin) values (u.id, u.email, inv.display_name, inv.role, inv.is_admin);
  delete from aalp.invites where email = u.email;
  return inv.role;
end $$;

-- Badge counts for the header.
create function aalp.my_attention() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare m record;
begin
  select * into m from aalp.members where user_id = auth.uid() and active;
  if not found then return '{}'::jsonb; end if;
  return jsonb_build_object(
    'unread', (select count(*) from aalp.incidents i where i.status = 'published' and i.archived_at is null
                 and not exists (select 1 from aalp.reads r where r.user_id = m.user_id and r.incident_id = i.id)),
    'returned', (select count(*) from aalp.incidents i where i.created_by = m.user_id and i.status = 'returned' and i.archived_at is null),
    'waiting', case when m.role = 'deputy' then (select count(*) from aalp.incidents i where i.status = 'submitted' and i.archived_at is null) else 0 end);
end $$;

-- BC submits for final review. Blocked by open flags, open missing items,
-- unconfirmed photos, or content changed since the last sensitive-info check.
create function aalp.submit_review(iid uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare i record;
begin
  if not aalp.can_edit_incident(iid) then raise exception 'You cannot submit this review.'; end if;
  select * into i from aalp.incidents where id = iid for update;
  if not i.no_phi_confirmed then raise exception 'Confirm that the review contains no patient information.'; end if;
  if exists (select 1 from aalp.flags where incident_id = iid and status = 'open') then raise exception 'Resolve every sensitive-information flag first.'; end if;
  if exists (select 1 from aalp.missing_items where incident_id = iid and status = 'open') then raise exception 'Answer or mark unknown every missing-information item first.'; end if;
  if exists (select 1 from aalp.photos where incident_id = iid and not no_people_confirmed) then raise exception 'Confirm every photo shows no patients or members of the public.'; end if;
  if i.screened_at is null or i.screened_at < i.content_updated_at then raise exception 'Run the sensitive-information check again; the review changed since the last check.'; end if;
  update aalp.incidents set status = 'submitted', submitted_at = now(), return_comment = null where id = iid;
end $$;

create function aalp.return_review(iid uuid, comment text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if aalp.my_role() is distinct from 'deputy' then raise exception 'Only the final approver can return a review.'; end if;
  if char_length(coalesce(btrim(comment), '')) < 5 then raise exception 'Say what needs to change.'; end if;
  update aalp.incidents set status = 'returned', return_comment = left(comment, 4000)
  where id = iid and status in ('submitted','published') and archived_at is null;
  if not found then raise exception 'This review is not waiting for you.'; end if;
end $$;

-- Final approval publishes to crews. An open flag always blocks it.
create function aalp.approve_review(iid uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare i record;
begin
  if aalp.my_role() is distinct from 'deputy' then raise exception 'Only the final approver can approve.'; end if;
  select * into i from aalp.incidents where id = iid and archived_at is null for update;
  if not found or i.status <> 'submitted' then raise exception 'This review is not waiting for approval.'; end if;
  if exists (select 1 from aalp.flags where incident_id = iid and status = 'open') then raise exception 'An open sensitive-information flag blocks approval.'; end if;
  if i.screened_at is null or i.screened_at < i.content_updated_at then raise exception 'The review changed after its sensitive-information check.'; end if;
  update aalp.incidents set status = 'published', approved_by = auth.uid(), approved_at = now(), published_at = now() where id = iid;
end $$;

-- The final approver (or the BC, on their own draft) can raise a flag. It blocks approval until resolved.
create function aalp.raise_flag(iid uuid, loc text, excerpt text, reason text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare fid uuid;
begin
  if not (aalp.can_edit_incident(iid)
          or (aalp.my_role() = 'deputy' and exists (select 1 from aalp.incidents where id = iid and status in ('submitted','published')))) then
    raise exception 'You cannot flag this review.';
  end if;
  insert into aalp.flags (incident_id, location, excerpt, reason, raised_by)
  values (iid, left(coalesce(nullif(btrim(loc), ''), 'Review'), 120), left(excerpt, 500), left(coalesce(nullif(btrim(reason), ''), 'Possible sensitive information'), 500), auth.uid())
  returning id into fid;
  return fid;
end $$;

-- The BC resolves a flag by fixing the text or dismissing it with a reason.
create function aalp.resolve_flag(fid uuid, how text, note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare f record;
begin
  select * into f from aalp.flags where id = fid;
  if not found or not aalp.can_edit_incident(f.incident_id) then raise exception 'You cannot resolve this flag.'; end if;
  if how not in ('fixed','dismissed') then raise exception 'Choose fixed or dismissed.'; end if;
  if how = 'dismissed' and char_length(coalesce(btrim(note), '')) < 10 then raise exception 'Say why this is not sensitive.'; end if;
  update aalp.flags set status = how, resolution_note = left(note, 1000), resolved_by = auth.uid(), resolved_at = now() where id = fid;
end $$;

-- Recoverable delete: admins archive; nothing is hard-deleted from the screens.
create function aalp.set_archived(iid uuid, archived boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not aalp.is_admin() then raise exception 'Only admins can archive reviews.'; end if;
  update aalp.incidents set archived_at = case when archived then now() else null end where id = iid;
end $$;

-- Reference search for training suggestions (respects the caller's access).
create function aalp.search_passages(q text, lim int default 12)
returns table (id uuid, reference_id uuid, locator text, content text, title text, publisher text, edition text, ref_type text, rank real)
language sql stable security invoker set search_path = ''
as $$
  select p.id, p.reference_id, p.locator, p.content, r.title, r.publisher, r.edition, r.ref_type,
         ts_rank(p.tsv, websearch_to_tsquery('english', q)) as rank
  from aalp.reference_passages p
  join aalp.reference_docs r on r.id = p.reference_id and r.archived_at is null
  where p.tsv @@ websearch_to_tsquery('english', q)
  order by rank desc
  limit least(greatest(lim, 1), 25)
$$;

-- Bootstraps the first admin. Run by the project owner in the SQL editor:
--   select aalp.bootstrap_admin('you@department.gov', 'Your Name', 'bc');
create function aalp.bootstrap_admin(admin_email text, admin_name text default null, admin_role text default 'bc') returns text
language plpgsql security definer set search_path = ''
as $$
begin
  insert into aalp.invites (email, display_name, role, is_admin)
  values (lower(btrim(admin_email)), admin_name, admin_role, true)
  on conflict (email) do update set is_admin = true, role = excluded.role, display_name = excluded.display_name;
  return 'Invited ' || lower(btrim(admin_email)) || ' as an admin. They become a member the first time they sign in.';
end $$;

revoke all on all functions in schema aalp from public;
grant execute on function aalp.norm(text), aalp.try_uuid(text), aalp.is_member(), aalp.is_admin(), aalp.my_role(),
  aalp.can_read_incident(uuid), aalp.can_edit_incident(uuid), aalp.accept_invite(), aalp.my_attention(),
  aalp.submit_review(uuid), aalp.return_review(uuid, text), aalp.approve_review(uuid), aalp.raise_flag(uuid, text, text, text),
  aalp.resolve_flag(uuid, text, text), aalp.set_archived(uuid, boolean), aalp.search_passages(text, int)
  to authenticated;
grant execute on all functions in schema aalp to service_role;
-- bootstrap_admin is deliberately not granted to signed-in users.

-- ---------------------------------------------------------------------------
-- Library view (respects the caller's access)
-- ---------------------------------------------------------------------------

create view aalp.library with (security_invoker = true) as
  select i.id, i.title, i.summary_line, i.incident_number, i.incident_type, i.occurred_on, i.units, i.published_at, i.cover_photo_id,
         (select count(*) from aalp.photos p where p.incident_id = i.id) as photo_count,
         (select count(*) from aalp.training_suggestions t where t.incident_id = i.id and t.status = 'accepted') as drill_count,
         i.key_lesson,
         exists (select 1 from aalp.reads r where r.incident_id = i.id and r.user_id = auth.uid()) as is_read
  from aalp.incidents i
  where i.status = 'published' and i.archived_at is null;
grant select on aalp.library to authenticated;

-- ---------------------------------------------------------------------------
-- Private photo storage. Paths: department/<file> and incidents/<incident id>/<file>.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('aalp-media', 'aalp-media', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "aalp read media" on storage.objects for select to authenticated using (
  bucket_id = 'aalp-media' and (
    ((storage.foldername(name))[1] = 'department' and aalp.is_member())
    or ((storage.foldername(name))[1] = 'incidents' and aalp.can_read_incident(aalp.try_uuid((storage.foldername(name))[2])))));

create policy "aalp add media" on storage.objects for insert to authenticated with check (
  bucket_id = 'aalp-media' and (
    ((storage.foldername(name))[1] = 'department' and aalp.is_admin())
    or ((storage.foldername(name))[1] = 'incidents' and aalp.can_edit_incident(aalp.try_uuid((storage.foldername(name))[2])))));

create policy "aalp remove media" on storage.objects for delete to authenticated using (
  bucket_id = 'aalp-media' and (
    ((storage.foldername(name))[1] = 'department' and aalp.is_admin())
    or ((storage.foldername(name))[1] = 'incidents' and aalp.can_edit_incident(aalp.try_uuid((storage.foldername(name))[2])))));

insert into aalp.installed_versions (version) values ('0.1.0');

-- ---------------------------------------------------------------------------
-- 0.1.1
-- ---------------------------------------------------------------------------
-- Token totals since a point in time, for the monthly AI budget.
-- Only the server (service role) can call it.
create function aalp.ai_tokens_since(since timestamptz)
returns table (input_tokens bigint, output_tokens bigint)
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(u.input_tokens), 0)::bigint, coalesce(sum(u.output_tokens), 0)::bigint
  from aalp.ai_usage u
  where u.created_at >= since
$$;
revoke all on function aalp.ai_tokens_since(timestamptz) from public, anon, authenticated;
grant execute on function aalp.ai_tokens_since(timestamptz) to service_role;

insert into aalp.installed_versions (version) values ('0.1.1');

-- ---------------------------------------------------------------------------
-- 0.1.2
-- ---------------------------------------------------------------------------
-- True for the review's author, the final approver once it is submitted, and admins.
create function aalp.can_review_incident(iid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.incidents i
    join aalp.members m on m.user_id = auth.uid() and m.active
    where i.id = iid and i.archived_at is null and (
      i.created_by = m.user_id
      or (m.role = 'deputy' and i.status in ('submitted','returned','published'))
      or m.is_admin))
$$;
revoke all on function aalp.can_review_incident(uuid) from public, anon;
grant execute on function aalp.can_review_incident(uuid) to authenticated, service_role;

drop policy read_flags on aalp.flags;
create policy read_flags on aalp.flags for select to authenticated
  using (aalp.can_review_incident(incident_id));

drop policy read_missing_items on aalp.missing_items;
create policy read_missing_items on aalp.missing_items for select to authenticated
  using (aalp.can_review_incident(incident_id));

drop policy read_interpretations on aalp.interpretations;
create policy read_interpretations on aalp.interpretations for select to authenticated
  using (aalp.can_read_incident(incident_id) and (status = 'accepted' or aalp.can_review_incident(incident_id)));

drop policy read_training_suggestions on aalp.training_suggestions;
create policy read_training_suggestions on aalp.training_suggestions for select to authenticated
  using (aalp.can_read_incident(incident_id) and (status = 'accepted' or aalp.can_review_incident(incident_id)));

alter table aalp.photos add constraint photo_in_own_folder
  check (storage_path like 'incidents/' || incident_id::text || '/%');

insert into aalp.installed_versions (version) values ('0.1.2');

-- ---------------------------------------------------------------------------
-- 0.1.3: demo mode (one-click "Try it" sign-in)
-- ---------------------------------------------------------------------------
-- Demo mode switch. Not writable from the app: it goes on only through
-- aalp.start_demo() in the SQL editor, and off through aalp.end_demo().
alter table aalp.department_settings add column demo_mode boolean not null default false;

-- Demo accounts have no email address.
alter table aalp.members add column is_demo boolean not null default false;
alter table aalp.members alter column email drop not null;
alter table aalp.members add constraint member_email_unless_demo check (is_demo or email is not null);

-- Is the caller a demo account?
create function aalp.am_demo() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from aalp.members m where m.user_id = auth.uid() and m.is_demo) $$;

-- A demo account counts as an admin only while the copy has no real members.
create or replace function aalp.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.members m
    where m.user_id = auth.uid() and m.active and m.is_admin
      and (not m.is_demo or not exists (select 1 from aalp.members r where not r.is_demo)))
$$;

-- Same rules as before, plus: a demo account only sees reviews a demo account wrote.
create or replace function aalp.can_read_incident(iid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.incidents i
    join aalp.members m on m.user_id = auth.uid() and m.active
    join aalp.members a on a.user_id = i.created_by
    where i.id = iid and i.archived_at is null
      and (not m.is_demo or a.is_demo)
      and (i.status = 'published'
           or i.created_by = m.user_id
           or (m.role = 'deputy' and i.status in ('submitted','returned','published'))
           or m.is_admin))
$$;

create or replace function aalp.can_review_incident(iid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from aalp.incidents i
    join aalp.members m on m.user_id = auth.uid() and m.active
    join aalp.members a on a.user_id = i.created_by
    where i.id = iid and i.archived_at is null
      and (not m.is_demo or a.is_demo)
      and (i.created_by = m.user_id
           or (m.role = 'deputy' and i.status in ('submitted','returned','published'))
           or m.is_admin))
$$;

-- The final approver acts only on reviews they are allowed to review.
create or replace function aalp.return_review(iid uuid, comment text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if aalp.my_role() is distinct from 'deputy' then raise exception 'Only the final approver can return a review.'; end if;
  if not aalp.can_review_incident(iid) then raise exception 'This review is not waiting for you.'; end if;
  if char_length(coalesce(btrim(comment), '')) < 5 then raise exception 'Say what needs to change.'; end if;
  update aalp.incidents set status = 'returned', return_comment = left(comment, 4000)
  where id = iid and status in ('submitted','published') and archived_at is null;
  if not found then raise exception 'This review is not waiting for you.'; end if;
end $$;

create or replace function aalp.approve_review(iid uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare i record;
begin
  if aalp.my_role() is distinct from 'deputy' then raise exception 'Only the final approver can approve.'; end if;
  if not aalp.can_review_incident(iid) then raise exception 'This review is not waiting for approval.'; end if;
  select * into i from aalp.incidents where id = iid and archived_at is null for update;
  if not found or i.status <> 'submitted' then raise exception 'This review is not waiting for approval.'; end if;
  if exists (select 1 from aalp.flags where incident_id = iid and status = 'open') then raise exception 'An open sensitive-information flag blocks approval.'; end if;
  if i.screened_at is null or i.screened_at < i.content_updated_at then raise exception 'The review changed after its sensitive-information check.'; end if;
  update aalp.incidents set status = 'published', approved_by = auth.uid(), approved_at = now(), published_at = now() where id = iid;
end $$;

create or replace function aalp.raise_flag(iid uuid, loc text, excerpt text, reason text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare fid uuid;
begin
  if not (aalp.can_edit_incident(iid)
          or (aalp.my_role() = 'deputy' and aalp.can_review_incident(iid)
              and exists (select 1 from aalp.incidents where id = iid and status in ('submitted','published')))) then
    raise exception 'You cannot flag this review.';
  end if;
  insert into aalp.flags (incident_id, location, excerpt, reason, raised_by)
  values (iid, left(coalesce(nullif(btrim(loc), ''), 'Review'), 120), left(excerpt, 500), left(coalesce(nullif(btrim(reason), ''), 'Possible sensitive information'), 500), auth.uid())
  returning id into fid;
  return fid;
end $$;

-- Badge counts only include reviews the caller can see.
create or replace function aalp.my_attention() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare m record;
begin
  select * into m from aalp.members where user_id = auth.uid() and active;
  if not found then return '{}'::jsonb; end if;
  return jsonb_build_object(
    'unread', (select count(*) from aalp.incidents i where i.status = 'published' and i.archived_at is null
                 and aalp.can_read_incident(i.id)
                 and not exists (select 1 from aalp.reads r where r.user_id = m.user_id and r.incident_id = i.id)),
    'returned', (select count(*) from aalp.incidents i where i.created_by = m.user_id and i.status = 'returned' and i.archived_at is null),
    'waiting', case when m.role = 'deputy' then (select count(*) from aalp.incidents i where i.status = 'submitted' and i.archived_at is null
                                                   and aalp.can_review_incident(i.id)) else 0 end);
end $$;

-- A demo account may switch its own role, admin rights included.
create or replace function aalp.guard_self_demotion() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.user_id = auth.uid() and old.is_admin and not old.is_demo and (not new.is_admin or not new.active) then
    raise exception 'You cannot remove your own admin access. Ask another admin.';
  end if;
  return new;
end $$;

-- Demo accounts see only demo accounts, so they never see a real member's email.
drop policy read_members on aalp.members;
create policy read_members on aalp.members for select to authenticated
  using (aalp.is_member() and (is_demo or not aalp.am_demo()));

-- Invitations are for real admins only.
drop policy admin_reads_invites on aalp.invites;
drop policy admin_adds_invites on aalp.invites;
drop policy admin_removes_invites on aalp.invites;
create policy admin_reads_invites on aalp.invites for select to authenticated using (aalp.is_admin() and not aalp.am_demo());
create policy admin_adds_invites on aalp.invites for insert to authenticated with check (aalp.is_admin() and not aalp.am_demo());
create policy admin_removes_invites on aalp.invites for delete to authenticated using (aalp.is_admin() and not aalp.am_demo());

-- No photo uploads from demo accounts.
create policy no_demo_photos on aalp.photos as restrictive for insert to authenticated with check (not aalp.am_demo());
drop policy "aalp add media" on storage.objects;
create policy "aalp add media" on storage.objects for insert to authenticated with check (
  bucket_id = 'aalp-media' and not aalp.am_demo() and (
    ((storage.foldername(name))[1] = 'department' and aalp.is_admin())
    or ((storage.foldername(name))[1] = 'incidents' and aalp.can_edit_incident(aalp.try_uuid((storage.foldername(name))[2])))));

-- Whether the sign-in page should offer "Try it". Callable before sign-in.
create function aalp.demo_open() returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce((select s.demo_mode from aalp.department_settings s where s.id = 1), false) $$;

-- Makes the caller (a Supabase anonymous sign-in) a demo member, or switches
-- their demo role. On a fresh copy with no real members yet, Battalion Chief
-- and Deputy demo accounts are admins, so a visitor can try the settings.
create function aalp.join_demo(as_role text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me record;
  title text;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  if not aalp.demo_open() then raise exception 'Demo mode is off. Sign in with your department account.'; end if;
  if as_role is null or as_role not in ('bc','deputy','crew') then raise exception 'Choose bc, deputy or crew.'; end if;
  if not exists (select 1 from auth.users u where u.id = auth.uid() and u.is_anonymous) then
    raise exception 'Only a demo sign-in can join the demo.';
  end if;
  select * into me from aalp.members where user_id = auth.uid();
  if found and not me.is_demo then raise exception 'This is not a demo account.'; end if;
  select coalesce(s.role_titles->>as_role, as_role) into title from aalp.department_settings s where s.id = 1;
  insert into aalp.members (user_id, email, display_name, role, is_admin, is_demo)
  values (auth.uid(), null, left('Demo ' || title || ' ' || upper(left(replace(auth.uid()::text, '-', ''), 4)), 120), as_role,
          as_role <> 'crew' and not exists (select 1 from aalp.members r where not r.is_demo), true)
  on conflict (user_id) do update
    set role = excluded.role, is_admin = excluded.is_admin, display_name = excluded.display_name
    where aalp.members.is_demo;
  return as_role;
end $$;

-- Turns demo mode off and deletes every demo account and every review a demo
-- account wrote. Settings and the reference library are kept for an admin to review.
create function aalp.end_demo() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare n_reviews int; n_accounts int;
begin
  if not aalp.is_admin() then raise exception 'Only an admin can turn off demo mode.'; end if;
  update aalp.department_settings set demo_mode = false where id = 1;
  delete from aalp.incidents i using aalp.members m where m.user_id = i.created_by and m.is_demo;
  get diagnostics n_reviews = row_count;
  delete from aalp.members where is_demo;
  get diagnostics n_accounts = row_count;
  return jsonb_build_object('reviews_removed', n_reviews, 'demo_accounts_removed', n_accounts);
end $$;

-- Turns demo mode on. Run by the project owner in the SQL editor:
--   select aalp.start_demo();
-- Refused once a real member has written a review: use a separate copy for demos.
create function aalp.start_demo() returns text
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from aalp.incidents i join aalp.members m on m.user_id = i.created_by where not m.is_demo) then
    raise exception 'This copy holds reviews written by real members, so demo mode stays off. Use a separate copy for demos.';
  end if;
  update aalp.department_settings set demo_mode = true where id = 1;
  return 'Demo mode is on. Also switch on "Allow anonymous sign-ins" in Supabase Authentication. Turn demo mode off in Settings → Sign-in before loading real incidents.';
end $$;

revoke all on function aalp.am_demo(), aalp.demo_open(), aalp.join_demo(text), aalp.end_demo(), aalp.start_demo() from public, anon, authenticated;
grant execute on function aalp.am_demo(), aalp.join_demo(text), aalp.end_demo() to authenticated;
grant execute on function aalp.demo_open() to anon, authenticated;
grant execute on function aalp.am_demo(), aalp.demo_open(), aalp.join_demo(text), aalp.end_demo(), aalp.start_demo() to service_role;
-- The sign-in page asks demo_open() before anyone signs in. The anon role can
-- use the schema but has no table rights and no other function.
grant usage on schema aalp to anon;

-- A fresh copy starts in demo mode, so a department can click "Try it" as
-- soon as it also switches on anonymous sign-ins in Supabase. Turn it off in
-- Settings → Sign-in before loading real incidents.
update aalp.department_settings set demo_mode = true where id = 1;

insert into aalp.installed_versions (version) values ('0.1.3');

commit;

-- After installing:
-- 1. In Supabase → Project Settings → Data API, add `aalp` to Exposed schemas.
-- 2. To use the one-click "Try it" demo, switch on Authentication → Sign In /
--    Providers → "Allow anonymous sign-ins", and keep "Allow new users to sign
--    up" on. Use made-up incidents only.
-- 3. For real use, invite the first admin:
--      select aalp.bootstrap_admin('you@department.gov', 'Your Name', 'bc');
--    then follow docs/WHATS-LEFT.md and turn demo mode off in Settings → Sign-in.
