-- AALP upgrade 0.1.2 → 0.1.3 (demo mode)
-- Adds a one-click "Try it" sign-in so a department can explore the platform
-- before it sets up real sign-in. It is safe by design:
--   * It needs two switches: demo mode here (turned on only from the SQL
--     editor, with select aalp.start_demo();) and "Allow anonymous sign-ins"
--     in Supabase Authentication. This upgrade leaves demo mode OFF.
--   * Demo accounts only ever see reviews written by demo accounts, never a
--     real member's review, a real member's email or the invitations.
--   * Demo accounts can't upload photos, use AI or invite anyone.
--   * A demo account is an admin only while the copy has no real members, so
--     a visitor can try the settings on a fresh copy but can't change a copy
--     that is in real use.
--   * An admin turns demo mode off in Settings → Sign-in. That deletes every
--     demo account and every review they wrote.
-- Run once in the Supabase SQL editor. (A fresh install from aalp_install.sql
-- already includes this, with demo mode on.)

begin;

do $$
begin
  if not exists (select 1 from aalp.installed_versions where version = '0.1.2') then
    raise exception 'Install AALP 0.1.2 first.';
  end if;
  if exists (select 1 from aalp.installed_versions where version = '0.1.3') then
    raise exception 'AALP 0.1.3 is already installed. Nothing to do.';
  end if;
end $$;

-- @@0.1.3@@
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
-- @@end@@

insert into aalp.installed_versions (version) values ('0.1.3');

commit;
