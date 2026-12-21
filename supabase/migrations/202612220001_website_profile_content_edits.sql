begin;

-- Website presentation stays downstream of the existing approved listing.
-- The shared mobile profile and its scope/matching triggers remain unchanged.
alter table website_profile_listing.profile_details
  add column editor_content jsonb not null default '{}',
  add column editor_source jsonb not null default '{}';
alter table website_profile_review.revisions
  add column content_only boolean not null default false,
  add column superseded_fields text[] not null default '{}';

-- Compare each override to the underlying approved value it was based on.
-- An app-side change takes precedence over a website edit to the same field.
create function website_profile_listing.effective_content(p_source jsonb, p_content jsonb, p_base jsonb)
returns jsonb language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_object_agg(e.key,e.value), '{}'::jsonb)
  from jsonb_each(p_content) e
  where e.key in ('bio','coaching_style','languages','availability_details')
    and coalesce(p_source->e.key,'null'::jsonb) = p_base->e.key;
$$;
revoke all on function website_profile_listing.effective_content(jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function website_profile_listing.effective_content(jsonb,jsonb,jsonb) to service_role;

create or replace view public.marketplace_website_professionals_v1 with (security_invoker = true) as
select p.professional_id, p.slug,
  p.profile
    || website_profile_listing.effective_content(p.profile,d.editor_content,d.editor_source)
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

create or replace function public.marketplace_current_website_profile_details()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('introduction', d.introduction, 'photo_path', d.photo_path,
    'photo_url', website_profile_listing.photo_url(d.photo_path), 'links', d.links,
    'content', website_profile_listing.effective_content(src.profile,d.editor_content,d.editor_source),
    'country', live.international->'country_code', 'region', live.international->'location_region',
    'location', case when website_profile_listing.same_region(d.location, live.international) then d.location end)
  from public.users u
  join public.trainer_profiles p on p.user_id = u.id
  join public.marketplace_website_professionals_v1 live on live.professional_id = p.id
  join website_profile_listing.marketplace_public_professionals_v3 src on src.professional_id = p.id
  left join website_profile_listing.profile_details d on d.profile_id = live.professional_id
  where u.auth_id = auth.uid() and u.is_active;
$$;

-- Fold accents and compatibility forms for comparisons only. Store the actual
-- spelling. Preserve clause boundaries and negation when comparing claims.
create function website_profile_review.fold(p_value text)
returns text language sql immutable set search_path = pg_catalog as $$
  select translate(lower(normalize(coalesce(p_value,''), NFKC)),
    'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn');
$$;

create function website_profile_review.classify_text(p_before text, p_after text)
returns text language plpgsql immutable set search_path = pg_catalog as $$
declare
  value text := website_profile_review.fold(p_after);
  old_value text := website_profile_review.fold(p_before);
  clause text; approved text[]; pos integer; hidden boolean;
begin
  if p_before is not distinct from p_after then return 'unchanged'; end if;
  hidden := value ~ U&'[\200B-\200F\202A-\202E\2060-\206F\FEFF]';
  if hidden then
    value := regexp_replace(value, U&'[\200B-\200F\202A-\202E\2060-\206F\FEFF]', '', 'g');
  end if;
  -- Never publish or queue contact details or solicitations as profile prose.
  if value ~ '(@|https?([[:space:]]*:|[[:space:]]*//)|www[.]|[[:alnum:]-]+[.](com|org|net|edu|io|me|co|app|fit|br|mx|es|pt|link|'
    'info|biz|us|gg|ly|tv|coach|health|online|pro|xyz|dev|site|studio|live|store|bio|club|fitness|gym|training|business|life|'
    'work|page|today|world|ca|uk|ar|cl|uy|au|pe|ec)\M)'
    or value ~ '([0-9][[:space:]().+-]*){7,}[0-9]'
    or value ~ '\m(whats[[:space:]]*app|telegram|onlyfans|linktree|venmo|cash[[:space:]]*app|paypal|zelle|pix|dm me|'
      'direct message me|send me (a )?dm|message me (on|at)|find me on (instagram|facebook|tiktok)|follow me (on|at)|'
      'contactame (en|por)|escribeme (al|en|por)|me siga no|agende (direto|pelo)|contact me (on|at)|book (directly|outside)|'
      'pay me|manda(me)? (un |um )?(dm|direct)|chama (no|na)|me chama|fale comigo (no|pelo)|paga(me)? por|pague pelo|'
      'offline payments?|cash only|outside (of )?elevare|fuera de elevare|fora d[oa] elevare|contact me directly|'
      'contactame directamente|entre em contato direto|manda(me)? (un |uma )?(mensaje privado|mensagem privada)|link (in|na|'
      'en) (la )?bio)\M'
    or value ~ '\m(fuck(ing)?|bitch|puta|caralho|porra|porn(o|ografia)?|nudes|sexual services|servicios sexuales|'
      'servicos sexuais|escort services)\M'
    or value ~ '[<>]|\m[[:alnum:]-]+[.][[:alpha:]]{2,}[/][^[:space:]]+'
    or value ~ '\m(only fans|servicos eroticos|servicios eroticos|pornographic|pornografico|send nudes)\M' then
    return 'blocked';
  end if;

  if hidden then return 'review'; end if;
  -- Keep qualifications with internal punctuation inside a single clause.
  -- A previously approved M.D. still matches when a different sentence changes.
  value := regexp_replace(regexp_replace(value, '\md[.]p[.]t\M', 'dpt', 'g'), '\m(ph|m|r)[.][ ]*(d|n)\M', '\1\2', 'g');
  old_value := regexp_replace(regexp_replace(old_value, '\md[.]p[.]t\M', 'dpt', 'g'), '\m(ph|m|r)[.][ ]*(d|n)\M', '\1\2', 'g');

  -- Consume one matching clause at a time. Repeating a previously approved
  -- claim in a new context, changing a number or deleting "not" is a new claim.
  approved := regexp_split_to_array(trim(regexp_replace(old_value,'[[:blank:]]+',' ','g')), '[[:space:]]*[.!?;•\n\r]+[[:space:]]*');
  foreach clause in array regexp_split_to_array(trim(regexp_replace(value,'[[:blank:]]+',' ','g')), '[[:space:]]*[.!?;•\n\r]+[[:space:]]*') loop
    if clause = '' then continue; end if;
    pos := array_position(approved,clause);
    if pos is not null then approved[pos] := null; continue; end if;
    -- Common descriptions of respectful coaching are not medical claims.
    clause := regexp_replace(clause,'\mtreat (my |all |each )?(clients?|people|person|athletes?) (with respect|with kindness|like family)\M|\mtrato de\M',' ','g');
    clause := trim(regexp_replace(clause,'[^a-z0-9%#]+',' ','g'));
    -- Qualifications, professional titles, registries, new areas of practice.
    if clause ~ '\m(certifi[a-z]*|credencial[a-z]*|credential[a-z]*|licens[a-z]*|licenc[a-z]*|accredit[a-z]*|acreditad[oa]s?|'
      'diplom[a-z]*|qualificad[oa]|qualified|graduad[oa]|titulad[oa]|titulo (de|em|en)|formad[oa] em|formacao em|pos gradu[a-z]*|'
      'especializa[a-z]*|especialidad(es)?|especialidade(s)?|especialist[a-z]*|speciali[sz][a-z]*|profissional registrad[oa]|'
      'registered (trainer|coach|dietitian|professional|member|practitioner|counselor|psychologist|therapist)|board certified|'
      'degree(s)?|diploma|diplomado|registered (nurse|dietitian)|bachelor[a-z]*|master s|masters in|mestrad[oa]|maestria|'
      'doutorad[oa]|doctorad[oa]|phd|md|dpt|rn|lpn|rdn?|cpt|cscs|nasm|issa|acsm|ace certified|cref(ito)?|crn|crm|crp|terapeuta|'
      'therapist|doctor[a]?|doutor[a]?|dr[a]?|enfermeir[oa]|enfermer[oa]|nurse|physician|surgeon|kinesiolog[a-z]*|'
      'endocrinolog[a-z]*|dieti[tc]ian|dietista|nutri(cionista|tionist)|fisioterap[a-z]*|physiotherap[a-z]*|psicolog[a-z]*|'
      'psycholog[a-z]*|chiropract[a-z]*|quiropr[a-z]*)\M'
      or clause ~ '\m(personal trainer|entrenador(a)? personal|preparador(a)? fisic[oa]|(pilates|yoga) (teacher|instructor)|'
        'instrutor(a)? de (pilates|yoga)|instructor(a)? de (pilates|yoga)|cert (in|from)|licensed|qualified as|accredited by|'
        'board member|msc|mba|dpt|d p t|oab|crn[0-9]+|cref[0-9]+|dietolog[a-z]*|nutriolog[a-z]*|nutrologo|naturopath[a-z]*|'
        'counsell?or|psychotherap[a-z]*|psicoterap[a-z]*|acupunctur[a-z]*|acupuntur[a-z]*|osteopat[a-z]*)\M'
      or clause ~ '\m(sports? nutrition|nutrition (specialist|therapy)|nutricao funcional|nutricion funcional|'
        'terapia nutricional|nutricion deportiva|nutricao esportiva|nutricao desportiva|clinical nutrition|nutri(cion|'
        'cao) clinica|nutrition (coach(ing)?|counseling|therapy|plans?)|nutritional (advice|counselling|plans?)|'
        'asesoria nutricional|consultoria nutricional|orientacao nutricional|dietas? (personalizadas?|terapeuticas?)|diet plans?|'
        'plan(es)? aliment[a-z]*|prescri[a-z]*|rehab(ilitation)?|reabilit[a-z]*|rehabilit[a-z]*|physical therapy|terapia (fisica|'
        'ocupacional)|sports medicine|medicina (deportiva|esportiva)|mental health (care|therapy|counseling)|medical (advice|'
        'care|professional|services)|medic[oa]s?|clinico|clinica|scope of practice|i (also )?(offer|provide) [a-z]+ (services|'
        'therapy)|ofrezco servicios|ofereco servicos)\M'
      -- Medical action or outcome claims. "Healthy", goals and experience
      -- alone are not assertions of a clinical qualification.
      or clause ~ '\m(diagnos[a-z]*|terapeutic[oa]s?|therapy|treat(s|ing|ment|ments|ed)?|cur(e|es|ing|a|as|ar|amos|o)|heal(s|ing|'
        'ed)?|reverse[sd]?|revert(ir|o|emos)|trat(o|amos|amento|amiento|ar|a)|terapia|prevenir (doencas|enfermedades)|(eliminate|'
        'relieve|resolve|fix) (your |back |chronic )?pain|alivio del dolor|eliminar a dor|curacao|terapias|atendimento clinico|'
        'recetas? medicas?|recuperacao de lesoes|recuperacion de lesiones)\M'
      or clause ~ '\m(manage|fix|cure|control|prevent|resolve|eliminate|tratar|controlar|reverter|reducir|curar)\M.*\m(disease|'
        'diabetes|hypertension|injur[a-z]*|pain|anxiety|depression|obesity|lesiones|lesoes|dolor|dor|doencas?|enfermedad[a-z]*|'
        'hipertens[a-z]*|ansiedad[a-z]*)\M'
      -- Promises, rankings, or a quantified outcome within a short period.
      or clause ~ '\m(guarantee[a-z]*|garant[a-z]*|prometo|prometemos|promis(e|es|ed)|no risk|risk free|no effort|'
        'without (exercise|dieting|effort)|sin esfuerzo|sem esforco|sem risco|sin riesgo|miracle|milagr[a-z]*|instant results|'
        'results (assured|in days)|resultados (imediatos|inmediatos|seguros|asegurados|certos|em dias|en dias)|number one|'
        'top rated|best (coach|trainer|in|personal trainer|professional|service|results)|number 1|no 1|melhor (treinador|'
        'personal)|mejor (entrenador|coach)|campe[a-z]*|champion|award winning)\M|#[ ]*1\M|100[ ]*%'
      or clause ~ '\m(weight loss|fat loss|lose weight|six pack|abs|perda de peso|perder peso|perdida de peso|emagre[a-z]*|'
        'adelgaza[a-z]*)\M.*\m(overnight|fast|rapid[a-z]*|in (a |one |two |three |[0-9]+ )?(days?|weeks?)|em [0-9]+ dias|'
        'en [0-9]+ dias)\M'
      or clause ~ '\m(lose|drop|shed|gain|burn|perca|perder|pierde|baja|emagre[cz][a-z]*|adelgaza[a-z]*|ganhe|gana|'
        'transform[a-z]*|result[a-z]*)\M.*[0-9]+[ ]*(lbs?|pounds?|kg|kilos?|quilos?|cm|%|dias?|days?|weeks?|semanas?|meses|months?)'
      or clause ~ '[0-9]+[ ]*(lbs?|pounds?|kg|kilos?|quilos?|cm|%).*[0-9]+[ ]*(dias?|days?|weeks?|semanas?|meses|months?)'
    then return 'review'; end if;
  end loop;
  -- Fail closed on hidden formatting, unsupported scripts and fragmented
  -- high-risk statements rather than interpreting ambiguous text as safe.
  if value ~ '[^[:print:][:space:]]'
    or value ~ '[а-яΑ-ωא-תء-ي一-龥]'
    or value ~ '\m(sports?[\n.;]+[ ]*nutrition|nutri(cion|cao)[\n.;]+[ ]*(esportiva|deportiva|desportiva))\M'
    then return 'review'; end if;
  return 'routine';
end;
$$;

-- Database clients may call RPCs directly. Use a narrow allowlist and the
-- current public text, never a client-supplied "before" value or risk flag.
create function website_profile_review.split_content(p_current jsonb, p_changes jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog as $$
declare
  field record; old_value jsonb; label jsonb; val jsonb; risk text; verdict text;
  live jsonb := '{}'; staged jsonb := '{}';
begin
  if jsonb_typeof(p_changes) is distinct from 'object' or
    (p_changes - array['bio','website_introduction','coaching_approach','availability_details','languages']) <> '{}' then
    raise exception 'invalid_website_content';
  end if;
  for field in select * from jsonb_each(p_changes) loop
    old_value := p_current->(case when field.key='coaching_approach' then 'coaching_style' else field.key end);
    val := field.value;
    if val is not distinct from old_value then continue; end if;
    verdict := 'routine';
    if field.key = 'languages' then
      if jsonb_typeof(val) <> 'array' or jsonb_array_length(val)>20 then raise exception 'invalid_website_content'; end if;
      for label in select value from jsonb_array_elements(val) loop
        if jsonb_typeof(label) <> 'string' or length(trim(label #>> '{}')) not between 1 and 60 then
          raise exception 'invalid_website_content';
        end if;
        if old_value @> jsonb_build_array(label) then continue; end if;
        risk := website_profile_review.classify_text('',label #>> '{}');
        if risk='blocked' then raise exception 'website_content_blocked'; end if;
        if risk='review' or website_profile_review.fold(trim(label #>> '{}')) !~
          '^(en|es|pt|pt-br|es-419|en-us|en-gb|english|ingles|spanish|espanol|espanhol|portuguese|portugues|brazilian portuguese|'
            'portugues (do brasil|brasileiro|\(brasil\))|french|frances|francais|italian|italiano|german|aleman|alemao|deutsch|'
            'russian|ruso|russo|mandarin|mandarim|chinese|chino|chines|cantonese|cantones|other|otro|outro|arabic|arabe|japanese|'
            'japones|hindi|korean|coreano|dutch|holandes|polish|polaco|polones|turkish|turco|hebrew|hebreo|hebraico|asl|libras|'
            'american sign language|haitian creole|creole|catalan|catala|ukrainian|ucraniano|tagalog|vietnamese|vietnamita|urdu|'
            'punjabi|bengali|greek|griego|grego|swedish|sueco)$'
          then verdict := 'review'; end if;
      end loop;
    else
      if jsonb_typeof(val) <> 'string' or length(val #>> '{}') >
        (case field.key when 'bio' then 4000 when 'website_introduction' then 280 else 1200 end) then
        raise exception 'invalid_website_content';
      end if;
      val := to_jsonb(trim(val #>> '{}'));
      if field.key='bio' and (val #>> '{}') !~ '[[:alnum:]]' then raise exception 'invalid_website_content'; end if;
      if coalesce(old_value #>> '{}','') = val #>> '{}' then continue; end if;
      verdict := website_profile_review.classify_text(old_value #>> '{}',val #>> '{}');
      if verdict='blocked' then raise exception 'website_content_blocked'; end if;
    end if;
    if verdict='review' then staged := staged || jsonb_build_object(field.key,val);
    else live := live || jsonb_build_object(field.key,val); end if;
  end loop;
  return jsonb_build_object('live',live,'review',staged);
end;
$$;

-- For a newly approved shared field, discard its website override. A newer
-- routine edit is excluded from the approval payload before this function runs.
create function website_profile_review.write_content(p_id uuid, p_fields jsonb, p_approval boolean)
returns void language plpgsql set search_path = pg_catalog as $$
declare
  field record; source jsonb; k text; content jsonb := '{}'; base jsonb := '{}';
  intro text; remove_keys text[] := '{}';
begin
  if p_fields = '{}' then return; end if;
  if not p_approval then
    select p.profile into strict source from website_profile_listing.marketplace_public_professionals_v3 p
      where p.professional_id=p_id;
  end if;
  for field in select * from jsonb_each(p_fields) loop
    if field.key='website_introduction' then
      intro := nullif(trim(field.value #>> '{}'),'');
    elsif field.key in ('bio','languages','availability_details','coaching_approach') then
      k := case when field.key='coaching_approach' then 'coaching_style' else field.key end;
      if p_approval then remove_keys := array_append(remove_keys,k);
      else
        content := content || jsonb_build_object(k,field.value);
        base := base || jsonb_build_object(k,source->k);
      end if;
    end if;
  end loop;
  if content='{}' and cardinality(remove_keys)=0 and not (p_fields ? 'website_introduction') then return; end if;
  insert into website_profile_listing.profile_details as d(profile_id,editor_content,editor_source,introduction)
  values(p_id,content,base,intro)
  on conflict(profile_id) do update set
    editor_content = (d.editor_content - remove_keys) || excluded.editor_content,
    editor_source = (d.editor_source - remove_keys) || excluded.editor_source,
    introduction = case when p_fields ? 'website_introduction' then excluded.introduction else d.introduction end;
end;
$$;

-- Keep legacy tabs from publishing unclassified introductions or reusing an
-- old review form to silently replace a newer proposal. Keep signatures,
-- photo, link and location validation, evidence checks and grants intact.
do $migration$
declare
  definition text; first_pos integer; last_pos integer;
begin
  definition := replace(pg_get_functiondef('public.marketplace_save_website_profile_details(timestamptz,jsonb)'::regprocedure), E'\r\n', E'\n');
  first_pos := strpos(definition, '    if jsonb_typeof(p_details->''introduction'')');
  last_pos := strpos(definition, '    details.introduction := nullif(value,'''');');
  if first_pos=0 or last_pos<=first_pos then raise exception 'Unexpected introduction writer'; end if;
  execute left(definition,first_pos-1) || $code$
    if jsonb_typeof(p_details->'introduction') <> 'string' or length(value)>280
      or website_profile_review.classify_text(details.introduction,value) in ('review','blocked') then
      raise exception 'website_introduction_requires_review';
    end if;
    update website_profile_review.revisions r
      set superseded_fields = array_append(r.superseded_fields,'website_introduction')
      where r.profile_id=profile.id and r.status='pending' and r.proposal->'profile' ? 'website_introduction'
        and not ('website_introduction'=any(r.superseded_fields))
        and details.introduction is distinct from nullif(value,'');
$code$ || substr(definition,last_pos);

  definition := replace(pg_get_functiondef('public.marketplace_request_website_profile_review(timestamptz,jsonb)'::regprocedure), E'\r\n', E'\n');
  first_pos := strpos(definition, '  on conflict(profile_id) where status = ''pending''');
  last_pos := strpos(definition, '  returning r.id into review_id;');
  if first_pos=0 or last_pos<=first_pos or strpos(definition,'  insert into website_profile_review.revisions as r')=0
    then raise exception 'Unexpected website review writer'; end if;
  -- A second full snapshot cannot safely overwrite pending category or
  -- credential edits. The new RPC merges individual text fields explicitly.
  execute replace(left(definition,first_pos-1) || substr(definition,last_pos),
    '  insert into website_profile_review.revisions as r', $code$
  if exists (select 1 from website_profile_review.revisions where profile_id=profile.id and status='pending') then
    raise exception 'website_review_already_pending';
  end if;
  perform website_profile_review.split_content(
    (select live.profile from public.marketplace_website_professionals_v1 live where live.professional_id=profile.id),
    (select coalesce(jsonb_object_agg(key,coalesce(nullif(value,'null'::jsonb),'""'::jsonb)),'{}'::jsonb)
       from jsonb_each(p_proposal->'profile')
       where key in ('bio','website_introduction','coaching_approach','availability_details','languages')));
  insert into website_profile_review.revisions as r$code$);
end $migration$;

create function public.marketplace_save_website_edits(p_expected_updated_at timestamptz, p_edits jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  profile public.trainer_profiles; pending website_profile_review.revisions;
  scope_before bigint; scope_after bigint; current_content jsonb; split jsonb; immediate jsonb; staged jsonb;
  proposed jsonb; review_id uuid; changed boolean; changed_keys text[]; pricing_result jsonb;
  review_fields constant text[] := array['bio','coaching_approach','languages','availability_details','website_introduction'];
begin
  profile := website_profile_review.lock_owner(p_expected_updated_at);
  select live.profile into current_content from public.marketplace_website_professionals_v1 live where live.professional_id=profile.id;
  if not found then raise exception 'website_profile_unavailable'; end if;
  select revision into scope_before from public.professional_scope_reviews where trainer_profile_id=profile.id for update;
  if not found then raise exception 'website_profile_unavailable'; end if;
  select r.* into pending from website_profile_review.revisions r where r.profile_id=profile.id and r.status='pending' for update;
  if jsonb_typeof(p_edits) is distinct from 'object' or octet_length(p_edits::text)>196608
     or (p_edits-array['content','routine','proposal','attestationVersion']) <> '{}'
     or (p_edits ? 'proposal' and jsonb_typeof(p_edits->'proposal')<>'object') then
    raise exception 'invalid_website_content';
  end if;
  split := website_profile_review.split_content(current_content,coalesce(p_edits->'content','{}'));
  immediate := split->'live';
  staged := split->'review';
  if staged<>'{}' or p_edits ? 'proposal' then
    if (p_edits->>'attestationVersion') is distinct from '2026-08-20' then raise exception 'website_review_attestation_required'; end if;
    if pending.id is not null and p_edits ? 'proposal' then raise exception 'website_review_already_pending'; end if;
    if pending.id is not null and (pending.base_version is distinct from profile.updated_at
      or pending.scope_revision is distinct from scope_before) then raise exception 'website_review_changed'; end if;
  end if;

  -- Reuse all existing owner, price, service-ID and availability guards.
  -- A failed review submission rolls back routine writes as well.
  if p_edits ? 'routine' then
    pricing_result := public.marketplace_save_website_routine(profile.updated_at,p_edits->'routine');
  end if;
  changed := immediate<>'{}' or pricing_result is not null;
  if changed then
    perform website_profile_review.write_content(profile.id,immediate,false);
    -- A service-only price edit may not bump the parent row in every schema.
    update public.trainer_profiles set updated_at=clock_timestamp() where id=profile.id
      returning * into profile;
    select revision into scope_after from public.professional_scope_reviews where trainer_profile_id=profile.id;
    if scope_after is distinct from scope_before or profile.profile_live is not true or profile.verification_status::text is distinct from 'verified'
       or not exists (select 1 from public.marketplace_website_professionals_v1 live where live.professional_id=profile.id)
      then raise exception 'unexpected_routine_review_change'; end if;
    perform public.marketplace_queue_publication(profile.id);
    -- Preserve history. Only the specific fields superseded by this save
    -- are excluded at decision time. Never revive an already stale revision.
    if pending.id is not null and pending.base_version=p_expected_updated_at and pending.scope_revision=scope_before then
      select array(select jsonb_object_keys(immediate)) into changed_keys;
      update website_profile_review.revisions r set base_version=profile.updated_at,
        superseded_fields=array(select distinct k from unnest(r.superseded_fields || changed_keys) k
          where (r.proposal->'profile') ? k)
        where r.id=pending.id;
    end if;
  end if;

  if p_edits ? 'proposal' or staged<>'{}' then
    if pending.id is not null then
      -- Rotate the ID so an admin looking at an older text cannot approve
      -- a more recent claim without first seeing it.
      update website_profile_review.revisions r set id=gen_random_uuid(), created_at=clock_timestamp(),
        proposal=jsonb_set(r.proposal,'{profile}',(r.proposal->'profile') || staged),
        superseded_fields=array(select k from unnest(r.superseded_fields) k where not staged ? k)
      where r.id=pending.id returning r.id into review_id;
    else
      proposed := coalesce(p_edits->'proposal','{"profile":{},"services":[],"categories":[],"credentials":[]}'::jsonb);
      if jsonb_typeof(proposed->'profile') is distinct from 'object' then raise exception 'invalid_review_fields'; end if;
      -- Snapshot fields normalized by the editor are not instructions to
      -- republish unchanged text or to change a field the owner did not edit.
      proposed := jsonb_set(proposed,'{profile}',(select coalesce(jsonb_object_agg(j.key,j.value),'{}'::jsonb)
        from jsonb_each((proposed->'profile') - review_fields) j
        where to_jsonb(profile)->j.key is distinct from j.value) || staged)
        || jsonb_build_object('attestationVersion',p_edits->>'attestationVersion');
      review_id := (public.marketplace_request_website_profile_review(profile.updated_at,proposed)->>'id')::uuid;
      update website_profile_review.revisions set content_only=not (p_edits ? 'proposal') where id=review_id;
    end if;
  end if;
  return jsonb_build_object('id',profile.id,'updated_at',profile.updated_at,'published',changed,
    'review_requested',review_id is not null, 'review_fields', (select array(select jsonb_object_keys(staged))));
end;
$$;

-- Preserve the existing decision transaction and both deployed scope-review
-- signatures. Only the database can mark a revision content_only. Empty
-- arrays in a content-only submission must never deactivate related rows.
do $migration$
declare
  definition text;
  before_patch constant text := '    payload := revision.proposal;';
  after_patch constant text := '    if jsonb_typeof(payload->''photo'') = ''object'' then';
  before_scope constant text := '    select s.revision into current_scope from public.professional_scope_reviews s where s.trainer_profile_id = profile.id;';
  evidence constant text := 'perform website_profile_review.approve_scope(profile.id,current_scope,p_checks,p_reviewer,p_note);';
begin
  definition := replace(pg_get_functiondef('public.marketplace_decide_website_profile_review(uuid,text,jsonb,text,text)'::regprocedure),E'\r\n',E'\n');
  if strpos(definition,before_patch)=0 or strpos(definition,after_patch)=0 or strpos(definition,before_scope)=0
    or strpos(definition,evidence)=0 then raise exception 'Unexpected website decision contract'; end if;
  definition := replace(definition,before_patch,$code$
    payload := jsonb_set(revision.proposal,'{profile}',(revision.proposal->'profile') - revision.superseded_fields);
    if revision.content_only and ((payload->'profile')='{}' or not exists (
      select 1 from public.professional_scope_reviews s where s.trainer_profile_id=profile.id and s.status='approved'
    )) then raise exception 'website_review_changed'; end if;
    perform website_profile_review.write_content(profile.id,payload->'profile',true);
    payload := jsonb_set(payload,'{profile}',(payload->'profile') - 'website_introduction');
$code$);
  definition := replace(definition,after_patch,'    if not revision.content_only then' || E'\n' || after_patch);
  definition := replace(definition,before_scope,'    end if;' || E'\n' || before_scope);
  execute replace(definition, evidence, evidence || $code$
    update public.trainer_profiles set updated_at=clock_timestamp() where id=profile.id;
    perform public.marketplace_queue_publication(profile.id);
$code$);
end $migration$;

-- The dashboard receives the effective website values and only outstanding
-- edits. For text-only reviews, show the existing related rows on both sides.
alter function public.marketplace_list_website_profile_reviews() set schema website_profile_review;
revoke all on function website_profile_review.marketplace_list_website_profile_reviews() from public,anon,authenticated,service_role;
create function public.marketplace_list_website_profile_reviews()
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_agg(
    q.item || jsonb_build_object('current',jsonb_set(q.item->'current','{profile}', comparison.current_fields),
      'proposal',jsonb_set(r.proposal,'{profile}',pending.fields) ||
        case when r.content_only then (q.item->'current') - 'profile' else '{}'::jsonb end,
      'stale', (q.item->>'stale')::boolean or (r.content_only and pending.fields='{}'))
    order by q.n), '[]'::jsonb)
  from jsonb_array_elements(website_profile_review.marketplace_list_website_profile_reviews()) with ordinality q(item,n)
  join website_profile_review.revisions r on r.id=(q.item->>'id')::uuid
  left join public.marketplace_website_professionals_v1 live on live.professional_id=r.profile_id
  cross join lateral (select (r.proposal->'profile') - r.superseded_fields as fields) pending
  cross join lateral (
    select coalesce(jsonb_object_agg(k,case when k in ('bio','languages','availability_details','website_introduction','coaching_approach')
      then live.profile->(case when k='coaching_approach' then 'coaching_style' else k end)
      else q.item->'current'->'profile'->k end),'{}'::jsonb) as current_fields
    from jsonb_object_keys(pending.fields) k
  ) comparison;
$$;

revoke all on function website_profile_review.fold(text),
  website_profile_review.classify_text(text,text),
  website_profile_review.split_content(jsonb,jsonb),
  website_profile_review.write_content(uuid,jsonb,boolean) from public,anon,authenticated,service_role;
revoke all on function public.marketplace_save_website_edits(timestamptz,jsonb),
  public.marketplace_list_website_profile_reviews() from public,anon,authenticated;
grant execute on function public.marketplace_save_website_edits(timestamptz,jsonb) to authenticated;
grant execute on function public.marketplace_list_website_profile_reviews() to service_role;
notify pgrst, 'reload schema';
commit;
