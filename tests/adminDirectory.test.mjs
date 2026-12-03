import test from "node:test"
import assert from "node:assert/strict"
import {
  adminDirectoryListings,
  findEditableListing,
} from "../src/lib/adminListings.ts"
import {
  catskillsShuls,
  sourcedShulListing,
  withSampleShulListings,
} from "../src/ShulListings.ts"
import {
  defaultSiteContent,
  resolveSiteContent,
} from "../src/lib/siteContent.ts"
import { appRoutePath } from "../src/lib/appRoutes.ts"

const admin = { id: "admin", role: "admin" }
const contributor = { id: "owner", role: "contributor" }
const sourced = sourcedShulListing(catskillsShuls[0])
const latest = {
  ...sourced,
  id: "database-id",
  versionId: "latest",
  ownerId: "owner",
  status: "Draft",
  name: "Edited shul",
  address: "Changed address",
}

test("all sourced shuls have complete editable addresses, attribution and original labeled schedules", () => {
  for (const shul of catskillsShuls) {
    const item = sourcedShulListing(shul)
    for (const key of ["name", "address", "city", "state", "zip"])
      assert(item[key].trim())
    assert.equal(item.data.externalId, shul.id)
    assert.equal(item.data.sourceUrl, shul.source)
    assert.equal(item.ownerId, null)
    assert.deepEqual(item.primarySchedules, shul.sampleSchedules)
  }
})
test("admin editors choose the latest private snapshot over public and sourced records", () => {
  const published = { ...latest, versionId: "published", status: "Published" }
  const all = adminDirectoryListings([latest], [published])
  assert.equal(
    all.filter((item) => item.data.externalId === sourced.data.externalId)
      .length,
    1,
  )
  assert.equal(
    findEditableListing(admin, [latest], all, sourced.id).versionId,
    "latest",
  )
  assert.equal(
    findEditableListing(admin, [latest], all, latest.id).versionId,
    "latest",
  )
  assert.equal(
    findEditableListing(contributor, [latest], all, latest.id).versionId,
    "latest",
  )
  assert.equal(
    findEditableListing(
      { ...contributor, id: "someone-else" },
      [latest],
      all,
      latest.id,
    ),
    undefined,
  )
  assert.equal(findEditableListing(contributor, [], all, sourced.id), undefined)
  assert.equal(findEditableListing(null, [latest], all, latest.id), undefined)
})
test("source identity suppresses duplicates after renaming or relocating a published shul", () => {
  const published = { ...latest, status: "Published" }
  const directory = withSampleShulListings([published])
  assert.equal(directory.length, catskillsShuls.length)
  assert(!directory.some((item) => item.id === sourced.id))
  assert.deepEqual(withSampleShulListings([], false), [])
  assert.deepEqual(withSampleShulListings([published], false), [published])
})
test("safe website defaults tolerate missing, malformed, oversized and unknown content", () => {
  for (const invalid of [null, [], undefined, 3])
    assert.deepEqual(resolveSiteContent(invalid), defaultSiteContent)
  const content = resolveSiteContent({
    homeHeroTitle: "Custom title",
    announcementBanner: "",
    aboutBody: {},
    contactEmail: "bad\r\nBcc: x",
    ownerId: "private",
    shabbosNotice: "x".repeat(5001),
  })
  assert.equal(content.homeHeroTitle, "Custom title")
  assert.equal(content.contactEmail, defaultSiteContent.contactEmail)
  assert.equal(content.aboutBody, defaultSiteContent.aboutBody)
  assert.equal(content.shabbosNotice, defaultSiteContent.shabbosNotice)
  assert.equal(content.ownerId, undefined)
  assert.equal(defaultSiteContent.homeHeroTitle, "Find a Minyan\nNear You")
})
test("edit routes preserve sourced IDs and have a stable website-content destination", () => {
  assert.equal(
    appRoutePath("shul-form", sourced.id),
    "/listings/shul/real%3Awoodbourne-bnai-israel/edit",
  )
  assert.equal(appRoutePath("mikvah-form"), "/listings/mikvah/new/edit")
  assert.equal(appRoutePath("admin-content"), "/admin/content")
  assert.equal(appRoutePath("admin", "all"), "/admin?tab=all")
  assert.equal(
    appRoutePath("manage-shul", "name/with space"),
    "/contributor/shuls/name%2Fwith%20space",
  )
})
