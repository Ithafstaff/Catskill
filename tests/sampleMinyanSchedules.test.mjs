import test from "node:test"
import assert from "node:assert/strict"
import {
  createSampleMinyanSchedules,
  SAMPLE_SCHEDULE_NOTE,
} from "../src/sampleMinyanSchedules.ts"
import { catskillsShuls, withSampleShulListings } from "../src/ShulListings.ts"
import { shulPlaces, listingPlaces } from "../src/lib/mapPlaces.ts"
import { getPublishedShabbosRows, SHABBOS_PERIODS } from "../src/shabbos.ts"

test("sample services are labeled, uniquely identified, and cover weekday prayers and Daf Yomi", () => {
  const all = catskillsShuls.flatMap((shul) => shul.sampleSchedules)
  assert.equal(new Set(all.map((schedule) => schedule.id)).size, all.length)
  for (const shul of catskillsShuls) {
    for (const schedule of shul.sampleSchedules) {
      assert.equal(schedule.notes, SAMPLE_SCHEDULE_NOTE)
      if (schedule.timeType === "fixed")
        assert.match(schedule.startTime, /^([01]\d|2[0-3]):[0-5]\d$/)
      else assert.ok(schedule.timeDescription)
    }
    for (const prayer of ["Shacharis", "Mincha", "Maariv"]) {
      assert.ok(
        shul.sampleSchedules.some(
          (schedule) =>
            schedule.scheduleType === "weekly" &&
            schedule.prayerType === prayer,
        ),
      )
    }
    const daf = shul.sampleSchedules.find(
      (schedule) =>
        schedule.prayerType === "Other" &&
        /daf yomi/i.test(schedule.customPrayerName),
    )
    assert.deepEqual(daf.daysOfWeek, [0, 1, 2, 3, 4, 5])
    assert.equal(daf.scheduleType, "weekly")
  }
  const first = createSampleMinyanSchedules("independent")
  first[0].daysOfWeek.push(6)
  assert.deepEqual(
    createSampleMinyanSchedules("independent")[0].daysOfWeek,
    [0, 1, 2, 3, 4, 5],
  )
})

test("find and Shabbos views share the same sample schedules with working detail identifiers", () => {
  const places = shulPlaces([])
  const rows = getPublishedShabbosRows(withSampleShulListings([]))
  assert.equal(places.length, catskillsShuls.length)
  assert.equal(rows.length, catskillsShuls.length)
  for (const row of rows) {
    assert.ok(places.some((place) => place.listingId === row.listingId))
    assert.deepEqual(
      [...new Set(row.services.map((service) => service.period))],
      [...SHABBOS_PERIODS],
    )
    assert.ok(
      row.services.every((service) => service.notes === SAMPLE_SCHEDULE_NOTE),
    )
  }
})

test("published remote profiles replace matching sourced samples without mixing schedules", () => {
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
  const row = getPublishedShabbosRows(withSampleShulListings([published])).find(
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
