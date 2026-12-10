import type { Listing } from "../Community"

// Public-source fallbacks can be Published without an approved directory version.
export function isVerifiedListing({
  status,
  visibility,
}: Pick<Listing, "status" | "visibility">): boolean {
  return status === "Published" && visibility === "published"
}
