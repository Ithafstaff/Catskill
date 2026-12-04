import type { MinyanSchedule } from "./MinyanSchedule"

export const SAMPLE_SCHEDULE_NOTE = "Sample schedule — confirm with shul"
export const SAMPLE_SHUL_ID = "sample"

/** Example entries displayed only on the Sample Shul reference page. */
function createSampleMinyanSchedules(): MinyanSchedule[] {
  const entry = (
    key: string,
    changes: Partial<MinyanSchedule>,
  ): MinyanSchedule => ({
    id: `sample-${key}`,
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
    notes: "",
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
    entry("shacharis", { startTime: "07:00" }),
    entry("mincha", {
      prayerType: "Mincha",
      daysOfWeek: [0, 1, 2, 3, 4],
      startTime: "13:45",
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
      startTime: "20:00",
    }),
    entry("daf-yomi", {
      prayerType: "Other",
      customPrayerName: "Daf Yomi Shiur",
      startTime: "06:15",
    }),
    shabbos("friday-mincha", "Mincha", "Friday evening", "18:45"),
    shabbos("kabbalas-shabbos", "Kabbalas Shabbos", "Friday evening", "19:00"),
    shabbos("shabbos-shacharis", "Shacharis", "Shabbos day", "08:30"),
    shabbos("musaf", "Musaf", "Shabbos day", "10:45"),
    shabbos("shabbos-mincha", "Mincha", "Shabbos day", "18:15"),
    shabbos("motzaei-maariv", "Maariv", "Motzaei Shabbos", "20:20"),
  ]
}

export const sampleMinyanSchedules = createSampleMinyanSchedules()
