import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || "@electric-sql/pglite");
const db = new PGlite();
const owner = "10000000-0000-4000-8000-000000000001";
const outsider = "10000000-0000-4000-8000-000000000002";
const user = "20000000-0000-4000-8000-000000000001";
const profile = "30000000-0000-4000-8000-000000000001";
const otherProfile = "30000000-0000-4000-8000-000000000002";
const category = "40000000-0000-4000-8000-000000000001";
const newCategory = "40000000-0000-4000-8000-000000000002";
const service = "50000000-0000-4000-8000-000000000001";
const otherService = "50000000-0000-4000-8000-000000000002";
const credential = "60000000-0000-4000-8000-000000000001";
const firstVersion = "2026-12-09T12:00:00.000Z";
const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];
async function as(role, actor) {
  await db.exec("reset role");
  await db.query("select set_config('tests.uid', $1, false)", [actor || ""]);
  await db.exec("set role " + role);
}

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage; create schema website_profile_listing;
    grant usage on schema website_profile_listing to service_role;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('tests.uid',true),'')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table storage.objects(bucket_id text,name text);
    create table users(id uuid primary key, auth_id uuid unique, is_active boolean, profile_photo_url text, profile_photo_storage_path text);
    create table trainer_profiles(id uuid primary key, user_id uuid, updated_at timestamptz not null, profile_live boolean,
      verification_status text, reliability_suspended_until timestamptz, public_slug text, public_display_name text,
      bio text, client_acceptance_status text, accepting_clients boolean, typical_availability text[],
      marketplace_price_min_cents int, marketplace_price_max_cents int, marketplace_pricing_basis text,
      marketplace_currency_code text, contact_for_pricing boolean, coaching_approach text,
      languages text[], availability_details text, professional_title text);
    create table trainer_service_offerings(id uuid primary key,trainer_profile_id uuid,name text,description text,is_active boolean,
      price_min_cents int, price_max_cents int, pricing_basis text, currency_code text, contact_for_pricing boolean,updated_at timestamptz);
    create table professional_offerings(id uuid primary key,trainer_profile_id uuid,service_category_id uuid,status text);
    create table trainer_locations(id uuid primary key,trainer_profile_id uuid);
    create table service_categories(id uuid primary key,name text);
    create table trainer_services(trainer_profile_id uuid,service_category_id uuid,is_primary boolean,
      primary_specialty text,secondary_specialties text[],specialty_status text,primary key(trainer_profile_id,service_category_id));
    create table certifications(id uuid primary key,trainer_profile_id uuid,trainer_id uuid,cert_name text,issuing_body text,
      expiration_date date,document_url text,verification_status text,verified_at timestamptz,revoked_at timestamptz,is_active boolean);
    create table professional_scope_reviews(trainer_profile_id uuid primary key,revision bigint,status text,regulated_claims boolean default false);
    create view website_profile_listing.marketplace_public_professionals_v3 as
      select p.id as professional_id,p.public_slug as slug,
        jsonb_build_object('bio',p.bio,'profile_photo_url',u.profile_photo_url,'location_city','Miami',
          'coaching_style',p.coaching_approach,'languages',p.languages,'availability_details',p.availability_details,
          'client_acceptance_status',p.client_acceptance_status,'professional_title',p.professional_title) as profile,
        '{"country_code":"US","location_region":"FL","location_city":"Miami"}'::jsonb as international, '{}'::jsonb as trust
      from trainer_profiles p join users u on u.id = p.user_id
      join professional_scope_reviews r on r.trainer_profile_id = p.id
      where p.profile_live and p.verification_status = 'verified' and r.status = 'approved' and u.is_active;
    create function launch_profile_allowed(uuid) returns boolean language sql as $$ select true $$;
    create view marketplace_website_professionals_v1 as
      select p.*,launch_profile_allowed(p.professional_id) as consultation_scope_ready
      from website_profile_listing.marketplace_public_professionals_v3 p;
    grant select on website_profile_listing.marketplace_public_professionals_v3, marketplace_website_professionals_v1 to service_role;
    create table test_publications(id uuid);
    create function marketplace_queue_publication(uuid) returns void language sql as $$ insert into public.test_publications values ($1) $$;
    create function launch_category_allowed(uuid) returns boolean language sql as $$ select exists(select 1 from service_categories where id=$1) $$;
    create function category_specialties_valid(uuid,text,text[]) returns boolean language sql as $$ select $2='strength' $$;
    create function review_launch_scope(uuid,bigint,text,jsonb,text,text,text default null,text default null)
      returns void language sql as $$ update professional_scope_reviews set status=$3 where trainer_profile_id=$1 and revision=$2
        and $4 ?& array['identity','certifications','offerings'] $$;
    create function marketplace_save_professional_profile(timestamptz,jsonb) returns jsonb language plpgsql as $$
    declare profile trainer_profiles;
    begin
      select p.* into profile from trainer_profiles p join users u on u.id=p.user_id where u.auth_id=auth.uid();
      if found then
        return to_jsonb(profile);
      end if;
      return null;
    end $$;
    create function marketplace_unpublish_profile_for_related_change() returns trigger language plpgsql as $$
    declare source_row jsonb;
    begin
      source_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
      if current_setting('role',true) = 'authenticated' then
        update trainer_profiles set profile_live=false where id = (source_row->>'trainer_profile_id')::uuid;
      end if;
      return coalesce(new,old);
    end $$;
    create trigger unpublish_service after update on trainer_service_offerings for each row execute function marketplace_unpublish_profile_for_related_change();
    create function update_fixture_version() returns trigger language plpgsql as $$ begin new.updated_at=clock_timestamp(); return new; end $$;
    create trigger fixture_version before update on trainer_profiles for each row execute function update_fixture_version();
    create function scope_fixture() returns trigger language plpgsql as $$
    begin
      if (new.bio,new.coaching_approach,new.languages,new.professional_title) is distinct from
         (old.bio,old.coaching_approach,old.languages,old.professional_title)
        then update professional_scope_reviews set revision=revision+1,status='pending' where trainer_profile_id=new.id; end if;
      return new;
    end $$;
    create trigger fixture_scope after update on trainer_profiles for each row execute function scope_fixture();
    insert into users values ('${user}','${owner}',true,null,null);
  `);
  await db.exec(`
    insert into trainer_profiles values ('${profile}','${user}','${firstVersion}',true,'verified',null,'fixture-coach','Fixture Coach',
      'Original biography','accepting',true,array['mornings'],7500,null,'session','USD',false);
    insert into professional_scope_reviews(trainer_profile_id,revision,status) values ('${profile}',1,'approved');
    insert into trainer_service_offerings values ('${service}','${profile}','Original service','Approved description',true,7500,null,'session','USD',false,now()),
      ('${otherService}','${otherProfile}','Different owner',null,true,4500,null,'session','USD',false,now());
    insert into service_categories values ('${category}','Strength training'), ('${newCategory}','Personal Training');
    insert into trainer_services values ('${profile}','${category}',true,'strength','{}','complete');
  `);
  if (process.env.WEBSITE_PROFILE_LEGACY_SCOPE === "1") {
    await db.exec(`
      drop function review_launch_scope(uuid,bigint,text,jsonb,text,text,text,text);
      create function review_launch_scope(uuid,bigint,boolean,boolean,boolean,text,text,text)
        returns void language sql as $$ update professional_scope_reviews set status='approved',regulated_claims=$5
          where trainer_profile_id=$1 and revision=$2 and $3 and $4 $$;
    `);
  }
  await db.exec(await readFile(new URL("../../../supabase/migrations/202612090002_website_profile_revisions.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../../../supabase/migrations/202612090003_website_profile_scope_review_contract.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../../../supabase/migrations/202612090004_website_profile_public_details.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../../../supabase/migrations/202612220001_website_profile_content_edits.sql", import.meta.url), "utf8"));
  const routine = {
    status: "waitlist", availability: ["evenings"], min_cents: 8500, max_cents: null, basis: "session", contact: false, currency: "USD",
    services: [{ id: service, price_min_cents: 8500, price_max_cents: null, pricing_basis: "session", currency_code: "USD", contact_for_pricing: false }],
  };
  const proposal = {
    attestationVersion: "2026-08-20", profile: { bio: "A reviewed coaching claim", marketplace_price_min_cents: 1 },
    categories: [
      { service_category_id: category, is_primary: true, primary_specialty: "strength", secondary_specialties: [] },
      { service_category_id: newCategory, is_primary: false, primary_specialty: "strength", secondary_specialties: [] },
    ],
    services: [{ id: service, name: "Reviewed strength service", price_min_cents: 1 }],
    credentials: [{ id: credential, cert_name: "New credential", issuing_body: "Test Institute", is_active: true }],
  };
  const checks = { identity: "Initial identity reviewed", certifications: "New credential evidence checked", offerings: "Categories and claims checked" };
  const request = async (version) => (await one("select marketplace_request_website_profile_review($1,$2) r", [version, proposal])).r;
  const decide = (id, status) => db.query("select marketplace_decide_website_profile_review($1,$2,$3,'Test Reviewer','Reviewed the exact submitted changes')",
    [id,status,checks]);
  const readPublic = () => one("select profile->>'bio' as bio, profile->>'website_introduction' as intro, profile->>'profile_photo_url' as photo, profile->>'website_url' as url, international->>'location_city' as city from marketplace_website_professionals_v1");
  const saveDetails = async (version, details) => (await one("select marketplace_save_website_profile_details($1,$2) r", [version, details])).r;
  const photoPath = owner + "/profile_70000000-0000-4000-8000-000000000001.jpg";
  await db.query("insert into storage.objects values ('profile-photos', $1)", [photoPath]);
  await as("authenticated", outsider);
  await assert.rejects(request(firstVersion), /website_profile_unavailable/);
  await assert.rejects(saveDetails(firstVersion, { introduction: "Hello" }), /website_profile_unavailable/);
  await as("authenticated", owner);
  const original = await request(firstVersion);
  await assert.rejects(decide(original.id, "approved"), /permission denied/);
  await assert.rejects(db.exec("select * from website_profile_review.revisions"), /permission denied/);
  await assert.rejects(one("select marketplace_save_website_routine($1,$2)", [firstVersion, { ...routine, services: [{ ...routine.services[0], id: otherService }] }]), /invalid_routine_service/);
  const saved = (await one("select marketplace_save_website_routine($1,$2) r", [firstVersion, routine])).r;
  assert.notEqual(saved.updated_at, firstVersion);
  await assert.rejects(saveDetails(saved.updated_at, { public_display_name: "A different name" }), /invalid_website_details/);
  await assert.rejects(saveDetails(saved.updated_at, { introduction: "I am certified and my clients lose weight." }), /website_introduction_requires_review/);
  await assert.rejects(saveDetails(saved.updated_at, { links: { website_url: "javascript:alert(1)", social_links: {} } }), /invalid_website_links/);
  await assert.rejects(saveDetails(saved.updated_at, { photo_path: outsider + photoPath.slice(owner.length) }), /invalid_website_photo/);
  await assert.rejects(saveDetails(saved.updated_at, { location: { country: "US", region: "TX", city: "Austin", service_area: "Downtown" } }), /website_location_requires_review/);
  const details = await saveDetails(saved.updated_at, {
    introduction: "I enjoy helping people feel at home in the gym.", photo_path: photoPath,
    links: { website_url: "https://coach.example.invalid", social_links: { instagram: "https://www.instagram.com/example/" } },
    location: { country: "US", region: "FL", city: "Coral Gables", service_area: "Downtown" },
  });
  assert.notEqual(details.updated_at, saved.updated_at);
  await assert.rejects(saveDetails(saved.updated_at, { introduction: "Stale save" }), /changed in another session/);
  assert.equal((await one("select marketplace_current_website_profile_details() data")).data.location.city, "Coral Gables");
  await as("postgres");
  assert.deepEqual(await readPublic(), { bio: "Original biography", intro: "I enjoy helping people feel at home in the gym.",
    photo: details.photo_url, url: "https://coach.example.invalid", city: "Coral Gables" });
  assert.equal((await one("select profile->>'profile_photo_url' as photo from website_profile_listing.marketplace_public_professionals_v3")).photo, null);
  assert.equal((await one("select price_min_cents from trainer_service_offerings where id=$1", [service])).price_min_cents, 8500);
  assert.equal((await one("select count(*)::int n from certifications")).n, 0);
  await as("service_role");
  await decide(original.id, "rejected");
  await as("postgres");
  assert.equal((await readPublic()).bio, "Original biography");
  await as("authenticated", owner);
  const replacement = await request(details.updated_at);
  await as("service_role");
  await decide(replacement.id, "approved");
  await assert.rejects(decide(replacement.id, "approved"), /website_review_changed/);
  await as("postgres");
  const publicAfterReview = await readPublic();
  assert.equal(publicAfterReview.bio, proposal.profile.bio);
  assert.equal(publicAfterReview.city, "Coral Gables");
  assert.equal(publicAfterReview.photo, details.photo_url);
  assert.deepEqual(await one("select name, price_min_cents from trainer_service_offerings where id=$1", [service]), {name:"Reviewed strength service",price_min_cents:8500});
  assert.equal((await one("select verification_status from certifications where id=$1",[credential])).verification_status, "pending");
  assert.equal((await one("select count(*)::int n from trainer_services")).n, 2);
  assert.deepEqual((await one("select review_checks from website_profile_review.revisions where id=$1", [replacement.id])).review_checks, checks);
  const version = async () => (await one("select updated_at::text v from trainer_profiles where id=$1", [profile])).v;
  const readListing = async () => (await one("select profile p from marketplace_website_professionals_v1 where professional_id=$1", [profile])).p;
  const saveEdit = async (v, changes) => (await one("select marketplace_save_website_edits($1,$2) r", [v, changes])).r;
  const queue = async () => (await one("select marketplace_list_website_profile_reviews() r")).r;
  const attested = { attestationVersion: proposal.attestationVersion };
  const scope = () => one("select status, revision from professional_scope_reviews where trainer_profile_id=$1", [profile]);
  const approvedScope = await scope();
  const countEvents = async () => (await one("select count(*)::int n from test_publications")).n;
  const events = await countEvents();
  const beforeEdit = await version();
  await as("authenticated", outsider);
  await assert.rejects(saveEdit(beforeEdit, { content: { bio: "Wrong owner" } }), /website_profile_unavailable/);
  await as("authenticated", owner);
  await assert.rejects(saveEdit(beforeEdit, { content: { professional_title: "Different title" } }), /invalid_website_content/);
  await assert.rejects(saveEdit(beforeEdit, { content: { languages: Array(21).fill("English") } }), /invalid_website_content/);
  await assert.rejects(saveEdit(beforeEdit, { content: { bio: "   " } }), /invalid_website_content/);
  const everyday = {
    bio: "I coached youth soccer for 12 years. I love helping beginners feel confdent.",
    website_introduction: "Olá! Trabalho com você para construir hábitos saudáveis.",
    coaching_approach: "Me adapto a tu horario y a tus objetivos.",
    availability_details: "I am available Tuesday mornings from 8 to 11.",
    languages: ["English", "Español", "Português"],
  };
  const ordinary = await saveEdit(beforeEdit, { content: everyday });
  assert.equal(ordinary.published, true);
  assert.equal(ordinary.review_requested, false);
  await assert.rejects(saveEdit(beforeEdit, { content: { bio: "From an older session" } }), /changed in another session/);
  const correction = everyday.bio.replace("confdent", "confident");
  const fixed = await saveEdit(ordinary.updated_at, { content: { bio: correction } });
  const unchanged = await saveEdit(fixed.updated_at, { content: { bio: correction } });
  assert.equal(unchanged.published, false);
  assert.equal(unchanged.review_requested, false);
  const editor = (await one("select marketplace_current_website_profile_details() r")).r;
  assert.equal(editor.content.bio, correction);
  assert.equal(editor.content.coaching_style, everyday.coaching_approach);
  await assert.rejects(queue(), /permission denied/);
  await as("postgres");
  assert.deepEqual(await scope(), approvedScope);
  assert.equal(await countEvents(), events + 2);
  assert.deepEqual(await queue(), []);
  const visible = await readListing();
  assert.equal(visible.bio, correction);
  assert.equal(visible.website_introduction, everyday.website_introduction);
  assert.equal(visible.coaching_style, everyday.coaching_approach);
  assert.equal(visible.availability_details, everyday.availability_details);
  assert.deepEqual(visible.languages, everyday.languages);
  assert.equal((await one("select bio from trainer_profiles where id=$1", [profile])).bio, proposal.profile.bio);

  // Test the classifier in the same Postgres engine as the RPC, including
  // preserved claims and changes to previously approved assertions.
  const classify = async (a,b) => (await one("select website_profile_review.classify_text($1,$2) risk",[a,b])).risk;
  for (const text of ["I coach busy parents. We work at your pace.", "I help clients build healthy routines.",
    "Treino com você há 10 anos.", "Buscamos hábitos saludables y resultados sostenibles.",
    "I treat each client with respect.", "We registered for our first race together."]) {
    assert.equal(await classify("",text), "routine", text);
  }
  for (const text of ["NASM certified personal trainer", "I am a licensed physiotherapist.", "I diagnose back injuries.",
    "Guaranteed results in 7 days", "Lose 30 pounds in 2 weeks!", "I specialize in sports nutrition.",
    "Soy nutricionista certificada.", "Diagnostico y trato la diabetes.", "Resultados garantizados.",
    "Nutrição Esportiva", "Sou fisioterapeuta.", "Tratamento clínico da dor.", "Resultados garantidos.",
    "I am an M.D.", "D.P.T.", "Entrenador personal", "Con título de médico.", "Consultoria nutricional",
    "Asesoría nutricional", "Resultados asegurados", "Results in days", "I am a yoga instructor."]) {
    assert.equal(await classify("",text), "review", text);
  }
  assert.equal(await classify("Nutrição Esportiva. Treino personalizado.", "Nutrição Esportiva. Treinos personalizados."), "routine");
  assert.equal(await classify("I do not treat disease.", "I treat disease."), "review");
  assert.equal(await classify("M.D. I love runing.", "M.D. I love running."), "routine");
  await as("authenticated", owner);
  for (const bio of ["coach@example.com", "Call +1 (555) 123-4567", "Visit https://example.com", "Me chama no WhatsApp", "Mándame un DM", "OnlyFans",
    "coach.dev", "Book outside Elevare", "Pague fora da Elevare", "D\u200bM me", "Serviços sexuais"]) {
    await assert.rejects(saveEdit(fixed.updated_at, { content: { bio }, ...attested }), /website_content_blocked/, bio);
  }
  await assert.rejects(saveEdit(fixed.updated_at, { content: { website_introduction: "Sports nutrition" } }), /website_review_attestation_required/);
  await assert.rejects(saveDetails(fixed.updated_at, { introduction: "Nutrição Esportiva" }), /website_introduction_requires_review/);
  const claim = { bio: "I am a certified sports nutritionist." };
  const mixed = await saveEdit(fixed.updated_at, {
    ...attested, content: { ...claim, coaching_approach: "I listen first.", languages: ["Português"] },
    routine: { ...routine, status: "not_accepting", services: [{...routine.services[0],price_min_cents:9300}] },
  });
  assert.equal(mixed.published, true);
  assert.equal(mixed.review_requested, true);
  assert.deepEqual(mixed.review_fields, ["bio"]);
  await as("service_role");
  const [review] = await queue();
  assert.deepEqual(review.proposal.profile, claim);
  assert.equal(review.current.profile.bio, correction);
  assert.equal(review.stale, false);
  await as("postgres");
  assert.deepEqual(await scope(), approvedScope);
  assert.equal((await readListing()).bio, correction);
  assert.equal((await readListing()).coaching_style, "I listen first.");
  assert.equal((await readListing()).client_acceptance_status, "not_accepting");
  assert.equal((await one("select price_min_cents from trainer_service_offerings where id=$1",[service])).price_min_cents, 9300);
  await as("authenticated", owner);
  await assert.rejects(saveEdit(mixed.updated_at, { ...attested, proposal }), /website_review_already_pending/);
  const pendingEdit = await saveEdit(mixed.updated_at, { content: { languages: ["Português","Español"] } });
  assert.equal(pendingEdit.review_requested, false);
  const addClaim = await saveEdit(pendingEdit.updated_at, { ...attested, content: { website_introduction: "Nutrição Esportiva" } });
  assert.equal(addClaim.published, false);
  await as("service_role");
  await assert.rejects(decide(review.id, "approved"), /website_review_changed/);
  const [merged] = await queue();
  assert.equal(merged.proposal.profile.bio, claim.bio);
  assert.equal(merged.proposal.profile.website_introduction, "Nutrição Esportiva");
  await as("authenticated", owner);
  const fresh = await saveEdit(addClaim.updated_at, { content: { bio: "I like coaching families." } });
  assert.equal(fresh.published,true);
  await as("service_role");
  assert.deepEqual((await queue())[0].proposal.profile, { website_introduction: "Nutrição Esportiva" });
  await decide(merged.id, "approved");
  await as("postgres");
  assert.equal((await readListing()).bio, "I like coaching families.");
  assert.equal((await readListing()).website_introduction, "Nutrição Esportiva");
  assert.deepEqual((await readListing()).languages, ["Português","Español"]);
  assert.equal((await one("select count(*)::int n from trainer_services")).n, 2);
  assert.equal((await one("select is_active from trainer_service_offerings where id=$1",[service])).is_active,true);
  assert.equal((await one("select is_active from certifications where id=$1",[credential])).is_active,true);
  const versionBeforeMaterial = await version();
  await as("authenticated", owner);
  const material = await saveEdit(versionBeforeMaterial, { ...attested, proposal: { ...proposal,
    profile: { professional_title: "New title", bio: "Old snapshot", languages: ["English"] },
    services: [{id: service, name:"New service description", price_min_cents:1}] },
    content: { bio: "A new introduction to my work." } });
  assert.equal(material.review_requested, true);
  await saveEdit(material.updated_at, {content: {bio:"An even newer introduction.",languages:["English","Português"]}, routine});
  await as("service_role");
  const [materialReview] = await queue();
  assert.deepEqual(materialReview.proposal.profile,{ professional_title:"New title" });
  await decide(materialReview.id,"approved");
  await as("postgres");
  const final = await readListing();
  assert.equal(final.bio,"An even newer introduction.");
  assert.deepEqual(final.languages,["English","Português"]);
  assert.equal(final.professional_title,"New title");
  assert.equal((await one("select price_min_cents from trainer_service_offerings where id=$1",[service])).price_min_cents,8500);
  // A legacy request includes a full snapshot of the bio. A newer website
  // edit must win even when the old review is approved afterwards.
  const legacyVersion = await version();
  await as("authenticated", owner);
  const legacy = await request(legacyVersion);
  await saveEdit(legacyVersion, {content: {bio: "My latest bio."}});
  await as("service_role");
  assert.equal((await queue())[0].proposal.profile.bio, undefined);
  await decide(legacy.id,"approved");
  await as("postgres");
  assert.equal((await readListing()).bio, "My latest bio.");

  // A reviewed claim replaces a website override. Editing a different
  // sentence later must compare with that approved claim.
  const claimVersion = await version();
  const approvedBio = "Nutrição Esportiva. Treino personalizado.";
  await as("authenticated", owner);
  const claimOnly = await saveEdit(claimVersion, {...attested, content: {bio: approvedBio}});
  assert.equal(claimOnly.published, false);
  await as("service_role");
  await decide((await queue())[0].id, "approved");
  await as("postgres");
  assert.equal((await readListing()).bio, approvedBio);
  const newVersion = await version();
  await as("authenticated", owner);
  const revised = await saveEdit(newVersion, {content: {bio: "Nutrição Esportiva. Treinos personalizados."}});
  assert.equal(revised.review_requested, false);
  assert.equal(revised.published, true);
  await saveEdit(revised.updated_at, {...attested, content: {bio: "Sou fisioterapeuta."}});
  await saveEdit(revised.updated_at, {content: {bio: "Eu treino com você."}});
  await as("service_role");
  const [superseded] = await queue();
  assert.equal(superseded.stale, true);
  await assert.rejects(decide(superseded.id, "approved"), /website_review_changed/);
  await decide(superseded.id, "rejected");
  await as("postgres");
  assert.equal((await readListing()).bio, "Eu treino com você.");
  assert.deepEqual(await one("select profile_live,verification_status from trainer_profiles where id=$1",[profile]),
    {profile_live: true,verification_status: "verified"});
  const statusScope = await scope();
  let liveVersion = await version();
  for (const status of ["accepting", "waitlist", "not_accepting"]) {
    await as("authenticated", owner);
    const changed = await saveEdit(liveVersion, {routine: {...routine, status, availability:["weekends"]}});
    assert.equal(changed.review_requested,false);
    liveVersion = changed.updated_at;
    await as("postgres");
    assert.deepEqual(await scope(), statusScope);
    assert.equal((await readListing()).client_acceptance_status,status);
    assert.deepEqual((await one("select typical_availability from trainer_profiles where id=$1",[profile])).typical_availability,["weekends"]);
  }
  // A subsequent app change still invokes the shared scope checks. Once
  // approved there, it wins over the old website text for that field.
  await one("update trainer_profiles set bio='Updated through the app' where id=$1 returning id",[profile]);
  assert.equal((await scope()).status,"pending");
  await one("update professional_scope_reviews set status='approved' where trainer_profile_id=$1 returning status",[profile]);
  assert.equal((await readListing()).bio,"Updated through the app");
  assert.deepEqual((await readListing()).languages,["English","Português"]);
  await as("anon");
  await assert.rejects(saveEdit(liveVersion, {content:{bio:"Anonymous change"}}),/permission denied/);
  await as("postgres");
  for (const state of ["verification_status='pending'", "verification_status='verified',reliability_suspended_until=now()+interval '1 day'", "profile_live=false,reliability_suspended_until=null"]) {
    await db.exec("update trainer_profiles set "+state);
    const restricted = await version();
    await as("authenticated", owner);
    await assert.rejects(saveEdit(restricted, { content: { bio: "Cannot publish this yet." } }), /website_profile_unavailable/);
    await as("postgres");
  }
  console.log("Website content: multilingual screening, live projection, mixed saves, pending text merges and approval conflicts passed.");
  console.log("Website profile review: ownership, private staging, live routine saves, rejection, approval, retries and credential verification passed.");
} finally {
  await db.close();
}
