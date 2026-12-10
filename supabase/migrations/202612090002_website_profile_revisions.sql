begin;

create schema website_profile_review;
revoke all on schema website_profile_review from public, anon, authenticated;

create table website_profile_review.revisions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.trainer_profiles(id) on delete cascade,
  base_version timestamptz not null,
  scope_revision bigint not null,
  proposal jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  reviewer text,
  note text
);
alter table website_profile_review.revisions enable row level security;
create unique index website_profile_one_pending on website_profile_review.revisions(profile_id) where status = 'pending';

-- Older open website tabs must reload before sending the original full writer
-- a published profile. First publications still use that writer.
do $migration$
declare definition text;
  anchor constant text := '  if found then';
begin
  definition := replace(pg_get_functiondef('public.marketplace_save_professional_profile(timestamptz,jsonb)'::regprocedure), E'\r\n', E'\n');
  if (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) then
    raise exception 'Unexpected legacy website profile writer';
  end if;
  execute replace(definition, anchor, anchor || E'\n    if profile.profile_live and profile.verification_status::text = ''verified'' then raise exception ''website_editor_reload_required''; end if;');
end $migration$;

-- Prices on an existing service can change without undoing its prior review.
-- All other updates continue to use the existing related-row trigger.
do $migration$
declare definition text;
  anchor constant text := '  source_row := case when tg_op';
begin
  definition := replace(pg_get_functiondef('public.marketplace_unpublish_profile_for_related_change()'::regprocedure), E'\r\n', E'\n');
  if position(anchor in definition) = 0 then raise exception 'Unexpected related profile trigger'; end if;
  execute replace(definition, anchor, $body$  if tg_table_name = 'trainer_service_offerings' and tg_op = 'UPDATE'
     and (to_jsonb(old) - array['price_min_cents','price_max_cents','pricing_basis','currency_code','contact_for_pricing','updated_at'])
       = (to_jsonb(new) - array['price_min_cents','price_max_cents','pricing_basis','currency_code','contact_for_pricing','updated_at']) then
    return new;
  end if;

$body$ || anchor);
end $migration$;

create function website_profile_review.lock_owner(p_version timestamptz)
returns public.trainer_profiles language plpgsql security definer set search_path = public, pg_temp as $$
declare profile public.trainer_profiles;
begin
  select p.* into profile from public.trainer_profiles p join public.users u on u.id = p.user_id
  where u.auth_id = auth.uid() and u.is_active
    and nullif(to_jsonb(u)->>'deleted_at', '') is null and not coalesce((to_jsonb(u)->>'is_deleted')::boolean, false)
  for update of p;
  if not found or profile.profile_live is not true or profile.verification_status::text is distinct from 'verified'
     or profile.reliability_suspended_until > now() or nullif(to_jsonb(profile)->>'deleted_at', '') is not null
     or coalesce((to_jsonb(profile)->>'is_deleted')::boolean, false) then
    raise exception 'website_profile_unavailable';
  end if;
  if profile.updated_at is distinct from p_version then raise exception 'Profile changed in another session.'; end if;
  return profile;
end;
$$;

create function website_profile_review.valid_price(p_min integer, p_max integer, p_basis text, p_currency text, p_contact boolean)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(p_currency ~ '^[A-Z]{3}$', false) and p_contact is not null
    and (p_min is null or p_min >= 0) and (p_max is null or p_max >= coalesce(p_min, 0))
    and (p_basis is null or p_basis in ('session','hour','class','consultation','week','month','package'))
    and (not p_contact or (p_min is null and p_max is null and p_basis is null));
$$;

create function public.marketplace_save_website_routine(p_expected_updated_at timestamptz, p_routine jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare profile public.trainer_profiles; service public.trainer_service_offerings;
  changes record; item jsonb; previous_scope bigint; current_scope bigint; old_version timestamptz;
begin
  profile := website_profile_review.lock_owner(p_expected_updated_at);
  old_version := profile.updated_at;
  select revision into previous_scope from public.professional_scope_reviews where trainer_profile_id = profile.id;
  if jsonb_typeof(p_routine) is distinct from 'object' or octet_length(p_routine::text) > 32768
     or coalesce(jsonb_typeof(p_routine->'services'), '') <> 'array'
     or jsonb_array_length(p_routine->'services') > 100 then raise exception 'invalid_routine_fields'; end if;
  select * into changes from jsonb_to_record(p_routine) as r(
    status text, availability text[], min_cents int, max_cents int, basis text, currency text, contact boolean);
  if coalesce(changes.status, '') not in ('accepting','waitlist','not_accepting')
     or changes.availability is null or not (changes.availability <@ array['mornings','afternoons','evenings','weekends'])
     or not website_profile_review.valid_price(changes.min_cents, changes.max_cents, changes.basis, changes.currency, changes.contact)
    then raise exception 'invalid_routine_fields'; end if;

  update public.trainer_profiles set client_acceptance_status = changes.status,
    accepting_clients = changes.status <> 'not_accepting', typical_availability = changes.availability,
    marketplace_price_min_cents = changes.min_cents, marketplace_price_max_cents = changes.max_cents,
    marketplace_pricing_basis = changes.basis, marketplace_currency_code = changes.currency, contact_for_pricing = changes.contact
  where id = profile.id and (client_acceptance_status, accepting_clients, typical_availability, marketplace_price_min_cents,
    marketplace_price_max_cents, marketplace_pricing_basis, marketplace_currency_code, contact_for_pricing)
    is distinct from (changes.status, changes.status <> 'not_accepting', changes.availability, changes.min_cents,
      changes.max_cents, changes.basis, changes.currency, changes.contact);
  for item in select value from jsonb_array_elements(p_routine->'services') loop
    service := jsonb_populate_record(null::public.trainer_service_offerings, item);
    if not website_profile_review.valid_price(service.price_min_cents, service.price_max_cents, service.pricing_basis,
       service.currency_code, service.contact_for_pricing)
       or not exists(select 1 from public.trainer_service_offerings s where s.id = service.id and s.trainer_profile_id = profile.id)
       then raise exception 'invalid_routine_service'; end if;
    update public.trainer_service_offerings s set
      price_min_cents = service.price_min_cents, price_max_cents = service.price_max_cents,
      pricing_basis = service.pricing_basis, currency_code = service.currency_code, contact_for_pricing = service.contact_for_pricing
    where s.id = service.id and s.trainer_profile_id = profile.id
      and (s.price_min_cents, s.price_max_cents, s.pricing_basis, s.currency_code, s.contact_for_pricing)
        is distinct from (service.price_min_cents, service.price_max_cents, service.pricing_basis, service.currency_code, service.contact_for_pricing);
  end loop;

  select p.* into profile from public.trainer_profiles p where p.id = profile.id;
  select revision into current_scope from public.professional_scope_reviews where trainer_profile_id = profile.id;
  if profile.profile_live is not true or profile.verification_status::text is distinct from 'verified'
     or current_scope is distinct from previous_scope then raise exception 'unexpected_routine_review_change'; end if;
  -- A routine transaction changes only fields excluded from a pending material review.
  update website_profile_review.revisions set base_version = profile.updated_at
  where profile_id = profile.id and status = 'pending' and base_version = old_version;
  return jsonb_build_object('id', profile.id, 'updated_at', profile.updated_at);
end;
$$;

create function website_profile_review.patch_record(p_kind text, p_owner uuid, p_profile uuid, p_value jsonb)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare relation text; allowed text[]; record_id uuid; where_owner text;
  columns text; expressions text; assignments text; existing jsonb;
begin
  case p_kind
    when 'profile' then
      relation := 'trainer_profiles'; record_id := p_profile; where_owner := 'user_id';
      allowed := string_to_array('public_display_name professional_title public_headline best_fit_summary bio years_experience marketplace_goal_tags experience_levels_served coaching_approach service_boundaries consultation_expectations location_city location_state country_code postal_code modality availability_details website_url social_links languages', ' ');
    when 'photo' then
      relation := 'users'; record_id := p_owner; where_owner := 'id';
      allowed := array['profile_photo_url','profile_photo_storage_path'];
    when 'location' then
      relation := 'trainer_locations'; record_id := (p_value->>'id')::uuid; where_owner := 'trainer_profile_id';
      allowed := string_to_array('id location_name location_city location_state country_code postal_code service_radius_meters service_radius_miles is_primary', ' ');
    when 'service' then
      relation := 'trainer_service_offerings'; record_id := (p_value->>'id')::uuid; where_owner := 'trainer_profile_id';
      allowed := string_to_array('id name description service_mode duration_minutes price_min_cents price_max_cents pricing_basis currency_code contact_for_pricing is_active sort_order intended_for included_items delivery_cadence minimum_commitment consultation_type additional_costs_note', ' ');
    when 'credential' then
      relation := 'certifications'; record_id := (p_value->>'id')::uuid; where_owner := 'trainer_profile_id';
      allowed := string_to_array('id cert_name issuing_body cert_org credential_type credential_number cert_id issue_date expiration_date expiry_date document_url supporting_reference_url credential_country_code credential_jurisdiction public_display is_active', ' ');
    else raise exception 'unknown_review_section';
  end case;
  if jsonb_typeof(p_value) <> 'object' or exists(select from jsonb_object_keys(p_value) key where not key = any(allowed))
    then raise exception 'invalid_review_fields'; end if;
  record_id := coalesce(record_id, gen_random_uuid());
  execute format('select to_jsonb(r) from public.%I r where r.id = $1', relation) into existing using record_id;
  if existing is not null and (existing->>where_owner)::uuid is distinct from
    (case when p_kind in ('photo','profile') then p_owner else p_profile end) then raise exception 'review_record_unavailable'; end if;
  if existing is null and p_kind in ('profile','photo') then raise exception 'review_record_unavailable'; end if;
  p_value := p_value || jsonb_build_object('id', record_id);
  if p_kind in ('location','service','credential') then p_value := p_value || jsonb_build_object('trainer_profile_id', p_profile); end if;

  if p_kind = 'service' and existing is not null then
    -- Retain any newer routine price supplied while the description was under review.
    p_value := p_value - array['price_min_cents','price_max_cents','pricing_basis','currency_code','contact_for_pricing'];
  end if;
  if existing is not null and not exists(select from jsonb_each(p_value) j where existing->j.key is distinct from j.value)
    then return record_id; end if;
  if p_kind = 'credential' then
    -- Profile review never verifies evidence. Old verification cannot attach to new evidence.
    if existing is not null and exists (
      select from jsonb_each(p_value - array['public_display','is_active']) j where existing->j.key is distinct from j.value
    ) then
      p_value := p_value || jsonb_build_object('verification_status','pending','verified_at',null,'revoked_at',null);
    elsif existing is null then
      p_value := p_value || jsonb_build_object('verification_status','pending');
    end if;
  end if;
  select string_agg(format('%I', key), ','),
    string_agg(format('(jsonb_populate_record(null::public.%I,$1)).%I', relation,key), ','),
    string_agg(format('%I = (jsonb_populate_record(null::public.%I,$1)).%I', key,relation,key), ',')
    into columns, expressions, assignments from jsonb_object_keys(p_value) key;
  if existing is null then
    execute format('insert into public.%I (%s) select %s', relation, columns, expressions) using p_value;
  else
    execute format('update public.%I set %s where id = $2', relation, assignments) using p_value, record_id;
  end if;
  return record_id;
end;
$$;

create function public.marketplace_request_website_profile_review(p_expected_updated_at timestamptz, p_proposal jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare profile public.trainer_profiles; scope_version bigint; review_id uuid; item jsonb; evidence_path text;
begin
  profile := website_profile_review.lock_owner(p_expected_updated_at);
  if jsonb_typeof(p_proposal) is distinct from 'object' or octet_length(p_proposal::text) > 131072
     or (p_proposal->>'attestationVersion') is distinct from '2026-08-20'
     or jsonb_typeof(p_proposal->'profile') is distinct from 'object'
     or exists(select from unnest(array['categories','services','credentials']) section where jsonb_typeof(p_proposal->section) is distinct from 'array')
     then raise exception 'invalid_review_fields'; end if;
  if jsonb_typeof(p_proposal->'photo') = 'object' then
    evidence_path := p_proposal#>>'{photo,profile_photo_storage_path}';
    if evidence_path is null and p_proposal#>>'{photo,profile_photo_url}' is not null then raise exception 'invalid_review_photo'; end if;
    if evidence_path is not null and (
      not starts_with(evidence_path, auth.uid()::text || '/') or evidence_path like '%..%'
      or not exists(select 1 from storage.objects where bucket_id = 'profile-photos' and name = evidence_path)
      or not coalesce(p_proposal#>>'{photo,profile_photo_url}' =
        'https://cnfqpfynjpwlzdtblzps.supabase.co/storage/v1/object/public/profile-photos/' || evidence_path, false)
    ) then raise exception 'invalid_review_photo'; end if;
  end if;
  for item in select value from jsonb_array_elements(p_proposal->'credentials') loop
    evidence_path := item->>'document_url';
    if evidence_path is not null and not exists (
      select 1 from public.certifications c where c.id = (item->>'id')::uuid
        and coalesce(c.trainer_profile_id,c.trainer_id) = profile.id and c.document_url = evidence_path
    ) and (not starts_with(evidence_path, auth.uid()::text || '/') or evidence_path like '%..%'
      or not exists(select 1 from storage.objects where bucket_id = 'credential-documents' and name = evidence_path)) then
      raise exception 'invalid_review_credential';
    end if;
  end loop;
  select revision into scope_version from public.professional_scope_reviews where trainer_profile_id = profile.id;
  if scope_version is null then raise exception 'website_profile_unavailable'; end if;
  insert into website_profile_review.revisions as r(profile_id, base_version, scope_revision, proposal)
  values(profile.id, profile.updated_at, scope_version,
    jsonb_set(p_proposal, '{profile}', (p_proposal->'profile') -
      array['accepting_clients','client_acceptance_status','typical_availability','marketplace_price_min_cents',
      'marketplace_price_max_cents','marketplace_pricing_basis','marketplace_currency_code','contact_for_pricing']))
  on conflict(profile_id) where status = 'pending' do update set id = gen_random_uuid(),
    proposal = excluded.proposal, base_version = excluded.base_version, scope_revision = excluded.scope_revision,
    created_at = now()
  returning r.id into review_id;
  return jsonb_build_object('id', review_id, 'updated_at', profile.updated_at);
end;
$$;

create function public.marketplace_current_website_profile_review()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('status', r.status, 'submitted_at', r.created_at, 'decided_at', r.decided_at)
  from website_profile_review.revisions r
  join public.trainer_profiles p on p.id = r.profile_id
  join public.users u on u.id = p.user_id
  where u.auth_id = auth.uid() and u.is_active
  order by (r.status = 'pending') desc, r.created_at desc limit 1;
$$;

create function public.marketplace_list_website_profile_reviews()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(queue) order by queue.created_at), '[]')
  from (
    select r.id, r.profile_id, r.created_at, p.public_display_name, p.public_slug, r.proposal,
      jsonb_build_object(
        'profile', (select coalesce(jsonb_object_agg(j.key,j.value),'{}')
          from jsonb_each(to_jsonb(p)) j where (r.proposal->'profile') ? j.key),
        'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', c.name, 'is_primary', l.is_primary,
          'primary_specialty', l.primary_specialty, 'secondary_specialties', l.secondary_specialties)),'[]')
          from public.trainer_services l join public.service_categories c on c.id = l.service_category_id where l.trainer_profile_id = p.id),
        'services', (select coalesce(jsonb_agg(to_jsonb(s) - array['created_at','updated_at','trainer_profile_id']),'[]')
          from public.trainer_service_offerings s where s.trainer_profile_id = p.id),
        'credentials', (select coalesce(jsonb_agg(jsonb_build_object('name', c.cert_name, 'issuer', c.issuing_body,
          'verification_status', c.verification_status, 'expiration_date', c.expiration_date)),'[]')
          from public.certifications c where coalesce(c.trainer_profile_id,c.trainer_id) = p.id and c.is_active)
      ) as current,
      (p.updated_at is distinct from r.base_version or s.revision is distinct from r.scope_revision) as stale
    from website_profile_review.revisions r
    join public.trainer_profiles p on p.id = r.profile_id
    left join public.professional_scope_reviews s on s.trainer_profile_id = r.profile_id
    where r.status = 'pending'
    order by r.created_at limit 100
  ) queue;
$$;

create function public.marketplace_decide_website_profile_review(p_id uuid, p_decision text, p_checks jsonb, p_reviewer text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare profile public.trainer_profiles; revision website_profile_review.revisions; current_scope bigint;
  item jsonb; payload jsonb; category_id uuid; kept_categories uuid[] := '{}';
  kept_services uuid[] := '{}'; kept_credentials uuid[] := '{}';
begin
  if p_decision is null or p_decision not in ('approved','rejected')
     or length(trim(coalesce(p_note,''))) not between 10 and 2000
     or length(trim(coalesce(p_reviewer,''))) not between 3 and 200 then raise exception 'invalid_review_decision'; end if;
  select p.* into profile from public.trainer_profiles p
  join website_profile_review.revisions r on r.profile_id = p.id where r.id = p_id for update of p;
  select * into revision from website_profile_review.revisions where id = p_id and status = 'pending' for update;
  if not found then raise exception 'website_review_changed'; end if;
  if p_decision = 'approved' then
    select s.revision into current_scope from public.professional_scope_reviews s where s.trainer_profile_id = profile.id for update;
    if current_scope is distinct from revision.scope_revision or profile.updated_at is distinct from revision.base_version
      or profile.profile_live is not true or profile.verification_status::text is distinct from 'verified'
      or not exists(select 1 from public.marketplace_website_professionals_v1 p where p.professional_id = profile.id) then
      raise exception 'website_review_changed';
    end if;
    payload := revision.proposal;
    perform website_profile_review.patch_record('profile',profile.user_id,profile.id,payload->'profile');
    if jsonb_typeof(payload->'photo') = 'object' then
      perform website_profile_review.patch_record('photo',profile.user_id,profile.id,payload->'photo');
    end if;
    if jsonb_typeof(payload->'location') = 'object' then
      perform website_profile_review.patch_record('location',profile.user_id,profile.id,payload->'location');
    end if;
    if jsonb_array_length(payload->'categories') not between 1 and 3
       or (select count(*) from jsonb_array_elements(payload->'categories') c where (c->>'is_primary')::boolean) <> 1
       then raise exception 'invalid_review_categories'; end if;
    -- Remove or demote the old featured category before setting a new one.
    update public.trainer_services s set is_primary = false where s.trainer_profile_id = profile.id and s.is_primary
      and not exists(select 1 from jsonb_array_elements(payload->'categories') c
        where (c->>'service_category_id')::uuid = s.service_category_id and (c->>'is_primary')::boolean);
    for item in select value from jsonb_array_elements(payload->'categories') loop
      category_id := (item->>'service_category_id')::uuid;
      if category_id is null or category_id = any(kept_categories) or not coalesce(public.launch_category_allowed(category_id),false)
        or not coalesce(public.category_specialties_valid(category_id, item->>'primary_specialty',
          array(select jsonb_array_elements_text(item->'secondary_specialties'))),false) then raise exception 'invalid_review_categories'; end if;
      insert into public.trainer_services(trainer_profile_id,service_category_id,is_primary,primary_specialty,secondary_specialties,specialty_status)
      values(profile.id,category_id,(item->>'is_primary')::boolean,item->>'primary_specialty',
        array(select jsonb_array_elements_text(item->'secondary_specialties')),'complete')
      on conflict (trainer_profile_id,service_category_id) do update set is_primary = excluded.is_primary,
        primary_specialty = excluded.primary_specialty, secondary_specialties = excluded.secondary_specialties,
        specialty_status = excluded.specialty_status
      where (trainer_services.is_primary,trainer_services.primary_specialty,trainer_services.secondary_specialties,trainer_services.specialty_status)
        is distinct from (excluded.is_primary,excluded.primary_specialty,excluded.secondary_specialties,excluded.specialty_status);
      kept_categories := array_append(kept_categories,category_id);
    end loop;
    update public.professional_offerings set status = 'paused'
      where trainer_profile_id = profile.id and service_category_id <> all(kept_categories) and status = 'active';
    delete from public.trainer_services where trainer_profile_id = profile.id and service_category_id <> all(kept_categories);
    for item in select value from jsonb_array_elements(payload->'services') loop
      kept_services := array_append(kept_services,website_profile_review.patch_record('service',profile.user_id,profile.id,item));
    end loop;
    for item in select value from jsonb_array_elements(payload->'credentials') loop
      kept_credentials := array_append(kept_credentials,website_profile_review.patch_record('credential',profile.user_id,profile.id,item));
    end loop;
    update public.trainer_service_offerings set is_active = false
      where trainer_profile_id = profile.id and id <> all(kept_services) and is_active;
    update public.certifications set is_active = false
      where coalesce(trainer_profile_id,trainer_id) = profile.id and id <> all(kept_credentials) and is_active;
    select s.revision into current_scope from public.professional_scope_reviews s where s.trainer_profile_id = profile.id;
    perform public.review_launch_scope(profile.id,current_scope,'approved',p_checks,p_reviewer,p_note);
    if not exists(select 1 from public.marketplace_website_professionals_v1 p where p.professional_id = profile.id)
      then raise exception 'website_review_would_unpublish'; end if;
  end if;
  update website_profile_review.revisions set status = p_decision, decided_at = now(), reviewer = p_reviewer, note = p_note
    where id = p_id;
end;
$$;

revoke all on all functions in schema website_profile_review from public, anon, authenticated;
revoke all on function public.marketplace_save_website_routine(timestamptz,jsonb),
  public.marketplace_request_website_profile_review(timestamptz,jsonb), public.marketplace_current_website_profile_review(),
  public.marketplace_list_website_profile_reviews(), public.marketplace_decide_website_profile_review(uuid,text,jsonb,text,text)
  from public, anon, authenticated;
grant execute on function public.marketplace_save_website_routine(timestamptz,jsonb),
  public.marketplace_request_website_profile_review(timestamptz,jsonb), public.marketplace_current_website_profile_review() to authenticated;
grant execute on function public.marketplace_list_website_profile_reviews(),
  public.marketplace_decide_website_profile_review(uuid,text,jsonb,text,text) to service_role;
notify pgrst, 'reload schema';
commit;
