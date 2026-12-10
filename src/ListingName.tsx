import ListingVerification from "./ListingVerification"

export default function ListingName({
  name,
  verified,
}: {
  name: string
  verified: boolean
}) {
  if (!verified) return name

  return (
    <span className="listing-name-with-verification">
      <span>{name}</span>
      <ListingVerification />
    </span>
  )
}
