import { GeoLocation, Zmanim } from "@hebcal/core"
import { COMMUNITY_TIMEZONE } from "./communityDate.ts"
import type { MinyanSchedule } from "./MinyanSchedule.tsx"

export type SolarEvent = "sunrise" | "sunset" | "tzes"
export type SolarRule = {
  event: SolarEvent
  offsetMinutes: number | null
}
export type Coordinates = readonly [longitude: number, latitude: number]
export type MinyanOccurrence = {
  timestamp: number
  date: string
  minutes: number
}
export const MAX_SOLAR_OFFSET = 1440
export const TZES_AFTER_SUNSET_MINUTES = 72
const minute = 60_000
const day = 24 * 60 * minute
const solarEventLabels: Record<SolarEvent, string> = {
  sunrise: "Netz",
  sunset: "Shkiah",
  tzes: "Tzes",
}

const localFields = new Intl.DateTimeFormat("en-CA", {
  timeZone: COMMUNITY_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
const localTime = new Intl.DateTimeFormat("en-US", {
  timeZone: COMMUNITY_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
})
const weekdayDate = new Intl.DateTimeFormat("en-US", {
  timeZone: COMMUNITY_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
})

function localParts(timestamp: number) {
  const fields = Object.fromEntries(
    localFields
      .formatToParts(timestamp)
      .map(({ type, value }) => [type, value]),
  )
  return {
    date: `${fields.year}-${fields.month}-${fields.day}`,
    minutes: Number(fields.hour) * 60 + Number(fields.minute),
  }
}

const utcDay = (date: string) => Date.parse(`${date}T00:00:00Z`)

export const minyanCivilDate = (now: number) => localParts(now).date
export const addMinyanDays = (date: string, days: number) =>
  new Date(utcDay(date) + days * day).toISOString().slice(0, 10)

export function runsOnMinyanDate(schedule: MinyanSchedule, date: string) {
  const weekday = new Date(utcDay(date)).getUTCDay()
  if (schedule.scheduleType === "weekly")
    return Boolean(schedule.daysOfWeek?.includes(weekday))
  if (schedule.scheduleType === "shabbos") {
    if (schedule.shabbosPeriod === "Friday evening") return weekday === 5
    if (
      schedule.shabbosPeriod === "Shabbos day" ||
      schedule.shabbosPeriod === "Motzaei Shabbos"
    )
      return weekday === 6
  }
  return false
}

export const hasMinyanRecurrence = (schedule: MinyanSchedule) =>
  schedule.scheduleType === "weekly" || schedule.scheduleType === "shabbos"

function fixedTimestamp(date: string, minutes: number) {
  const wallTime = utcDay(date) + minutes * minute
  // Try both offsets on a transition day, keeping the first occurrence of an
  // ambiguous fall-back time. A spring-forward gap has no local instant.
  const candidates = [-day, day].map((difference) => {
    const probe = wallTime + difference
    const local = localParts(probe)
    return wallTime - (utcDay(local.date) + local.minutes * minute - probe)
  })
  return (
    candidates
      .sort((a, b) => a - b)
      .find((timestamp) => {
        const local = localParts(timestamp)
        return local.date === date && local.minutes === minutes
      }) ?? null
  )
}

const solarCache = new Map<string, {
  sunrise: number
  sunset: number
}>()

function solarTimestamp(
  date: string,
  [longitude, latitude]: Coordinates,
  event: Exclude<SolarEvent, "tzes">,
) {
  const key = `${date}:${longitude}:${latitude}`
  let times = solarCache.get(key)
  if (!times) {
    if (solarCache.size >= 2048)
      solarCache.delete(solarCache.keys().next().value!)
    const [year, month, dateOfMonth] = date.split("-").map(Number)
    // Hebcal reads the civil fields in the host timezone.
    const civilDay = new Date(year, month - 1, dateOfMonth, 12)
    const location = new GeoLocation(
      "Shul",
      latitude,
      longitude,
      0,
      COMMUNITY_TIMEZONE,
    )
    const zmanim = new Zmanim(location, civilDay, false)
    times = {
      sunrise: zmanim.sunrise().getTime(),
      sunset: zmanim.sunset().getTime(),
    }
    solarCache.set(key, times)
  }
  return times[event]
}

export function isSolarEvent(event: unknown): event is SolarEvent {
  return event === "sunrise" || event === "sunset" || event === "tzes"
}

export function isSolarRule(
  rule?: SolarRule,
): rule is SolarRule & { offsetMinutes: number } {
  return Boolean(
    rule &&
      isSolarEvent(rule.event) &&
      typeof rule.offsetMinutes === "number" &&
      Number.isInteger(rule.offsetMinutes) &&
      Math.abs(rule.offsetMinutes) <= MAX_SOLAR_OFFSET,
  )
}

export function formatSolarRule(rule?: SolarRule) {
  if (!isSolarRule(rule)) return "Time varies"
  const event = solarEventLabels[rule.event]
  if (rule.offsetMinutes === 0) return `At ${event}`
  const minutes = Math.abs(rule.offsetMinutes)
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ${
    rule.offsetMinutes < 0 ? "before" : "after"
  } ${event}`
}

type ScheduleTimeFields = Pick<MinyanSchedule, "timeType" | "timeDescription" | "solarRule">

function readLegacySolarTime(description: string) {
  // Match the entire description so an exception or another timing rule
  // cannot accidentally be interpreted as an unconditional solar offset.
  const match = description.trim().match(
    /^(?:(\d{1,4})(?:\s+min(?:ute)?s?\.?)?\s+(before|after)|at)\s+(?:the\s+)?(sh?kiy?ah?|sunset|netz|sunrise|tzes(?:\s*(?:\(72\)|72))?)(?:\s+(\(vesukin\)|[-–—]\s*rab{1,2}einu taam))?$/i,
  )
  if (!match) return null
  const [, minutes, direction, anchor, qualifier] = match
  const rule: SolarRule = {
    event: /^tzes/i.test(anchor)
      ? "tzes"
      : /^(netz|sunrise)$/i.test(anchor) ? "sunrise" : "sunset",
    offsetMinutes: Number(minutes ?? 0) * (/^before$/i.test(direction ?? "") ? -1 : 1),
  }
  return isSolarRule(rule) ? { rule, qualifier } : null
}

function getScheduleSolarRule(schedule: ScheduleTimeFields) {
  if (schedule.timeType === "solar" && isSolarRule(schedule.solarRule)) return schedule.solarRule
  if (schedule.timeType === "variable") return readLegacySolarTime(schedule.timeDescription ?? "")?.rule ?? null
  return null
}

export function usesSolarTime(schedule: ScheduleTimeFields) {
  return schedule.timeType === "solar" || getScheduleSolarRule(schedule) !== null
}

export function formatScheduleSolarTime(schedule: ScheduleTimeFields) {
  if (schedule.timeType === "solar") return formatSolarRule(schedule.solarRule)
  if (schedule.timeType !== "variable") return null
  const legacy = readLegacySolarTime(schedule.timeDescription ?? "")
  if (!legacy) return null
  return [formatSolarRule(legacy.rule), legacy.qualifier].filter(Boolean).join(" ")
}

export function resolveMinyanTime(
  schedule: MinyanSchedule,
  date: string,
  coordinates?: Coordinates | null,
): MinyanOccurrence | null {
  let timestamp: number | null = null
  if (
    schedule.timeType === "fixed" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.startTime)
  ) {
    const [hours, minutes] = schedule.startTime.split(":").map(Number)
    timestamp = fixedTimestamp(date, hours * 60 + minutes)
  }
  const rule = getScheduleSolarRule(schedule)
  if (
    rule &&
    coordinates &&
    coordinates.every(Number.isFinite) &&
    Math.abs(coordinates[0]) <= 180 &&
    Math.abs(coordinates[1]) <= 90
  ) {
    const { event, offsetMinutes } = rule
    const anchor = event === "tzes" ? "sunset" : event
    const anchorOffset = event === "tzes" ? TZES_AFTER_SUNSET_MINUTES : 0
    try {
      timestamp =
        Math.round(solarTimestamp(date, coordinates, anchor) / minute) * minute +
        (anchorOffset + offsetMinutes) * minute
    } catch {
      return null
    }
  }
  return timestamp === null || !Number.isFinite(timestamp)
    ? null
    : { timestamp, ...localParts(timestamp) }
}

export function minyanTimeOnDate(
  schedule: MinyanSchedule,
  date: string,
  coordinates?: Coordinates | null,
) {
  const rule = getScheduleSolarRule(schedule)
  // Tzes can cross midnight before the schedule adds its own offset.
  const anchorDays = rule?.event === "tzes" ? [0, -1, 1, -2] : rule ? [0, -1, 1] : [0]
  for (const delta of anchorDays) {
    const anchor = addMinyanDays(date, delta)
    if (!runsOnMinyanDate(schedule, anchor)) continue
    const occurrence = resolveMinyanTime(schedule, anchor, coordinates)
    if (occurrence?.date === date) return occurrence
  }
  return null
}

export function nextMinyanTime(
  schedule: MinyanSchedule,
  now: number,
  coordinates?: Coordinates | null,
) {
  const rule = getScheduleSolarRule(schedule)
  if (
    !hasMinyanRecurrence(schedule) ||
    (schedule.timeType !== "fixed" && (!coordinates || !rule))
  )
    return null
  const date = minyanCivilDate(now)
  const currentMinute = Math.floor(now / minute) * minute
  let next: MinyanOccurrence | null = null
  // Include both ends of a full recurrence cycle when an offset crosses midnight.
  const firstAnchorDay = rule?.event === "tzes" ? -2 : -1
  for (let delta = firstAnchorDay; delta <= 8; delta++) {
    const anchor = addMinyanDays(date, delta)
    if (!runsOnMinyanDate(schedule, anchor)) continue
    const occurrence = resolveMinyanTime(schedule, anchor, coordinates)
    if (
      occurrence &&
      occurrence.timestamp >= currentMinute &&
      (!next || occurrence.timestamp < next.timestamp)
    ) {
      next = occurrence
    }
  }
  return next
}

export function compareMinyanTimes(
  a: MinyanOccurrence | null,
  b: MinyanOccurrence | null,
) {
  if (a && b) return a.timestamp - b.timestamp
  return Number(!a) - Number(!b)
}

export function formatMinyanDate(occurrence: MinyanOccurrence) {
  return weekdayDate.format(occurrence.timestamp)
}

export function formatMinyanOccurrence(
  occurrence: MinyanOccurrence,
  includeDate = false,
) {
  const time = localTime.format(occurrence.timestamp)
  return includeDate ? `${time} on ${formatMinyanDate(occurrence)}` : time
}
