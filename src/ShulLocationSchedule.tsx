import { getMinyanScheduleParts, type MinyanSchedule } from "./MinyanSchedule"

type ScheduleEntry = {
  id: string
  time: string
  notes: string
  clockTime: string
}

function groupSchedules(schedules: MinyanSchedule[]) {
  const groups = new Map<string, Map<string, ScheduleEntry[]>>()

  for (const schedule of schedules) {
    const { prayer, recurrence, time } = getMinyanScheduleParts(schedule)
    const days = recurrence || ""
    let recurrences = groups.get(prayer)
    if (!recurrences) {
      recurrences = new Map()
      groups.set(prayer, recurrences)
    }

    let entries = recurrences.get(days)
    if (!entries) {
      entries = []
      recurrences.set(days, entries)
    }

    entries.push({
      id: schedule.id,
      time,
      notes: schedule.notes,
      clockTime:
        schedule.timeType === "fixed" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.startTime)
          ? schedule.startTime
          : "",
    })
  }

  return groups
}

export default function ShulLocationSchedule({
  schedules,
}: {
  schedules: MinyanSchedule[]
}) {
  const prayerGroups = groupSchedules(schedules)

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
                  // A time tied to an event has no position on the clock.
                  .sort((a, b) =>
                    (a.clockTime || "24:00").localeCompare(
                      b.clockTime || "24:00",
                    ),
                  )
                  .map(({ id, time, notes, clockTime }) => (
                    <li
                      className={
                        clockTime
                          ? "shul-location-schedule__clock-row"
                          : undefined
                      }
                      key={id}
                    >
                      {clockTime ? (
                        <time dateTime={clockTime}>{time}</time>
                      ) : (
                        <strong>{time}</strong>
                      )}
                      {notes && <span>{notes}</span>}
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
