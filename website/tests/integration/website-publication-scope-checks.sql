-- Reuse the same synthetic coach as the runtime integration suite. Roll back
-- the state changes so the existing profile and notification tests are unchanged.
begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $$
declare
  coach constant uuid := '11111111-1111-4111-8111-111111111111';
  reporter_auth constant uuid := '77777777-7777-4777-8777-777777777777';
  reporter constant uuid := '99999999-9999-4999-8999-999999999999';
  listed jsonb;
  report_id uuid;
begin
  if (select to_jsonb(w) - 'consultation_scope_ready' from public.marketplace_website_professionals_v1 w where professional_id=coach)
    is distinct from (select to_jsonb(a) from public.marketplace_public_professionals_v3 a where professional_id=coach)
    or not exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach and consultation_scope_ready) then
    raise exception 'Review-ready profiles should keep their original public fields and consultation status';
  end if;
  delete from public.professional_category_publications where trainer_profile_id=coach;
  select to_jsonb(w) into listed from public.marketplace_website_professionals_v1 w where professional_id=coach;
  if listed is null or listed->>'slug' <> 'runtime-professional' or listed->>'consultation_scope_ready' <> 'false'
    or listed #>> '{profile,service_categories,0,public_slug}' is distinct from 'personal-training'
    or public.launch_profile_allowed(coach) or exists(select 1 from public.marketplace_public_professionals_v3 where professional_id=coach) then
    raise exception 'An approved coach without app category approval should appear on the website only';
  end if;
  if listed::text like '%runtime-test@example.invalid%' or listed::text ~ '(auth_id|credential_number|profile_photo_storage_path|document_url)' then
    raise exception 'Private data entered the website projection';
  end if;
  insert into public.professional_public_slug_history(slug,professional_id) values ('runtime-previous',coach);
  if public.marketplace_website_resolve_public_slug('runtime-previous') is distinct from 'runtime-professional'
    or public.marketplace_resolve_public_slug('runtime-previous') is not null then
    raise exception 'The website canonical route should not change the app-gated alias';
  end if;
  insert into auth.users(id,email) values (reporter_auth,'publication-fixture@example.invalid');
  insert into public.users(id,auth_id,first_name,role) values (reporter,reporter_auth,'Synthetic reporter','client');
  perform set_config('request.jwt.claim.sub', reporter_auth::text, true);
  report_id := public.submit_professional_profile_report(coach,'misleading_profile','Synthetic website report fixture.','/professionals/runtime-professional/');
  if not exists(select 1 from public.reports where id=report_id and reporter_user_id=reporter and context->>'professional_profile_id'=coach::text) then
    raise exception 'A newly listed website profile must remain reportable';
  end if;
  update public.professional_scope_reviews set status='pending' where trainer_profile_id=coach;
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach)
    or public.marketplace_website_resolve_public_slug('runtime-previous') is not null then
    raise exception 'A pending scope review must hide both direct and old profile links';
  end if;
  begin
    perform public.submit_professional_profile_report(coach,'misleading_profile','Synthetic hidden profile report.','/professionals/runtime-professional/');
    raise exception 'Hidden website profile was reportable';
  exception when raise_exception then
    if sqlerrm <> 'Professional profile not found.' then raise; end if;
  end;
  update public.professional_scope_reviews set status='approved' where trainer_profile_id=coach;
  for i in 1..4 loop
    perform public.submit_professional_profile_report(coach,'misleading_profile','Synthetic website report fixture.','/professionals/runtime-professional/');
  end loop;
  begin
    perform public.submit_professional_profile_report(coach,'misleading_profile','Synthetic report above the rate limit.','/professionals/runtime-professional/');
    raise exception 'Website report rate limit was not enforced';
  exception when raise_exception then
    if sqlerrm <> 'Report limit reached. Try again later.' then raise; end if;
  end;
  update public.launch_categories set enabled=false where slug='personal_training';
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'A paused launch category must stay excluded';
  end if;
  update public.launch_categories set enabled=true where slug='personal_training';
  insert into public.marketplace_test_professionals values (coach,true);
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'A test-only professional must never appear';
  end if;
  delete from public.marketplace_test_professionals where trainer_profile_id=coach;
  update public.trainer_profiles set profile_live=false where id=coach;
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'A hidden profile must never appear';
  end if;
  update public.trainer_profiles set profile_live=true, verification_status='pending' where id=coach;
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'An unverified profile must never appear';
  end if;
  update public.trainer_profiles set verification_status='verified', deleted_at=clock_timestamp() where id=coach;
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'A deleted profile must never appear';
  end if;
  update public.trainer_profiles set deleted_at=null where id=coach;
  update public.users set is_active=false where id=(select user_id from public.trainer_profiles where id=coach);
  if exists(select 1 from public.marketplace_website_professionals_v1 where professional_id=coach) then
    raise exception 'An inactive account must never appear';
  end if;
end $$;
rollback;

begin;
set local role service_role;
do $$ begin
  if not exists(select 1 from public.marketplace_website_professionals_v1 where slug='runtime-professional')
    or has_table_privilege('anon','public.marketplace_website_professionals_v1','SELECT')
    or has_table_privilege('authenticated','public.marketplace_website_professionals_v1','SELECT')
    or has_function_privilege('authenticated','public.marketplace_website_resolve_public_slug(text)','EXECUTE')
    or has_function_privilege('anon','public.submit_professional_profile_report(uuid,text,text,text)','EXECUTE')
    or not has_function_privilege('authenticated','public.submit_professional_profile_report(uuid,text,text,text)','EXECUTE') then
    raise exception 'Only the website server should be able to read the projection and resolve profile alias routes';
  end if;
end $$;
rollback;
