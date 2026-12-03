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
import { geocodePublicAddress, type GeocodedPoint } from "./lib/geoapify"
import { distanceMiles, type MapPlace } from "./lib/mapPlaces"
import { formatMinyanSchedule, type MinyanSchedule } from "./MinyanSchedule"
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

export default function DirectoryExplorer({
  places,
  onOpen,
  initialQuery = "",
  prayer = "",
  compact = false,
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
  findMode?: boolean
  prayerControls?: ReactNode
  shulsMode?: boolean
  townOptions?: string[]
}) {
  const [points, setPoints] = useState<Record<string, GeocodedPoint | null>>({})
  const [query, setQuery] = useState(initialQuery)
  const [area, setArea] = useState("")
  const [origin, setOrigin] = useState<[number, number] | null>(initialOrigin)
  const [radius, setRadius] = useState(initialOrigin ? "50" : "all")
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
  const matchesSchedule = (schedule: MinyanSchedule) => {
    if (
      prayer &&
      !(prayer === "Shabbos"
        ? schedule.scheduleType === "shabbos"
        : prayer === "Daf Yomi"
          ? /daf yomi/i.test(schedule.customPrayerName)
          : schedule.prayerType === prayer)
    )
      return false
    if (findMode && dateFilter !== "any") {
      const weekday = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
      }).format(new Date())
      const day =
        (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday) +
          (dateFilter === "tomorrow" ? 1 : 0)) %
        7
      if (
        schedule.scheduleType === "weekly" &&
        !schedule.daysOfWeek?.includes(day)
      )
        return false
      if (
        schedule.scheduleType === "shabbos" &&
        !(
          (day === 5 && schedule.shabbosPeriod === "Friday evening") ||
          (day === 6 && schedule.shabbosPeriod !== "Friday evening")
        )
      )
        return false
    }
    if (findMode && timeFilter !== "any") {
      if (
        schedule.timeType !== "fixed" ||
        !/^\d{2}:\d{2}$/.test(schedule.startTime)
      )
        return false
      const hour = Number(schedule.startTime.slice(0, 2))
      if (
        (timeFilter === "morning" && hour >= 12) ||
        (timeFilter === "afternoon" && (hour < 12 || hour >= 17)) ||
        (timeFilter === "evening" && hour < 17)
      )
        return false
    }
    return true
  }
  const normalizedQuery = (shulsMode ? query.trim() : query).toLowerCase()
  const filtered = useMemo(
    () =>
      places
        .filter((place) => {
          if (
            normalizedQuery &&
            !`${place.name} ${place.address}`
              .toLowerCase()
              .includes(normalizedQuery)
          )
            return false
          if (!place.schedules.length) return !prayer && timeFilter === "any"
          return place.schedules.some(matchesSchedule)
        })
        .map((place) => {
          const point = points[place.id]
          return {
            ...place,
            point: point?.coordinates,
            approximate: point?.approximate,
            distance:
              origin && point ? distanceMiles(origin, point.coordinates) : null,
          }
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
      prayer,
      origin,
      radius,
      dateFilter,
      timeFilter,
      findMode,
    ],
  )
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
    setArea("")
    setOrigin(null)
    setRadius("all")
    setSelected("")
    setReset((value) => value + 1)
    setNotice("")
  }
  const browseTowns = useMemo(() => {
    if (!shulsMode) return townOptions
    const towns = new Map<string, string>()
    for (const { town } of places) {
      if (town) towns.set(town.toLowerCase(), town)
    }
    return [...towns.values()].sort((a, b) => a.localeCompare(b))
  }, [places, shulsMode, townOptions])
  const townFilters = browseTowns.length > 0 && (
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
      className={`button ${shulsMode ? "button--ghost directory-use-location" : "button--secondary"}`}
      type="button"
      onClick={locate}
      disabled={locating}
    >
      {shulsMode && (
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
        : shulsMode ? "Use My Location" : "Use my location"}
    </button>
  )
  const locationControls = (
    <>
      <AddressAutocomplete
        label="Search near an address"
        required={false}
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
      {(findMode || shulsMode) && (
        <button
          className="button directory-find-address"
          onClick={findAddress}
          disabled={locating}
        >
          {shulsMode ? "Search address" : "Find nearby"}
        </button>
      )}
      {findMode && prayerControls}
      {findMode && (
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
      )}
      {findMode && (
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
      )}
      {!shulsMode && useLocationButton}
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
              Within {miles} miles
            </option>
          ))}
        </select>
      </label>
    </>
  )
  const ScheduleContent = shulsMode ? ShulScheduleDisclosure : Fragment
  return (
    <section
      className={`directory-explorer${
        compact ? " directory-explorer--compact" : ""
      }${
        shulsMode
          ? ` directory-explorer--shuls directory-explorer--${view}`
          : ""
      }`}
      aria-label="Map and directory listings"
    >
      {!compact && shulsMode && (
        <div className="directory-explorer__search">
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
                placeholder="Enter a shul name, town, or ZIP code"
              />
            </label>
            <button className="button button--primary" type="submit">
              Search Shuls
            </button>
            {useLocationButton}
          </form>
          {townFilters}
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
            {(query || area || origin || radius !== "all") && (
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
      {!compact && !shulsMode && (
        <div className="directory-explorer__search">
          <label className="directory-text-search">
            Filter listings
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, town, or ZIP"
            />
          </label>
          {locationControls}
          {(query || area || origin) && (
            <button
              className="button button--secondary"
              onClick={clearSearch}
            >
              Clear search
            </button>
          )}
        </div>
      )}
      {!compact && !shulsMode && townFilters}
      {!shulsMode && notice && <p role="status">{notice}</p>}
      {findMode && (
        <p className="directory-map-note directory-filter-note">
          Holiday and seasonal schedules may vary; confirm dates with the shul.
          Time filters show fixed times only.
        </p>
      )}
      <div
        className="directory-explorer__summary"
        aria-live={shulsMode ? undefined : "polite"}
      >
        <div>
          {shulsMode && (
            <h2 ref={resultsHeadingRef} tabIndex={-1}>Directory Results</h2>
          )}
          <span aria-live={shulsMode ? "polite" : undefined}>
            {filtered.length} {filtered.length === 1 ? "location" : "locations"} ·{" "}
            {located.length} on map{loading ? " · Locating addresses…" : ""}
          </span>
        </div>
        <button
          onClick={() => {
            if (shulsMode) setView("map")
            setReset((value) => value + 1)
          }}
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
          No matching shuls. Try another name, town, or ZIP code, or clear your search.
        </p>
      )}
      <div className="directory-explorer__layout">
        <div className="directory-explorer__map">
          <Suspense fallback={<p role="status">Loading map…</p>}>
            <MapCanvas
              places={located}
              selected={selected}
              onSelect={setSelected}
              origin={origin}
              reset={reset}
            />
          </Suspense>
          {selectedPlace && (
            <div className="directory-map-selection">
              <strong>{selectedPlace.name}</strong>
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
                {!compact && (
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
          aria-label="Map results"
        >
          {filtered.length === 0 && (
            <div className="directory-map-empty">
              <h3>{shulsMode ? "No matching shuls" : "No matching locations"}</h3>
              <p>
                {prayer
                  ? "No schedules match these filters. Try Any day, another time, or All shuls."
                  : shulsMode
                    ? "Try another name, town, or ZIP code, or clear your search."
                    : "Try a wider distance or clear your search."}
              </p>
            </div>
          )}
          {filtered.map((place) => (
            <article
              key={place.id}
              data-place-id={place.id}
              className={`${selected === place.id ? "is-selected " : ""}${
                findMode ? "directory-place--find" : ""
              }`}
            >
              {findMode && (
                <div className="directory-place__schedule">
                  <span>Schedule</span>
                  <strong>
                    {place.schedules
                      .filter(matchesSchedule)
                      .slice(0, 1)
                      .map((schedule) => formatMinyanSchedule(schedule))[0] ||
                      "Confirm with shul"}
                  </strong>
                </div>
              )}
              {!findMode &&
                !compact &&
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
                  {place.name}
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
                    {place.schedules.some((schedule) =>
                      schedule.notes?.includes("Sample schedule"),
                    ) && (
                      <span className="sample-schedule-badge">
                        Sample schedule — confirm with shul
                      </span>
                    )}
                    <ul>
                      {place.schedules
                        .filter(matchesSchedule)
                        .slice(findMode ? 1 : 0)
                        .map((schedule) => (
                          <li key={schedule.id}>
                            {formatMinyanSchedule(schedule)}
                          </li>
                        ))}
                    </ul>
                  </ScheduleContent>
                ) : (
                  place.kind === "Shul" &&
                  !findMode && (
                    <small>Contact the shul to confirm service times.</small>
                  )
                )}
                <div className="directory-place-actions">
                  <ListingEditActions
                    id={place.listingId}
                    type={place.kind}
                    compact
                  />
                  {!compact && (
                    <button onClick={() => onOpen(place)}>View details</button>
                  )}
                  <button onClick={() => directions(place)}>Directions</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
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
