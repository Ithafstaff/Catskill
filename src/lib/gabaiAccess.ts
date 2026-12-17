import { FunctionsHttpError } from "@supabase/supabase-js"
import { backendError, requestPasswordResetEmail, rpc } from "./backend"
import { supabase } from "./supabase"

export type GabaiAccess = {
  revision: number
  archived: boolean
  account: {
    id: string
    name: string
    email: string | null
    verified: boolean
    isAdmin: boolean
  } | null
}
type GabaiUpdate =
  | {
      action: "assign"
      name: string
      email: string
    }
  | {
      action: "rename"
      name: string
    }
  | { action: "remove" }

export function loadGabaiAccess(listingId: string) {
  return rpc<GabaiAccess>("admin_get_shul_gabai", { p_listing_id: listingId })
}

export function updateGabaiAccess(
  listingId: string,
  revision: number,
  change: GabaiUpdate,
) {
  return rpc<GabaiAccess>("admin_update_shul_gabai", {
    p_listing_id: listingId,
    p_expected_revision: revision,
    p_action: change.action,
    ...("name" in change && { p_name: change.name }),
    ...("email" in change && { p_email: change.email }),
  })
}

export async function sendGabaiInvitation(
  listingId: string,
  revision: number,
  name: string,
  email: string,
) {
  const unavailable =
    "Gabai invitations are temporarily unavailable. Please try again."
  const { error } = await supabase.functions.invoke("invite-shul-gabai", {
    body: { listingId, revision, name, email },
  })
  if (!error) return
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response
    const body = await response.json().catch(() => null)
    if (typeof body?.error === "string")
      throw new Error(
        backendError({ message: body.error, status: response.status }),
      )
  }
  throw new Error(unavailable)
}

export async function sendGabaiPasswordReset(
  listingId: string,
  previous: GabaiAccess,
) {
  const { account, revision } = await loadGabaiAccess(listingId)
  if (
    !account?.email ||
    !account.verified ||
    account.isAdmin ||
    revision !== previous.revision ||
    account.id !== previous.account?.id ||
    account.email !== previous.account.email
  )
    throw new Error("Gabai access changed. Reload the account and try again.")
  await requestPasswordResetEmail(account.email)
}
