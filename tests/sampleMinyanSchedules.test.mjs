import test from "node:test"
import assert from "node:assert/strict"
import {
  sampleMinyanSchedules,
  SAMPLE_SHUL_ID,
  SAMPLE_SCHEDULE_NOTE,
} from "../src/sampleMinyanSchedules.ts"
import { catskillsShuls, withSourcedShulListings } from "../src/ShulListings.ts"
import { shulPlaces, listingPlaces } from "../src/lib/mapPlaces.ts"
import { withoutLegacySampleSchedules } from "../src/lib/shulScheduleCleanup.ts"
import { getPublishedShabbosRows, SHABBOS_PERIODS } from "../src/shabbos.ts"

test("the single reference covers weekday and Shabbos services without entering the directory", () => {
  assert.equal(SAMPLE_SHUL_ID, "sample")
  const schedules = sampleMinyanSchedules
  assert.equal(new Set(schedules.map(({ id }) => id)).size, schedules.length)
  for (const prayerType of ["Shacharis", "Mincha", "Maariv"]) {
    assert(schedules.some((item) => item.scheduleType === "weekly" && item.prayerType === prayerType))
  }
  assert.deepEqual(
    [...new Set(schedules.filter((item) => item.scheduleType === "shabbos").map((item) => item.shabbosPeriod))],
    [...SHABBOS_PERIODS],
  )

  const places = shulPlaces([])
  assert.equal(places.length, catskillsShuls.length)
  assert(places.every(({ schedules }) => schedules.length === 0))
  assert.deepEqual(getPublishedShabbosRows(withSourcedShulListings([])), [])
})

test("legacy backend samples are removed from primary, additional and approved snapshots", () => {
  const demo = {
    id: "sample-woodbourne-bnai-israel-shacharis",
    notes: SAMPLE_SCHEDULE_NOTE,
  }
  const real = { ...demo, notes: "", startTime: "08:15" }
  const preservedSource = "Synagogue office"
  const listing = {
    type: "Shul",
    data: { scheduleSource: SAMPLE_SCHEDULE_NOTE, contactPhone: "123" },
    primarySchedules: [demo, real],
    locations: [{ id: "additional", schedules: [demo, real] }],
    publishedVersion: {
      type: "Shul",
      data: { scheduleSource: preservedSource },
      primarySchedules: [demo, real],
    },
  }
  const cleaned = withoutLegacySampleSchedules(listing)
  assert.deepEqual(cleaned.data, { contactPhone: "123" })
  assert.deepEqual(cleaned.primarySchedules, [real])
  assert.deepEqual(cleaned.locations[0].schedules, [real])
  assert.deepEqual(cleaned.publishedVersion.primarySchedules, [real])
  assert.equal(cleaned.publishedVersion.data.scheduleSource, preservedSource)
  assert.deepEqual(listing.primarySchedules, [demo, real])
})

test("form-entered examples are filtered only from the identified version", () => {
  const demo = { id: "schedule-0b2c3eba-3c90-4466-98de-fecf33f6ee70" }
  const original = {
    type: "Shul",
    versionId: "b4e4d365-bbc8-41ea-9b71-d146b70533fa",
    data: {},
    primarySchedules: [demo],
  }
  assert.deepEqual(withoutLegacySampleSchedules(original).primarySchedules, [])
  const corrected = { ...original, versionId: "later-version" }
  assert.deepEqual(withoutLegacySampleSchedules(corrected).primarySchedules, [demo])
})

test("published remote profiles replace matching sourced listings", () => {
  const published = {
    id: "remote-woodbourne",
    type: "Shul",
    status: "Published",
    name: "Published shul",
    address: "457 State Route 52",
    city: "Woodbourne",
    state: "NY",
    zip: "12788",
    mapLocation: "",
    primarySchedules: [
      {
        id: "remote-time",
        prayerType: "Mincha",
        scheduleType: "shabbos",
        shabbosPeriod: "Friday evening",
        timeType: "fixed",
        startTime: "16:10",
      },
    ],
  }
  const places = shulPlaces([published])
  assert.equal(places.length, catskillsShuls.length)
  assert.deepEqual(
    places.find((place) => place.listingId === published.id).schedules,
    published.primarySchedules,
  )
  assert.equal(
    places.some((place) => place.listingId === "real:woodbourne-bnai-israel"),
    false,
  )
  const row = getPublishedShabbosRows(withSourcedShulListings([published])).find(
    (row) => row.listingId === published.id,
  )
  assert.equal(row.services[0].time, "4:10 PM")
  assert.equal(row.services[0].notes, "")
  assert.equal(
    shulPlaces([{ ...published, primarySchedules: [] }]).find(
      (place) => place.listingId === published.id,
    ).schedules.length,
    0,
  )
})

test("Mikvah result metadata preserves only provided public visiting information", () => {
  const mikvah = {
    id: "mikvah",
    type: "Mikvah",
    status: "Published",
    name: "Community Mikvah",
    mapLocation: "",
    data: {
      contactPhone: "845-555-0100",
      appointmentRequired: "Yes",
      season: "Summer",
      sourceLabel: "Directory",
      sourceUrl: "https://example.org",
    },
  }
  const place = listingPlaces([mikvah])[0]
  assert.equal(place.phone, mikvah.data.contactPhone)
  assert.equal(place.sourceUrl, mikvah.data.sourceUrl)
  assert.equal(place.appointmentRequired, "Yes")
  assert.equal(place.season, "Summer")
  assert.equal(listingPlaces([{ ...mikvah, data: {} }])[0].phone, undefined)
})
