-- Register the December Elevare website Terms and Privacy Policy only.
-- Forward-only metadata registration; preserves existing archives and acceptances.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
insert into public.legal_document_versions (document_key, version, effective_date, content_sha256, archive_path)
values ('terms_of_service', '2026-12-22', '2026-12-22', 'c2343ea9ae20f1265624bb2b75eddee9b59052df83ad7d48ae77c698c27ef827', '/legal/archive/terms/2026-12-22/')
on conflict (document_key, version) do nothing;
do $$ begin
  if exists (select 1 from public.legal_document_versions
    where document_key = 'terms_of_service' and version = '2026-12-22'
      and (content_sha256 is distinct from 'c2343ea9ae20f1265624bb2b75eddee9b59052df83ad7d48ae77c698c27ef827'
        or archive_path is distinct from '/legal/archive/terms/2026-12-22/'
        or effective_date is distinct from '2026-12-22'::date))
  then raise exception 'Existing legal version differs; preserve and review the archive.'; end if;
end; $$;
insert into public.legal_document_versions (document_key, version, effective_date, content_sha256, archive_path)
values ('privacy_policy', '2026-12-22', '2026-12-22', '4d153508ee38157fe64e4ba0e7ee3992a174967763bb0f8374848f3e7a8272a4', '/legal/archive/privacy/2026-12-22/')
on conflict (document_key, version) do nothing;
do $$ begin
  if exists (select 1 from public.legal_document_versions
    where document_key = 'privacy_policy' and version = '2026-12-22'
      and (content_sha256 is distinct from '4d153508ee38157fe64e4ba0e7ee3992a174967763bb0f8374848f3e7a8272a4'
        or archive_path is distinct from '/legal/archive/privacy/2026-12-22/'
        or effective_date is distinct from '2026-12-22'::date))
  then raise exception 'Existing legal version differs; preserve and review the archive.'; end if;
end; $$;
commit;
