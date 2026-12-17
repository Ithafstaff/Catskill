import {
  migrateAdminEditing,
  adminDatabaseCases,
} from "./adminDatabaseCases.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { PGlite } from "@electric-sql/pglite"

test("security migration rejects malformed content and preserves authorization", async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  const owner = "20000000-0000-4000-8000-000000000001"
  const other = "20000000-0000-4000-8000-000000000002"
  const admin = "20000000-0000-4000-8000-000000000003"
  const unverified = "20000000-0000-4000-8000-000000000004"
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    grant execute on function auth.uid() to anon,authenticated;
  `)
  const migrate = async (name) =>
    db.exec(
      await readFile(
        new URL(`../supabase/migrations/${name}.sql`, import.meta.url),
        "utf8",
      ),
    )
  await migrate("202610290001_moderation")
  await migrate("202610290003_notification_worker")
  for (const id of [owner, other, admin, unverified]) {
    await db.query("insert into auth.users values($1,$2,$3,'{}')", [
      id,
      `${id}@example.test`,
      id === unverified ? null : new Date().toISOString(),
    ])
  }
  await db.query("update public.profiles set role='admin' where id=$1", [admin])
  async function as(id, sql, args = [], method = "") {
    await db.exec("begin")
    try {
      await db.exec(`set local role ${id ? "authenticated" : "anon"}`)
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        id || "",
      ])
      if (method) {
        await db.query("select set_config('request.method',$1,true)", [method])
      }
      const result = (await db.query(sql, args)).rows
      await db.exec("commit")
      return result
    } catch (error) {
      await db.exec("rollback")
      throw error
    }
  }
  const schedule = {
    id: "morning",
    prayerType: "Shacharis",
    scheduleType: "weekly",
    daysOfWeek: [0, 1, 2, 3, 4, 5],
    timeType: "fixed",
    startTime: "07:00",
    notes: "",
  }
  const payload = {
    type: "Shul",
    name: "Security test",
    address: "1 Example Road",
    city: "Liberty",
    state: "NY",
    zip: "12754",
    data: { confirmed: "yes" },
    primarySchedules: [schedule],
    locations: [],
  }
  const save = async (
    id,
    value = payload,
    previous = null,
    submit = false,
    method = "",
  ) =>
    (
      await as(
        id,
        "select public.save_listing($1::jsonb,$2,$3,$4,$5) item",
        [
          JSON.stringify(value),
          previous?.id || null,
          previous?.versionId || null,
          previous?.updatedAt || null,
          submit,
        ],
        method,
      )
    )[0].item

  await t.test(
    "pre-fix reproduction: a submitted schedule accepts object notes",
    async () => {
      await db.exec("begin; set local role authenticated")
      try {
        await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
          owner,
        ])
        const invalid = (
          await db.query(
            "select public.save_listing($1::jsonb,p_submit=>true) item",
            [
              JSON.stringify({
                ...payload,
                primarySchedules: [
                  {
                    ...schedule,
                    notes: { invalid: "React cannot render this" },
                  },
                ],
              }),
            ],
          )
        ).rows[0].item
        assert.deepEqual(invalid.primarySchedules[0].notes, {
          invalid: "React cannot render this",
        })
      } finally {
        await db.exec("rollback")
      }
    },
  )
  await migrate("202611070001_security_hardening")
  await migrateAdminEditing(db)
  await migrate("202612160001_solar_minyan_times")
  await migrate("202612170001_tzes_minyan_times")
  await migrate("202612170002_admin_save_conflicts")
  await migrate("202612170003_contributor_save_conflicts")

  await t.test(
    "admin HTTP saves reject stale versions as conflicts without replacing newer edits",
    async () => {
      const adminSave = async (actor, name, previous) =>
        (
          await as(
            actor,
            "select public.admin_save_listing($1,$2,$3,$4) as listing",
            [
              JSON.stringify({ ...payload, name }),
              previous?.id ?? null,
              previous?.versionId ?? null,
              previous?.updatedAt ?? null,
            ],
            "POST",
          )
        )[0].listing

      const original = await adminSave(admin, "Admin conflict test")
      const latest = await adminSave(admin, "Current listing", original)
      await assert.rejects(adminSave(admin, "Stale edit", original), {
        code: "PT409",
        message: "This listing changed. Refresh before saving.",
      })
      await assert.rejects(
        adminSave(admin, "Stale timestamp", {
          ...latest,
          updatedAt: "2000-01-01T00:00:00Z",
        }),
        { code: "PT409" },
      )
      await assert.rejects(adminSave(owner, "Unauthorized edit", original), {
        code: "42501",
      })
      const listings = (
        await as(null, "select public.directory_listings() items")
      )[0].items
      assert.equal(
        listings.find((item) => item.id === latest.id)?.name,
        latest.name,
      )
    },
  )

  await t.test(
    "contributor HTTP saves reject stale versions before counting a write",
    async () => {
      const original = await save(owner, payload, null, false, "POST")
      const latest = await save(
        owner,
        { ...payload, name: "Current draft" },
        original,
        false,
        "POST",
      )
      const readLimit = async () =>
        (
          await db.query(
            "select writes from app_private.listing_write_limits where user_id=$1",
            [owner],
          )
        ).rows[0].writes
      const before = await readLimit()

      await assert.rejects(save(owner, payload, original, false, "POST"), {
        code: "PT409",
      })
      await assert.rejects(save(other, payload, original, false, "POST"), {
        code: "42501",
      })
      assert.equal(await readLimit(), before)
      const drafts = (await as(owner, "select public.my_listings() items"))[0]
        .items
      assert.equal(
        drafts.find((item) => item.id === latest.id)?.name,
        latest.name,
      )
      // Keep this draft out of later cases that count the owner's submissions.
      await as(owner, "select public.delete_draft($1,$2)", [
        latest.id,
        latest.versionId,
      ])
    },
  )

  await t.test(
    "malformed nested values, oversized text, invalid arrays and excess items are rejected",
    async () => {
      const invalid = [
        null,
        [],
        { ...payload, name: {} },
        { ...payload, name: "x".repeat(1001) },
        { ...payload, data: null },
        { ...payload, data: { notes: "x".repeat(10001) } },
        { ...payload, primarySchedules: {} },
        { ...payload, locations: {} },
        { ...payload, locations: Array.from({ length: 26 }, () => ({})) },
        ...[
          { notes: {} },
          { daysOfWeek: "012345" },
          { daysOfWeek: [6] },
          { daysOfWeek: ["0"] },
          { prayerType: [] },
        ].map((change) => ({
          ...payload,
          primarySchedules: [{ ...schedule, ...change }],
        })),
        {
          ...payload,
          primarySchedules: Array.from({ length: 101 }, () => schedule),
        },
        {
          ...payload,
          locations: [
            {
              name: "Room",
              address: "2 Example Road",
              schedules: [{ ...schedule, notes: {} }],
            },
          ],
        },
      ]
      for (const value of invalid) {
        await assert.rejects(
          save(owner, value, null, true),
          (error) => error.code === "22023",
        )
      }
    },
  )
  await t.test(
    "validates and preserves solar rules at primary and additional locations",
    async () => {
      const sunset = {
        ...schedule,
        id: "sunset-time",
        timeType: "solar",
        startTime: "",
        solarRule: { event: "sunset", offsetMinutes: -20 },
      }
      const sunrise = {
        ...sunset,
        id: "annex-time",
        solarRule: { event: "sunrise", offsetMinutes: 0 },
      }
      const tzes = {
        ...sunset,
        id: "tzes-time",
        solarRule: { event: "tzes", offsetMinutes: -20 },
      }
      const solarPayload = {
        ...payload,
        primarySchedules: [sunset, tzes, schedule],
        locations: [
          {
            id: "annex",
            name: "Annex",
            address: "2 Example Road",
            schedules: [sunrise, tzes],
          },
        ],
      }
      const submitted = await save(owner, solarPayload, null, true)
      assert.deepEqual(submitted.primarySchedules, [sunset, tzes, schedule])
      assert.deepEqual(submitted.locations[0].schedules, [sunrise, tzes])
      const published = (
        await as(
          admin,
          "select public.admin_save_listing($1::jsonb,$2,$3,$4,true,null,'Solar schedules') item",
          [
            JSON.stringify(solarPayload),
            submitted.id,
            submitted.versionId,
            submitted.updatedAt,
          ],
        )
      )[0].item
      assert.equal(published.status, "Published")
      assert.deepEqual(published.primarySchedules, [sunset, tzes, schedule])
      assert.deepEqual(published.locations[0].schedules, [sunrise, tzes])
      const [{ items }] = await as(
        null,
        "select public.directory_listings() items",
      )
      const publicListing = items.find(({ id }) => id === published.id)
      assert.deepEqual(publicListing.primarySchedules, [sunset, tzes, schedule])
      assert.deepEqual(publicListing.locations[0].schedules, [sunrise, tzes])

      for (const solarRule of [
        null,
        { event: "noon", offsetMinutes: 5 },
        { event: "sunrise", offsetMinutes: "20" },
        { event: "tzes", offsetMinutes: 1.5 },
        { event: "tzes", offsetMinutes: -1441 },
      ]) {
        await assert.rejects(
          save(owner, {
            ...solarPayload,
            primarySchedules: [{ ...sunset, solarRule }],
          }),
          (error) => error.code === "22023",
        )
      }
      await assert.rejects(
        as(
          admin,
          "select public.admin_save_listing($1::jsonb,$2,$3,$4,true,null,'Invalid solar schedule')",
          [
            JSON.stringify({
              ...solarPayload,
              primarySchedules: [{ ...sunset, solarRule: null }],
            }),
            published.id,
            published.versionId,
            published.updatedAt,
          ],
        ),
        (error) => error.code === "22023",
      )
    },
  )
  let draft
  await t.test(
    "cross-user read, update, deletion and history access are denied",
    async () => {
      draft = await save(owner)
      assert.deepEqual(
        (await as(other, "select public.my_listings() items"))[0].items,
        [],
      )
      await assert.rejects(save(other, payload, draft), /do not own/)
      await assert.rejects(
        as(other, "select public.delete_draft($1,$2)", [
          draft.id,
          draft.versionId,
        ]),
        /Access denied/,
      )
      await assert.rejects(
        as(other, "select public.listing_history($1)", [draft.id]),
        /Access denied/,
      )
      await assert.rejects(
        as(other, "select public.admin_listings()"),
        /Administrator access/,
      )
      await assert.rejects(
        as(unverified, "select public.my_listings()"),
        /verified email/,
      )
      await assert.rejects(
        as(unverified, "select public.save_listing($1)", [
          JSON.stringify(payload),
        ]),
        /verified email/,
      )
    },
  )
  await t.test(
    "all core tables have RLS; anonymous/private function and helper access is denied",
    async () => {
      const tables = (
        await db.query(
          "select tablename, rowsecurity from pg_tables where schemaname='public'",
        )
      ).rows
      assert.equal(tables.length, 13)
      assert(tables.every((table) => table.rowsecurity))
      for (const table of tables) {
        await assert.rejects(
          as(null, `select * from public.${table.tablename}`),
          /permission denied/,
        )
        if (table.tablename !== "profiles")
          await assert.rejects(
            as(owner, `select * from public.${table.tablename}`),
            /permission denied/,
          )
      }
      for (const query of [
        "my_listings()",
        "admin_listings()",
        "listing_history(null)",
        "save_listing('{}')",
        "review_listing(null,'approved')",
        "set_listing_archived(null,true)",
        "delete_draft(null,null)",
        "request_account_deletion()",
        "claim_notifications()",
        "finish_notification(null,1,true)",
      ]) {
        await assert.rejects(
          as(null, `select public.${query}`),
          /permission denied/,
        )
      }
      await assert.rejects(
        as(owner, "select app_private.save_listing('{}')"),
        /permission denied/,
      )
      await assert.rejects(
        as(owner, "select * from app_private.listing_write_limits"),
        /permission denied/,
      )
      await assert.rejects(
        as(owner, "update public.profiles set role='admin'"),
        /permission denied/,
      )
      await assert.rejects(
        as(owner, "update public.profiles set display_name=$1", [
          "x".repeat(201),
        ]),
        /length limit/,
      )
      await assert.rejects(
        as(owner, "update public.profiles set phone=$1", ["x".repeat(61)]),
        /length limit/,
      )
      assert.deepEqual(
        (await as(other, "select id from public.profiles")).map(
          (row) => row.id,
        ),
        [other],
      )
    },
  )
  await t.test(
    "private read functions set transaction-local no-store headers and isolate identities",
    async () => {
      for (const [id, query, args] of [
        [owner, "my_listings()", []],
        [admin, "admin_listings()", []],
        [owner, "listing_history($1)", [draft.id]],
      ]) {
        await db.exec("begin read only; set local role authenticated")
        try {
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
            id,
          ])
          await db.query(`select public.${query}`, args)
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
      assert.equal(
        (await as(owner, "select public.my_listings() items"))[0].items.some(
          (item) => item.id === draft.id,
        ),
        true,
      )
      assert.deepEqual(
        (await as(other, "select public.my_listings() items"))[0].items,
        [],
      )
      await assert.rejects(
        as(null, "select public.my_listings()"),
        /permission denied/,
      )
    },
  )
  await t.test(
    "60 successful saves per minute are shared per trusted identity and reset after the window",
    async () => {
      for (let i = 0; i < 60; i++) await save(other)
      await assert.rejects(save(other), (error) => error.code === "PT429")
      assert.equal(
        (await as(other, "select public.my_listings() items"))[0].items.length,
        60,
      )
      await save(owner)
      await db.query(
        "update app_private.listing_write_limits set window_started_at=now()-interval '2 minutes' where user_id=$1",
        [other],
      )
      await save(other)
    },
  )
  await adminDatabaseCases(t, { db, as, owner, other, admin, unverified })
})
