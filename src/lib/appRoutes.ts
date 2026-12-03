import type { Navigate } from "../Community"

export function appRoutePath(
  page: Parameters<Navigate>[0],
  id?: string,
): string {
  const encoded = encodeURIComponent(id || "new")
  switch (page) {
    case "mikvah-form":
      return `/listings/mikvah/${encoded}/edit`
    case "shul-form":
      return `/listings/shul/${encoded}/edit`
    case "manage-shul":
      return id ? `/contributor/shuls/${encoded}` : "/"
    case "mikvah-detail":
      return id ? `/mikvahs/${encoded}` : "/mikvahs"
    case "shul":
      return id ? `/shuls/${encoded}` : "/shuls"
    case "admin-review":
      return id ? `/admin/review/${encoded}` : "/admin"
    case "admin-content":
      return "/admin/content"
    case "admin":
      return id === "all" ? "/admin?tab=all" : "/admin"
    case "mikvah-directory":
      return "/mikvahs"
    case "shuls":
      return "/shuls"
    case "shabbos":
      return "/shabbos"
    case "find":
      return "/find"
    case "add-listing":
      return "/add-listing"
    case "account":
      return "/account"
    case "verify":
      return "/verify"
    case "forgot":
      return "/forgot"
    case "login":
      return "/login"
    case "signup":
      return "/signup"
    case "reset-password":
      return "/auth/reset-password"
    default:
      return "/"
  }
}
