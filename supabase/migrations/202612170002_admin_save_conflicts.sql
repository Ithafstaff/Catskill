begin;
set local lock_timeout = '2s';

-- Reject already-stale HTTP saves before validating the listing or taking its
-- write lock. Keep the check under the lock for edits that race with this one.
do $patch$
declare
  writer constant regprocedure := 'public.admin_save_listing(jsonb,uuid,uuid,timestamptz,boolean,text,text)'::regprocedure;
  source text := pg_get_functiondef(writer);
  early_anchor constant text := $early$  perform app_private.validate_text_fields(p_payload,array['type','name','address','city','state','zip','mapLocation'],1000);$early$;
  late_anchor constant text := $late$    raise exception 'This listing changed. Refresh before saving.' using errcode='40001';
  end if;
  photo_path := v.cover_photo_path;$late$;
  fast_conflict constant text := $fast$  if current_setting('request.method', true) = 'POST' and p_listing_id is not null and exists (
    select 1 from (
      select id, updated_at from public.listing_versions
      where listing_id = p_listing_id order by version_number desc limit 1
    ) latest
    where latest.id is distinct from p_expected_version
       or latest.updated_at is distinct from p_expected_updated_at
  ) then
    raise sqlstate 'PT409' using message = 'This listing changed. Refresh before saving.';
  end if;
$fast$;
  late_conflict constant text := $conflict$    if current_setting('request.method', true) = 'POST' then
      raise sqlstate 'PT409' using message = 'This listing changed. Refresh before saving.';
    end if;
$conflict$;
begin
  if strpos(source, fast_conflict) > 0 and strpos(source, late_conflict) > 0 then
    return;
  end if;
  if strpos(source, fast_conflict) > 0 or strpos(source, late_conflict) > 0
     or (length(source) - length(replace(source, early_anchor, ''))) <> length(early_anchor)
     or (length(source) - length(replace(source, late_anchor, ''))) <> length(late_anchor) then
    raise exception 'Admin save function does not match the expected conflict guards';
  end if;

  source := replace(source, early_anchor, fast_conflict || early_anchor);
  execute replace(source, late_anchor, late_conflict || late_anchor);
end
$patch$;

commit;
