-- AALP permission tests.
--
-- These run inside a transaction that is always rolled back, so nothing is
-- saved: throwaway test users and records disappear at the end. They work on a
-- fresh install and on a live one (they only look at their own test records).
--
-- How to run: python3 scripts/build-test-sql.py writes /tmp/aalp-test.sql
-- (installer + tests for a new project, or --live for upgrades + tests on an
-- existing install). Paste it into the Supabase SQL editor and run it. It ends
-- with an error on purpose: the error text is the test report, and it forces
-- the rollback. Every line must say PASS.

create temp table t_results (n serial, test text, pass boolean, detail text);
grant all on t_results to authenticated;
grant usage on sequence t_results_n_seq to authenticated;

create temp table t_ids (k text primary key, v uuid);
grant all on t_ids to authenticated;

insert into t_ids values
  ('bc1', gen_random_uuid()), ('bc2', gen_random_uuid()), ('deputy', gen_random_uuid()),
  ('crew', gen_random_uuid()), ('admin', gen_random_uuid()), ('outsider', gen_random_uuid());

insert into auth.users (id, email, email_confirmed_at, aud, role)
select v, k || '@aalp-test.invalid', now(), 'authenticated', 'authenticated' from t_ids;

insert into aalp.invites (email, role, is_admin) values
  ('bc1@aalp-test.invalid', 'bc', false), ('bc2@aalp-test.invalid', 'bc', false),
  ('deputy@aalp-test.invalid', 'deputy', false), ('crew@aalp-test.invalid', 'crew', false),
  ('admin@aalp-test.invalid', 'crew', true);

create function pg_temp.as_user(who text) returns void language plpgsql as $$
declare uid uuid;
begin
  select v into uid from t_ids where k = who;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', who || '@aalp-test.invalid')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on function pg_temp.as_user(text) to authenticated;

create function pg_temp.ok(name text, cond boolean, detail text default null) returns void language sql as $$
  insert into t_results (test, pass, detail) values (name, coalesce(cond, false), detail) $$;
grant execute on function pg_temp.ok(text, boolean, text) to authenticated;

create function pg_temp.inc() returns uuid language sql as $$ select v from t_ids where k = 'inc' $$;
grant execute on function pg_temp.inc() to authenticated;

-- Everyone accepts their invite; the outsider has none.
do $$
declare r text;
begin
  perform pg_temp.as_user('bc1');    perform aalp.accept_invite(); reset role;
  perform pg_temp.as_user('bc2');    perform aalp.accept_invite(); reset role;
  perform pg_temp.as_user('deputy'); perform aalp.accept_invite(); reset role;
  perform pg_temp.as_user('crew');   perform aalp.accept_invite(); reset role;
  perform pg_temp.as_user('admin');  perform aalp.accept_invite(); reset role;
  perform pg_temp.as_user('outsider'); r := aalp.accept_invite(); reset role;
  perform pg_temp.ok('Uninvited person does not become a member', r is null);
end $$;
select pg_temp.ok('Five invited people became members', (select count(*) = 5 from aalp.members where email like '%@aalp-test.invalid'));

-- Outsider (signed in, not invited) sees nothing.
do $$ begin
  perform pg_temp.as_user('outsider');
  perform pg_temp.ok('Outsider cannot read department settings', (select count(*) = 0 from aalp.department_settings));
  perform pg_temp.ok('Outsider cannot read members', (select count(*) = 0 from aalp.members));
  perform pg_temp.ok('Outsider cannot read the library', (select count(*) = 0 from aalp.library));
  reset role;
end $$;

-- BC creates a draft (and reads it back in the same statement, as the app does).
do $$
declare iid uuid;
begin
  perform pg_temp.as_user('bc1');
  insert into aalp.incidents (title, incident_type, answers) values ('Test structure fire', 'Structure fire', '{"q1":"Engine 1 and Truck 1 dispatched"}') returning id into iid;
  insert into t_ids values ('inc', iid);
  insert into aalp.timeline_events (incident_id, source, time_kind, event_time, unit, event_type) values (iid, 'cad', 'exact', '2026-11-01 14:02:11', 'E1', 'Dispatched');
  insert into aalp.timeline_events (incident_id, source, time_kind, description) values (iid, 'bc', 'unknown', 'Second line stretched');
  insert into aalp.missing_items (incident_id, heading_key, question, status) values (iid, 'actions', 'When was water supply established?', 'unknown');
  insert into aalp.interpretations (incident_id, body, status) values (iid, 'Accepted reading of the incident', 'accepted');
  insert into aalp.interpretations (incident_id, body, status) values (iid, 'Rejected AI draft text', 'rejected');
  perform pg_temp.ok('BC can create a draft, read it back, and add details', true);
  reset role;
exception when others then reset role; perform pg_temp.ok('BC can create a draft, read it back, and add details', false, sqlerrm);
end $$;

do $$ begin
  perform pg_temp.as_user('bc1');
  begin
    insert into aalp.timeline_events (incident_id, source, time_kind, event_time) values (pg_temp.inc(), 'bc', 'unknown', '2026-11-01 14:00'::timestamp);
    perform pg_temp.ok('An event marked time unknown cannot carry a time', false);
  exception when others then perform pg_temp.ok('An event marked time unknown cannot carry a time', true);
  end;
  begin
    insert into aalp.photos (incident_id, storage_path) values (pg_temp.inc(), 'incidents/' || gen_random_uuid() || '/someone-elses.jpg');
    perform pg_temp.ok('A photo record must point into its own review''s folder', false);
  exception when others then perform pg_temp.ok('A photo record must point into its own review''s folder', true);
  end;
  reset role;
end $$;

do $$ begin
  perform pg_temp.as_user('crew');
  perform pg_temp.ok('Crew cannot read a draft', (select count(*) = 0 from aalp.incidents where id = pg_temp.inc()));
  perform pg_temp.ok('Crew cannot read draft timeline', (select count(*) = 0 from aalp.timeline_events where incident_id = pg_temp.inc()));
  begin
    insert into aalp.incidents (title, incident_type) values ('x', 'Other');
    perform pg_temp.ok('Crew cannot create a review', false);
  exception when others then perform pg_temp.ok('Crew cannot create a review', true);
  end;
  reset role;
  perform pg_temp.as_user('bc2');
  perform pg_temp.ok('Another BC cannot read the draft', (select count(*) = 0 from aalp.incidents where id = pg_temp.inc()));
  reset role;
  perform pg_temp.as_user('deputy');
  perform pg_temp.ok('Deputy cannot read a draft before submission', (select count(*) = 0 from aalp.incidents where id = pg_temp.inc()));
  reset role;
end $$;

-- Direct status changes are impossible; submission is gated.
do $$ begin
  perform pg_temp.as_user('bc1');
  begin
    update aalp.incidents set status = 'published' where id = pg_temp.inc();
    perform pg_temp.ok('BC cannot set status directly', false);
  exception when others then perform pg_temp.ok('BC cannot set status directly', true);
  end;
  begin
    update aalp.incidents set screened_at = now() where id = pg_temp.inc();
    perform pg_temp.ok('BC cannot mark a review as screened', false);
  exception when others then perform pg_temp.ok('BC cannot mark a review as screened', true);
  end;
  begin
    perform aalp.submit_review(pg_temp.inc());
    perform pg_temp.ok('Submit blocked before confirmation and screening', false);
  exception when others then perform pg_temp.ok('Submit blocked before confirmation and screening', true, sqlerrm);
  end;
  update aalp.incidents set no_phi_confirmed = true where id = pg_temp.inc();
  reset role;
end $$;

-- The screening service (server side) marks it screened; then the BC submits.
update aalp.incidents set screened_at = now() + interval '1 second' where id = pg_temp.inc();

do $$ begin
  perform pg_temp.as_user('bc1');
  perform aalp.submit_review(pg_temp.inc());
  perform pg_temp.ok('BC can submit after screening', (select status = 'submitted' from aalp.incidents where id = pg_temp.inc()));
  begin
    update aalp.incidents set title = 'changed after submit' where id = pg_temp.inc();
    perform pg_temp.ok('BC cannot edit after submitting', (select title = 'Test structure fire' from aalp.incidents where id = pg_temp.inc()));
  exception when others then perform pg_temp.ok('BC cannot edit after submitting', true);
  end;
  reset role;
exception when others then reset role; perform pg_temp.ok('BC can submit after screening', false, sqlerrm);
end $$;

do $$ begin
  perform pg_temp.as_user('crew');
  perform pg_temp.ok('Crew cannot read a submitted review', (select count(*) = 0 from aalp.incidents where id = pg_temp.inc()));
  reset role;
  perform pg_temp.as_user('deputy');
  perform pg_temp.ok('Deputy can read a submitted review', (select count(*) = 1 from aalp.incidents where id = pg_temp.inc()));
  update aalp.incidents set title = 'Deputy edit' where id = pg_temp.inc();
  perform pg_temp.ok('Deputy cannot edit the BC''s text', (select title = 'Test structure fire' from aalp.incidents where id = pg_temp.inc()));
  perform aalp.raise_flag(pg_temp.inc(), 'Actions taken', 'John Doe', 'Looks like a name');
  begin
    perform aalp.approve_review(pg_temp.inc());
    perform pg_temp.ok('An open flag blocks approval', false);
  exception when others then perform pg_temp.ok('An open flag blocks approval', true, sqlerrm);
  end;
  perform aalp.return_review(pg_temp.inc(), 'Remove the name in Actions taken');
  perform pg_temp.ok('Deputy can return for correction', (select status = 'returned' from aalp.incidents where id = pg_temp.inc()));
  reset role;
exception when others then reset role; perform pg_temp.ok('Deputy review path', false, sqlerrm);
end $$;

do $$
declare fid uuid;
begin
  select id into fid from aalp.flags where incident_id = pg_temp.inc() limit 1;
  perform pg_temp.as_user('bc1');
  begin
    perform aalp.resolve_flag(fid, 'dismissed', 'no');
    perform pg_temp.ok('Dismissing a flag needs a real reason', false);
  exception when others then perform pg_temp.ok('Dismissing a flag needs a real reason', true);
  end;
  perform aalp.resolve_flag(fid, 'fixed', 'Name removed');
  update aalp.incidents set answers = '{"q1":"Engine 1 and Truck 1 dispatched; name removed"}' where id = pg_temp.inc();
  reset role;
  update aalp.incidents set screened_at = now() + interval '2 seconds' where id = pg_temp.inc();
  perform pg_temp.as_user('bc1');
  perform aalp.submit_review(pg_temp.inc());
  reset role;
  perform pg_temp.as_user('deputy');
  perform aalp.approve_review(pg_temp.inc());
  perform pg_temp.ok('Deputy approval publishes the review', (select status = 'published' from aalp.incidents where id = pg_temp.inc()));
  reset role;
exception when others then reset role; perform pg_temp.ok('Correction and approval path', false, sqlerrm);
end $$;

do $$
declare before int; after int;
begin
  perform pg_temp.as_user('crew');
  perform pg_temp.ok('Crew can read the published review', (select count(*) = 1 from aalp.incidents where id = pg_temp.inc()));
  perform pg_temp.ok('Crew sees it in the library', (select count(*) = 1 from aalp.library where id = pg_temp.inc()));
  update aalp.incidents set title = 'crew edit' where id = pg_temp.inc();
  perform pg_temp.ok('Crew cannot edit a published review', (select title = 'Test structure fire' from aalp.incidents where id = pg_temp.inc()));
  perform pg_temp.ok('Crew cannot read sensitive-information flags (they quote the flagged words)', (select count(*) = 0 from aalp.flags where incident_id = pg_temp.inc()));
  perform pg_temp.ok('Crew cannot read the BC''s missing-information questions', (select count(*) = 0 from aalp.missing_items where incident_id = pg_temp.inc()));
  perform pg_temp.ok('Crew sees accepted interpretations only', (select count(*) = 1 from aalp.interpretations where incident_id = pg_temp.inc()));
  perform pg_temp.ok('Crew cannot read the audit log', (select count(*) = 0 from aalp.audit_log));
  perform pg_temp.ok('Crew cannot read AI usage', (select count(*) = 0 from aalp.ai_usage));
  perform pg_temp.ok('Crew cannot read invitations', (select count(*) = 0 from aalp.invites));
  begin
    update aalp.members set role = 'deputy' where email = 'crew@aalp-test.invalid';
    perform pg_temp.ok('Crew cannot promote themselves', (select role = 'crew' from aalp.members where email = 'crew@aalp-test.invalid'));
  exception when others then perform pg_temp.ok('Crew cannot promote themselves', true);
  end;
  before := (aalp.my_attention()->>'unread')::int;
  insert into aalp.reads (incident_id) values (pg_temp.inc());
  after := (aalp.my_attention()->>'unread')::int;
  perform pg_temp.ok('Reading a new review clears it from the badge', before >= 1 and after = before - 1);
  reset role;
  perform pg_temp.as_user('bc1');
  perform pg_temp.ok('The author still sees the flag history', (select count(*) = 1 from aalp.flags where incident_id = pg_temp.inc()));
  reset role;
  perform pg_temp.as_user('deputy');
  perform pg_temp.ok('The approver still sees the flag history', (select count(*) = 1 from aalp.flags where incident_id = pg_temp.inc()));
  reset role;
exception when others then reset role; perform pg_temp.ok('Crew checks', false, sqlerrm);
end $$;

-- Citation checks.
do $$
declare did uuid; pid uuid; iid uuid;
begin
  perform pg_temp.as_user('admin');
  insert into aalp.reference_docs (title, publisher, ref_type) values ('Test guidance', 'Test publisher', 'guidance') returning id into did;
  insert into aalp.reference_passages (reference_id, locator, content) values (did, 'p. 4', 'Crews should establish a continuous water supply before committing to an interior attack whenever possible.') returning id into pid;
  reset role;
  perform pg_temp.as_user('bc1');
  insert into aalp.incidents (title, incident_type) values ('Second draft', 'Structure fire') returning id into iid;
  insert into aalp.training_suggestions (incident_id, title, body, passage_id, quote)
    values (iid, 'Water supply drill', 'Practice', pid, '“establish a continuous   water supply before committing”');
  perform pg_temp.ok('A real quote is marked source-checked', (select validated from aalp.training_suggestions where incident_id = iid and title = 'Water supply drill'));
  perform pg_temp.ok('Locator is filled from the library, not the client', (select locator = 'p. 4' from aalp.training_suggestions where incident_id = iid and title = 'Water supply drill'));
  insert into aalp.training_suggestions (incident_id, title, body, passage_id, quote)
    values (iid, 'Made-up drill', 'Practice', pid, 'Crews must always ventilate vertically before any interior attack begins');
  perform pg_temp.ok('A made-up quote is marked unvalidated', (select not validated from aalp.training_suggestions where incident_id = iid and title = 'Made-up drill'));
  begin
    update aalp.training_suggestions set validated = true where incident_id = iid and title = 'Made-up drill';
    perform pg_temp.ok('Nobody can mark a suggestion validated by hand', false);
  exception when others then perform pg_temp.ok('Nobody can mark a suggestion validated by hand', true);
  end;
  perform pg_temp.ok('Reference search finds the passage', (select count(*) >= 1 from aalp.search_passages('water supply interior attack')));
  reset role;
exception when others then reset role; perform pg_temp.ok('Citation checks', false, sqlerrm);
end $$;

do $$ begin
  perform pg_temp.as_user('admin');
  begin
    update aalp.members set is_admin = false where email = 'admin@aalp-test.invalid';
    perform pg_temp.ok('Admin cannot remove their own admin access', false);
  exception when others then perform pg_temp.ok('Admin cannot remove their own admin access', true);
  end;
  perform pg_temp.ok('Admin can read the audit log', (select count(*) > 0 from aalp.audit_log));
  reset role;
end $$;

select pg_temp.ok('Audit log recorded the review''s history', (select count(*) >= 5 from aalp.audit_log where table_name = 'incidents' and row_id = pg_temp.inc()::text));

-- ---------------------------------------------------------------------------
-- Demo mode ("Try it"). Demo accounts are Supabase anonymous sign-ins.
-- ---------------------------------------------------------------------------

select pg_temp.ok('Before sign-in, no platform table or view can be read or changed',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'aalp' and c.relkind in ('r','v','m','p')
                and has_table_privilege('anon', c.oid, 'select,insert,update,delete')));
select pg_temp.ok('Before sign-in, the only callable function is demo_open',
  (select coalesce(array_agg(p.proname::text order by p.proname), '{}') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'aalp' and has_function_privilege('anon', p.oid, 'execute')) = array['demo_open']);
select pg_temp.ok('Signed-in users cannot turn demo mode on', not has_function_privilege('authenticated', 'aalp.start_demo()', 'execute'));
select pg_temp.ok('Demo mode cannot be switched on from the settings screen', not has_column_privilege('authenticated', 'aalp.department_settings', 'demo_mode', 'update'));
select pg_temp.ok('Nobody can mark their own account as a demo account', not has_column_privilege('authenticated', 'aalp.members', 'is_demo', 'update'));

insert into t_ids values ('demo1', gen_random_uuid()), ('demo2', gen_random_uuid()), ('demo3', gen_random_uuid());
insert into auth.users (id, aud, role, is_anonymous)
select v, 'authenticated', 'authenticated', true from t_ids where k in ('demo1', 'demo2', 'demo3');
insert into aalp.invites (email, role) values ('pending@aalp-test.invalid', 'crew');

update aalp.department_settings set demo_mode = false where id = 1;
do $$ begin
  perform pg_temp.as_user('demo1');
  perform pg_temp.ok('With demo mode off, the sign-in page offers no Try it', not aalp.demo_open());
  begin
    perform aalp.join_demo('bc');
    perform pg_temp.ok('With demo mode off, nobody can join the demo', false);
  exception when others then perform pg_temp.ok('With demo mode off, nobody can join the demo', true);
  end;
  reset role;
end $$;
update aalp.department_settings set demo_mode = true where id = 1;

do $$ begin
  perform pg_temp.as_user('outsider');
  begin
    perform aalp.join_demo('bc');
    perform pg_temp.ok('Only a demo sign-in can join the demo', false);
  exception when others then perform pg_temp.ok('Only a demo sign-in can join the demo', true);
  end;
  reset role;
end $$;

do $$ begin
  perform pg_temp.as_user('demo1'); perform aalp.join_demo('bc'); reset role;
  perform pg_temp.as_user('demo2'); perform aalp.join_demo('deputy'); reset role;
  perform pg_temp.as_user('demo3'); perform aalp.join_demo('crew'); reset role;
  perform pg_temp.ok('Try it makes a demo member with the chosen role and no email',
    (select count(*) = 3 from aalp.members m join t_ids t on t.v = m.user_id where t.k like 'demo%' and m.is_demo and m.email is null));
exception when others then reset role; perform pg_temp.ok('Try it makes a demo member with the chosen role and no email', false, sqlerrm);
end $$;

-- A real review waiting for approval, set up directly.
do $$
declare rid uuid;
begin
  insert into aalp.incidents (title, incident_type, created_by, status, no_phi_confirmed, screened_at, submitted_at)
  values ('Real submitted review', 'Structure fire', (select v from t_ids where k = 'bc1'), 'submitted', true, now() + interval '1 hour', now())
  returning id into rid;
  insert into t_ids values ('real_sub', rid);
end $$;

do $$ begin
  perform pg_temp.as_user('demo3');
  perform pg_temp.ok('A demo account cannot see a real published review', (select count(*) = 0 from aalp.incidents where id = pg_temp.inc()));
  perform pg_temp.ok('A demo account''s library holds no real reviews', (select count(*) = 0 from aalp.library where id = pg_temp.inc()));
  perform pg_temp.ok('A demo account cannot read a real review''s timeline', (select count(*) = 0 from aalp.timeline_events where incident_id = pg_temp.inc()));
  perform pg_temp.ok('A demo account sees no real member and no email address', (select count(*) = 0 from aalp.members where not is_demo or email is not null));
  reset role;
  perform pg_temp.as_user('demo1');
  perform pg_temp.ok('A demo admin is not an admin once the copy has real members', not aalp.is_admin());
  perform pg_temp.ok('A demo account cannot read invitations', (select count(*) = 0 from aalp.invites));
  begin
    insert into aalp.invites (email, role, is_admin) values ('someone@aalp-test.invalid', 'crew', true);
    perform pg_temp.ok('A demo account cannot invite anyone', false);
  exception when others then perform pg_temp.ok('A demo account cannot invite anyone', true);
  end;
  begin
    update aalp.department_settings set name = 'Changed by a demo account' where id = 1;
    perform pg_temp.ok('A demo account cannot change the settings of a copy in real use', (select name <> 'Changed by a demo account' from aalp.department_settings where id = 1));
  exception when others then perform pg_temp.ok('A demo account cannot change the settings of a copy in real use', true);
  end;
  reset role;
end $$;

do $$
declare rid uuid := (select v from t_ids where k = 'real_sub');
begin
  perform pg_temp.as_user('demo2');
  perform pg_temp.ok('A demo approver cannot see a real review waiting for approval', (select count(*) = 0 from aalp.incidents where id = rid));
  perform pg_temp.ok('A demo approver''s badge ignores real reviews', coalesce((aalp.my_attention()->>'waiting')::int, 0) = 0);
  begin
    perform aalp.approve_review(rid);
    perform pg_temp.ok('A demo approver cannot approve a real review', false);
  exception when others then perform pg_temp.ok('A demo approver cannot approve a real review', true);
  end;
  begin
    perform aalp.return_review(rid, 'Returned by a demo account');
    perform pg_temp.ok('A demo approver cannot return a real review', false);
  exception when others then perform pg_temp.ok('A demo approver cannot return a real review', true);
  end;
  begin
    perform aalp.raise_flag(rid, 'Title', 'x', 'Flag from a demo account');
    perform pg_temp.ok('A demo approver cannot flag a real review', false);
  exception when others then perform pg_temp.ok('A demo approver cannot flag a real review', true);
  end;
  reset role;
  perform pg_temp.ok('The real review is untouched',
    (select status = 'submitted' from aalp.incidents where id = rid) and not exists (select 1 from aalp.flags where incident_id = rid));
end $$;

do $$
declare did uuid; rid uuid;
begin
  perform pg_temp.as_user('bc1');
  insert into aalp.incidents (title, incident_type) values ('Real draft for an upload check', 'Other') returning id into rid;
  begin
    insert into storage.objects (bucket_id, name) values ('aalp-media', 'incidents/' || rid || '/check.jpg');
    perform pg_temp.ok('A real BC can still upload to their own draft', true);
  exception when others then perform pg_temp.ok('A real BC can still upload to their own draft', false, sqlerrm);
  end;
  reset role;
  perform pg_temp.as_user('demo1');
  insert into aalp.incidents (title, incident_type) values ('Demo review', 'Structure fire') returning id into did;
  insert into t_ids values ('demo_inc', did);
  perform pg_temp.ok('A demo Battalion Chief can write a demo review', (select count(*) = 1 from aalp.incidents where id = did));
  begin
    insert into aalp.photos (incident_id, storage_path) values (did, 'incidents/' || did || '/demo.jpg');
    perform pg_temp.ok('A demo account cannot add photos', false);
  exception when others then perform pg_temp.ok('A demo account cannot add photos', true);
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('aalp-media', 'incidents/' || did || '/demo.jpg');
    perform pg_temp.ok('A demo account cannot upload files', false);
  exception when others then perform pg_temp.ok('A demo account cannot upload files', true);
  end;
  update aalp.incidents set no_phi_confirmed = true where id = did;
  reset role;
  update aalp.incidents set screened_at = now() + interval '1 hour' where id = did;
  perform pg_temp.as_user('demo1');
  perform aalp.submit_review(did);
  reset role;
  perform pg_temp.as_user('deputy');
  perform pg_temp.ok('A real approver can see a demo review waiting', (select count(*) = 1 from aalp.incidents where id = did));
  reset role;
  perform pg_temp.as_user('demo2');
  perform pg_temp.ok('A demo approver sees a demo review waiting', (select count(*) = 1 from aalp.incidents where id = did));
  perform aalp.approve_review(did);
  reset role;
  perform pg_temp.as_user('demo3');
  perform pg_temp.ok('A demo crew member sees the published demo review', (select count(*) = 1 from aalp.library where id = did));
  reset role;
exception when others then reset role; perform pg_temp.ok('Demo review path', false, sqlerrm);
end $$;

do $$ begin
  perform pg_temp.as_user('demo1');
  perform aalp.join_demo('crew');
  perform pg_temp.ok('A demo account can switch roles', (select role = 'crew' and not is_admin from aalp.members where user_id = auth.uid()));
  reset role;
exception when others then reset role; perform pg_temp.ok('A demo account can switch roles', false, sqlerrm);
end $$;

do $$
declare r jsonb;
begin
  perform pg_temp.as_user('crew');
  begin
    perform aalp.end_demo();
    perform pg_temp.ok('Only an admin can turn demo mode off', false);
  exception when others then perform pg_temp.ok('Only an admin can turn demo mode off', true);
  end;
  reset role;
  perform pg_temp.as_user('admin');
  r := aalp.end_demo();
  reset role;
  perform pg_temp.ok('Turning demo mode off removes demo accounts and their reviews',
    not aalp.demo_open()
    and not exists (select 1 from aalp.members m join t_ids t on t.v = m.user_id where t.k like 'demo%')
    and not exists (select 1 from aalp.incidents where id = (select v from t_ids where k = 'demo_inc'))
    and (r->>'reviews_removed')::int >= 1, r::text);
  perform pg_temp.ok('Real reviews survive turning demo mode off',
    (select count(*) = 2 from aalp.incidents where id in (pg_temp.inc(), (select v from t_ids where k = 'real_sub'))));
  begin
    perform aalp.start_demo();
    perform pg_temp.ok('Demo mode cannot be turned back on once real members have written reviews', false);
  exception when others then perform pg_temp.ok('Demo mode cannot be turned back on once real members have written reviews', true);
  end;
exception when others then reset role; perform pg_temp.ok('Turning demo mode off', false, sqlerrm);
end $$;

-- If this project also holds another app, platform users must not reach its
-- data. Checks every other table the signed-in role could query.
do $$
declare t record; n bigint; leaked text := '';
begin
  for t in
    select c.oid::regclass::text as name from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where c.relkind in ('r','v','m','p') and s.nspname not in ('aalp','auth','storage','realtime','supabase_functions','supabase_migrations','extensions','graphql','graphql_public','vault','net','cron','pgsodium','pgsodium_masks','pgbouncer','information_schema','pg_catalog','pg_toast')
      and s.nspname not like 'pg_temp%' and s.nspname not like 'pg_toast_temp%'
      and has_table_privilege('authenticated', c.oid, 'select')
  loop
    perform pg_temp.as_user('crew');
    begin
      execute format('select count(*) from %s', t.name) into n;
      if n > 0 then leaked := leaked || t.name || ' '; end if;
    exception when others then null;
    end;
    reset role;
  end loop;
  perform pg_temp.ok('Platform users cannot read other apps'' data in this project', leaked = '', nullif(btrim(leaked), ''));
end $$;
