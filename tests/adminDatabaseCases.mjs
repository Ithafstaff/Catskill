import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"

/** Minimal Storage schema, matching the columns and policies used by the migration. */
export async function migrateAdminEditing(db, includeAdmin = true) {
  await db.exec(`
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
  `)
  for (const name of [
    "202611130001_listing_cover_photos",
    ...(includeAdmin ? ["202611180001_admin_edit_power"] : []),
  ]) {
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${name}.sql`, import.meta.url),
        "utf8",
      ),
    )
  }
}

export async function adminDatabaseCases(
  t,
  { db, as, owner, other, admin, unverified },
) {
  const schedule = {
    id: "morning",
    prayerType: "Shacharis",
    scheduleType: "weekly",
    daysOfWeek: [0, 1],
    timeType: "fixed",
    startTime: "07:00",
  }
  const payload = {
    type: "Shul",
    name: "Admin workflow shul",
    address: "1 Main Street",
    city: "Liberty",
    state: "NY",
    zip: "12754",
    data: {},
    primarySchedules: [schedule],
    locations: [],
  }
  const adminSave = async (
    value = payload,
    previous = null,
    publish = true,
    actor = admin,
  ) =>
    (
      await as(
        actor,
        "select public.admin_save_listing($1,$2,$3,$4,$5,$6,$7) item",
        [
          JSON.stringify(value),
          previous?.id || null,
          previous?.versionId || null,
          previous?.updatedAt || null,
          publish,
          "Private admin edit",
          "Updated by the directory team",
        ],
      )
    )[0].item
  const contributorSave = async (previous = null, value = payload) =>
    (
      await as(owner, "select public.save_listing($1,$2,$3,$4,true) item", [
        JSON.stringify({
          ...value,
          data: { ...value.data, confirmed: "yes", permission: "yes" },
        }),
        previous?.id || null,
        previous?.versionId || null,
        previous?.updatedAt || null,
      ])
    )[0].item
  const publicItems = async () =>
    (await as(null, "select public.directory_listings() items"))[0].items

  await t.test(
    "admin RPCs reject anonymous, contributor, and unverified identities",
    async () => {
      for (const actor of [null, owner, other, unverified]) {
        await assert.rejects(
          adminSave(payload, null, true, actor),
          /Administrator access required|permission denied|verified email/,
        )
        await assert.rejects(
          as(actor, "select public.admin_save_site_content('{}')"),
          /Administrator access required|permission denied|verified email/,
        )
      }
    },
  )
  await t.test(
    "admin can publish a contributor submission, retaining immutable snapshots, ownership and contacts",
    async () => {
      const submitted = await contributorSave()
      const edited = await adminSave(
        {
          ...submitted,
          name: "Admin corrected pending shul",
          locations: [
            {
              id: "annex",
              name: "Annex",
              type: "Beis Medrash",
              address: "2 Main Street",
              schedules: [
                {
                  ...schedule,
                  id: "annex-time",
                  prayerType: "Mincha",
                  startTime: "14:00",
                },
              ],
            },
          ],
        },
        submitted,
      )
      assert.equal(edited.status, "Published")
      assert.equal(edited.ownerId, owner)
      assert.equal(edited.reviewStatus, "approved")
      assert.equal(edited.contributorEmail, `${owner}@example.test`)
      assert.equal(edited.versionNumber, submitted.versionNumber + 1)
      assert.equal(edited.publishedVersion.name, "Admin corrected pending shul")
      const original = (
        await db.query(
          "select status,name from public.listing_versions where id=$1",
          [submitted.versionId],
        )
      ).rows[0]
      assert.equal(original.name, submitted.name)
      assert.equal(original.status, "changes_requested")
      const live = (await publicItems()).find((item) => item.id === edited.id)
      assert.equal(live.locations[0].name, "Annex")
      assert.equal(live.locations[0].schedules[0].startTime, "14:00")
      for (const key of [
        "ownerId",
        "ownerName",
        "contributorEmail",
        "contributorPhone",
        "internalNote",
        "reviewNotes",
      ])
        assert.equal(key in live, false)
      assert.equal(live.data.confirmed, undefined)
      assert.equal(live.data.permission, undefined)
      const mine = (
        await as(owner, "select public.my_listings() items")
      )[0].items.find((item) => item.id === edited.id)
      assert.equal(mine.ownerId, owner)
      assert.equal(mine.name, edited.name)
      await assert.rejects(
        contributorSave(submitted),
        (error) => error.code === "40001",
      )
      const newest = await adminSave(
        { ...edited, name: "Admin corrected published shul" },
        edited,
      )
      assert.equal(
        (await publicItems()).find((item) => item.id === edited.id).name,
        newest.name,
      )
      await assert.rejects(
        adminSave(edited, edited),
        (error) => error.code === "40001",
      )
      await assert.rejects(
        db.query(
          "update public.listing_versions set name='tampered' where id=$1",
          [newest.versionId],
        ),
        /Submitted snapshots/,
      )
      await assert.rejects(
        db.query(
          "update public.minyan_schedules set details='{}' where location_id in (select id from public.shul_locations where version_id=$1)",
          [newest.versionId],
        ),
        /Submitted detail/,
      )
      const history = (
        await as(admin, "select public.listing_history($1) events", [edited.id])
      )[0].events
      assert(
        history.some(
          (event) =>
            event.action === "admin_published" &&
            event.internalNote === "Private admin edit",
        ),
      )
      assert(
        (
          await as(owner, "select public.listing_history($1) events", [
            edited.id,
          ])
        )[0].events.every((event) => !("internalNote" in event)),
      )
    },
  )
  await t.test(
    "drafts preserve the public version; rejected, changes-requested and archived listings remain editable",
    async () => {
      const published = await adminSave()
      const draft = await adminSave(
        { ...published, name: "Private admin draft" },
        published,
        false,
      )
      assert.equal(draft.status, "Draft")
      assert.equal(draft.publishedVersion.name, published.name)
      assert.equal(
        (await publicItems()).find((item) => item.id === draft.id).name,
        published.name,
      )
      const draftAgain = await adminSave(
        { ...draft, name: "Revised admin draft" },
        draft,
        false,
      )
      assert.equal(draftAgain.versionId, draft.versionId)
      assert.notEqual(draftAgain.updatedAt, draft.updatedAt)
      const republished = await adminSave(draftAgain, draftAgain)
      assert.equal(republished.versionId, draftAgain.versionId)
      await as(admin, "select public.set_listing_archived($1,true)", [
        republished.id,
      ])
      const archived = await adminSave(
        { ...republished, name: "Archived correction" },
        republished,
      )
      assert.equal(archived.visibility, "archived")
      assert(!(await publicItems()).some((item) => item.id === archived.id))
      await as(admin, "select public.set_listing_archived($1,false)", [
        archived.id,
      ])
      assert.equal(
        (await publicItems()).find((item) => item.id === archived.id).name,
        archived.name,
      )
      const pending = await contributorSave()
      const supersedingDraft = await adminSave(
        { ...pending, name: "Pending correction draft" },
        pending,
        false,
      )
      assert.equal(supersedingDraft.status, "Draft")
      assert.equal(supersedingDraft.versionNumber, pending.versionNumber + 1)
      assert(!(await publicItems()).some((item) => item.id === pending.id))
      assert.equal(
        (
          await db.query(
            "select count(*)::int n from public.listing_versions where listing_id=$1 and status in ('draft','pending_review')",
            [pending.id],
          )
        ).rows[0].n,
        1,
      )
      for (const decision of ["rejected", "changes_requested"]) {
        const submission = await contributorSave()
        await as(admin, "select public.review_listing($1,$2,'Please revise')", [
          submission.versionId,
          decision,
        ])
        const latest = (
          await as(admin, "select public.admin_listings() items")
        )[0].items.find((item) => item.id === submission.id)
        assert.equal((await adminSave(latest, latest)).status, "Published")
      }
    },
  )
  await t.test(
    "admin promotion is attributed, unowned, idempotent and accepts no invented attestations",
    async () => {
      const data = {
        sourceKey: "test-source",
        externalId: "source-shul",
        sourceLabel: "Sourced shul",
        sourceUrl: "https://example.test/shul",
      }
      const saved = await adminSave({ ...payload, data })
      assert.equal(saved.ownerId, null)
      assert.equal(saved.ownerName, "Directory administrator")
      assert.equal(saved.data.confirmed, "")
      assert.equal(saved.data.externalId, data.externalId)
      await assert.rejects(
        adminSave({ ...payload, data }),
        (error) => error.code === "40001",
      )
      assert.equal(
        (await adminSave({ ...saved, name: "Edited sourced listing" }, saved))
          .name,
        "Edited sourced listing",
      )
      await assert.rejects(
        adminSave({ ...payload, data }, await adminSave()),
        (error) => error.code === "40001",
      )
      const imported = (
        await as(admin, "select public.admin_listings() items")
      )[0].items.find((item) => item.type === "Mikvah" && item.ownerId === null)
      if (imported) {
        const updated = await adminSave(
          { ...imported, name: "Admin edited imported Mikvah" },
          imported,
        )
        assert.equal(updated.ownerId, null)
        assert.equal(
          (await publicItems()).find((item) => item.id === imported.id).name,
          updated.name,
        )
      }
    },
  )
  await t.test(
    "existing contributor photos survive admin edits; foreign-listing paths and missing objects are rejected",
    async () => {
      const photoPath = `${owner}/30000000-0000-4000-8000-000000000001.webp`
      const otherPath = `${other}/30000000-0000-4000-8000-000000000002.webp`
      const adminPath = `${admin}/30000000-0000-4000-8000-000000000003.webp`
      for (const name of [photoPath, otherPath, adminPath])
        await db.query(
          "insert into storage.objects(bucket_id,name) values('listing-covers',$1)",
          [name],
        )
      const pending = await contributorSave(null, {
        ...payload,
        coverPhotoPath: photoPath,
      })
      const published = await adminSave(
        { ...pending, name: "Retained contributor photo" },
        pending,
      )
      assert.equal(published.coverPhotoPath, photoPath)
      const changed = await adminSave(
        { ...published, name: "Text only edit" },
        published,
      )
      assert.equal(changed.coverPhotoPath, photoPath)
      await assert.rejects(
        adminSave({ ...changed, coverPhotoPath: otherPath }, changed),
        (error) => error.code === "42501",
      )
      await assert.rejects(
        adminSave({ ...payload, coverPhotoPath: photoPath }),
        (error) => error.code === "42501",
      )
      await assert.rejects(
        adminSave(
          {
            ...changed,
            coverPhotoPath: `${admin}/30000000-0000-4000-8000-000000000004.webp`,
          },
          changed,
        ),
        (error) => error.code === "22023",
      )
      const replacement = await adminSave(
        { ...changed, coverPhotoPath: adminPath },
        changed,
      )
      assert.equal(replacement.coverPhotoPath, adminPath)
      assert.equal(
        (
          await as(owner, "select public.can_read_listing_cover($1) allowed", [
            adminPath,
          ])
        )[0].allowed,
        true,
      )
      const ownerRevision = await contributorSave(replacement, replacement)
      assert.equal(ownerRevision.status, "Pending Review")
      assert.equal(ownerRevision.coverPhotoPath, adminPath)
      const latest = await adminSave(ownerRevision, ownerRevision)

      assert.equal(
        (await adminSave({ ...latest, coverPhotoPath: null }, latest))
          .coverPhotoPath,
        null,
      )
    },
  )
  await t.test(
    "admin validation rejects malformed JSON and incomplete publication atomically",
    async () => {
      const count = (
        await db.query("select count(*)::int n from public.listings")
      ).rows[0].n
      for (const invalid of [
        null,
        [],
        {},
        { ...payload, name: {} },
        { ...payload, name: "x".repeat(1001) },
        { ...payload, data: null },
        { ...payload, data: { note: {} } },
        { ...payload, data: { note: "x".repeat(10001) } },
        { ...payload, primarySchedules: {} },
        { ...payload, primarySchedules: [{ ...schedule, daysOfWeek: [6] }] },
        { ...payload, primarySchedules: [{ ...schedule, notes: {} }] },
        { ...payload, primarySchedules: [{ ...schedule, startTime: "25:00" }] },
        { ...payload, locations: {} },
        { ...payload, locations: [null] },
        { ...payload, locations: [{ name: "", address: "" }] },
        { ...payload, name: "" },
        { ...payload, type: "Mikvah", data: { appointmentRequired: "Yes" } },
        { ...payload, coverPhotoPath: 1 },
      ]) {
        await assert.rejects(
          adminSave(invalid),
          (error) => error.code === "22023",
        )
      }
      assert.equal(
        (await db.query("select count(*)::int n from public.listings")).rows[0]
          .n,
        count,
      )
    },
  )
  await t.test(
    "website content round-trips safely, enforces allowlist and denies direct table access",
    async () => {
      const content = {
        announcementBanner: "Holiday schedule",
        homeHeroTitle: "Find your community",
        footerDedication: "לע״נ ישראל",
        contactEmail: "community@example.test",
      }
      const updated = (
        await as(admin, "select public.admin_save_site_content($1) content", [
          JSON.stringify(content),
        ])
      )[0].content
      assert.deepEqual(updated, content)
      assert.deepEqual(
        (await as(null, "select public.get_site_content() content"))[0].content,
        content,
      )
      for (const invalid of [
        null,
        [],
        { ownerId: "private" },
        { homeHeroTitle: {} },
        { aboutBody: "x".repeat(5001) },
        { contactEmail: "x\r\nBcc: injection@example.test" },
      ])
        await assert.rejects(
          as(admin, "select public.admin_save_site_content($1)", [
            JSON.stringify(invalid),
          ]),
          (error) => error.code === "22023",
        )
      assert.deepEqual(
        (await as(null, "select public.get_site_content() content"))[0].content,
        content,
      )
      for (const actor of [null, owner, admin])
        for (const sql of [
          "select * from public.site_content",
          "insert into public.site_content(key) values('homeHeroTitle')",
          "update public.site_content set content='{}'",
          "delete from public.site_content",
        ])
          await assert.rejects(as(actor, sql), /permission denied/)
      for (const query of [
        "admin_save_listing($1)",
        "admin_save_site_content($1)",
      ]) {
        await db.exec("begin; set local role authenticated")
        try {
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
            admin,
          ])
          await db.query(`select public.${query}`, [
            JSON.stringify(query.includes("listing") ? payload : {}),
          ])
          const headers = (
            await db.query(
              "select current_setting('response.headers',true) value",
            )
          ).rows[0].value
          assert.deepEqual(JSON.parse(headers), [
            { "Cache-Control": "private, no-store" },
          ])
        } finally {
          await db.exec("rollback")
        }
      }
    },
  )
  await t.test(
    "admin migration can be reapplied without changing edited content",
    async () => {
      const seededShul = (
        await as(admin, "select public.admin_listings() items")
      )[0].items.find((item) => item.data.sourceKey === "catskills-shuls")
      const editedSeed = await adminSave(
        { ...seededShul, name: "Updated seeded shul" },
        seededShul,
      )

      await db.exec(
        await readFile(
          new URL(
            "../supabase/migrations/202611180001_admin_edit_power.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      )
      assert.equal(
        (await as(null, "select public.get_site_content() content"))[0].content
          .homeHeroTitle,
        "Find your community",
      )
      const seeded = (
        await db.query(
          "select count(*)::int n from public.listing_sources where source_key='catskills-shuls'",
        )
      ).rows[0].n
      assert.equal(seeded, 3)
      assert.equal(
        (await publicItems()).find((item) => item.id === editedSeed.id).name,
        "Updated seeded shul",
      )
    },
  )

  await t.test("Minyan cleanup removes seeded times and preserves corrected schedules", async () => {
    const seededShuls = (await publicItems()).filter(
      (item) => item.data.sourceKey === "catskills-shuls",
    )
    assert.equal(seededShuls.length, 3)
    const seed = seededShuls[0]
    const corrected = {
      ...seed.primarySchedules[0],
      startTime: "08:15",
      notes: "Confirmed with the shul",
    }
    const current = (
      await as(admin, "select public.admin_listings() items")
    )[0].items.find((item) => item.id === seed.id)
    const edited = await adminSave(
      {
        ...current,
        primarySchedules: [corrected, ...current.primarySchedules.slice(1)],
        locations: [{
          id: "annex",
          name: "Annex",
          type: "Beis Medrash",
          address: "2 Main Street",
          schedules: [current.primarySchedules[1]],
        }],
      },
      current,
    )
    const demoVersionId = "b4e4d365-bbc8-41ea-9b71-d146b70533fa"
    const demoScheduleId = "schedule-0b2c3eba-3c90-4466-98de-fecf33f6ee70"
    const demoListingId = (
      await db.query("insert into public.listings(type) values ('Shul') returning id")
    ).rows[0].id
    const newVersion = await db.query(
      "insert into public.listing_versions(id,listing_id,version_number,name,address,city,state,postal_code) values ($1,$2,1,'Form-entered example','1 Main Street','Liberty','NY','12754')",
      [demoVersionId, demoListingId],
    )
    assert.equal(newVersion.affectedRows, 1)
    const demoLocationId = (
      await db.query(
        "insert into public.shul_locations(version_id,client_id,is_primary) values ($1,'primary',true) returning id",
        [demoVersionId],
      )
    ).rows[0].id
    const { id: _unused, ...scheduleDetails } = schedule
    await db.query(
      "insert into public.minyan_schedules(location_id,client_id,details) values ($1,$2,$3)",
      [demoLocationId, demoScheduleId, JSON.stringify(scheduleDetails)],
    )
    await db.query("update public.listing_versions set status='approved' where id=$1", [demoVersionId])
    await db.query(
      "update public.listings set published_version_id=$1,visibility='published' where id=$2",
      [demoVersionId, demoListingId],
    )
    const formListing = (
      await as(admin, "select public.admin_listings() items")
    )[0].items.find((item) => item.id === demoListingId)
    const correctedFormSchedule = {
      ...formListing.primarySchedules[0],
      startTime: "08:15",
    }
    await adminSave({ ...formListing, primarySchedules: [correctedFormSchedule] }, formListing)

    const migration = await readFile(
      new URL(
        "../supabase/migrations/202612050001_remove_sample_minyan_times.sql",
        import.meta.url,
      ),
      "utf8",
    )
    await db.exec(migration)
    const published = await publicItems()
    assert.deepEqual(
      published.find((item) => item.id === demoListingId).primarySchedules,
      [correctedFormSchedule],
    )
    assert.deepEqual(
      (await db.query("select id from public.minyan_schedules where location_id=$1", [demoLocationId])).rows,
      [],
    )
    for (const before of seededShuls) {
      const after = published.find((item) => item.id === before.id)
      assert.equal(after.name, before.name)
      assert.equal(after.address, before.address)
      assert.equal(after.data.scheduleSource, undefined)
      assert.equal(after.visibility, "published")
      if (before.id === seed.id) {
        assert.equal(after.versionId, edited.versionId)
        assert.notEqual(after.updatedAt, edited.updatedAt)
        assert.deepEqual(after.primarySchedules, [corrected])
        assert.deepEqual(after.locations[0].schedules, [])
      } else {
        assert.equal(after.versionId, before.versionId)
        assert.deepEqual(after.primarySchedules, [])
      }
    }
    assert.equal(
      (await db.query(
        "select count(*)::int n from public.minyan_schedules where details->>'notes' = 'Sample schedule — confirm with shul'",
      )).rows[0].n,
      0,
    )
    await assert.rejects(
      db.query("update public.minyan_schedules set details = '{}' where client_id = $1", [corrected.id]),
      /Submitted detail records cannot be edited/,
    )
    await db.exec(migration)
    assert.deepEqual(await publicItems(), published)
  })
}
