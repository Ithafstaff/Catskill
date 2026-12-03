/** Private API responses must not enter the browser HTTP cache, including profile reads. */
export function createSupabaseFetch(
  projectUrl: string,
  send: typeof fetch = fetch,
): typeof fetch {
  const publicUrls = new Set(
    ["directory_listings", "get_site_content"].map(
      (name) => new URL(`/rest/v1/rpc/${name}`, projectUrl).href,
    ),
  )
  return (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    return send(
      input,
      publicUrls.has(url) ? init : { ...init, cache: "no-store" },
    )
  }
}
