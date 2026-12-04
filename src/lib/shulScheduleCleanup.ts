import type { Listing } from "../Community"
import type { MinyanSchedule } from "../MinyanSchedule"
import { SAMPLE_SCHEDULE_NOTE } from "../sampleMinyanSchedules.ts"

const legacySampleId =
  /^sample-(woodbourne-bnai-israel|ohave-shalom-woodridge|agudas-achim-livingston-manor)-/

// Form-entered examples identified in the published directory. Match the
// published version as well as the schedule ID so a later correction survives.
const publishedDemoSchedules = new Map<string, string[]>([
  [
    "4e389107-aa7e-4a41-ae32-49ffdab8f97f",
    [
      "schedule-d1478686-a406-448b-9e48-701c9c60e81f",
      "schedule-befea392-a609-487b-8385-ed0d24f90c03",
    ],
  ],
  [
    "c82e6927-504f-4b08-b080-403572b49fe7",
    ["schedule-146fc0d5-ab49-41b4-b181-9db03ed110c9"],
  ],
  [
    "b4e4d365-bbc8-41ea-9b71-d146b70533fa",
    ["schedule-0b2c3eba-3c90-4466-98de-fecf33f6ee70"],
  ],
])

function isSeededSample(schedule: MinyanSchedule): boolean {
  return legacySampleId.test(schedule.id) && schedule.notes === SAMPLE_SCHEDULE_NOTE
}

/** Keep legacy imports out of the directory and editors during rollout. */
export function withoutLegacySampleSchedules(listing: Listing): Listing {
  if (listing.type !== "Shul") return listing
  const data = { ...listing.data }
  if (data.scheduleSource === SAMPLE_SCHEDULE_NOTE) delete data.scheduleSource
  const demoSchedules = publishedDemoSchedules.get(listing.versionId || "")
  const keepSchedule = (schedule: MinyanSchedule) =>
    !isSeededSample(schedule) && !demoSchedules?.includes(schedule.id)
  return {
    ...listing,
    data,
    primarySchedules: listing.primarySchedules?.filter(keepSchedule),
    locations: listing.locations?.map((location) => ({
      ...location,
      schedules: location.schedules?.filter(keepSchedule),
    })),
    publishedVersion: listing.publishedVersion
      ? withoutLegacySampleSchedules(listing.publishedVersion)
      : listing.publishedVersion,
  }
}
