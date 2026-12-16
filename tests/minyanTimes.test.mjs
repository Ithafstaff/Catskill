import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  compareMinyanTimes,
  formatMinyanOccurrence,
  formatSolarRule,
  formatScheduleSolarTime,
  usesSolarTime,
  isSolarRule,
  minyanTimeOnDate,
  nextMinyanTime,
  resolveMinyanTime,
} from "../src/minyanTimes.ts"
import { getPublishedShabbosRows } from "../src/shabbos.ts"

const coordinates = [-74.6893, 41.6556]
const friday = "2026-12-18"
const saturday = "2026-12-19"
const weekly = { scheduleType: "weekly", daysOfWeek: [5], prayerType: "Mincha" }
const fixed = (startTime) => ({ ...weekly, timeType: "fixed", startTime })
const solar = (event, offsetMinutes) => ({
  ...weekly,
  timeType: "solar",
  solarRule: { event, offsetMinutes },
})

test("calculates Eugene's three sunset examples and supports sunrise offsets", () => {
  for (const [offset, expected] of [
    [-20, "4:10 PM"],
    [10, "4:40 PM"],
    [72, "5:42 PM"],
  ]) {
    assert.equal(
      formatMinyanOccurrence(
        resolveMinyanTime(solar("sunset", offset), friday, coordinates),
      ),
      expected,
    )
  }
  const sunrise = resolveMinyanTime(solar("sunrise", 0), friday, coordinates)
  const beforeSunrise = resolveMinyanTime(
    solar("sunrise", -10),
    friday,
    coordinates,
  )
  assert.equal(sunrise.timestamp - beforeSunrise.timestamp, 10 * 60_000)
  assert.equal(formatSolarRule(solar("sunrise", 0).solarRule), "At Netz")
  assert.equal(
    formatSolarRule(solar("sunrise", 1).solarRule),
    "1 minute after Netz",
  )
  assert.notEqual(
    resolveMinyanTime(solar("sunrise", 0), friday, [-73, 42]).timestamp,
    sunrise.timestamp,
  )
})

test("calculates before, at and after Tzes from the shul's sunset on the service date", () => {
  for (const [offset, afterSunset, label, time] of [
    [-20, 52, "20 minutes before Tzes", "5:22 PM"],
    [0, 72, "At Tzes", "5:42 PM"],
    [20, 92, "20 minutes after Tzes", "6:02 PM"],
  ]) {
    const schedule = solar("tzes", offset)
    assert.equal(formatSolarRule(schedule.solarRule), label)
    assert.equal(formatMinyanOccurrence(resolveMinyanTime(schedule, friday, coordinates)), time)
    for (const date of [friday, "2026-06-19"]) {
      const sunset = resolveMinyanTime(solar("sunset", 0), date, coordinates)
      const occurrence = resolveMinyanTime(schedule, date, coordinates)
      assert.equal(occurrence.timestamp - sunset.timestamp, afterSunset * 60_000)
    }
  }
})

test("orders fixed and calculated schedules together and places unresolved times last", () => {
  const unordered = [
    ["late", fixed("16:20")],
    ["unknown", { ...weekly, timeType: "variable" }],
    ["relative", solar("sunset", -20)],
    ["early", fixed("16:00")],
  ]
  const actual = unordered
    .map(([key, schedule]) => ({
      key,
      occurrence: minyanTimeOnDate(schedule, friday, coordinates),
    }))
    .sort((a, b) => compareMinyanTimes(a.occurrence, b.occurrence))
    .map(({ key }) => key)
  assert.deepEqual(actual, ["early", "relative", "late", "unknown"])

  const afterEarly = Date.parse("2026-12-18T21:05:00Z")
  const upcoming = unordered
    .map(([key, schedule]) => ({
      key,
      occurrence: nextMinyanTime(schedule, afterEarly, coordinates),
    }))
    .sort((a, b) => compareMinyanTimes(a.occurrence, b.occurrence))
    .map(({ key }) => key)
  assert.deepEqual(upcoming, ["relative", "late", "early", "unknown"])
})

test("keeps Friday evening anchored on Friday and places overnight results on Saturday", () => {
  const schedule = {
    ...solar("tzes", 420),
    scheduleType: "shabbos",
    shabbosPeriod: "Friday evening",
  }
  assert.equal(minyanTimeOnDate(schedule, friday, coordinates), null)
  const occurrence = minyanTimeOnDate(schedule, saturday, coordinates)
  assert.equal(occurrence.date, saturday)
  assert.equal(
    formatMinyanOccurrence(occurrence, true),
    "12:42 AM on Sat, Dec 19",
  )
  assert.deepEqual(
    nextMinyanTime(schedule, Date.parse("2026-12-19T05:01:00Z"), coordinates),
    occurrence,
  )
})

test("finds a Tzes service when its anchor plus the maximum offset spans two midnights", () => {
  const schedule = solar("tzes", 1440)
  const coordinates = [-120, 40]
  const occurrence = resolveMinyanTime(schedule, "2026-06-19", coordinates)
  assert.equal(occurrence.date, "2026-06-21")
  assert.deepEqual(minyanTimeOnDate(schedule, occurrence.date, coordinates), occurrence)
  assert.deepEqual(nextMinyanTime(schedule, occurrence.timestamp - 60_000, coordinates), occurrence)
})

test("Shabbos rows keep their periods and sort fixed and relative services within a period", () => {
  const shabbos = (id, shabbosPeriod, prayerType, schedule) => ({
    ...schedule,
    id,
    prayerType,
    scheduleType: "shabbos",
    shabbosPeriod,
  })
  const primarySchedules = [
    shabbos("maariv", "Motzaei Shabbos", "Maariv", solar("tzes", -20)),
    shabbos("mincha", "Shabbos day", "Mincha", solar("sunset", -20)),
    shabbos("shacharis", "Shabbos day", "Shacharis", fixed("09:00")),
    shabbos(
      "kabbalas",
      "Friday evening",
      "Kabbalas Shabbos",
      solar("sunset", 0),
    ),
  ]
  const [row] = getPublishedShabbosRows(
    [
      {
        id: "example",
        name: "Example Shul",
        type: "Shul",
        status: "Published",
        mapLocation: "41.6556, -74.6893",
        primarySchedules,
      },
    ],
    { fridayISO: friday, saturdayISO: saturday },
  )
  assert.deepEqual(
    row.services.map(({ id }) => id),
    ["kabbalas", "shacharis", "mincha", "maariv"],
  )
  assert.equal(row.services[0].occurrence.date, friday)
  assert.equal(row.services[2].occurrence.date, saturday)
  assert.equal(row.services[3].occurrence.date, saturday)
  assert.equal(row.services[3].solar, true)
  assert.equal(row.services[3].time, "20 minutes before Tzes")
  assert.equal(formatMinyanOccurrence(row.services[3].occurrence), "5:23 PM")
})

test("handles daylight saving, missing location and invalid rules", () => {
  assert.equal(resolveMinyanTime(fixed("02:30"), "2026-03-08"), null)
  assert.equal(
    new Date(
      resolveMinyanTime(fixed("01:30"), "2026-11-01").timestamp,
    ).toISOString(),
    "2026-11-01T05:30:00.000Z",
  )
  assert.equal(resolveMinyanTime(solar("sunset", 15), friday), null)
  assert.equal(
    nextMinyanTime(
      { ...solar("sunset", 15), scheduleType: "yom-tov" },
      Date.now(),
      coordinates,
    ),
    null,
  )
  for (const rule of [
    { event: "dawn", offsetMinutes: 20 },
    { event: "sunset", offsetMinutes: null },
    { event: "sunset", offsetMinutes: 2.5 },
    { event: "sunset", offsetMinutes: 1441 },
  ])
    assert.equal(isSolarRule(rule), false)
})

test("uses the same solar and fixed instants for visitors in different time zones", () => {
  const script = `
    import {resolveMinyanTime} from './src/minyanTimes.ts'
    const date = ${JSON.stringify(friday)}
    const gps = ${JSON.stringify(coordinates)}
    console.log(JSON.stringify([
      resolveMinyanTime(${JSON.stringify(fixed("16:00"))}, date, gps),
      resolveMinyanTime(${JSON.stringify(solar("sunset", -20))}, date, gps),
      resolveMinyanTime(${JSON.stringify(solar("tzes", -20))}, date, gps)
    ]))
  `
  for (const TZ of ["Asia/Manila", "Pacific/Honolulu"]) {
    const output = execFileSync(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", script],
      {
        env: { ...process.env, TZ },
        encoding: "utf8",
      },
    )
    assert.deepEqual(JSON.parse(output), [
      resolveMinyanTime(fixed("16:00"), friday, coordinates),
      resolveMinyanTime(solar("sunset", -20), friday, coordinates),
      resolveMinyanTime(solar("tzes", -20), friday, coordinates),
    ])
  }
})

const legacyTime = (timeDescription) => ({ ...weekly, timeType: "variable", timeDescription })

test("formats existing solar wording with identical offsets and preserves service qualifiers", () => {
  const examples = [
    ["20 Minutes before shkiya", "sunset", -20, "20 minutes before Shkiah"],
    ["15 minutes after the skiah ", "sunset", 15, "15 minutes after Shkiah"],
    ["72 after Shkia ", "sunset", 72, "72 minutes after Shkiah"],
    ["At the Shkiah", "sunset", 0, "At Shkiah"],
    ["20 minutes before Netz (vesukin) ", "sunrise", -20, "20 minutes before Netz (vesukin)"],
    ["72 Minutes after shkiya - Rabeinu Taam", "sunset", 72, "72 minutes after Shkiah - Rabeinu Taam"],
    ["At Tzes 72", "tzes", 0, "At Tzes"],
    ["20 minutes before Tzes (72)", "tzes", -20, "20 minutes before Tzes"],
    ["1 minute after Tzes", "tzes", 1, "1 minute after Tzes"],
  ]
  for (const [description, event, offset, label] of examples) {
    const schedule = legacyTime(description)
    assert.equal(usesSolarTime(schedule), true)
    assert.equal(formatScheduleSolarTime(schedule), label)
    assert.deepEqual(
      resolveMinyanTime(schedule, friday, coordinates),
      resolveMinyanTime(solar(event, offset), friday, coordinates),
    )
    assert.equal(schedule.timeDescription, description)
  }
})

test("mixes legacy and structured solar rules with fixed times, without guessing ambiguous references", () => {
  const schedules = [
    ["fixed-late", fixed("16:25")],
    ["legacy", legacyTime("20 Minutes before shkiya")],
    ["solar", solar("sunset", -15)],
    ["fixed-early", fixed("16:00")],
  ]
  for (const text of [
    "15 minutes before 72",
    "At Tzes 50",
    "At Tzes except holidays",
    "15 minutes before Sof Zman Tefila",
    "20 minutes before Shkiah except holidays",
  ]) {
    const unresolved = legacyTime(text)
    assert.equal(usesSolarTime(unresolved), false)
    assert.equal(formatScheduleSolarTime(unresolved), null)
    const rows = [...schedules, ["unresolved", unresolved]]
      .map(([id, schedule]) => ({ id, occurrence: minyanTimeOnDate(schedule, friday, coordinates) }))
      .sort((a, b) => compareMinyanTimes(a.occurrence, b.occurrence))
    assert.deepEqual(rows.map(({ id }) => id), ["fixed-early", "legacy", "solar", "fixed-late", "unresolved"])
  }
})

test("the public Shabbos rows render both legacy relative wording and fixed times in timestamp order", () => {
  const [row] = getPublishedShabbosRows([{
    id: "example", name: "Example Shul", type: "Shul", status: "Published",
    mapLocation: "41.6556, -74.6893",
    primarySchedules: [
      { ...fixed("16:25"), id: "later" },
      { ...legacyTime("20 Minutes before shkiya"), id: "shkiah" },
      { ...fixed("16:00"), id: "earlier" },
    ].map((schedule) => ({ ...schedule, scheduleType: "shabbos", shabbosPeriod: "Friday evening" })),
  }], { fridayISO: friday, saturdayISO: saturday })
  assert.deepEqual(row.services.map(({ id }) => id), ["earlier", "shkiah", "later"])
  const relative = row.services[1]
  assert.equal(relative.time, "20 minutes before Shkiah")
  assert.equal(relative.solar, true)
  assert.equal(formatMinyanOccurrence(relative.occurrence), "4:10 PM")
})
