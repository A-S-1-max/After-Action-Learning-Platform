-- AALP upgrade 0.1.0 → 0.1.1
-- Adds a helper the AI service uses to enforce a monthly AI budget.
-- Run once in the Supabase SQL editor on an installation that has 0.1.0.
-- (A fresh install from aalp_install.sql already includes this.)

begin;

do $$
begin
  if not exists (select 1 from aalp.installed_versions where version = '0.1.0') then
    raise exception 'Install AALP 0.1.0 first.';
  end if;
  if exists (select 1 from aalp.installed_versions where version = '0.1.1') then
    raise exception 'AALP 0.1.1 is already installed. Nothing to do.';
  end if;
end $$;

-- @@0.1.1@@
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
-- @@end@@

commit;
