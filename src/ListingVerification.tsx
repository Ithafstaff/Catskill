export default function ListingVerification({
  withLabel = false,
}: {
  withLabel?: boolean
}) {
  const label = "Verified listing"
  const icon = (
    <svg
      className="listing-verification__icon"
      viewBox="0 0 20 20"
      role={withLabel ? undefined : "img"}
      aria-label={withLabel ? undefined : label}
      aria-hidden={withLabel || undefined}
    >
      {!withLabel && <title>{label}</title>}
      <circle cx="10" cy="10" r="10" />
      <path d="m5.9 10.1 2.7 2.7 5.5-5.5" />
    </svg>
  )

  return withLabel ? (
    <span className="listing-verification">
      {icon}
      {label}
    </span>
  ) : icon
}
