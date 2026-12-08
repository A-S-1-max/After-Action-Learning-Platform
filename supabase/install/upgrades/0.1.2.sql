-- AALP upgrade 0.1.1 → 0.1.2 (security)
-- Crews could read a published review's working records through the database
-- API, even though the app never shows them:
--   * sensitive-information flags, which quote the words that were flagged
--     (for example a patient's name that was later removed from the review)
--   * the BC's missing-information questions and answers
--   * AI interpretations and training suggestions the BC rejected or never accepted
-- After this upgrade only the review's author, the final approver and admins can
-- read those. It also requires every photo record to point into its own review's
-- storage folder.
-- Run once in the Supabase SQL editor. (A fresh install from aalp_install.sql
-- already includes this.)

begin;

do $$
begin
  if not exists (select 1 from aalp.installed_versions where version = '0.1.1') then
    raise exception 'Install AALP 0.1.1 first.';
  end if;
  if exists (select 1 from aalp.installed_versions where version = '0.1.2') then
    raise exception 'AALP 0.1.2 is already installed. Nothing to do.';
  end if;
end $$;

-- @@0.1.2@@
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
-- @@end@@

commit;
