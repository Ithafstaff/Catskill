import type { MinyanSchedule } from "./MinyanSchedule"

export const SAMPLE_SCHEDULE_NOTE = "Sample schedule — confirm with shul"

/** Illustrative recurring times, never a claim about a shul's actual services. */
export function createSampleMinyanSchedules(
  id: string,
  variant = 0,
): MinyanSchedule[] {
  const times = [
    ["07:00", "08:00", "13:45", "20:00", "06:15"],
    ["07:30", "08:30", "17:30", "20:30", "06:45"],
    ["07:00", "08:30", "13:45", "21:15", "06:15"],
  ][variant % 3]
  const entry = (
    key: string,
    changes: Partial<MinyanSchedule>,
  ): MinyanSchedule => ({
    id: `sample-${id}-${key}`,
    prayerType: "Shacharis",
    customPrayerName: "",
    scheduleType: "weekly",
    daysOfWeek: [0, 1, 2, 3, 4, 5],
    shabbosPeriod: "",
    occasion: "",
    seasonalPattern: "",
    timeType: "fixed",
    startTime: "",
    timeDescription: "",
    notes: SAMPLE_SCHEDULE_NOTE,
    ...changes,
  })
  const shabbos = (
    key: string,
    prayerType: MinyanSchedule["prayerType"],
    shabbosPeriod: string,
    startTime: string,
  ) =>
    entry(key, {
      prayerType,
      scheduleType: "shabbos",
      daysOfWeek: [],
      shabbosPeriod,
      startTime,
    })

  return [
    entry("shacharis-early", { startTime: times[0] }),
    entry("shacharis-late", { startTime: times[1] }),
    entry("mincha", {
      prayerType: "Mincha",
      daysOfWeek: [0, 1, 2, 3, 4],
      startTime: times[2],
    }),
    entry("mincha-shkiah", {
      prayerType: "Mincha",
      daysOfWeek: [0, 1, 2, 3, 4],
      timeType: "variable",
      timeDescription: "15 minutes before Shkiah",
    }),
    entry("maariv", {
      prayerType: "Maariv",
      daysOfWeek: [0, 1, 2, 3, 4],
      startTime: times[3],
    }),
    entry("daf-yomi", {
      prayerType: "Other",
      customPrayerName: "Daf Yomi Shiur",
      startTime: times[4],
    }),
    shabbos("friday-mincha", "Mincha", "Friday evening", "18:45"),
    shabbos("kabbalas-shabbos", "Kabbalas Shabbos", "Friday evening", "19:00"),
    shabbos("shabbos-shacharis", "Shacharis", "Shabbos day", "08:30"),
    shabbos("musaf", "Musaf", "Shabbos day", "10:45"),
    shabbos("shabbos-mincha", "Mincha", "Shabbos day", "18:15"),
    shabbos("motzaei-maariv", "Maariv", "Motzaei Shabbos", "20:20"),
  ]
}
