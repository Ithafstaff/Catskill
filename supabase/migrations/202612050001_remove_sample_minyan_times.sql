begin;

-- The original seed copied demo rows into approved snapshots. Remove those
-- rows and their source label across versions. Four form-entered examples are
-- identified by their published version and schedule IDs. Preserve listings,
-- ownership, publication pointers, review history, and real schedules.
lock table public.listings in access exclusive mode;
alter table public.minyan_schedules disable trigger immutable_detail;
alter table public.shul_details disable trigger immutable_detail;

with published_demo_schedules(version_id, client_id) as (
  values
    ('4e389107-aa7e-4a41-ae32-49ffdab8f97f'::uuid, 'schedule-d1478686-a406-448b-9e48-701c9c60e81f'),
    ('4e389107-aa7e-4a41-ae32-49ffdab8f97f'::uuid, 'schedule-befea392-a609-487b-8385-ed0d24f90c03'),
    ('c82e6927-504f-4b08-b080-403572b49fe7'::uuid, 'schedule-146fc0d5-ab49-41b4-b181-9db03ed110c9'),
    ('b4e4d365-bbc8-41ea-9b71-d146b70533fa'::uuid, 'schedule-0b2c3eba-3c90-4466-98de-fecf33f6ee70')
), removed_schedules as (
  delete from public.minyan_schedules as schedule
  using public.shul_locations as location
  where schedule.location_id = location.id
    and (
      (
        schedule.client_id ~ '^sample-(woodbourne-bnai-israel|ohave-shalom-woodridge|agudas-achim-livingston-manor)-'
        and schedule.details->>'notes' = 'Sample schedule — confirm with shul'
      )
      or exists (
        select 1 from published_demo_schedules as demo
        where demo.version_id = location.version_id
          and demo.client_id = schedule.client_id
      )
    )
  returning location.version_id
), cleaned_details as (
  update public.shul_details
  set details = details - 'scheduleSource'
  where details->>'scheduleSource' = 'Sample schedule — confirm with shul'
  returning version_id
)
update public.listing_versions
set updated_at = clock_timestamp()
where id in (
  select version_id from removed_schedules
  union
  select version_id from cleaned_details
);

alter table public.minyan_schedules enable trigger immutable_detail;
alter table public.shul_details enable trigger immutable_detail;

commit;
