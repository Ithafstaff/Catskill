import type { Listing } from "../Community"
import { catskillsShuls, withSourcedShulListings } from "../ShulListings.ts"
import { resolveAddressCoordinates } from "./coordinates.ts"
import { isVerifiedListing } from "./listingVerification.ts"

export type MapPlace = {
  id: string
  name: string
  verified: boolean
  coverPhotoPath?: string | null
  photoUrl?: string
  address: string
  town?: string
  kind: "Shul" | "Mikvah"
  coordinates: [number, number] | null
  route: "shul" | "mikvah-detail"
  listingId: string
  schedules: NonNullable<Listing["primarySchedules"]>
  phone?: string
  sourceLabel?: string
  sourceUrl?: string
  appointmentRequired?: string
  season?: string
}
export function listingPlaces(listings: Listing[]): MapPlace[] {
  return listings
    .filter(
      (item) => item.status === "Published" && item.visibility !== "archived",
    )
    .flatMap((item) => {
      const address = [item.address, item.city, item.state, item.zip]
        .filter(Boolean)
        .join(", ")
      const place: MapPlace = {
        id: item.id,
        name: item.name,
        verified: isVerifiedListing(item),
        address,
        town: item.city?.trim() || undefined,
        kind: item.type,
        coordinates: resolveAddressCoordinates(address, item.mapLocation),
        route: item.type === "Shul" ? "shul" : "mikvah-detail",
        listingId: item.id,
        schedules: item.primarySchedules || [],
        coverPhotoPath: item.coverPhotoPath,
        phone: item.data?.contactPhone || item.data?.appointmentPhone,
        sourceLabel: item.data?.sourceLabel,
        sourceUrl: item.data?.sourceUrl,
        appointmentRequired: item.data?.appointmentRequired,
        season: item.data?.season,
      }
      return [
        place,
        // Additional prayer spaces belong to their shul's directory town.
        ...(item.type === "Shul" ? item.locations || [] : []).map(
          (location) => ({
            ...place,
            id: `${item.id}:${location.id}`,
            name: `${item.name} — ${location.name}`,
            address: location.address,
            coordinates: resolveAddressCoordinates(location.address),
            schedules: location.schedules || [],
          }),
        ),
      ]
    })
}
export function shulPlaces(listings: Listing[], includeSourced = true): MapPlace[] {
  return listingPlaces(withSourcedShulListings(listings, includeSourced))
    .filter((place) => place.kind === "Shul")
    .map((place) => ({
      ...place,
      photoUrl: catskillsShuls.find(
        (item) => `real:${item.id}` === place.listingId,
      )?.photo,
    }))
}
export function distanceMiles(
  a: [number, number],
  b: [number, number],
): number {
  const rad = Math.PI / 180
  const dLat = (b[1] - a[1]) * rad,
    dLon = (b[0] - a[0]) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2
  return (
    3958.7613 *
    2 *
    Math.atan2(Math.sqrt(Math.min(1, h)), Math.sqrt(Math.max(0, 1 - h)))
  )
}
