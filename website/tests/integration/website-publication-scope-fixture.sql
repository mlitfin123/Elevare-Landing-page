-- Disposable runtime fixture for the app boundaries consumed by the website.
begin;
create table public.launch_categories (slug text primary key, enabled boolean not null, reason text not null);
create table public.professional_scope_reviews (
  trainer_profile_id uuid primary key references public.trainer_profiles(id),
  status text not null default 'pending', policy_version text not null default 'nonclinical-v1', checks jsonb not null default '{}'
);
create table public.professional_category_publications (
  trainer_profile_id uuid references public.trainer_profiles(id), service_category_id uuid references public.service_categories(id),
  is_featured boolean not null, status text not null, primary key (trainer_profile_id, service_category_id)
);
create table public.marketplace_test_professionals (trainer_profile_id uuid primary key references public.trainer_profiles(id), enabled boolean not null);
grant select on public.launch_categories, public.professional_scope_reviews,
  public.professional_category_publications, public.marketplace_test_professionals to service_role;

create function public.launch_category_allowed(p_id uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.service_categories c join public.launch_categories l using(slug)
    where c.id=p_id and c.is_active and l.enabled);
$$;

create function public.launch_profile_allowed(p_id uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.professional_scope_reviews r where r.trainer_profile_id=p_id and r.status='approved'
    and r.policy_version='nonclinical-v1' and r.checks ?& array['identity','certifications','offerings'])
    and exists(select 1 from public.professional_category_publications p
      where p.trainer_profile_id=p_id and p.is_featured and p.status='active'
        and public.launch_category_allowed(p.service_category_id));
$$;
revoke all on function public.launch_profile_allowed(uuid), public.launch_category_allowed(uuid) from public;
grant execute on function public.launch_profile_allowed(uuid), public.launch_category_allowed(uuid) to authenticated, service_role;

do $$ declare definition text; view_name text; id_column text; begin
  foreach view_name in array array['marketplace_public_trainer_profiles_v1','marketplace_public_trainer_profiles_v2','marketplace_public_trainer_international_v1','marketplace_public_professional_trust_v1','marketplace_public_professionals_v3'] loop
    select trim(trailing ';' from pg_get_viewdef(to_regclass('public.'||view_name),true)) into definition;
    id_column := case when view_name='marketplace_public_professionals_v3' then 'professional_id' else 'trainer_profile_id' end;
    execute format('create or replace view public.%I as select * from (%s) existing where public.launch_profile_allowed(existing.%I)',view_name,definition,id_column);
  end loop;
end $$;
commit;
