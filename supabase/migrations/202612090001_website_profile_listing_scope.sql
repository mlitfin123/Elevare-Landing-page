begin;

-- Deparse fully qualified dependencies so the website can reuse the existing
-- allowlisted projection without changing any views consumed by the app.
set local search_path = pg_catalog, pg_temp;
create schema website_profile_listing;
revoke all on schema website_profile_listing from public, anon, authenticated;
grant usage on schema website_profile_listing to service_role;

create function website_profile_listing.profile_allowed(p_id uuid)
returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from public.professional_scope_reviews r
    where r.trainer_profile_id = p_id and r.status = 'approved'
      and r.policy_version = 'nonclinical-v1'
      and r.checks ?& array['identity', 'certifications', 'offerings']
  ) and exists (
    select 1 from public.trainer_services s
    where s.trainer_profile_id = p_id and s.is_primary
      and public.launch_category_allowed(s.service_category_id)
  ) and not exists (
    select 1 from public.marketplace_test_professionals member
    where member.trainer_profile_id = p_id and member.enabled
  );
$$;
revoke all on function website_profile_listing.profile_allowed(uuid) from public, anon, authenticated;
grant execute on function website_profile_listing.profile_allowed(uuid) to service_role;

do $migration$
declare
  views constant text[] := array['marketplace_public_trainer_profiles_v1',
    'marketplace_public_trainer_profiles_v2', 'marketplace_public_trainer_international_v1',
    'marketplace_public_professional_trust_v1', 'marketplace_public_professionals_v3'];
  scope_call constant text := 'public.launch_profile_allowed(';
  source_name text;
  dependency text;
  definition text;
  options text[];
  source_view regclass;
  view_number integer;
  i integer;
begin
  for view_number in 1..cardinality(views) loop
    source_name := views[view_number];
    source_view := format('public.%I', source_name)::regclass;
    select reloptions into options from pg_class where oid = source_view and relkind = 'v';
    if not found then raise exception 'Website listing prerequisite is not a view: %', source_name; end if;
    definition := pg_get_viewdef(source_view, false);
    if (length(definition) - length(replace(definition, scope_call, ''))) <> length(scope_call) then
      raise exception 'Review unexpected shared scope contract for %', source_name;
    end if;
    if view_number = cardinality(views) then
      -- Earlier CREATE OR REPLACE operations may have reset view options.
      options := array_append(array_remove(array_remove(coalesce(options, array[]::text[]),
        'security_invoker=false'), 'security_invoker=true'), 'security_invoker=true');
    end if;
    definition := replace(definition, scope_call, 'website_profile_listing.profile_allowed(');
    for i in 1..(view_number - 1) loop
      dependency := views[i];
      definition := regexp_replace(definition, '\mpublic\.' || dependency || '\M', 'website_profile_listing.' || dependency, 'g');
    end loop;
    if definition ~ '\mpublic\.marketplace_public_(trainer_profiles_v[12]|trainer_international_v1|professional_trust_v1|professionals_v3)\M' then
      raise exception 'Unexpected website projection dependency for %', source_name;
    end if;
    execute format('create view website_profile_listing.%I %s as %s', source_name,
      case when cardinality(options) > 0 then 'with (' || array_to_string(options, ',') || ')' else '' end,
      definition);
    execute format('revoke all on website_profile_listing.%I from public, anon, authenticated', source_name);
    execute format('grant select on website_profile_listing.%I to service_role', source_name);
  end loop;
end $migration$;

create view public.marketplace_website_professionals_v1 with (security_invoker = true) as
select p.professional_id, p.slug, p.profile, p.international, p.trust,
  public.launch_profile_allowed(p.professional_id) as consultation_scope_ready
from website_profile_listing.marketplace_public_professionals_v3 p;
revoke all on public.marketplace_website_professionals_v1 from public, anon, authenticated;
grant select on public.marketplace_website_professionals_v1 to service_role;

create function public.marketplace_website_resolve_public_slug(p_slug text)
returns text language sql stable set search_path = pg_catalog, pg_temp as $$
  select live.slug from public.professional_public_slug_history history
  join public.marketplace_website_professionals_v1 live on live.professional_id = history.professional_id
  where history.slug = p_slug and live.slug <> p_slug
  limit 1;
$$;
revoke all on function public.marketplace_website_resolve_public_slug(text) from public, anon, authenticated;
grant execute on function public.marketplace_website_resolve_public_slug(text) to service_role;

-- Website profiles must remain reportable even when app transactions are held.
-- Retain the existing reporter checks, rate limit, writer, and grants.
do $migration$
declare
  definition text := replace(pg_get_functiondef('public.submit_professional_profile_report(uuid,text,text,text)'::regprocedure), E'\r\n', E'\n');
  source_anchor constant text := 'from public.marketplace_public_trainer_profiles_v2 as public_profile';
  id_anchor constant text := 'profile.id = public_profile.trainer_profile_id';
begin
  if (length(definition) - length(replace(definition, source_anchor, ''))) <> length(source_anchor)
    or (length(definition) - length(replace(definition, id_anchor, ''))) <> length(id_anchor) then
    raise exception 'Review unexpected website reporting contract';
  end if;
  if strpos(definition, 'recent_report.reporter_user_id = reporter_user_id') > 0 then
    if strpos(definition, E'\ndeclare\n  reporter_user_id uuid;') = 0 then
      raise exception 'Review unexpected website reporting variable';
    end if;
    definition := replace(definition, E'\ndeclare\n  reporter_user_id uuid;', E'\n<<website_report>>\ndeclare\n  reporter_user_id uuid;');
    definition := replace(definition, 'recent_report.reporter_user_id = reporter_user_id',
      'recent_report.reporter_user_id = website_report.reporter_user_id');
  end if;
  execute replace(replace(definition, source_anchor, 'from public.marketplace_website_professionals_v1 as public_profile'),
    id_anchor, 'profile.id = public_profile.professional_id');
end $migration$;

notify pgrst, 'reload schema';
commit;
