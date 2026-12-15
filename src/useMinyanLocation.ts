import { useEffect, useState } from "react"
import { parseCoordinates } from "./lib/coordinates"
import { geocodePublicAddress } from "./lib/geoapify"
import { usesSolarTime, type Coordinates } from "./minyanTimes"
import type { MinyanSchedule } from "./MinyanSchedule"

export function useMinyanLocation(
  address: string,
  mapLocation: string,
  enabled: boolean,
) {
  const [result, setResult] = useState<{
    address: string
    coordinates: Coordinates | null
  }>()
  const direct = parseCoordinates(mapLocation) ?? parseCoordinates(address)
  const shouldLookUp = enabled && !direct && Boolean(address.trim())

  useEffect(() => {
    if (!shouldLookUp) return
    let active = true
    const finish = (coordinates: Coordinates | null) => {
      if (active) setResult({ address, coordinates })
    }
    void geocodePublicAddress(address).then(
      (point) => finish(point?.coordinates ?? null),
      () => finish(null),
    )
    return () => {
      active = false
    }
  }, [address, shouldLookUp])

  return {
    coordinates:
      direct ?? (result?.address === address ? result.coordinates : null),
    loading: shouldLookUp && result?.address !== address,
  }
}

export function useMinyanClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function useMinyanAddressPoints(
  places: readonly {
    address: string
    coordinates: Coordinates | null
    schedules: readonly MinyanSchedule[]
  }[],
) {
  const [points, setPoints] = useState(() => new Map<string, Coordinates>())
  const addresses = JSON.stringify(
    [
      ...new Set(
        places
          .filter(
            (place) =>
              !place.coordinates &&
              place.schedules.some(usesSolarTime),
          )
          .map((place) => place.address),
      ),
    ].sort(),
  )

  useEffect(() => {
    let active = true
    const queue = JSON.parse(addresses) as string[]
    const worker = async () => {
      while (active && queue.length) {
        const address = queue.shift()!
        try {
          const point = await geocodePublicAddress(address)
          if (active && point)
            setPoints((previous) =>
              new Map(previous).set(address, point.coordinates),
            )
        } catch {
          // Solar rules remain visible when a location cannot be resolved.
        }
      }
    }
    void Promise.all([worker(), worker()])
    return () => {
      active = false
    }
  }, [addresses])

  return points
}
