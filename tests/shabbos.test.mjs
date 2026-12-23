import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { getShabbosCalendar, getPublishedShabbosRows } from "../src/shabbos.ts"

test("calculates the Catskills calendar and candle lighting without placeholders", () => {
  const result = getShabbosCalendar(new Date("2026-11-06T16:00:00Z"))
  assert.equal(result.reading, "Parshas Chayei Sara")
  assert.equal(result.saturdayISO, "2026-11-07")
  assert.equal(result.hebrewDate, "27 Cheshvan 5787")
  assert.equal(result.fridayISO, "2026-11-06")
  assert.equal(result.candleISO, "2026-11-06T21:29:00.000Z")
  assert.equal(result.candleTime, "4:29 PM EST")
})

test("keeps the current Shabbos on Saturday and advances at New York Sunday midnight", () => {
  assert.equal(
    getShabbosCalendar(new Date("2026-11-08T04:59:59Z")).saturdayISO,
    "2026-11-07",
  )
  assert.equal(
    getShabbosCalendar(new Date("2026-11-08T05:00:00Z")).saturdayISO,
    "2026-11-14",
  )
  assert.equal(
    getShabbosCalendar(new Date("2025-12-31T16:00:00Z")).saturdayISO,
    "2026-01-03",
  )
})

test("uses the holiday reading when a festival replaces the weekly parsha", () => {
  const result = getShabbosCalendar(new Date("2026-04-03T16:00:00Z"))
  assert.match(result.reading, /Pesach/)
  assert.doesNotMatch(result.reading, /Parshas/)
  assert.equal(result.hebrewDate, "17 Nisan 5786")
})

test("formats EST and EDT correctly and rejects an invalid device clock", () => {
  assert.match(
    getShabbosCalendar(new Date("2026-03-06T16:00:00Z")).candleTime,
    /EST$/,
  )
  assert.match(
    getShabbosCalendar(new Date("2026-03-13T16:00:00Z")).candleTime,
    /EDT$/,
  )
  assert.throws(() => getShabbosCalendar(new Date("invalid")), /Invalid/)
})

test("visitors in other timezones see the same dates and candle-lighting instant", () => {
  const script = `import {getShabbosCalendar} from './src/shabbos.ts'; console.log(JSON.stringify(getShabbosCalendar(new Date('2026-11-06T01:00:00Z'))))`
  const expected = getShabbosCalendar(new Date("2026-11-06T01:00:00Z"))
  for (const timezone of [
    "Asia/Manila",
    "Pacific/Honolulu",
    "Pacific/Kiritimati",
  ]) {
    const actual = JSON.parse(
      execFileSync(
        process.execPath,
        ["--experimental-strip-types", "--input-type=module", "-e", script],
        {
          env: { ...process.env, TZ: timezone },
          encoding: "utf8",
        },
      ),
    )
    assert.deepEqual(actual, expected, timezone)
  }
})

const service = (changes = {}) => ({
  id: "test-service",
  prayerType: "Shacharis",
  customPrayerName: "",
  scheduleType: "shabbos",
  daysOfWeek: [],
  shabbosPeriod: "Shabbos day",
  occasion: "",
  seasonalPattern: "",
  timeType: "fixed",
  startTime: "09:00",
  timeDescription: "",
  notes: "",
  ...changes,
})
const listing = (changes = {}) => ({
  id: "test-shul",
  type: "Shul",
  status: "Published",
  visibility: "published",
  name: "Test congregation",
  address: "Test street",
  city: "Test town",
  state: "NY",
  primarySchedules: [service()],
  locations: [],
  ...changes,
})

test("uses only published shul schedules and excludes drafts, pending changes and other recurrence types", () => {
  const rows = getPublishedShabbosRows([
    listing(),
    listing({ status: "Draft" }),
    listing({ status: "Pending Review" }),
    listing({ visibility: "archived" }),
    listing({ type: "Mikvah" }),
    listing({
      primarySchedules: [service({ scheduleType: "weekly", daysOfWeek: [5] })],
    }),
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].services[0].time, "9:00 AM")
  assert.equal(rows[0].listingId, "test-shul")
  assert.equal(rows[0].verified, true)
  assert.equal(
    getPublishedShabbosRows([listing({ visibility: undefined })])[0].verified,
    false,
  )
})

test("preserves variable times, custom learning names, notes and additional locations", () => {
  const rows = getPublishedShabbosRows([
    listing({
      primarySchedules: [
        service({
          prayerType: "Other",
          customPrayerName: "Daf Yomi",
          timeType: "variable",
          timeDescription: "30 minutes before Shacharis",
          notes: "In the study room",
        }),
      ],
      locations: [
        {
          id: "annex",
          name: "Annex",
          address: "Another street",
          schedules: [
            service({
              id: "annex-mincha",
              prayerType: "Mincha",
              startTime: "16:15",
            }),
          ],
        },
      ],
    }),
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].services[0].prayer, "Daf Yomi")
  assert.equal(rows[0].services[0].time, "30 minutes before Shacharis")
  assert.equal(rows[0].services[0].notes, "In the study room")
  assert.equal(rows[1].name, "Test congregation · Annex")
  assert.equal(rows[1].services[0].time, "4:15 PM")
})

test("missing or malformed schedules never become invented times", () => {
  assert.deepEqual(getPublishedShabbosRows([]), [])
  assert.deepEqual(
    getPublishedShabbosRows([listing({ primarySchedules: [] })]),
    [],
  )
  assert.deepEqual(
    getPublishedShabbosRows([
      listing({
        primarySchedules: [
          service({ startTime: "25:00" }),
          service({ shabbosPeriod: "" }),
          service({ prayerType: "Other", customPrayerName: "" }),
          service({ timeType: "variable", timeDescription: " " }),
        ],
      }),
    ]),
    [],
  )
})

test("calculates Woodridge Shkiah offsets without a geocoder result", () => {
  const calendar = getShabbosCalendar(new Date("2026-12-24T04:43:00Z"))
  const [row] = getPublishedShabbosRows([
    listing({
      address: "14 maurice rose st",
      city: "Woodridge",
      zip: "12789",
      mapLocation: "14 Maurice Rose Street, Woodridge, NY 12789",
      primarySchedules: [
        service({
          id: "friday",
          prayerType: "Kabbalas Shabbos",
          shabbosPeriod: "Friday evening",
          timeType: "variable",
          timeDescription: "10 minutes before Shkiah",
        }),
        service({
          id: "mincha",
          prayerType: "Mincha",
          timeType: "variable",
          timeDescription: "20 minutes before Shkiah",
        }),
        service({
          id: "maariv",
          prayerType: "Maariv",
          shabbosPeriod: "Motzaei Shabbos",
          timeType: "variable",
          timeDescription: "60 minutes after Shkiah",
        }),
      ],
    }),
  ], calendar)
  assert.deepEqual(
    row.services.map(({ occurrence }) => [occurrence?.date, occurrence?.minutes]),
    [
      ["2026-12-25", 16 * 60 + 23],
      ["2026-12-26", 16 * 60 + 14],
      ["2026-12-26", 17 * 60 + 34],
    ],
  )
})

test("calculates Shkiah offsets at the other affected published addresses offline", () => {
  const calendar = getShabbosCalendar(new Date("2026-12-24T04:43:00Z"))
  const solarService = service({
    prayerType: "Mincha",
    timeType: "solar",
    solarRule: { event: "sunset", offsetMinutes: -10 },
  })
  const rows = getPublishedShabbosRows([
    listing({
      name: "Kiryas Breslev Liberty",
      address: "181 huschke Rd",
      city: "Hurleyville",
      zip: "12747-5218",
      primarySchedules: [solarService],
      locations: [
        ["Jerusalem shul", "11 Jerusalem Court, Liberty, NY 12754, United States of America"],
        ["Lukitei Mohoron", "39 Chestnut Street, Village of Liberty, Liberty, NY 12754, United States of America"],
        ["Peulos Hatzaik", "85 Radcliff Road, Ferndale, NY 12734, United States of America"],
      ].map(([name, address]) => ({ id: name, name, address, schedules: [solarService] })),
    }),
    listing({
      id: "woodridge-hasidic",
      name: "Woodridge Hasidic Shul",
      address: "25 Highland Avenue",
      city: "Village of Woodridge",
      zip: "12789",
      primarySchedules: [solarService],
    }),
    listing({
      id: "zichron-moshe",
      name: "Yeshiva Gedolah Zichron Moshe",
      address: "84 Laurel Park Road",
      city: "Fallsburg",
      zip: "12733",
      primarySchedules: [solarService],
    }),
  ], calendar)
  assert.equal(rows.length, 6)
  for (const row of rows) {
    assert.equal(row.services[0].occurrence?.date, calendar.saturdayISO, row.name)
    assert.ok(row.services[0].occurrence.minutes >= 16 * 60 + 23, row.name)
    assert.ok(row.services[0].occurrence.minutes <= 16 * 60 + 26, row.name)
  }
})
