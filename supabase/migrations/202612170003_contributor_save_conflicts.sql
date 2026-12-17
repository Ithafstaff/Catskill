begin;
set local lock_timeout = '2s';

-- Reject stale contributor requests before validation and write-lock work,
-- while retaining the protected check for concurrent changes.
do $patch$
declare
  entrypoint constant regprocedure := 'public.save_listing(jsonb,uuid,uuid,timestamptz,boolean,text)'::regprocedure;
  writer constant regprocedure := 'app_private.save_listing(jsonb,uuid,uuid,timestamptz,boolean,text)'::regprocedure;
  entrypoint_source text := pg_get_functiondef(entrypoint);
  writer_source text := pg_get_functiondef(writer);
  early_anchor constant text := $early$  perform app_private.validate_text_fields(p_payload, array['type','name','address','city','state','zip','mapLocation'], 1000);$early$;
  stale_error constant text := $stale$raise exception 'This listing changed. Refresh before saving.' using errcode='40001';$stale$;
  fast_conflict constant text := $fast$  if current_setting('request.method', true) = 'POST' and p_listing_id is not null and exists (
    select 1 from public.listings l
    cross join lateral (
      select id, updated_at from public.listing_versions
      where listing_id = l.id order by version_number desc limit 1
    ) latest
    where l.id = p_listing_id and l.owner_id = uid and l.visibility <> 'archived'
      and l.type = p_payload->>'type'
      and (latest.id is distinct from p_expected_version
        or latest.updated_at is distinct from p_expected_updated_at)
  ) then
    raise sqlstate 'PT409' using message = 'This listing changed. Refresh before saving.';
  end if;
$fast$;
  late_conflict constant text := $conflict$
     if current_setting('request.method', true) = 'POST' then
       raise sqlstate 'PT409' using message = 'This listing changed. Refresh before saving.';
     end if;
     raise exception 'This listing changed. Refresh before saving.' using errcode='40001';
  $conflict$;
begin
  if strpos(entrypoint_source, fast_conflict) > 0 and strpos(writer_source, late_conflict) > 0 then
    return;
  end if;
  if strpos(entrypoint_source, fast_conflict) > 0 or strpos(writer_source, late_conflict) > 0
     or (length(entrypoint_source) - length(replace(entrypoint_source, early_anchor, ''))) <> length(early_anchor)
     or (length(writer_source) - length(replace(writer_source, stale_error, ''))) <> length(stale_error) then
    raise exception 'Contributor save functions do not match the expected conflict guards';
  end if;

  execute replace(entrypoint_source, early_anchor, fast_conflict || early_anchor);
  execute replace(writer_source, stale_error, late_conflict);
end
$patch$;

commit;
