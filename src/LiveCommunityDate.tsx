import { useEffect, useState } from "react"
import { COMMUNITY_TIMEZONE, getCommunityCalendar } from "./communityDate"

const localTime = new Intl.DateTimeFormat("en-US", {
  timeZone: COMMUNITY_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
})

function SolarTime({ timestamp }: { timestamp: number }) {
  if (!Number.isFinite(timestamp)) return "Unavailable"
  const minute = 60_000
  const displayTime = Math.round(timestamp / minute) * minute
  return (
    <time dateTime={new Date(displayTime).toISOString()}>
      {localTime.format(displayTime)}
    </time>
  )
}

export default function CommunityDate({ showCalendar = true }: { showCalendar?: boolean }) {
  const [date, setDate] = useState(() => getCommunityCalendar())
  useEffect(() => {
    const refresh = () => {
      const next = getCommunityCalendar()
      setDate((previous) =>
        previous.civilISO === next.civilISO && previous.hebrew === next.hebrew
          ? previous
          : next,
      )
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh()
    }
    refresh()
    const timer = window.setInterval(refresh, 1000)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", refresh)
    window.addEventListener("pageshow", refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", refresh)
      window.removeEventListener("pageshow", refresh)
    }
  }, [])

  return (
    <div className={showCalendar ? "community-date hero__date" : "community-date"}>
      <time dateTime={date.civilISO}>{date.civil}</time>
      {showCalendar && <strong>{date.hebrew}</strong>}
      <dl className="community-date__solar" aria-label="Today's sunrise and sunset">
        <div>
          <dt>Netz <span>(Sunrise)</span></dt>
          <dd><SolarTime timestamp={date.sunrise} /></dd>
        </div>
        <div>
          <dt>Shkiah <span>(Sunset)</span></dt>
          <dd><SolarTime timestamp={date.sunset} /></dd>
        </div>
      </dl>
      <small>Central Catskills · New York time</small>
    </div>
  )
}
