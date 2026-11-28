-- REVIEW REQUIRED: draft policy registration. Do not apply before policy approval.
-- Forward-only metadata registration; preserves existing archives and acceptances.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
insert into public.legal_document_versions (document_key, version, effective_date, content_sha256, archive_path)
values ('terms_of_service', '2026-11-28', '2026-11-28', '88d78b67830611b4e1f5bc416ccdba5167bf5bdaa9b95913a35db87b9e82750f', '/legal/archive/terms/2026-11-28/')
on conflict (document_key, version) do nothing;
do $$ begin
  if exists (select 1 from public.legal_document_versions
    where document_key = 'terms_of_service' and version = '2026-11-28'
      and (content_sha256 is distinct from '88d78b67830611b4e1f5bc416ccdba5167bf5bdaa9b95913a35db87b9e82750f'
        or archive_path is distinct from '/legal/archive/terms/2026-11-28/'
        or effective_date is distinct from '2026-11-28'::date))
  then raise exception 'Existing legal version differs; preserve and review the archive.'; end if;
end; $$;
insert into public.legal_document_versions (document_key, version, effective_date, content_sha256, archive_path)
values ('privacy_policy', '2026-11-28', '2026-11-28', 'b63e710b306e37f4b64251816e77bd243e37f011deb0ddfeb3140eecb98cc32f', '/legal/archive/privacy/2026-11-28/')
on conflict (document_key, version) do nothing;
do $$ begin
  if exists (select 1 from public.legal_document_versions
    where document_key = 'privacy_policy' and version = '2026-11-28'
      and (content_sha256 is distinct from 'b63e710b306e37f4b64251816e77bd243e37f011deb0ddfeb3140eecb98cc32f'
        or archive_path is distinct from '/legal/archive/privacy/2026-11-28/'
        or effective_date is distinct from '2026-11-28'::date))
  then raise exception 'Existing legal version differs; preserve and review the archive.'; end if;
end; $$;
commit;
