import { readLimitedBody, siteOrigin } from "../_shared/http.ts"

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const inviteUnavailable =
  "Gabai invitations are temporarily unavailable. Please try again."

Deno.serve(async (request: Request) => {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    Vary: "Origin",
  })
  const reply = (status: number, error?: string) =>
    Response.json(error ? { error } : { ok: true }, { headers, status })

  let origin: string
  try {
    origin = siteOrigin(Deno.env.get("PUBLIC_SITE_URL") || "")
  } catch {
    return reply(503, inviteUnavailable)
  }
  const requestOrigin = request.headers.get("Origin")
  const testOrigin = Deno.env.get("GABAI_TEST_ORIGIN")
  if (requestOrigin && requestOrigin !== origin && requestOrigin !== testOrigin)
    return reply(403, "Access denied.")
  headers.set("Access-Control-Allow-Origin", requestOrigin || origin)
  headers.set(
    "Access-Control-Allow-Headers",
    "authorization, apikey, content-type, x-client-info",
  )
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS")
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers })
  if (request.method !== "POST") return reply(405, "Method not allowed.")

  const authorization = request.headers.get("Authorization")
  if (!authorization || !/^Bearer \S+$/i.test(authorization))
    return reply(401, "Administrator access required.")

  const url = Deno.env.get("SUPABASE_URL")
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY")
  const serverKey =
    Deno.env.get("SUPABASE_SECRET_KEY") ||
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  if (!url || !publicKey || !serverKey) return reply(503, inviteUnavailable)

  let input: {
    listingId?: unknown
    revision?: unknown
    email?: unknown
    name?: unknown
  } | null
  try {
    input = JSON.parse(await readLimitedBody(request, 4096))
  } catch {
    return reply(400, "Invalid Gabai invitation.")
  }
  const name = typeof input?.name === "string" ? input.name.trim() : ""
  const email =
    typeof input?.email === "string" ? input.email.trim().toLowerCase() : ""
  if (!name || name.length > 200)
    return reply(400, "Enter a Gabai name of up to 200 characters.")
  if (
    typeof input?.listingId !== "string" ||
    !uuid.test(input.listingId) ||
    typeof input.revision !== "number" ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    input.revision > 2147483647
  )
    return reply(400, "Invalid Gabai invitation.")

  try {
    const check = await fetch(
      new URL("/rest/v1/rpc/admin_check_shul_gabai_invite", url),
      {
        method: "POST",
        headers: {
          apikey: publicKey,
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_listing_id: input.listingId,
          p_expected_revision: input.revision,
          p_email: email,
        }),
        signal: AbortSignal.timeout(10000),
      },
    )
    if (!check.ok) {
      const denied = await check.json()
      if (check.status === 401 || denied.code === "42501")
        return reply(403, "Administrator access required.")
      if (denied.code === "22023") return reply(400, denied.message)
      if (["PT404", "PT409", "PT429"].includes(denied.code))
        return reply(Number(denied.code.slice(2)), denied.message)
      return reply(503, inviteUnavailable)
    }

    const inviteUrl = new URL("/auth/v1/invite", url)
    inviteUrl.searchParams.set(
      "redirect_to",
      new URL("/auth/reset-password", origin).href,
    )
    const response = await fetch(inviteUrl, {
      method: "POST",
      headers: {
        apikey: serverKey,
        Authorization: `Bearer ${serverKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, data: { name } }),
      signal: AbortSignal.timeout(25000),
    })
    if (response.ok) return reply(200)
    if (response.status === 429)
      return reply(
        429,
        "Please wait a minute before requesting another email, then try again.",
      )
    const error = await response.json()
    if (
      ["email_exists", "user_already_exists"].includes(
        error.error_code || error.code,
      )
    )
      return reply(
        409,
        "An account already uses this email. Ask its owner to finish setting it up or sign in.",
      )
  } catch {
    // Provider and Auth diagnostics stay out of the HTTP response.
  }
  return reply(503, inviteUnavailable)
})
