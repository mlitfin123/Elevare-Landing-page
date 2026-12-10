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
      marketplace_currency_code text, contact_for_pricing boolean);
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
        jsonb_build_object('bio',p.bio,'profile_photo_url',u.profile_photo_url,'location_city','Miami') as profile,
        '{"country_code":"US","location_region":"FL","location_city":"Miami"}'::jsonb as international, '{}'::jsonb as trust
      from trainer_profiles p join users u on u.id = p.user_id
      join professional_scope_reviews r on r.trainer_profile_id = p.id
      where p.profile_live and p.verification_status = 'verified' and r.status = 'approved' and u.is_active;
    create function launch_profile_allowed(uuid) returns boolean language sql as $$ select true $$;
    create view marketplace_website_professionals_v1 as
      select p.*,launch_profile_allowed(p.professional_id) as consultation_scope_ready
      from website_profile_listing.marketplace_public_professionals_v3 p;
    grant select on website_profile_listing.marketplace_public_professionals_v3, marketplace_website_professionals_v1 to service_role;
    create function marketplace_queue_publication(uuid) returns void language sql as $$ select $$;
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
      if new.bio is distinct from old.bio then update professional_scope_reviews set revision=revision+1,status='pending' where trainer_profile_id=new.id; end if;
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
  console.log("Website profile review: ownership, private staging, live routine saves, rejection, approval, retries and credential verification passed.");
} finally {
  await db.close();
}
