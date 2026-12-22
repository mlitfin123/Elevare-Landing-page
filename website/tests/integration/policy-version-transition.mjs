// Isolated in-memory PostgreSQL; fixture/registration changes always roll back.
// No live Auth, Stripe, storage, email, network or persistent migration runner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {PGlite}=require(process.env.PGLITE_MODULE_PATH||'@electric-sql/pglite');
const {build}=require(process.env.ESBUILD_MODULE_PATH||'esbuild');
const root=path.resolve(import.meta.dirname,'../..'),repo=path.dirname(root);
const read=p=>fs.readFileSync(path.join(repo,p),'utf8').replaceAll('\r\n','\n');
const migration=n=>read('supabase/migrations/'+n);
const privacy=migration('20260818210000_marketplace_legal_privacy_readiness.sql');
const security=migration('20260820210000_legal_security_entity_separation.sql');
const recorder=migration('20260911190000_website_signup_legal_acceptance.sql');
function table(s,n){const m=s.match(new RegExp(`create table if not exists public\\.${n} \\([\\s\\S]*?\\n\\);`));assert.ok(m,n);return m[0];}
function fn(s,n){const m=s.match(new RegExp(`create or replace function public\\.${n}\\([\\s\\S]*?\\$\\$;`));assert.ok(m,n);return m[0];}
const oldPair={termsVersion:'2026-09-07',privacyVersion:'2026-09-11'},novemberPair={termsVersion:'2026-11-28',privacyVersion:'2026-11-28'},newPair={termsVersion:'2026-12-22',privacyVersion:'2026-12-22'};
const db=new PGlite(),checks=[],tmp=fs.mkdtempSync(path.join(os.tmpdir(),'elevare-policy-'));
const check=async(n,f)=>{await f();checks.push(n);console.log('PASS '+n);};
async function signup(pair,date='2026-12-22T12:00:00Z'){
 const id=randomUUID(),data={legal_acceptance:true,legal_acceptance_source:'website_signup',terms_version:pair.termsVersion,privacy_version:pair.privacyVersion,age_18_plus:true,age_attestation_version:'2026-08-20',role:'client'};
 await db.exec('savepoint signup_attempt');try{await db.query('insert into auth.users(id,raw_user_meta_data,created_at) values($1,$2::jsonb,$3::timestamptz)',[id,JSON.stringify(data),date]);await db.exec('release savepoint signup_attempt');return id;}catch(e){await db.exec('rollback to savepoint signup_attempt; release savepoint signup_attempt');throw e;}
}
const count=async id=>(await db.query('select count(*)::int n from public.user_legal_acceptances l join public.users u on u.id=l.user_id where u.auth_id=$1',[id])).rows[0].n;
let rolledBack=false;
try{
 await db.exec(`begin; create schema auth;
 create table auth.users(id uuid primary key,raw_user_meta_data jsonb,created_at timestamptz);
 create table public.users(id uuid primary key default gen_random_uuid(),auth_id uuid unique references auth.users(id),role text default 'client',is_active boolean default true);
 create table public.user_legal_acceptances(id uuid primary key default gen_random_uuid(),user_id uuid references public.users(id),document_key text not null,document_version text not null,accepted_role text,accepted_at timestamptz,created_at timestamptz default now(),acceptance_source text,acceptance_method text,acceptance_country_code text,legal_document_version_id uuid);
 ${table(privacy,'user_legal_acceptance_history')}
 ${table(security,'legal_document_versions')}
 ${table(security,'user_assertion_history')}
 alter table public.user_legal_acceptance_history add column terms_document_version_id uuid,add column privacy_document_version_id uuid;
 ${fn(privacy,'record_user_legal_acceptance_history')}
 ${fn(security,'attach_legal_document_version_to_acceptance')}
 ${fn(security,'attach_legal_document_versions_to_history')}
 ${fn(recorder,'marketplace_record_signup_legal_acceptance')}
 ${fn(recorder,'record_website_signup_legal_acceptance')}
 create trigger acceptance_version before insert on public.user_legal_acceptances for each row execute function public.attach_legal_document_version_to_acceptance();
 create trigger acceptance_history after insert on public.user_legal_acceptances for each row execute function public.record_user_legal_acceptance_history();
 create trigger history_versions before insert on public.user_legal_acceptance_history for each row execute function public.attach_legal_document_versions_to_history();
 create trigger users_acceptance after insert on public.users for each row execute function public.record_website_signup_legal_acceptance();
 create function public.fixture_bootstrap() returns trigger language plpgsql as $$ begin insert into public.users(auth_id) values(new.id);return new;end;$$;
 create trigger fixture_signup after insert on auth.users for each row execute function public.fixture_bootstrap();
 ${table(migration('20260821120000_stage_lab_quick_analysis.sql'),'quick_analyses')}
 alter table public.quick_analyses add column analysis_product text,add column analysis_mode text,add column generation_locale text,add column posing_generation_locale text,add column posing_status text;
 `);
 for(const [key,version,dir] of [['terms_of_service',oldPair.termsVersion,'terms'],['privacy_policy',oldPair.privacyVersion,'privacy']]){
  const hash=createHash('sha256').update(read(`website/public/legal/archive/${dir}/${version}.html`)).digest('hex');
  await db.query('insert into public.legal_document_versions(document_key,version,effective_date,content_sha256,archive_path) values($1,$2::text,$2::text::date,$3,$4)',[key,version,hash,`/legal/archive/${dir}/${version}/`]);
 }
 let legacy;
 await check('old signup works before new policy registration',async()=>{legacy=await signup(oldPair);assert.equal(await count(legacy),2);});
 await check('new signup before registration would block; registration-first is required',async()=>{await assert.rejects(signup(newPair),/Confirm the Terms/);});
 // Rehearsal only: candidate SQL inside a transaction that is always rolled back.
 const november=migration('20261128233000_register_web_analysis_privacy.sql').replace(/^begin;\s*$/m,'').replace(/^commit;\s*$/m,'');
 await db.exec(november);
 const registration=migration('20261222045500_register_website_terms_and_privacy.sql').replace(/^begin;\s*$/m,'').replace(/^commit;\s*$/m,'');
 await db.exec(registration);await db.exec(registration);
 await check('November pages can still record the versions they displayed',async()=>{assert.equal(await count(await signup(novemberPair)),2);});
 await check('repeat registration leaves old signup and original acceptance intact',async()=>{assert.equal(await count(await signup(oldPair)),2);assert.equal(await count(legacy),2);});
 await check('new signup records both exact versions with archive links',async()=>{
  const id=await signup(newPair);assert.equal(await count(id),2);
  const r=(await db.query('select * from public.user_legal_acceptance_history where auth_user_id=$1',[id])).rows[0];
  assert.equal(r.terms_version,newPair.termsVersion);assert.equal(r.privacy_version,newPair.privacyVersion);assert.ok(r.terms_document_version_id&&r.privacy_document_version_id);
 });
 await check('future-effective policy is rejected before its effective date',async()=>{await assert.rejects(signup(newPair,'2026-12-21T23:59:59Z'),/Confirm the Terms/);});
 const evidence=async()=>(await db.query('select * from public.user_legal_acceptances where user_id=(select id from public.users where auth_id=$1) order by document_key',[legacy])).rows;
 const before=await evidence();
 await check('rollback to old signup versions preserves historical acceptance',async()=>{assert.equal(await count(await signup(oldPair)),2);assert.deepEqual(await evidence(),before);});
 const inserted=[];let stripeCalls=0;
 const adapter={from(name){assert.equal(name,'quick_analyses');return{
  insert(row){return{select(){return{async single(){const keys=Object.keys(row);const r=await db.query(`insert into public.quick_analyses(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning id`,Object.values(row));inserted.push(r.rows[0].id);return{data:r.rows[0],error:null};}};}};},
  update(){return{eq(){return this;},then(resolve){return Promise.resolve({error:null}).then(resolve);}};},
  delete(){return{eq(){return this;},then(resolve){return Promise.resolve({error:null}).then(resolve);}};}
 };}};
 globalThis.__policyTransition={adapter,stripe:{checkout:{sessions:{async create(){stripeCalls++;return{id:'synthetic-session',client_secret:'synthetic-secret'};}}}}};
 process.env.QUICK_ANALYSIS_TOKEN_PEPPER='synthetic-local-policy-test-secret';process.env.NODE_ENV='test';
 const serverPath=path.join(root,'lib/quick-analysis-server.ts');
 const plugin={name:'synthetic-services-only',setup(b){
  b.onResolve({filter:/^server-only$/},()=>({path:'empty',namespace:'audit'}));b.onLoad({filter:/.*/,namespace:'audit'},()=>({contents:''}));
  for(const [filter,name] of [[/^@\/lib\/quick-analysis-server$/,'server'],[/^@\/lib\/quick-analysis-stripe$/,'stripe'],[/^@\/lib\/stage-analysis-stripe$/,'stage-price']])b.onResolve({filter},()=>({path:name,namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},({path:name})=>({contents:name==='server'?`export * from ${JSON.stringify(serverPath)};export const getQuickAnalysisSupabase=()=>globalThis.__policyTransition.adapter;export const enforceQuickAnalysisRateLimit=async()=>{};`:name==='stripe'?'export const getQuickAnalysisStripe=()=>globalThis.__policyTransition.stripe;export const verifyConfiguredQuickAnalysisPrice=async()=>"synthetic-price";':'export const verifyConfiguredStageAnalysisPrice=async()=>"synthetic-price";',resolveDir:root}));
 }};
 for(const kind of ['stage-analysis','quick-analysis']){
  const out=path.join(tmp,kind+'.cjs');await build({entryPoints:[path.join(root,`app/api/${kind}/checkout/route.ts`)],bundle:true,platform:'node',format:'cjs',outfile:out,tsconfig:path.join(root,'tsconfig.json'),plugins:[plugin],logLevel:'silent'});
  const handler=require(out).POST;
  for(const product of kind==='stage-analysis'?['posing_analysis','complete_stage_analysis']:['physique_analysis'])for(const [label,pair] of [['legacy-unversioned',undefined],['old-explicit',oldPair],['november',novemberPair],['new-explicit',newPair]]){
   await check(`${product}: ${label} checkout succeeds and preserves policy pair`,async()=>{
    const payload={analysisMode:'competition_prep',division:"Men's Physique",competitionStatus:'assessing',weeksOut:null,optionalContext:null,ageConfirmed:true,aiConsentConfirmed:true,locale:'en',...(kind==='stage-analysis'?{product}:{}),...(pair?{legalVersions:pair}:{})};
    const response=await handler(new Request(`http://localhost:3000/api/${kind}/checkout/`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify(payload)}));
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    const row=(await db.query('select terms_version,privacy_version,analysis_product from public.quick_analyses where id=$1',[inserted.at(-1)])).rows[0];
    assert.equal(row.terms_version,(pair||oldPair).termsVersion);assert.equal(row.privacy_version,(pair||oldPair).privacyVersion);assert.equal(row.analysis_product,product);
   });
  }
  await check(`${kind}: invalid policy pairs reject before payment session creation`,async()=>{
   for(const legalVersions of [{...newPair,privacyVersion:novemberPair.privacyVersion},{...newPair,privacyVersion:'unknown'},{termsVersion:oldPair.termsVersion},null]){
    const n=stripeCalls;const response=await handler(new Request(`http://localhost:3000/api/${kind}/checkout/`,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json'},body:JSON.stringify({legalVersions})}));assert.equal(response.status,409);assert.equal(stripeCalls,n);
   }
  });
 }
 await db.exec('rollback');rolledBack=true;
 assert.equal((await db.query("select count(*)::int n from information_schema.tables where table_schema='auth'")).rows[0].n,0);
 fs.writeFileSync(process.env.POLICY_TRANSITION_OUTPUT||path.join(os.tmpdir(),'elevare-policy-version-transition.json'),JSON.stringify({result:'PASS',database:'isolated in-memory PostgreSQL/PGlite',registrationRehearsalRolledBack:true,persistentMigrationsApplied:0,networkCalls:0,realAccountsCreated:0,realPayments:0,checks},null,2)+'\n');console.log(`Passed ${checks.length} checks; fixture rolled back.`);
}finally{if(!rolledBack)await db.exec('rollback').catch(()=>{});await db.close();delete globalThis.__policyTransition;fs.rmSync(tmp,{recursive:true,force:true});}
