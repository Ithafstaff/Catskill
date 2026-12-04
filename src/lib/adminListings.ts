import type { Listing, User } from "../Community"
import { catskillsMikvahListings } from "../MikvahListings.ts"
import { withSourcedShulListings } from "../ShulListings.ts"

function sameRecord(a: Listing, b: Listing): boolean {
  return (
    a.id === b.id ||
    Boolean(
      a.data.sourceKey &&
        a.data.externalId &&
        a.data.sourceKey === b.data.sourceKey &&
        a.data.externalId === b.data.externalId,
    )
  )
}

/** Private latest versions win over both public snapshots and sourced fallbacks. */
export function adminDirectoryListings(
  privateListings: Listing[],
  publicListings: Listing[],
): Listing[] {
  const publicAndSourced = withSourcedShulListings([
    ...publicListings,
    ...catskillsMikvahListings.filter(
      (item) => !publicListings.some((live) => sameRecord(item, live)),
    ),
  ])
  return [
    ...privateListings,
    ...publicAndSourced.filter(
      (item) => !privateListings.some((latest) => sameRecord(item, latest)),
    ),
  ]
}

export function findEditableListing(
  user: User | null,
  privateListings: Listing[],
  directory: Listing[],
  id?: string,
): Listing | undefined {
  if (!user || !id) return undefined
  if (user.role !== "admin")
    return privateListings.find(
      (item) => item.id === id && item.ownerId === user.id,
    )
  const alias = (item: Listing) =>
    item.id === id ||
    (id.startsWith("real:")
      ? item.data.sourceKey === "catskills-shuls" &&
        item.data.externalId === id.slice(5)
      : item.data.sourceKey === "mikvah.org" && item.data.externalId === id)
  return privateListings.find(alias) || directory.find(alias)
}
