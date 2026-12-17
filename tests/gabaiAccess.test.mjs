import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { PGlite } from "@electric-sql/pglite"
import { migrateAdminEditing } from "./adminDatabaseCases.mjs"

test("Shul Gabai handover enforces account and listing ownership", async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  const [admin, outgoing, incoming, invited, unverified] = Array.from(
    { length: 5 },
    (_, index) => `20000000-0000-4000-8000-00000000000${index + 1}`,
  )
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (
      id uuid primary key, email text, email_confirmed_at timestamptz,
      raw_user_meta_data jsonb, invited_at timestamptz, encrypted_password text
    );
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    grant usage on schema auth to anon, authenticated;
  `)
  async function migrate(name) {
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${name}.sql`, import.meta.url),
        "utf8",
      ),
    )
  }
  await migrate("202610290001_moderation")
  await migrate("202610290003_notification_worker")
  await migrate("202611070001_security_hardening")
  await migrateAdminEditing(db)
  await migrate("202612160001_solar_minyan_times")
  await migrate("202612170001_tzes_minyan_times")
  await migrate("202612170002_admin_save_conflicts")
  await migrate("202612170003_contributor_save_conflicts")

  async function as(actor, sql, params = []) {
    return db.transaction(async (transaction) => {
      await transaction.exec(
        actor ? "set local role authenticated" : "set local role anon",
      )
      await transaction.query(
        "select set_config('request.jwt.claim.sub',$1,true)",
        [actor || ""],
      )
      return (await transaction.query(sql, params)).rows[0]?.result
    })
  }
  const logins = new Map([
    [admin, "admin@example.test"],
    [outgoing, "old@example.test"],
    [incoming, "new@example.test"],
    [invited, "invite@example.test"],
    [unverified, "unverified@example.test"],
  ])
  for (const [id, email] of logins) {
    await db.query(
      `
      insert into auth.users values (
        $1, $2, case when $3 then null else now() end,
        jsonb_build_object('name', $2::text), case when $4 then now() end,
        case when $4 then null else 'test-password-hash' end
      )
    `,
      [id, email, id === unverified, id === invited],
    )
  }
  await db.query("update public.profiles set role = 'admin' where id = $1", [
    admin,
  ])

  const details = {
    type: "Shul",
    name: "Handover shul",
    address: "1 Main Street",
    city: "Liberty",
    state: "NY",
    zip: "12754",
    data: { confirmed: "yes" },
    primarySchedules: [],
    locations: [],
  }
  const legacyId = "previous-browser-record"
  const importListing = () =>
    as(outgoing, "select public.save_listing($1,p_legacy_id=>$2) result", [
      JSON.stringify(details),
      legacyId,
    ])
  const draft = await importListing()
  const otherListing = await as(
    outgoing,
    "select public.save_listing($1) result",
    [JSON.stringify({ ...details, name: "Other Shul" })],
  )
  const published = await as(
    admin,
    "select public.admin_save_listing($1,$2,$3,$4) result",
    [JSON.stringify(details), draft.id, draft.versionId, draft.updatedAt],
  )
  const mikvah = await as(
    admin,
    "select public.admin_save_listing($1,p_publish=>false) result",
    [JSON.stringify({ ...details, type: "Mikvah" })],
  )
  await migrate("202612180001_shul_gabai_access")

  const read = (actor = admin, id = draft.id) =>
    as(actor, "select public.admin_get_shul_gabai($1) result", [id])
  const change = (
    action,
    revision,
    name = null,
    email = null,
    actor = admin,
    id = draft.id,
  ) =>
    as(actor, "select public.admin_update_shul_gabai($1,$2,$3,$4,$5) result", [
      id,
      revision,
      action,
      name,
      email,
    ])
  const checkInvite = (email, revision, actor = admin, id = draft.id) =>
    as(actor, "select public.admin_check_shul_gabai_invite($1,$2,$3) result", [
      id,
      revision,
      email,
    ])
  const myListings = (actor) => as(actor, "select public.my_listings() result")
  const directory = () => as(null, "select public.directory_listings() result")

  await t.test(
    "only a verified administrator can read accounts or change assignments",
    async () => {
      for (const actor of [null, outgoing, unverified]) {
        await assert.rejects(read(actor), { code: "42501" })
        await assert.rejects(change("remove", 0, null, null, actor), {
          code: "42501",
        })
        await assert.rejects(checkInvite("candidate@example.test", 0, actor), {
          code: "42501",
        })
      }
      await assert.rejects(read(admin, mikvah.id), { code: "PT404" })
      await assert.rejects(change("remove", 0, null, null, admin, mikvah.id), {
        code: "PT404",
      })
      assert.equal((await read()).account.email, logins.get(outgoing))
      assert.equal((await read()).account.verified, true)
      assert.equal((await importListing()).id, draft.id)
      assert.doesNotMatch(
        JSON.stringify(await directory()),
        /@example\.test|gabai_revision|test-password-hash/,
      )
    },
  )

  await t.test(
    "invitations validate the recipient and limit repeated sends",
    async () => {
      await assert.rejects(checkInvite(logins.get(incoming), 0), {
        code: "PT409",
      })
      await assert.rejects(checkInvite(logins.get(unverified), 0), {
        code: "PT409",
      })
      await assert.rejects(checkInvite("candidate@example.test", 1), {
        code: "PT409",
      })
      await assert.rejects(checkInvite("invalid email", 0), { code: "22023" })
      await checkInvite("candidate@example.test", 0)
      await assert.rejects(checkInvite("another@example.test", 0), {
        code: "PT429",
      })
      assert.equal((await read()).account.id, outgoing)
    },
  )

  await t.test(
    "invalid and incomplete accounts cannot receive access",
    async () => {
      await assert.rejects(
        change("assign", 0, "Missing", "missing@example.test"),
        /Send an invitation first/,
      )
      await assert.rejects(
        change("assign", 0, "Unverified", logins.get(unverified)),
        { code: "PT422" },
      )
      await assert.rejects(change("assign", 0, "Admin", logins.get(admin)), {
        code: "42501",
      })
      await assert.rejects(change("assign", 0, "Same", logins.get(outgoing)), {
        code: "22023",
      })
      await assert.rejects(change("rename", 0, " "), { code: "22023" })
      await assert.rejects(
        change("assign", 0, "Invited", logins.get(invited)),
        { code: "PT422" },
      )
      assert.equal((await read()).revision, 0)
    },
  )

  await t.test(
    "rename and handover preserve the published snapshot and revoke writes using the old identity",
    async () => {
      const renamed = await change("rename", 0, "Outgoing Gabai")
      assert.equal(renamed.account.name, "Outgoing Gabai")
      assert.equal(renamed.account.email, logins.get(outgoing))
      assert.equal(renamed.revision, 1)
      await assert.rejects(change("remove", 0), { code: "PT409" })

      const before = (await directory()).find((item) => item.id === draft.id)
      const transferred = await change(
        "assign",
        1,
        "Incoming Gabai",
        " NEW@example.test ",
      )
      assert.equal(transferred.revision, 2)
      assert.deepEqual(transferred.account, {
        id: incoming,
        name: "Incoming Gabai",
        email: logins.get(incoming),
        verified: true,
        isAdmin: false,
      })
      assert.deepEqual(
        (await directory()).find((item) => item.id === draft.id),
        before,
      )
      assert.deepEqual(
        (await myListings(outgoing)).map((item) => item.id),
        [otherListing.id],
      )
      assert.equal((await myListings(incoming))[0].id, draft.id)
      await assert.rejects(
        as(outgoing, "select public.listing_history($1) result", [draft.id]),
        { code: "42501" },
      )
      await assert.rejects(importListing(), { code: "42501" })
      const save = (actor) =>
        as(actor, "select public.save_listing($1,$2,$3,$4) result", [
          JSON.stringify({ ...details, name: "Contributor edit" }),
          draft.id,
          published.versionId,
          published.updatedAt,
        ])
      await assert.rejects(save(outgoing), { code: "42501" })
      assert.equal((await save(incoming)).name, "Contributor edit")
      assert.equal((await read()).revision, 2)
      await assert.rejects(change("remove", 1), { code: "PT409" })
    },
  )

  await t.test(
    "removal and later assignment work with a previously invited account",
    async () => {
      await db.query(
        "update auth.users set email_confirmed_at = now() where id = $1",
        [invited],
      )
      await assert.rejects(
        change("assign", 2, "Invited Gabai", logins.get(invited)),
        { code: "PT422" },
      )
      const removed = await change("remove", 2)
      assert.equal(removed.account, null)
      assert.equal(removed.revision, 3)
      assert.deepEqual(await myListings(incoming), [])
      assert.deepEqual(await change("remove", 3), removed)

      await as(admin, "select public.set_listing_archived($1,true) result", [
        draft.id,
      ])
      assert.equal((await read()).archived, true)
      await assert.rejects(
        change("assign", 3, "Invited Gabai", logins.get(invited)),
        /Restore this Shul/,
      )
      await as(admin, "select public.set_listing_archived($1,false) result", [
        draft.id,
      ])
      await db.query(
        "update auth.users set encrypted_password = 'test-password-hash' where id = $1",
        [invited],
      )
      assert.equal(
        (await change("assign", 3, "Invited Gabai", logins.get(invited)))
          .account.id,
        invited,
      )
      await assert.rejects(
        as(outgoing, "select * from app_private.shul_gabai_events"),
        { code: "42501" },
      )
      assert.deepEqual(
        (
          await db.query(
            "select action, actor_id, previous_owner_id, next_owner_id from app_private.shul_gabai_events order by created_at",
          )
        ).rows,
        [
          {
            action: "rename",
            actor_id: admin,
            previous_owner_id: outgoing,
            next_owner_id: outgoing,
          },
          {
            action: "assign",
            actor_id: admin,
            previous_owner_id: outgoing,
            next_owner_id: incoming,
          },
          {
            action: "remove",
            actor_id: admin,
            previous_owner_id: incoming,
            next_owner_id: null,
          },
          {
            action: "assign",
            actor_id: admin,
            previous_owner_id: null,
            next_owner_id: invited,
          },
        ],
      )
    },
  )

  await t.test("Gabai history survives normal deletion of an unpublished draft", async () => {
    const unpublished = await as(
      outgoing,
      "select public.save_listing($1) result",
      [JSON.stringify({ ...details, name: "Disposable draft" })],
    )
    await change(
      "assign", 0, "Incoming Gabai", logins.get(incoming), admin, unpublished.id,
    )
    await as(incoming, "select public.delete_draft($1,$2) result", [
      unpublished.id, unpublished.versionId,
    ])
    await assert.rejects(read(admin, unpublished.id), { code: "PT404" })
    const history = await db.query(
      "select action from app_private.shul_gabai_events where listing_id = $1",
      [unpublished.id],
    )
    assert.deepEqual(history.rows, [{ action: "assign" }])
  })
})
