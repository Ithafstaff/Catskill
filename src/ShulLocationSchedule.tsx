import {
  getMinyanScheduleParts,
  MinyanTimeDetail,
  type MinyanSchedule,
} from "./MinyanSchedule"
import {
  compareMinyanTimes,
  nextMinyanTime,
  type Coordinates,
} from "./minyanTimes"
import { useMinyanClock, useMinyanLocation } from "./useMinyanLocation"

function groupSchedules(
  schedules: MinyanSchedule[],
  now: number,
  coordinates: Coordinates | null,
) {
  const entries = schedules.map((schedule) => ({
    schedule,
    ...getMinyanScheduleParts(schedule),
    occurrence: nextMinyanTime(schedule, now, coordinates),
  }))
  const groups = new Map<string, Map<string, typeof entries>>()

  for (const entry of entries) {
    let recurrences = groups.get(entry.prayer)
    if (!recurrences) {
      recurrences = new Map()
      groups.set(entry.prayer, recurrences)
    }
    let group = recurrences.get(entry.recurrence)
    if (!group) {
      group = []
      recurrences.set(entry.recurrence, group)
    }
    group.push(entry)
  }

  return groups
}

export default function ShulLocationSchedule({
  schedules,
  address,
  mapLocation,
}: {
  schedules: MinyanSchedule[]
  address: string
  mapLocation: string
}) {
  const now = useMinyanClock()
  const { coordinates } = useMinyanLocation(
    address,
    mapLocation,
    schedules.some((schedule) => schedule.timeType === "solar"),
  )
  const prayerGroups = groupSchedules(schedules, now, coordinates)

  return (
    <div className="shul-location-schedule">
      <h4>Minyan times</h4>
      {[...prayerGroups].map(([prayer, recurrences]) => (
        <section className="shul-location-schedule__prayer" key={prayer}>
          <h5>{prayer}</h5>
          {[...recurrences].map(([recurrence, entries]) => (
            <div
              className="shul-location-schedule__recurrence"
              key={recurrence}
            >
              {recurrence && <p>{recurrence}</p>}
              <ul role="list">
                {entries
                  .sort((a, b) =>
                    compareMinyanTimes(a.occurrence, b.occurrence) ||
                    (a.schedule.timeType === "fixed" ? a.schedule.startTime : "24:00")
                      .localeCompare(b.schedule.timeType === "fixed" ? b.schedule.startTime : "24:00"),
                  )
                  .map(({ schedule, time, occurrence }) => (
                    <li
                      className={
                        schedule.timeType === "fixed"
                          ? "shul-location-schedule__clock-row"
                          : undefined
                      }
                      key={schedule.id}
                    >
                      {schedule.timeType === "fixed" && occurrence ? (
                        <time dateTime={schedule.startTime}>{time}</time>
                      ) : (
                        <div>
                          <strong>{time}</strong>
                          {schedule.timeType === "solar" && (
                            <MinyanTimeDetail
                              occurrence={occurrence}
                              includeDate
                            />
                          )}
                        </div>
                      )}
                      {schedule.notes && <span>{schedule.notes}</span>}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
