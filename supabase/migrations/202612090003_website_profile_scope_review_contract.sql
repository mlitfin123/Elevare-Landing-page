begin;

alter table website_profile_review.revisions
  add column review_checks jsonb;

create function website_profile_review.approve_scope(
  p_profile_id uuid, p_scope_revision bigint, p_checks jsonb, p_reviewer text, p_note text
)
returns void language plpgsql set search_path = public, pg_temp as $$
declare entry record;
begin
  if jsonb_typeof(p_checks) is distinct from 'object'
     or not p_checks ?& array['identity','certifications','offerings'] then
    raise exception 'review_evidence_required';
  end if;
  for entry in select key,value from jsonb_each(p_checks) loop
    if entry.key not in ('identity','certifications','offerings')
       or jsonb_typeof(entry.value) <> 'string' or length(trim(entry.value #>> '{}')) not between 3 and 200 then
      raise exception 'review_evidence_required';
    end if;
  end loop;

  if to_regprocedure('public.review_launch_scope(uuid,bigint,text,jsonb,text,text,text,text)') is not null then
    execute 'select public.review_launch_scope($1,$2,''approved''::text,$3,$4,$5,null::text,null::text)'
      using p_profile_id,p_scope_revision,p_checks,p_reviewer,p_note;
  elsif to_regprocedure('public.review_launch_scope(uuid,bigint,boolean,boolean,boolean,text,text,text)') is not null then
    -- The site only approves nonclinical offerings here. A regulated claim
    -- must go through the existing review process with its legal reference.
    if exists(select 1 from public.professional_scope_reviews r where r.trainer_profile_id = p_profile_id
      and coalesce(to_jsonb(r)->>'regulated_claims', 'false') = 'true') then raise exception 'legal_scope_review_required'; end if;
    execute 'select public.review_launch_scope($1,$2,true,true,false,null::text,$3,$4)'
      using p_profile_id,p_scope_revision,p_reviewer,p_note;
  else
    raise exception 'scope_review_contract_unavailable';
  end if;
end;
$$;
revoke all on function website_profile_review.approve_scope(uuid,bigint,jsonb,text,text) from public, anon, authenticated;

do $migration$
declare definition text;
  review_call constant text := 'perform public.review_launch_scope(profile.id,current_scope,''approved'',p_checks,p_reviewer,p_note);';
  decision_write constant text := 'decided_at = now(), reviewer = p_reviewer, note = p_note';
begin
  definition := pg_get_functiondef('public.marketplace_decide_website_profile_review(uuid,text,jsonb,text,text)'::regprocedure);
  if position(review_call in definition) = 0 or position(decision_write in definition) = 0 then
    raise exception 'Unexpected website review writer';
  end if;
  definition := replace(definition, review_call,
    'perform website_profile_review.approve_scope(profile.id,current_scope,p_checks,p_reviewer,p_note);');
  execute replace(definition, decision_write, decision_write ||
    ', review_checks = case when p_decision = ''approved'' then p_checks else null end');
end $migration$;

notify pgrst, 'reload schema';
commit;
