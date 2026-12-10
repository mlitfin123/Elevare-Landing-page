begin;

-- Keep the website presentation separate from the shared scope review and app
-- profile. The public view still starts from the approved listing.
create table website_profile_listing.profile_details (
  profile_id uuid primary key references public.trainer_profiles(id) on delete cascade,
  introduction text,
  photo_path text,
  links jsonb,
  location jsonb
);
alter table website_profile_listing.profile_details enable row level security;
revoke all on website_profile_listing.profile_details from public, anon, authenticated;
grant select on website_profile_listing.profile_details to service_role;

create function website_profile_listing.photo_url(p_path text)
returns text language sql immutable set search_path = pg_catalog as $$
  select 'https://cnfqpfynjpwlzdtblzps.supabase.co/storage/v1/object/public/profile-photos/' || p_path;
$$;

create function website_profile_listing.same_region(p_location jsonb, p_approved jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_location is not null
    and nullif(trim(p_approved->>'country_code'), '') is not null
    and lower(trim(p_location->>'country')) is not distinct from lower(trim(p_approved->>'country_code'))
    and lower(trim(p_location->>'region')) is not distinct from lower(trim(p_approved->>'location_region'));
$$;

create or replace view public.marketplace_website_professionals_v1 with (security_invoker = true) as
select p.professional_id, p.slug,
  p.profile
    || case when d.introduction is null then '{}'::jsonb else jsonb_build_object('website_introduction', d.introduction) end
    || case when d.photo_path is null then '{}'::jsonb else jsonb_build_object('profile_photo_url', website_profile_listing.photo_url(d.photo_path)) end
    || coalesce(d.links, '{}'::jsonb)
    || case when current_location.valid then jsonb_build_object('location_city', d.location->'city', 'website_service_area', d.location->'service_area') else '{}'::jsonb end as profile,
  p.international
    || case when current_location.valid then jsonb_build_object('location_city', d.location->'city') else '{}'::jsonb end as international,
  p.trust, public.launch_profile_allowed(p.professional_id) as consultation_scope_ready
from website_profile_listing.marketplace_public_professionals_v3 p
left join website_profile_listing.profile_details d on d.profile_id = p.professional_id
cross join lateral (select website_profile_listing.same_region(d.location, p.international) as valid) current_location;

create function public.marketplace_current_website_profile_details()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('introduction', d.introduction, 'photo_path', d.photo_path,
    'photo_url', website_profile_listing.photo_url(d.photo_path), 'links', d.links,
    'country', live.international->'country_code', 'region', live.international->'location_region',
    'location', case when website_profile_listing.same_region(d.location, live.international) then d.location end)
  from public.users u
  join public.trainer_profiles p on p.user_id = u.id
  join public.marketplace_website_professionals_v1 live on live.professional_id = p.id
  left join website_profile_listing.profile_details d on d.profile_id = live.professional_id
  where u.auth_id = auth.uid() and u.is_active;
$$;

create function public.marketplace_save_website_profile_details(p_expected_updated_at timestamptz, p_details jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  profile public.trainer_profiles; details website_profile_listing.profile_details;
  approved_location jsonb; entry record; value text; old_photo text;
begin
  profile := website_profile_review.lock_owner(p_expected_updated_at);
  select live.international into approved_location
  from public.marketplace_website_professionals_v1 live where live.professional_id = profile.id;
  if not found then raise exception 'website_profile_unavailable'; end if;
  if jsonb_typeof(p_details) is distinct from 'object' or octet_length(p_details::text) > 16000
     or (p_details - array['introduction','photo_path','links','location']) <> '{}'::jsonb
     or p_details = '{}'::jsonb then raise exception 'invalid_website_details'; end if;

  select d.* into details from website_profile_listing.profile_details d where d.profile_id = profile.id;
  old_photo := details.photo_path;

  if p_details ? 'introduction' then
    value := trim(p_details->>'introduction');
    if jsonb_typeof(p_details->'introduction') <> 'string' or length(value) > 280
       or value ~* '[[:digit:]@%]|https?://|www\.|(^|[^[:alnum:]])(certif[[:alpha:]]*|credential[[:alpha:]]*|licen[cs][[:alpha:]]*|accredit[[:alpha:]]*|specialist[[:alpha:]]*|clinical[[:alpha:]]*|medical[[:alpha:]]*|therap[[:alpha:]]*|guarante[[:alpha:]]*|result[[:alpha:]]*|transform[[:alpha:]]*|award[[:alpha:]]*|rank[[:alpha:]]*|winner[[:alpha:]]*|national[[:alpha:]]*|champion[[:alpha:]]*|treat[[:alpha:]]*|cure[[:alpha:]]*|heal[[:alpha:]]*|prove[n]?|lose|lost|gain[[:alpha:]]*|diagnos[[:alpha:]]*|best|diplom[[:alpha:]]*|gradua[[:alpha:]]*|m[ée]dic[[:alpha:]]*|cl[íi]nic[[:alpha:]]*|garant[[:alpha:]]*|especialista[[:alpha:]]*|titul[[:alpha:]]*|campe[[:alpha:]]*|premi[[:alpha:]]*|cur[ae][[:alpha:]]*|trat[ae][[:alpha:]]*|perdi[[:alpha:]]*|emagrec[[:alpha:]]*|doctor[[:alpha:]]*|dietiti[[:alpha:]]*|dietista[[:alpha:]]*|nutritionist[[:alpha:]]*|nutricionist[[:alpha:]]*|fisioterap[[:alpha:]]*)([^[:alnum:]]|$)'
       then raise exception 'website_introduction_requires_review'; end if;
    details.introduction := nullif(value,'');
  end if;

  if p_details ? 'photo_path' then
    value := p_details->>'photo_path';
    if value is null or not starts_with(value,auth.uid()::text || '/')
       or value !~ '^[a-f0-9-]+/profile_[a-f0-9-]+\.(jpg|jpeg|png|webp)$'
       or not exists (select 1 from storage.objects where bucket_id = 'profile-photos' and name = value)
       then raise exception 'invalid_website_photo'; end if;
    details.photo_path := value;
  end if;

  if p_details ? 'links' then
    if jsonb_typeof(p_details->'links') <> 'object' or not (p_details->'links') ?& array['website_url','social_links']
       or ((p_details->'links') - array['website_url','social_links']) <> '{}'::jsonb
       or jsonb_typeof(p_details#>'{links,social_links}') <> 'object'
       or ((p_details#>'{links,social_links}') - array['website_label','instagram','facebook','tiktok','youtube','linkedin']) <> '{}'::jsonb
       then raise exception 'invalid_website_links'; end if;
    for entry in select * from jsonb_each((p_details#>'{links,social_links}') ||
        jsonb_build_object('website_url', p_details#>'{links,website_url}')) loop
      if entry.value = 'null'::jsonb then continue; end if;
      value := entry.value #>> '{}';
      if jsonb_typeof(entry.value) <> 'string' or
        (entry.key = 'website_label' and length(value) > 80) or
        (entry.key <> 'website_label' and (length(value) > 2048
          or value !~* '^https?://[[:alnum:]][[:alnum:].:-]*([/?#][^[:space:][:cntrl:]]*)?$'
          or strpos(value,chr(92)) > 0)) then raise exception 'invalid_website_links'; end if;
    end loop;
    details.links := p_details->'links';
  end if;

  if p_details ? 'location' then
    if jsonb_typeof(p_details->'location') <> 'object'
       or not (p_details->'location') ?& array['country','region','city','service_area']
       or ((p_details->'location') - array['country','region','city','service_area']) <> '{}'::jsonb
       or not website_profile_listing.same_region(p_details->'location', approved_location)
       then raise exception 'website_location_requires_review'; end if;
    for entry in select * from jsonb_each((p_details->'location') - array['country','region']) loop
      value := entry.value #>> '{}';
      if jsonb_typeof(entry.value) <> 'string' or length(value) > 120 or value ~ '[[:cntrl:]]|[@:/<>]'
        then raise exception 'invalid_website_location'; end if;
    end loop;
    if trim(p_details#>>'{location,city}') = '' and coalesce(approved_location->>'location_city','') <> ''
      then raise exception 'invalid_website_location'; end if;
    details.location := p_details->'location';
  end if;

  insert into website_profile_listing.profile_details as d(profile_id,introduction,photo_path,links,location)
  values(profile.id,details.introduction,details.photo_path,details.links,details.location)
  on conflict (profile_id) do update set introduction = excluded.introduction, photo_path = excluded.photo_path,
    links = excluded.links, location = excluded.location
  where (d.introduction,d.photo_path,d.links,d.location) is distinct from
    (excluded.introduction,excluded.photo_path,excluded.links,excluded.location);
  if found then
    -- Serialize against review decisions and keep an existing proposal on its
    -- reviewed base. The proposal cannot write this website-only data.
    update public.trainer_profiles set updated_at = clock_timestamp() where id = profile.id;
    update website_profile_review.revisions set base_version = p.updated_at from public.trainer_profiles p
      where p.id = profile.id and profile_id = p.id and status = 'pending' and base_version = profile.updated_at;
    perform public.marketplace_queue_publication(profile.id);
  end if;
  return (select jsonb_build_object('id', p.id, 'updated_at', p.updated_at,
    'photo_url', website_profile_listing.photo_url(details.photo_path),
    'replaced_photo_path', case when old_photo is distinct from details.photo_path then old_photo end)
    from public.trainer_profiles p where p.id = profile.id);
end;
$$;

revoke all on function website_profile_listing.photo_url(text), website_profile_listing.same_region(jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function website_profile_listing.photo_url(text), website_profile_listing.same_region(jsonb,jsonb) to service_role;
revoke all on function public.marketplace_current_website_profile_details(),
  public.marketplace_save_website_profile_details(timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.marketplace_current_website_profile_details(),
  public.marketplace_save_website_profile_details(timestamptz,jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
