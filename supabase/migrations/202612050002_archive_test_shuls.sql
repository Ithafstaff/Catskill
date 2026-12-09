begin;

-- Scope the cleanup to the three reviewed test profiles and their checked
-- public versions. Record each archive in the normal listing history.
with test_profiles(listing_id, version_id, name) as (
  values
    ('3ffd6a2f-22ec-4e8a-8735-292951f97c86'::uuid, '4e389107-aa7e-4a41-ae32-49ffdab8f97f'::uuid, 'Test Shul'),
    ('2220a297-7877-4b23-937c-02c60c013507'::uuid, 'c82e6927-504f-4b08-b080-403572b49fe7'::uuid, 'Test Name'),
    ('eea423ce-d201-4282-b17f-0dd342caa11b'::uuid, 'b4e4d365-bbc8-41ea-9b71-d146b70533fa'::uuid, 'Marc Steven')
), archived as (
  update public.listings as listing
  set visibility = 'archived',
      updated_at = clock_timestamp()
  from test_profiles as test
  join public.listing_versions as version
    on version.id = test.version_id
    and version.listing_id = test.listing_id
    and version.name = test.name
  where listing.id = test.listing_id
    and listing.published_version_id = test.version_id
    and listing.type = 'Shul'
    and listing.visibility = 'published'
  returning listing.id, listing.published_version_id
)
insert into public.review_events (listing_id, version_id, action, internal_note)
select id, published_version_id, 'archived', 'Removed a verified test shul from the public directory.'
from archived;

commit;
