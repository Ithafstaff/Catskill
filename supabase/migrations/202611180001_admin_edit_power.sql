-- Admin edits use a separate authority boundary; contributor moderation stays intact.
begin;

alter table public.review_events drop constraint if exists review_events_action_check;
alter table public.review_events add constraint review_events_action_check check (
  action in ('submitted','approved','changes_requested','rejected','archived','restored','imported','admin_edited','admin_published')
);

create or replace function app_private.snapshot(p_version uuid, p_public boolean default false) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'id',l.id,'versionId',v.id,'versionNumber',v.version_number,'coverPhotoPath',v.cover_photo_path,
  'ownerId',case when p_public then null else l.owner_id end,
  'ownerName',case when p_public then '' else coalesce(p.display_name,'Directory administrator') end,
  'type',l.type,'name',v.name,'address',v.address,'city',v.city,'state',v.state,'zip',v.postal_code,'mapLocation',v.map_location,
  'status',case when l.visibility='archived' and not p_public then 'Archived' else case v.status when 'draft' then 'Draft' when 'pending_review' then 'Pending Review' when 'approved' then 'Published' when 'changes_requested' then 'Changes Requested' else 'Rejected' end end,
  'visibility',l.visibility,'createdAt',l.created_at,'updatedAt',v.updated_at,'submittedAt',v.submitted_at,
  'reviewNotes',case when p_public then null else (select public_feedback from public.review_events where version_id=v.id and action in ('approved','changes_requested','rejected') order by created_at desc,id desc limit 1) end,
  'data',coalesce(m.details,s.details,'{}'::jsonb) || coalesce((select jsonb_build_object('sourceKey',source_key,'externalId',external_id,'sourceLabel',label,'sourceUrl',url) from public.listing_sources where listing_id=l.id order by imported_at limit 1),'{}'::jsonb)
    || case when p_public then '{}'::jsonb else jsonb_build_object('confirmed',case when v.accuracy_confirmed_at is not null then 'yes' else '' end,'permission',case when m.contact_publication_confirmed_at is not null then 'yes' else '' end) end,
  'primarySchedules',coalesce((select jsonb_agg(ms.details || jsonb_build_object('id',ms.client_id) order by ms.sort_order) from public.minyan_schedules ms join public.shul_locations sl on sl.id=ms.location_id where sl.version_id=v.id and sl.is_primary),'[]'::jsonb),
  'locations',coalesce((select jsonb_agg(jsonb_build_object('id',sl.client_id,'name',sl.name,'type',sl.location_type,'address',sl.address,'schedules',coalesce((select jsonb_agg(ms.details || jsonb_build_object('id',ms.client_id) order by ms.sort_order) from public.minyan_schedules ms where ms.location_id=sl.id),'[]'::jsonb)) order by sl.sort_order) from public.shul_locations sl where sl.version_id=v.id and not sl.is_primary),'[]'::jsonb)
 ) - case when p_public then array['ownerId','ownerName','reviewNotes'] else array[]::text[] end from public.listing_versions v join public.listings l on l.id=v.listing_id left join public.profiles p on p.id=l.owner_id
 left join public.mikvah_details m on m.version_id=v.id left join public.shul_details s on s.version_id=v.id where v.id=p_version
$$;

-- Owners may read a cover chosen by an admin for their own listing, including a draft.
create or replace function public.can_read_listing_cover(object_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select (auth.uid() is not null and (
   split_part(object_path,'/',1)=auth.uid()::text or app_private.is_admin()
   or exists(select 1 from public.listings l join public.listing_versions v on v.listing_id=l.id where l.owner_id=auth.uid() and v.cover_photo_path=object_path)
 )) or exists(
   select 1 from public.listings l join public.listing_versions v on v.id=l.published_version_id
   where l.visibility='published' and v.status='approved' and v.cover_photo_path=object_path
 )
$$;

-- Existing contributor authorization and moderation rules are unchanged.
create or replace function app_private.save_listing(p_payload jsonb, p_listing_id uuid default null, p_expected_version uuid default null,
  p_expected_updated_at timestamptz default null, p_submit boolean default false, p_legacy_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := app_private.require_user(); l public.listings; v public.listing_versions; d jsonb; loc jsonb; sched jsonb;
 locid uuid; photo_path text; i integer:=0; j integer; allowed text[];
begin
 if jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text)>200000 then raise exception 'Invalid or oversized listing.'; end if;
 if p_listing_id is null then
   if p_legacy_id is not null then
     select * into l from public.listings where legacy_owner_id=uid and legacy_id=p_legacy_id;
     if found then return app_private.snapshot((select id from public.listing_versions where listing_id=l.id order by version_number desc limit 1)); end if;
   end if;
   insert into public.listings(type,owner_id,legacy_owner_id,legacy_id) values(p_payload->>'type',uid,case when p_legacy_id is not null then uid end,p_legacy_id) returning * into l;
 else
   select * into l from public.listings where id=p_listing_id for update;
   if not found or l.owner_id is distinct from uid then raise exception 'You do not own this listing.' using errcode='42501'; end if;
   if l.visibility='archived' then raise exception 'Archived listings cannot be edited.'; end if;
   if p_payload->>'type' is distinct from l.type then raise exception 'Listing type cannot be changed.'; end if;
 end if;
 select * into v from public.listing_versions where listing_id=l.id order by version_number desc limit 1;
 if found then
   if v.id is distinct from p_expected_version or v.updated_at is distinct from p_expected_updated_at then raise exception 'This listing changed. Refresh before saving.' using errcode='40001'; end if;
   if v.status='pending_review' then raise exception 'This submission is awaiting review. Wait for a decision before editing.'; end if;
 end if;
 photo_path := v.cover_photo_path;
 if p_payload ? 'coverPhotoPath' then
   if jsonb_typeof(p_payload->'coverPhotoPath') not in ('string','null') then
     raise exception 'Cover photo path must be text.' using errcode='22023';
   end if;
   photo_path := nullif(p_payload->>'coverPhotoPath','');
 end if;
 if photo_path is not null then
   if length(photo_path)>200 or not (photo_path ~ ('^' || uid::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$') or exists(select 1 from public.listing_versions where listing_id=l.id and cover_photo_path=photo_path)) then
     raise exception 'You do not own this cover photo.' using errcode='42501';
   end if;
   if not exists(select 1 from storage.objects where bucket_id='listing-covers' and name=photo_path) then
     raise exception 'Upload the cover photo before saving.' using errcode='22023';
   end if;
 end if;
 if v.id is null or v.status <> 'draft' then
   insert into public.listing_versions(listing_id,version_number) values(l.id,coalesce(v.version_number,0)+1) returning * into v;
 end if;
 update public.listing_versions set name=trim(coalesce(p_payload->>'name','')),address=trim(coalesce(p_payload->>'address','')),
 city=trim(coalesce(p_payload->>'city','')),state=trim(coalesce(p_payload->>'state','')),postal_code=trim(coalesce(p_payload->>'zip','')),
 map_location=trim(coalesce(p_payload->>'mapLocation','')),cover_photo_path=photo_path,updated_at=clock_timestamp() where id=v.id returning * into v;
 d:=coalesce(p_payload->'data','{}'::jsonb);
 if jsonb_typeof(d)<>'object' or exists(select 1 from jsonb_each(d) where jsonb_typeof(value)<>'string') then raise exception 'Detail fields must be text.'; end if;
 allowed:=case l.type when 'Mikvah' then array['contactPerson','contactPhone','rav','ravPhone','appointmentRequired','appointmentPhone','season','summerFrom','summerTo','summerNote','winterFrom','winterTo','winterNote','fridayHours','motzeiHours','additionalInfo'] else array['gabbaiName','gabbaiPhone','specialDirections'] end;
 if l.type='Mikvah' then
   insert into public.mikvah_details(version_id,details,contact_publication_confirmed_at)
   values(v.id,(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(d) where key=any(allowed)),case when coalesce(d->>'permission','') in ('yes','true') then now() end)
   on conflict(version_id) do update set details=excluded.details,contact_publication_confirmed_at=excluded.contact_publication_confirmed_at;
 else
   insert into public.shul_details(version_id,details) values(v.id,(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(d) where key=any(allowed)))
   on conflict(version_id) do update set details=excluded.details;
   delete from public.shul_locations where version_id=v.id;
   for loc in select value from jsonb_array_elements(jsonb_build_array(jsonb_build_object('id','primary','name',v.name,'address',v.address,'schedules',coalesce(p_payload->'primarySchedules','[]'::jsonb))) || coalesce(p_payload->'locations','[]'::jsonb)) loop
     insert into public.shul_locations(version_id,client_id,is_primary,name,location_type,address,sort_order)
     values(v.id,coalesce(nullif(loc->>'id',''),gen_random_uuid()::text),i=0,coalesce(loc->>'name',''),coalesce(loc->>'type',''),coalesce(loc->>'address',''),i) returning id into locid;
     if p_submit and i>0 and (length(trim(coalesce(loc->>'name','')))=0 or length(trim(coalesce(loc->>'address','')))=0) then raise exception 'Additional locations require a name and address.'; end if;
     j:=0;
     for sched in select value from jsonb_array_elements(coalesce(loc->'schedules','[]'::jsonb)) loop
       if p_submit and not app_private.schedule_valid(sched) then raise exception 'Complete all prayer schedule fields before submitting.'; end if;
       insert into public.minyan_schedules(location_id,client_id,details,sort_order) values(locid,coalesce(nullif(sched->>'id',''),gen_random_uuid()::text),
        (select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(sched) where key=any(array['prayerType','customPrayerName','scheduleType','daysOfWeek','shabbosPeriod','occasion','seasonalPattern','timeType','startTime','timeDescription','notes'])),j);
       j:=j+1;
     end loop;
     i:=i+1;
   end loop;
 end if;
 if p_submit then
   if v.name='' or v.address='' or v.city='' or v.state='' or v.postal_code='' then raise exception 'Name and complete address are required.'; end if;
   if coalesce(d->>'confirmed','') not in ('yes','true') then raise exception 'Confirm accuracy and authorization before submitting.'; end if;
   if l.type='Mikvah' and coalesce(d->>'permission','') not in ('yes','true') then raise exception 'Confirm permission to publish contact details.'; end if;
   if l.type='Mikvah' and (coalesce(d->>'appointmentRequired','') not in ('Yes','No','Confirm before visiting','Unknown') or (d->>'appointmentRequired'='Yes' and length(trim(coalesce(d->>'appointmentPhone','')))=0)) then raise exception 'Provide appointment guidance and the required appointment phone.'; end if;
   update public.listing_versions set status='pending_review',submitted_by=uid,submitted_at=clock_timestamp(),accuracy_confirmed_at=now(),updated_at=clock_timestamp() where id=v.id;
   insert into public.review_events(listing_id,version_id,actor_id,action) values(l.id,v.id,uid,'submitted');
 end if;
 update public.listings set updated_at=clock_timestamp() where id=l.id;
 return app_private.snapshot(v.id);
end $$;

create or replace function public.admin_save_listing(
  p_payload jsonb, p_listing_id uuid default null, p_expected_version uuid default null,
  p_expected_updated_at timestamptz default null, p_publish boolean default true,
  p_internal_note text default '', p_public_feedback text default ''
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := app_private.require_user();
  l public.listings; v public.listing_versions;
  d jsonb; loc jsonb; sched jsonb; locid uuid;
  photo_path text; source_key_value text; external_id_value text;
  i integer := 0; j integer; allowed text[];
begin
  if not app_private.is_admin() then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text)>200000 or p_publish is null then
    raise exception 'Invalid or oversized listing.' using errcode='22023';
  end if;
  perform app_private.validate_text_fields(p_payload,array['type','name','address','city','state','zip','mapLocation'],1000);
  if coalesce(p_payload->>'type','') not in ('Mikvah','Shul') or length(coalesce(p_internal_note,''))>10000 or length(coalesce(p_public_feedback,''))>10000 then
    raise exception 'Invalid listing type or oversized note.' using errcode='22023';
  end if;
  d := coalesce(p_payload->'data','{}'::jsonb);
  if jsonb_typeof(d)<>'object' then raise exception 'Detail fields must be text.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_each(d) where jsonb_typeof(value)<>'string' or length(value #>> '{}')>10000) then
    raise exception 'Detail fields must be text of at most 10000 characters.' using errcode='22023';
  end if;
  perform app_private.validate_text_fields(d,array['sourceKey','externalId','sourceLabel','sourceUrl'],1000);
  perform app_private.validate_schedules(coalesce(p_payload->'primarySchedules','[]'::jsonb));
  if jsonb_typeof(coalesce(p_payload->'locations','[]'::jsonb))<>'array' then
    raise exception 'Locations must be an array.' using errcode='22023';
  end if;
  if jsonb_array_length(coalesce(p_payload->'locations','[]'::jsonb))>25 then
    raise exception 'A listing may have at most 25 additional locations.' using errcode='22023';
  end if;
  for loc in select value from jsonb_array_elements(coalesce(p_payload->'locations','[]'::jsonb)) loop
    perform app_private.validate_text_fields(loc,array['id','name','type','address'],1000);
    perform app_private.validate_schedules(coalesce(loc->'schedules','[]'::jsonb));
  end loop;

  source_key_value := nullif(trim(d->>'sourceKey'),'');
  external_id_value := nullif(trim(d->>'externalId'),'');
  if (source_key_value is null) <> (external_id_value is null) then
    raise exception 'Source key and external ID must be provided together.' using errcode='22023';
  end if;
  -- Serialize source promotion, including two administrators promoting at once.
  if source_key_value is not null then
    perform pg_advisory_xact_lock(hashtextextended(source_key_value || ':' || external_id_value,0));
  end if;
  if p_listing_id is null then
    if source_key_value is not null and exists(select 1 from public.listing_sources where source_key=source_key_value and external_id=external_id_value) then
      raise exception 'This listing changed. Refresh before saving.' using errcode='40001';
    end if;
    insert into public.listings(type,owner_id) values(p_payload->>'type',null) returning * into l;
  else
    select * into l from public.listings where id=p_listing_id for update;
    if not found then raise exception 'Listing unavailable.' using errcode='22023'; end if;
    if p_payload->>'type' is distinct from l.type then raise exception 'Listing type cannot be changed.' using errcode='22023'; end if;
  end if;
  select * into v from public.listing_versions where listing_id=l.id order by version_number desc limit 1;
  if found and (v.id is distinct from p_expected_version or v.updated_at is distinct from p_expected_updated_at) then
    raise exception 'This listing changed. Refresh before saving.' using errcode='40001';
  end if;
  photo_path := v.cover_photo_path;
  if p_payload ? 'coverPhotoPath' then
    if jsonb_typeof(p_payload->'coverPhotoPath') not in ('string','null') then
      raise exception 'Cover photo path must be text.' using errcode='22023';
    end if;
    photo_path := nullif(p_payload->>'coverPhotoPath','');
  end if;
  if photo_path is not null then
    if length(photo_path)>200 or not (
      photo_path ~ ('^' || uid::text || '/[0-9a-f-]{36}\.(jpg|png|webp)$')
      or exists(select 1 from public.listing_versions where listing_id=l.id and cover_photo_path=photo_path)
    ) then raise exception 'This cover photo does not belong to this listing.' using errcode='42501'; end if;
    if not exists(select 1 from storage.objects where bucket_id='listing-covers' and name=photo_path) then
      raise exception 'Upload the cover photo before saving.' using errcode='22023';
    end if;
  end if;
  -- Release the active-version slot without modifying the submitted snapshot.
  if v.status='pending_review' then
    update public.listing_versions set status='changes_requested',updated_at=clock_timestamp() where id=v.id;
    insert into public.review_events(listing_id,version_id,actor_id,action,public_feedback,internal_note)
    values(l.id,v.id,uid,'changes_requested','Superseded by an administrator update.','Original submitted snapshot retained.');
  end if;
  if v.id is null or v.status<>'draft' then
    insert into public.listing_versions(listing_id,version_number) values(l.id,coalesce(v.version_number,0)+1) returning * into v;
  end if;
  update public.listing_versions set name=trim(coalesce(p_payload->>'name','')),address=trim(coalesce(p_payload->>'address','')),
    city=trim(coalesce(p_payload->>'city','')),state=trim(coalesce(p_payload->>'state','')),postal_code=trim(coalesce(p_payload->>'zip','')),
    map_location=trim(coalesce(p_payload->>'mapLocation','')),cover_photo_path=photo_path,updated_at=clock_timestamp()
  where id=v.id returning * into v;
  allowed := case l.type when 'Mikvah' then array['contactPerson','contactPhone','rav','ravPhone','appointmentRequired','appointmentPhone','season','summerFrom','summerTo','summerNote','winterFrom','winterTo','winterNote','fridayHours','motzeiHours','additionalInfo']
    else array['gabbaiName','gabbaiPhone','specialDirections','scheduleSource'] end;
  -- Admin authority is recorded in review_events, never as contributor consent.
  if l.type='Mikvah' then
    insert into public.mikvah_details(version_id,details)
    values(v.id,(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(d) where key=any(allowed)))
    on conflict(version_id) do update set details=excluded.details;
  else
    insert into public.shul_details(version_id,details)
    values(v.id,(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(d) where key=any(allowed)))
    on conflict(version_id) do update set details=excluded.details;
    delete from public.shul_locations where version_id=v.id;
    for loc in select value from jsonb_array_elements(jsonb_build_array(jsonb_build_object('id','primary','name',v.name,'address',v.address,'schedules',coalesce(p_payload->'primarySchedules','[]'::jsonb))) || coalesce(p_payload->'locations','[]'::jsonb)) loop
      if p_publish and i>0 and (length(trim(coalesce(loc->>'name','')))=0 or length(trim(coalesce(loc->>'address','')))=0) then
        raise exception 'Additional locations require a name and address.' using errcode='22023';
      end if;
      insert into public.shul_locations(version_id,client_id,is_primary,name,location_type,address,sort_order)
      values(v.id,coalesce(nullif(loc->>'id',''),gen_random_uuid()::text),i=0,coalesce(loc->>'name',''),coalesce(loc->>'type',''),coalesce(loc->>'address',''),i) returning id into locid;
      j := 0;
      for sched in select value from jsonb_array_elements(coalesce(loc->'schedules','[]'::jsonb)) loop
        if p_publish and not app_private.schedule_valid(sched) then
          raise exception 'Complete all prayer schedule fields before publishing.' using errcode='22023';
        end if;
        insert into public.minyan_schedules(location_id,client_id,details,sort_order)
        values(locid,coalesce(nullif(sched->>'id',''),gen_random_uuid()::text),
          (select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(sched) where key=any(array['prayerType','customPrayerName','scheduleType','daysOfWeek','shabbosPeriod','occasion','seasonalPattern','timeType','startTime','timeDescription','notes'])),j);
        j := j+1;
      end loop;
      i := i+1;
    end loop;
  end if;
  if source_key_value is not null then
    if exists(select 1 from public.listing_sources where source_key=source_key_value and external_id=external_id_value and listing_id<>l.id) then
      raise exception 'Source already belongs to another listing. Refresh before saving.' using errcode='40001';
    end if;
    insert into public.listing_sources(listing_id,source_key,external_id,label,url)
    values(l.id,source_key_value,external_id_value,coalesce(d->>'sourceLabel',''),coalesce(d->>'sourceUrl',''))
    on conflict(source_key,external_id) do update set label=excluded.label,url=excluded.url;
  end if;
  if p_publish then
    if v.name='' or v.address='' or v.city='' or v.state='' or v.postal_code='' then
      raise exception 'Name and complete address are required.' using errcode='22023';
    end if;
    if l.type='Mikvah' and (coalesce(d->>'appointmentRequired','') not in ('Yes','No','Confirm before visiting','Unknown') or (d->>'appointmentRequired'='Yes' and length(trim(coalesce(d->>'appointmentPhone','')))=0)) then
      raise exception 'Provide appointment guidance and the required appointment phone.' using errcode='22023';
    end if;
    update public.listing_versions set status='approved',updated_at=clock_timestamp() where id=v.id;
    update public.listings set published_version_id=v.id,visibility=case when l.visibility='archived' then 'archived' else 'published' end,updated_at=clock_timestamp() where id=l.id;
  else
    update public.listings set updated_at=clock_timestamp() where id=l.id;
  end if;
  insert into public.review_events(listing_id,version_id,actor_id,action,public_feedback,internal_note)
  values(l.id,v.id,uid,case when p_publish then 'admin_published' else 'admin_edited' end,trim(coalesce(p_public_feedback,'')),coalesce(p_internal_note,''));
  return (select item from jsonb_array_elements(public.admin_listings()) item where item->>'id'=l.id::text);
end $$;
revoke all on function public.admin_save_listing(jsonb,uuid,uuid,timestamptz,boolean,text,text) from public,anon;
grant execute on function public.admin_save_listing(jsonb,uuid,uuid,timestamptz,boolean,text,text) to authenticated;

create table if not exists public.site_content (
  key text primary key,
  content jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
alter table public.site_content enable row level security;
revoke all on public.site_content from public,anon,authenticated;

create or replace function public.get_site_content() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(key,content),'{}'::jsonb) from public.site_content
$$;
create or replace function public.admin_save_site_content(p_content jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid := app_private.require_user(); entry record;
  allowed text[] := array['announcementBanner','homeHeroEyebrow','homeHeroTitle','homeHeroSubtitle','aboutTitle','aboutBody','mikvahHeroTitle','mikvahHeroSubtitle','mikvahDisclaimer','shulDisclaimer','shabbosNotice','footerDedication','contactEmail'];
begin
  if not app_private.is_admin() then raise exception 'Administrator access required.' using errcode='42501'; end if;
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  if p_content is null or jsonb_typeof(p_content)<>'object' or octet_length(p_content::text)>100000 then
    raise exception 'Website content must be a flat text object.' using errcode='22023';
  end if;
  for entry in select * from jsonb_each(p_content) loop
    if not entry.key=any(allowed) or jsonb_typeof(entry.value)<>'string' or length(entry.value #>> '{}')>5000 then
      raise exception 'Unknown website key or invalid text (maximum 5000 characters).' using errcode='22023';
    end if;
    if entry.key='contactEmail' and entry.value #>> '{}' !~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' then
      raise exception 'Enter a valid contact email.' using errcode='22023';
    end if;
    insert into public.site_content(key,content,updated_by) values(entry.key,entry.value,uid)
    on conflict(key) do update set content=excluded.content,updated_at=clock_timestamp(),updated_by=excluded.updated_by;
  end loop;
  return public.get_site_content();
end $$;
revoke all on function public.get_site_content() from public;
grant execute on function public.get_site_content() to anon,authenticated;
revoke all on function public.admin_save_site_content(jsonb) from public,anon;
grant execute on function public.admin_save_site_content(jsonb) to authenticated;
-- Repeatable promotion of the three existing sourced shuls. Never overwrite edited records.
do $seed$ declare lid uuid; vid uuid; locid uuid; begin
  if not exists(select 1 from public.listing_sources where source_key='catskills-shuls' and external_id='woodbourne-bnai-israel') then
    insert into public.listings(type) values('Shul') returning id into lid;
    insert into public.listing_versions(listing_id,version_number,name,address,city,state,postal_code,map_location)
    values(lid,1,'B''nai Israel — The Woodbourne Shul','457 State Route 52','Woodbourne','NY','12788','457 State Route 52, Woodbourne, NY 12788') returning id into vid;
    insert into public.shul_details(version_id,details) values(vid,'{"gabbaiPhone":"646-256-4049","scheduleSource":"Sample schedule — confirm with shul"}'::jsonb);
    insert into public.shul_locations(version_id,client_id,is_primary,name,address,sort_order) values(vid,'primary',true,'B''nai Israel — The Woodbourne Shul','457 State Route 52',0) returning id into locid;
    insert into public.minyan_schedules(location_id,client_id,details,sort_order)
    select locid,value->>'id',value-'id',(ordinality-1)::integer from jsonb_array_elements('[{"id":"sample-woodbourne-bnai-israel-shacharis-early","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"07:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-shacharis-late","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"13:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-mincha-shkiah","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"variable","startTime":"","timeDescription":"15 minutes before Shkiah","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"20:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-daf-yomi","prayerType":"Other","customPrayerName":"Daf Yomi Shiur","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"06:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-friday-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-kabbalas-shabbos","prayerType":"Kabbalas Shabbos","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"19:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-shabbos-shacharis","prayerType":"Shacharis","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-musaf","prayerType":"Musaf","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"10:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-shabbos-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-woodbourne-bnai-israel-motzaei-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Motzaei Shabbos","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"20:20","timeDescription":"","notes":"Sample schedule — confirm with shul"}]'::jsonb) with ordinality;
    insert into public.listing_sources(listing_id,source_key,external_id,label,url) values(lid,'catskills-shuls','woodbourne-bnai-israel','Shul website','https://www.thewoodbourneshul.com/contact');
    update public.listing_versions set status='approved' where id=vid;
    update public.listings set visibility='published',published_version_id=vid where id=lid;
    insert into public.review_events(listing_id,version_id,action,internal_note) values(lid,vid,'imported','Sourced shul with clearly labeled illustrative schedules; no facility verification or contributor attestation.');
  end if;

  if not exists(select 1 from public.listing_sources where source_key='catskills-shuls' and external_id='ohave-shalom-woodridge') then
    insert into public.listings(type) values('Shul') returning id into lid;
    insert into public.listing_versions(listing_id,version_number,name,address,city,state,postal_code,map_location)
    values(lid,1,'Ohave Shalom — Woodridge Shul','14 Maurice Rose Street','Woodridge','NY','12789','14 Maurice Rose Street, Woodridge, NY 12789') returning id into vid;
    insert into public.shul_details(version_id,details) values(vid,'{"gabbaiPhone":"","scheduleSource":"Sample schedule — confirm with shul"}'::jsonb);
    insert into public.shul_locations(version_id,client_id,is_primary,name,address,sort_order) values(vid,'primary',true,'Ohave Shalom — Woodridge Shul','14 Maurice Rose Street',0) returning id into locid;
    insert into public.minyan_schedules(location_id,client_id,details,sort_order)
    select locid,value->>'id',value-'id',(ordinality-1)::integer from jsonb_array_elements('[{"id":"sample-ohave-shalom-woodridge-shacharis-early","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"07:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-shacharis-late","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"17:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-mincha-shkiah","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"variable","startTime":"","timeDescription":"15 minutes before Shkiah","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"20:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-daf-yomi","prayerType":"Other","customPrayerName":"Daf Yomi Shiur","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"06:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-friday-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-kabbalas-shabbos","prayerType":"Kabbalas Shabbos","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"19:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-shabbos-shacharis","prayerType":"Shacharis","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-musaf","prayerType":"Musaf","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"10:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-shabbos-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-ohave-shalom-woodridge-motzaei-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Motzaei Shabbos","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"20:20","timeDescription":"","notes":"Sample schedule — confirm with shul"}]'::jsonb) with ordinality;
    insert into public.listing_sources(listing_id,source_key,external_id,label,url) values(lid,'catskills-shuls','ohave-shalom-woodridge','Listing source','https://dafyomidirectory.org/shiur-location/woodridge-shul-ohave-shalom/');
    update public.listing_versions set status='approved' where id=vid;
    update public.listings set visibility='published',published_version_id=vid where id=lid;
    insert into public.review_events(listing_id,version_id,action,internal_note) values(lid,vid,'imported','Sourced shul with clearly labeled illustrative schedules; no facility verification or contributor attestation.');
  end if;

  if not exists(select 1 from public.listing_sources where source_key='catskills-shuls' and external_id='agudas-achim-livingston-manor') then
    insert into public.listings(type) values('Shul') returning id into lid;
    insert into public.listing_versions(listing_id,version_number,name,address,city,state,postal_code,map_location)
    values(lid,1,'Congregation Agudas Achim','587 Old Route 17','Livingston Manor','NY','12758','587 Old Route 17, Livingston Manor, NY 12758') returning id into vid;
    insert into public.shul_details(version_id,details) values(vid,'{"gabbaiPhone":"845-439-3600","scheduleSource":"Sample schedule — confirm with shul"}'::jsonb);
    insert into public.shul_locations(version_id,client_id,is_primary,name,address,sort_order) values(vid,'primary',true,'Congregation Agudas Achim','587 Old Route 17',0) returning id into locid;
    insert into public.minyan_schedules(location_id,client_id,details,sort_order)
    select locid,value->>'id',value-'id',(ordinality-1)::integer from jsonb_array_elements('[{"id":"sample-agudas-achim-livingston-manor-shacharis-early","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"07:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-shacharis-late","prayerType":"Shacharis","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"13:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-mincha-shkiah","prayerType":"Mincha","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"variable","startTime":"","timeDescription":"15 minutes before Shkiah","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"21:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-daf-yomi","prayerType":"Other","customPrayerName":"Daf Yomi Shiur","scheduleType":"weekly","daysOfWeek":[0,1,2,3,4,5],"shabbosPeriod":"","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"06:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-friday-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-kabbalas-shabbos","prayerType":"Kabbalas Shabbos","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Friday evening","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"19:00","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-shabbos-shacharis","prayerType":"Shacharis","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"08:30","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-musaf","prayerType":"Musaf","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"10:45","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-shabbos-mincha","prayerType":"Mincha","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Shabbos day","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"18:15","timeDescription":"","notes":"Sample schedule — confirm with shul"},{"id":"sample-agudas-achim-livingston-manor-motzaei-maariv","prayerType":"Maariv","customPrayerName":"","scheduleType":"shabbos","daysOfWeek":[],"shabbosPeriod":"Motzaei Shabbos","occasion":"","seasonalPattern":"","timeType":"fixed","startTime":"20:20","timeDescription":"","notes":"Sample schedule — confirm with shul"}]'::jsonb) with ordinality;
    insert into public.listing_sources(listing_id,source_key,external_id,label,url) values(lid,'catskills-shuls','agudas-achim-livingston-manor','Shul website','https://congregationagudasachim.org/directions/');
    update public.listing_versions set status='approved' where id=vid;
    update public.listings set visibility='published',published_version_id=vid where id=lid;
    insert into public.review_events(listing_id,version_id,action,internal_note) values(lid,vid,'imported','Sourced shul with clearly labeled illustrative schedules; no facility verification or contributor attestation.');
  end if;
end $seed$;

notify pgrst,'reload schema';
commit;
