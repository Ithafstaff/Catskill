export function parseCoordinates(value: string): [number, number] | null {
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/)
  if (!match) return null
  const lat = Number(match[1]), lon = Number(match[2])
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null
}


const knownAddressCoordinates = new Map<string, readonly [number, number]>([
  // Ohave Shalom Synagogue, National Register of Historic Places #00001412.
  ["14 maurice rose st woodridge ny 12789", [-74.5725, 41.71056]],
  ["14 maurice rose st woodridge ny", [-74.5725, 41.71056]],
  // Address matches from the U.S. Census Geocoder.
  ["181 huschke rd hurleyville ny 12747", [-74.705463, 41.748738]],
  ["39 chestnut st liberty ny 12754", [-74.747860, 41.799365]],
  ["85 radcliff rd ferndale ny 12734", [-74.729329, 41.747276]],
  ["25 highland ave woodridge ny 12789", [-74.576481, 41.710165]],
  ["84 laurel park rd fallsburg ny 12733", [-74.621911, 41.728123]],
  // Esri World Geocoding Service point address.
  ["11 jerusalem ct liberty ny 12754", [-74.708409, 41.771476]],
])

export function resolveAddressCoordinates(
  address: string,
  mapLocation = "",
): [number, number] | null {
  const coordinates = parseCoordinates(mapLocation) ?? parseCoordinates(address)
  if (coordinates) return coordinates

  const normalized = address
    .toLowerCase()
    .replace(/[,.]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ (?:united states(?: of america)?|usa)$/, "")
    .replace(/(\bny \d{5})-\d{4}$/, "$1")
    .replace(/\bvillage of liberty liberty\b/, "liberty")
    .replace(/\bvillage of woodridge\b/, "woodridge")
    .replace(/\bstreet\b/, "st")
    .replace(/\broad\b/, "rd")
    .replace(/\bavenue\b/, "ave")
    .replace(/\bcourt\b/, "ct")
  const match = knownAddressCoordinates.get(normalized)
  return match ? [...match] : null
}
