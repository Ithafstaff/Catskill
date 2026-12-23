import ListingEditActions from "./AdminEditing"
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import type { ReactNode } from "react"
import AddressAutocomplete from "./AddressAutocomplete"
import ListingMedia from "./ListingMedia"
import ListingName from "./ListingName"
import { geocodePublicAddress, type GeocodedPoint } from "./lib/geoapify"
import { distanceMiles, type MapPlace } from "./lib/mapPlaces"
import {
  formatMinyanSchedule,
  MinyanTimeDetail,
  getMinyanScheduleNotes,
  getMinyanScheduleParts,
  type MinyanSchedule,
} from "./MinyanSchedule"
import {
  addMinyanDays, compareMinyanTimes, formatMinyanDate, hasMinyanRecurrence,
  minyanCivilDate, minyanTimeOnDate, nextMinyanTime, resolveMinyanTime, runsOnMinyanDate, usesSolarTime,
  type Coordinates, type MinyanOccurrence,
} from "./minyanTimes"
import { SAMPLE_SCHEDULE_NOTE } from "./sampleMinyanSchedules"
import type { LocatedPlace } from "./DirectoryMapCanvas"
import "./maps.css"
const MapCanvas = lazy(() => import("./DirectoryMapCanvas"))

function ShulScheduleDisclosure({ children }: { children: ReactNode }) {
  return (
    <details className="directory-place-schedule">
      <summary>Minyan schedule</summary>
      {children}
    </details>
  )
}

function ShulScheduleRow({ schedule, occurrence }: {
  schedule: MinyanSchedule
  occurrence: MinyanOccurrence | null
}) {
  const { prayer, recurrence, time } = getMinyanScheduleParts(schedule)
  const notes = getMinyanScheduleNotes(schedule)

  return (
    <li className="directory-schedule-row">
      <span className="directory-schedule-row__prayer">{prayer}</span>
      {recurrence && (
        <>
          <span className="directory-schedule-row__separator" aria-hidden="true">
            {" · "}
          </span>
          <span className="directory-schedule-row__days">{recurrence}</span>
        </>
      )}
      <span className="directory-schedule-row__separator" aria-hidden="true">
        {" · "}
      </span>
      <span className="directory-schedule-row__time">
        {time}
        {usesSolarTime(schedule) && <MinyanTimeDetail occurrence={occurrence} includeDate />}
      </span>
      {notes && notes !== SAMPLE_SCHEDULE_NOTE && (
        <small className="directory-schedule-row__note">{notes}</small>
      )}
    </li>
  )
}

function isSampleSchedule(schedule: MinyanSchedule | null) {
  return getMinyanScheduleNotes(schedule).includes("Sample schedule")
}

export default function DirectoryExplorer({
  places,
  onOpen,
  initialQuery = "",
  prayer = "",
  compact = false,
  locationsOnly = false,
  initialOrigin = null,
  findMode = false,
  prayerControls,
  shulsMode = false,
  townOptions = [],
}: {
  initialOrigin?: [number, number] | null
  places: MapPlace[]
  onOpen: (place: MapPlace) => void
  initialQuery?: string
  prayer?: string
  compact?: boolean
  locationsOnly?: boolean
  findMode?: boolean
  prayerControls?: ReactNode
  shulsMode?: boolean
  townOptions?: string[]
}) {
  const isCompact = compact || locationsOnly
  const [points, setPoints] = useState<Record<string, GeocodedPoint | null>>({})
  const [query, setQuery] = useState(initialQuery)
  const [findTown, setFindTown] = useState("")
  const [shulService, setShulService] = useState("")
  const [area, setArea] = useState("")
  const [origin, setOrigin] = useState<[number, number] | null>(initialOrigin)
  const [radius, setRadius] = useState(initialOrigin ? "50" : "all")
  const [now, setNow] = useState(() => new Date())
  const [dateFilter, setDateFilter] = useState("today")
  const [timeFilter, setTimeFilter] = useState("any")
  const [selected, setSelected] = useState("")
  const [locating, setLocating] = useState(false)
  const [notice, setNotice] = useState("")
  const [loading, setLoading] = useState(false)
  const [retry, setRetry] = useState(0)
  const [reset, setReset] = useState(0)
  const [view, setView] = useState<"list" | "map">("list")
  const [locationExpanded, setLocationExpanded] = useState(false)
  const locationFieldsId = useId()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<HTMLDivElement>(null)
  const revealSelectedListing = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    // Shabbos is a weekly planning view, including when opened on a weekday.
    if (prayer === "Shabbos") setDateFilter("any")
  }, [prayer])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const signature = places
    .map((place) => `${place.id}:${place.address}:${place.coordinates}`)
    .join("|")
  useEffect(() => {
    let active = true
    setLoading(true)
    setPoints({})
    void (async () => {
      const queue = [...places]
      const worker = async () => {
        while (queue.length && active) {
          const place = queue.shift()!
          let point: GeocodedPoint | null = place.coordinates
            ? { coordinates: place.coordinates, approximate: false }
            : null
          try {
            if (!point) point = await geocodePublicAddress(place.address)
          } catch {
            /* Show as unmapped with retry. */
          }
          if (active)
            setPoints((current) => ({ ...current, [place.id]: point }))
        }
      }
      await Promise.all([worker(), worker()])
      if (active) setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [signature, retry])
  useEffect(() => {
    if (!findMode && !shulsMode && !locationsOnly) return
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [findMode, shulsMode, locationsOnly])

  const today = minyanCivilDate(now.getTime())
  const selectedDate = findMode && dateFilter !== "any"
    ? addMinyanDays(today, dateFilter === "tomorrow" ? 1 : 0)
    : null
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000

  const getMatchingSchedules = (place: MapPlace, coordinates: Coordinates | null) =>
    place.schedules.flatMap((schedule) => {
      const service = getMinyanScheduleParts(schedule)
      if (shulService && service.prayer !== shulService) return []
      if (prayer && !(prayer === "Shabbos"
        ? schedule.scheduleType === "shabbos"
        : prayer === "Daf Yomi" ? /daf yomi/i.test(schedule.customPrayerName) : schedule.prayerType === prayer)) {
        return []
      }

      const recurring = hasMinyanRecurrence(schedule)
      const occurrence = selectedDate
        ? recurring
          ? minyanTimeOnDate(schedule, selectedDate, coordinates)
          : schedule.timeType === "fixed" ? resolveMinyanTime(schedule, selectedDate) : null
        : nextMinyanTime(schedule, currentMinute, coordinates)
      if (selectedDate && recurring && !occurrence) {
        if (!runsOnMinyanDate(schedule, selectedDate)) return []
        // A known time outside this day belongs in the matching civil-day list.
        if (resolveMinyanTime(schedule, selectedDate, coordinates)) return []
      }
      if (findMode && timeFilter !== "any") {
        if (!occurrence) return []
        const band = occurrence.minutes < 720 ? "morning" : occurrence.minutes < 1020 ? "afternoon" : "evening"
        if (band !== timeFilter) return []
      }
      return [{ schedule, service, occurrence }]
    })
  const normalizedQuery = (shulsMode || findMode ? query.trim() : query).toLowerCase()
  const filtered = useMemo(
    () =>
      places
        .flatMap((place) => {
          if (findTown && place.town?.toLowerCase() !== findTown) return []
          if (normalizedQuery && !`${place.name} ${place.address}`.toLowerCase().includes(normalizedQuery)) return []
          const point = points[place.id]
          const coordinates = place.coordinates ?? point?.coordinates ?? null
          const matchingSchedules = getMatchingSchedules(place, coordinates)
          if (place.schedules.length ? !matchingSchedules.length : Boolean(prayer || shulService || timeFilter !== "any")) return []
          return [{
            ...place,
            matchingSchedules,
            point: coordinates ?? undefined,
            approximate: point?.approximate,
            distance: origin && coordinates ? distanceMiles(origin, coordinates) : null,
          }]
        })
        .filter(
          (place) =>
            !origin ||
            radius === "all" ||
            (place.distance !== null && place.distance <= Number(radius)),
        )
        .sort((a, b) =>
          origin
            ? (a.distance ?? Infinity) - (b.distance ?? Infinity)
            : a.name.localeCompare(b.name),
        ),
    [
      places,
      signature,
      points,
      normalizedQuery,
      findTown,
      shulService,
      prayer,
      origin,
      radius,
      selectedDate,
      currentMinute,
      timeFilter,
      findMode,
    ],
  )
  const serviceResults = findMode
    ? filtered.flatMap((place) => {
      const entries = place.matchingSchedules.length
        ? place.matchingSchedules
        : [{ schedule: null, service: null, occurrence: null }]
      return entries.map(({ schedule, service, occurrence }) => ({
        place, schedule, service, occurrence,
        key: `${place.id}:${schedule?.id ?? "no-schedule"}`,
        isUpcomingMinyan: Boolean(dateFilter === "today" && schedule?.prayerType &&
          schedule.prayerType !== "Other" && hasMinyanRecurrence(schedule) && !isSampleSchedule(schedule) &&
          occurrence && occurrence.timestamp >= currentMinute),
      }))
    }).sort((a, b) => compareMinyanTimes(a.occurrence, b.occurrence) ||
      Number(!a.schedule) - Number(!b.schedule) || a.key.localeCompare(b.key))
    : []
  const scheduledCount = serviceResults.filter(({ schedule }) => schedule).length
  const sampleCount = serviceResults.filter(({ schedule }) => isSampleSchedule(schedule)).length
  const allTimesAreSamples = sampleCount > 0 && sampleCount === scheduledCount
  const nextMinyan = serviceResults.find(({ isUpcomingMinyan }) => isUpcomingMinyan)
  const resultsByPrayer = new Map<string | undefined, typeof serviceResults>([
    ["Shacharis", []],
    ["Mincha", []],
    ["Maariv", []],
  ])
  for (const result of serviceResults) {
    const prayerName = result.service?.prayer
    const group = resultsByPrayer.get(prayerName)
    if (group) group.push(result)
    else resultsByPrayer.set(prayerName, [result])
  }
  const groupedServiceResults = Array.from(resultsByPrayer.values()).flat()
  const serviceNoun = prayer === "Daf Yomi"
    ? (scheduledCount === 1 ? "session" : "sessions")
    : ["Shacharis", "Mincha", "Maariv"].includes(prayer)
      ? (scheduledCount === 1 ? "minyan" : "minyanim")
      : (scheduledCount === 1 ? "service" : "services")
  const located: LocatedPlace[] = filtered
    .filter((place) => place.point)
    .map((place) => ({
      ...place,
      point: place.point!,
      approximate: Boolean(place.approximate),
    }))
  const selectedPlace = filtered.find((place) => place.id === selected)
  useEffect(() => {
    if (!shulsMode || !selected || !listRef.current) return
    const list = listRef.current
    const article = Array.from(list.children).find(
      (element) => (element as HTMLElement).dataset.placeId === selected,
    ) as HTMLElement | undefined
    if (!article) return
    if (view === "list" && revealSelectedListing.current) {
      revealSelectedListing.current = false
      article
        .querySelector<HTMLButtonElement>(".directory-place-title")
        ?.focus({ preventScroll: true })
      article.scrollIntoView({ block: "start", behavior: "instant" })
    }
    if (list.scrollHeight <= list.clientHeight) return
    const bounds = article.getBoundingClientRect()
    const viewport = list.getBoundingClientRect()
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      list.scrollTo({ top: bounds.top - viewport.top + list.scrollTop })
    }
  }, [selected, view, shulsMode])
  const locate = () => {
    if (!navigator.geolocation) {
      setNotice(
        "Location is unavailable in this browser. Search for an address instead.",
      )
      return
    }
    setLocating(true)
    setNotice("")
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!mounted.current) return
        setOrigin([position.coords.longitude, position.coords.latitude])
        setArea("Current location")
        setLocating(false)
        setReset((value) => value + 1)
      },
      (error) => {
        if (!mounted.current) return
        setLocating(false)
        setNotice(
          error.code === 1
            ? "Location access was denied. You can search for an address instead."
            : "Your location could not be found. Search for an address instead.",
        )
      },
      { timeout: 10000, maximumAge: 60000 },
    )
  }
  const directions = (place: MapPlace) => {
    const point = points[place.id]?.coordinates
    const destination = point ? `${point[1]},${point[0]}` : place.address
    window.open(
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
      "_blank",
      "noopener,noreferrer",
    )
  }
  const findAddress = async () => {
    if (!area.trim()) {
      setNotice("Enter an address to search nearby.")
      return
    }
    setLocating(true)
    setNotice("")
    try {
      const point = await geocodePublicAddress(area)
      if (!mounted.current) return
      if (!point) {
        setNotice(
          "Address not found. Choose a suggestion or try a more specific address.",
        )
        return
      }
      setOrigin(point.coordinates)
      setReset((value) => value + 1)
    } catch {
      if (mounted.current)
        setNotice(
          "Address lookup is unavailable. You can use your current location instead.",
        )
    } finally {
      if (mounted.current) setLocating(false)
    }
  }
  const clearSearch = () => {
    setQuery("")
    setFindTown("")
    setShulService("")
    setArea("")
    setOrigin(null)
    setRadius("all")
    setSelected("")
    setReset((value) => value + 1)
    setNotice("")
  }
  const browseTowns = useMemo(() => {
    if (!shulsMode && !findMode) return townOptions
    const towns = new Map<string, string>()
    for (const { town } of places) {
      if (town) towns.set(town.toLowerCase(), town)
    }
    return [...towns.values()].sort((a, b) => a.localeCompare(b))
  }, [places, shulsMode, findMode, townOptions])
  const shulServices = useMemo(() => {
    if (!shulsMode) return []
    const names = new Set<string>()
    for (const place of places) {
      for (const schedule of place.schedules) {
        if (schedule.prayerType) names.add(getMinyanScheduleParts(schedule).prayer)
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [places, shulsMode])
  const townFilters = !findMode && browseTowns.length > 0 && (
    <div
      className={shulsMode ? "directory-town-filters" : "mikvah-town-filters"}
      role="group"
      aria-label={shulsMode ? "Browse shuls by town" : "Filter Mikvahs by town"}
    >
      <span>Browse by town</span>
      <button
        type="button"
        aria-pressed={!normalizedQuery}
        onClick={() => setQuery("")}
      >
        All towns
      </button>
      {browseTowns.map((town) => (
        <button
          key={town}
          type="button"
          aria-pressed={
            shulsMode ? normalizedQuery === town.toLowerCase() : query === town
          }
          onClick={() => {
            setQuery(town)
            setSelected("")
          }}
        >
          {town}
        </button>
      ))}
    </div>
  )
  const useLocationButton = (
    <button
      className={`button ${shulsMode || findMode ? "button--ghost directory-use-location" : "button--secondary"}`}
      type="button"
      onClick={locate}
      disabled={locating}
    >
      {(shulsMode || findMode) && (
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
        </svg>
      )}
      {locating
        ? "Finding location…"
        : shulsMode ? "Use My Location"
          : findMode ? "Use location" : "Use my location"}
    </button>
  )
  const distanceFilter = (
    <label className="directory-filter">
      Distance
      <select
        aria-label="Distance"
        value={radius}
        onChange={(event) => {
          setRadius(event.target.value)
          setNotice(
            event.target.value !== "all" && !origin
              ? "Choose an address suggestion or use your location to filter by distance."
              : "",
          )
        }}
      >
        <option value="all">All distances</option>
        {[2, 5, 10, 25, 50, 100].map((miles) => (
          <option key={miles} value={miles}>
            {findMode ? `${miles} miles` : `Within ${miles} miles`}
          </option>
        ))}
      </select>
    </label>
  )
  const listingSearch = (
    <label className="directory-text-search">
      {findMode ? "Search shuls" : "Filter listings"}
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Name, town, or ZIP"
      />
    </label>
  )
  const findAddressButton = (
    <button
      className="button directory-find-address"
      type="button"
      onClick={findAddress}
      disabled={locating}
    >
      {shulsMode ? "Search address" : "Find nearby"}
    </button>
  )
  const addressSearch = (
    <>
      <AddressAutocomplete
        label="Search near an address"
        placeholder={findMode ? "Street address" : undefined}
        required={false}
        action={findMode ? findAddressButton : undefined}
        value={area}
        onChange={(value) => {
          setArea(value)
          setOrigin(null)
        }}
        onSelect={(item) => {
          setArea(item.formatted)
          setOrigin([item.lon, item.lat])
          setNotice("")
          setReset((value) => value + 1)
        }}
      />
      {shulsMode && findAddressButton}
    </>
  )
  const locationControls = (
    <>
      {findMode ? (
        <div className="directory-find-search-fields">
          <div className="directory-find-lookup">
            {listingSearch}
            {browseTowns.length > 0 && (
              <label className="directory-browse-filter">
                Browse by town
                <select
                  value={findTown}
                  data-filtered={findTown ? "true" : undefined}
                  onChange={(event) => {
                    setFindTown(event.target.value)
                    setSelected("")
                    if (listRef.current) listRef.current.scrollTop = 0
                  }}
                >
                  <option value="">All towns</option>
                  {browseTowns.map((town) => (
                    <option key={town} value={town.toLowerCase()}>{town}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {addressSearch}
        </div>
      ) : addressSearch}
      {findMode && prayerControls}
      {findMode ? (
        <div className="directory-find-filters">
          <label className="directory-filter">
            Date
            <select
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value)}
            >
              <option value="today">Today</option>
              <option value="tomorrow">Tomorrow</option>
              <option value="any">Any day</option>
            </select>
          </label>
          <label className="directory-filter">
            Time
            <select
              value={timeFilter}
              onChange={(event) => setTimeFilter(event.target.value)}
            >
              <option value="any">Any time</option>
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
            </select>
          </label>
          {distanceFilter}
          {useLocationButton}
        </div>
      ) : (
        <>
          {!shulsMode && useLocationButton}
          {distanceFilter}
        </>
      )}
    </>
  )
  const ScheduleContent = shulsMode ? ShulScheduleDisclosure : Fragment
  return (
    <section
      className={`directory-explorer${
        isCompact ? " directory-explorer--compact" : ""
      }${
        locationsOnly ? " directory-explorer--locations-only" : ""
      }${
        shulsMode
          ? ` directory-explorer--shuls directory-explorer--${view}`
          : ""
      }`}
      aria-label={locationsOnly ? "Shul locations map" : "Map and directory listings"}
    >
      {!isCompact && shulsMode && (
        <div className="community-hero-panel directory-explorer__search">
          <h2>Find a Shul in the Catskills</h2>
          <form
            className="directory-search-form"
            role="search"
            aria-label="Search shuls"
            onSubmit={(event) => {
              event.preventDefault()
              resultsHeadingRef.current?.focus()
            }}
          >
            <label className="directory-search-input">
              <span className="sr-only">Shul name, town, or ZIP code</span>
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-4-4" />
              </svg>
              <input
                type="search"
                ref={searchInputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setSelected("")
                }}
                placeholder="Name, town, or ZIP code"
              />
            </label>
            <button className="button button--primary" type="submit">
              Search Shuls
            </button>
            {useLocationButton}
          </form>
          {townFilters}
          {shulServices.length > 0 && (
            <label className="directory-browse-filter">
              Browse by service
              <select
                value={shulService}
                onChange={(event) => {
                  setShulService(event.target.value)
                  setSelected("")
                  if (listRef.current) listRef.current.scrollTop = 0
                }}
              >
                <option value="">All services</option>
                {shulServices.map((service) => (
                  <option key={service} value={service}>{service}</option>
                ))}
              </select>
            </label>
          )}
          <div className="directory-search-options">
            <button
              className="directory-location-toggle"
              type="button"
              aria-expanded={locationExpanded}
              aria-controls={locationFieldsId}
              onClick={() => setLocationExpanded((open) => !open)}
            >
              <span>
                {origin ? "Address and distance · Location set" : "Address and distance"}
              </span>
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {(query || shulService || area || origin || radius !== "all") && (
              <button
                className="directory-clear-search"
                type="button"
                onClick={() => {
                  clearSearch()
                  searchInputRef.current?.focus()
                }}
              >
                Clear search
              </button>
            )}
          </div>
          <div
            id={locationFieldsId}
            className="directory-location-fields"
            hidden={!locationExpanded}
          >
            {locationControls}
          </div>
          {notice && (
            <p className="directory-search-status" role="status">{notice}</p>
          )}
        </div>
      )}
      {!isCompact && !shulsMode && (
        <div className="directory-explorer__search">
          {!findMode && listingSearch}
          {locationControls}
          {(query || findTown || area || origin) && (
            <button
              className="button button--secondary"
              onClick={clearSearch}
            >
              Clear search
            </button>
          )}
        </div>
      )}
      {!isCompact && !shulsMode && townFilters}
      {!shulsMode && notice && <p role="status">{notice}</p>}
      <div
        className={`directory-explorer__summary${findMode ? " directory-service-summary" : ""}`}
        aria-live={shulsMode ? undefined : "polite"}
      >
        <div>
          {shulsMode && (
            <h2 ref={resultsHeadingRef} tabIndex={-1}>Directory Results</h2>
          )}
          {findMode ? (
            <>
              <strong>{[scheduledCount, prayer, serviceNoun].filter((part) => part !== "").join(" ")}</strong>
              {sampleCount > 0 && (
                <span>{allTimesAreSamples ? SAMPLE_SCHEDULE_NOTE : "Includes sample times · confirm with shul"}</span>
              )}
            </>
          ) : (
            <span aria-live={shulsMode ? "polite" : undefined}>
              {filtered.length} {filtered.length === 1 ? "location" : "locations"} ·{" "}
              {located.length} on map{loading ? " · Locating addresses…" : ""}
            </span>
          )}
        </div>
        <button
          onClick={() => {
            if (shulsMode) setView("map")
            if (findMode) mapRef.current?.scrollIntoView({ block: "nearest" })
            if (locationsOnly) setSelected("")
            setReset((value) => value + 1)
          }}
          disabled={locationsOnly && located.length === 0}
        >
          Show all pins
        </button>
      </div>
      {shulsMode && (
        <div
          className="directory-view-switch"
          role="group"
          aria-label="Directory view"
        >
          <button
            type="button"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            List
          </button>
          <button
            type="button"
            aria-pressed={view === "map"}
            onClick={() => {
              setView("map")
              setReset((value) => value + 1)
            }}
          >
            Map
          </button>
        </div>
      )}
      {shulsMode && view === "map" && filtered.length === 0 && (
        <p className="directory-empty-notice" role="status">
          No matching shuls. Try another name, town, ZIP code, or service.
        </p>
      )}
      <div className="directory-explorer__layout">
        <div ref={mapRef} className="directory-explorer__map">
          <Suspense fallback={<p role="status">Loading map…</p>}>
            <MapCanvas
              places={located}
              selected={selected}
              onSelect={setSelected}
              origin={origin}
              reset={reset}
              cooperativeGestures={locationsOnly}
            />
          </Suspense>
          {!locationsOnly && selectedPlace && (
            <div className="directory-map-selection">
              <strong>
                <ListingName
                  name={selectedPlace.name}
                  verified={selectedPlace.verified}
                />
              </strong>
              <span>{selectedPlace.address}</span>
              {selectedPlace.kind === "Mikvah" && selectedPlace.phone && (
                <a
                  className="mikvah-phone-link"
                  href={`tel:${selectedPlace.phone.replace(/[^+\d]/g, "")}`}
                >
                  {selectedPlace.phone}
                </a>
              )}
              <div>
                {!isCompact && (
                  <button onClick={() => onOpen(selectedPlace)}>
                    View details
                  </button>
                )}
                <ListingEditActions
                  id={selectedPlace.listingId}
                  type={selectedPlace.kind}
                  compact
                />
                <button onClick={() => directions(selectedPlace)}>
                  Directions
                </button>
                {shulsMode && (
                  <button
                    className="directory-view-list"
                    onClick={() => {
                      revealSelectedListing.current = true
                      setView("list")
                    }}
                  >
                    View in list
                  </button>
                )}
                <button
                  aria-label="Close selected location"
                  onClick={() => setSelected("")}
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
        <div
          ref={listRef}
          className="directory-explorer__list"
          aria-label={findMode ? "Service results" : "Map results"}
        >
          {filtered.length === 0 && (
            <div className="directory-map-empty">
              <h3>
                {findMode ? "No matching services" : shulsMode ? "No matching shuls" : "No matching locations"}
              </h3>
              <p>
                {findMode
                  ? "Try a different town, day, time, prayer, or distance."
                  : prayer
                  ? "No schedules match these filters. Try Any day, another time, or All shuls."
                  : shulsMode
                    ? "Try another name, town, ZIP code, or service."
                    : "Try a wider distance or clear your search."}
              </p>
            </div>
          )}
          {findMode && groupedServiceResults.map((result, index) => {
            const { place, schedule, service, key, occurrence, isUpcomingMinyan } = result
            const notes = getMinyanScheduleNotes(schedule)
            const startsService = index === 0 ||
              service?.prayer !== groupedServiceResults[index - 1].service?.prayer
            const isNext = nextMinyan === result
            const isSoon = !isNext && isUpcomingMinyan && occurrence &&
              occurrence.timestamp - currentMinute <= 30 * 60_000
            const fixed = schedule?.timeType === "fixed"
            const [timeValue, meridiem] = fixed
              ? (service?.time ?? "").split(" ")
              : [service?.time ?? "Confirm with shul"]

            return (
              <Fragment key={key}>
                {startsService && (
                  <h2 className="directory-service-heading">
                    {service?.prayer ?? "Times not listed"}
                  </h2>
                )}
                <article
                  data-place-id={place.id}
                  className={`directory-service-card${selected === place.id ? " is-selected" : ""}${isNext ? " is-next" : ""}`}
                >
                  <div className="directory-service-card__time">
                    <span>{meridiem ? "Local time" : "Service time"}</span>
                    <strong className={meridiem ? "is-fixed" : undefined}>
                      {timeValue}{meridiem && <> <span>{meridiem}</span></>}
                    </strong>
                    {schedule && usesSolarTime(schedule) && (
                      <MinyanTimeDetail occurrence={occurrence} includeDate={dateFilter === "any"} />
                    )}
                    {fixed && occurrence && dateFilter === "any" && (
                      <small className="minyan-time-detail">{formatMinyanDate(occurrence)}</small>
                    )}
                  </div>
                  <div className="directory-service-card__body">
                    <button
                      className="directory-place-title"
                      aria-pressed={selected === place.id}
                      onClick={() => setSelected(place.id)}
                    >
                      <ListingName name={place.name} verified={place.verified} />
                    </button>
                    <p>{place.address}</p>
                    {service && (
                      <div className="directory-service-card__service">
                        <strong>{service.prayer}</strong>
                        {service.recurrence && <span>{service.recurrence}</span>}
                        {isNext && <span className="directory-service-card__status">Next minyan</span>}
                        {isSoon && <span className="directory-service-card__status is-soon">Starting soon</span>}
                        {!allTimesAreSamples && isSampleSchedule(schedule) && (
                          <span className="directory-service-card__sample">Sample time</span>
                        )}
                      </div>
                    )}
                    {notes && notes !== SAMPLE_SCHEDULE_NOTE && (
                      <p className="directory-service-card__note">{notes}</p>
                    )}
                    <div className="directory-service-card__actions">
                      {place.distance !== null && (
                        <span className="directory-service-card__distance">
                          {place.distance.toFixed(1)} mi away
                        </span>
                      )}
                      <button type="button" className="directory-service-card__directions" onClick={() => directions(place)}>
                        Directions
                      </button>
                      <ListingEditActions id={place.listingId} type={place.kind} compact />
                      <button
                        type="button"
                        className="directory-service-card__details"
                        aria-label={`View shul: ${place.name}`}
                        onClick={() => onOpen(place)}
                      >
                        View Shul <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </article>
              </Fragment>
            )
          })}
          {locationsOnly && filtered.map((place) => (
            <button
              key={place.id}
              type="button"
              className="directory-location-row"
              aria-pressed={selected === place.id}
              disabled={!place.point}
              onClick={() => setSelected((current) =>
                current === place.id ? "" : place.id,
              )}
            >
              <strong>
                <ListingName name={place.name} verified={place.verified} />
              </strong>
              {place.address && <span>{place.address}</span>}
            </button>
          ))}
          {!locationsOnly && !findMode && filtered.map((place) => (
            <article
              key={place.id}
              data-place-id={place.id}
              className={selected === place.id ? "is-selected" : undefined}
            >
              {!isCompact &&
                (place.kind === "Shul" ||
                  place.coverPhotoPath ||
                  place.photoUrl) && (
                  <ListingMedia
                    name={place.name}
                    kind={place.kind}
                    address={place.address}
                    point={place.point}
                    photoPath={place.coverPhotoPath}
                    photoUrl={place.photoUrl}
                  />
                )}
              <div className="directory-place__content">
                {shulsMode && selected === place.id && (
                  <span className="directory-place-selected">
                    Selected location
                  </span>
                )}
                <button
                  className="directory-place-title"
                  aria-pressed={selected === place.id}
                  onClick={() => setSelected(place.id)}
                >
                  <ListingName name={place.name} verified={place.verified} />
                </button>
                <p>{place.address}</p>
                {place.kind === "Mikvah" && (
                  <div className="directory-place__visiting">
                    {place.phone ? (
                      <a
                        className="mikvah-phone-link"
                        href={`tel:${place.phone.replace(/[^+\d]/g, "")}`}
                      >
                        {place.phone}
                      </a>
                    ) : (
                      <p>Phone not listed · Check source details</p>
                    )}
                    <p>
                      Appointments:{" "}
                      {place.appointmentRequired === "Yes"
                        ? "Required"
                        : place.appointmentRequired === "No"
                          ? "Not required"
                          : place.appointmentRequired || "Confirm directly"}
                    </p>
                    <span className="mikvah-season-badge">
                      {place.season || "Confirm seasonal opening"}
                    </span>
                    {place.sourceLabel &&
                      (place.sourceUrl ? (
                        <a
                          className="mikvah-source-badge"
                          href={place.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Source: {place.sourceLabel}
                        </a>
                      ) : (
                        <span className="mikvah-source-badge">
                          Source: {place.sourceLabel}
                        </span>
                      ))}
                  </div>
                )}
                <small>
                  {place.distance !== null
                    ? `${place.distance.toFixed(1)} miles in a straight line · `
                    : ""}
                  {place.point
                    ? place.approximate
                      ? "Approximate address location"
                      : "Location supplied by contributor"
                    : loading && !(place.id in points)
                      ? "Locating address…"
                      : "Map location unavailable"}
                </small>
                {place.schedules.length > 0 ? (
                  <ScheduleContent>
                    {place.matchingSchedules.some(({ schedule }) => isSampleSchedule(schedule)) && (
                      <span className="sample-schedule-badge">
                        {SAMPLE_SCHEDULE_NOTE}
                      </span>
                    )}
                    <ul role={place.kind === "Shul" ? "list" : undefined}>
                      {[...place.matchingSchedules]
                        .sort((a, b) => compareMinyanTimes(a.occurrence, b.occurrence))
                        .map(({ schedule, occurrence }) => (
                          place.kind === "Shul" ? (
                            <ShulScheduleRow key={schedule.id} schedule={schedule} occurrence={occurrence} />
                          ) : (
                            <li key={schedule.id}>
                              {formatMinyanSchedule(schedule)}
                              {usesSolarTime(schedule) && <MinyanTimeDetail occurrence={occurrence} includeDate />}
                            </li>
                          )
                        ))}
                    </ul>
                  </ScheduleContent>
                ) : (
                  place.kind === "Shul" && (
                    <small>Contact the shul to confirm service times.</small>
                  )
                )}
                <div className="directory-place-actions">
                  <ListingEditActions
                    id={place.listingId}
                    type={place.kind}
                    compact
                  />
                  {!isCompact && (
                    <button
                      onClick={() => onOpen(place)}
                    >
                      View details
                    </button>
                  )}
                  <button onClick={() => directions(place)}>Directions</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
      {findMode && (
        <p className="directory-map-note directory-filter-note">
          Holiday and seasonal schedules may vary; confirm dates with the shul.
          Time filters show fixed times only.
        </p>
      )}
      {places.some((place) => !place.coordinates) && (
        <p className="directory-map-note">
          Address-based pins are approximate; confirm the entrance before
          visiting.{" "}
          {!loading && places.some((place) => !points[place.id]) && (
            <button onClick={() => setRetry((value) => value + 1)}>
              Retry missing locations
            </button>
          )}{" "}
          Powered by{" "}
          <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">
            Geoapify
          </a>{" "}
          ·{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            OpenStreetMap
          </a>
          .
        </p>
      )}
      {origin && (
        <p className="directory-map-note">
          Distances are straight-line estimates, not walking or driving routes.
          Your current location is used in this browser and is not saved.
        </p>
      )}
    </section>
  )
}
