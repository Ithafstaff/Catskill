import { createContext, useContext } from "react"
import type { Navigate } from "./Community"

type AdminEditing = {
  isAdmin: boolean
  navigate: Navigate
}
export const AdminEditingContext = createContext<AdminEditing>({
  isAdmin: false,
  navigate: () => {},
})

export default function ListingEditActions({
  id,
  type,
  compact = false,
}: {
  id: string
  type: "Shul" | "Mikvah"
  compact?: boolean
}) {
  const { isAdmin, navigate } = useContext(AdminEditingContext)
  if (!isAdmin) return null
  return (
    <div
      className="admin-edit-actions"
      aria-label={`Administrator actions for ${type}`}
    >
      <button
        type="button"
        className="inline-link"
        onClick={() =>
          navigate(type === "Shul" ? "shul-form" : "mikvah-form", id)
        }
      >
        {compact ? "Edit" : `Edit ${type}`}
      </button>
      {type === "Shul" && !compact && (
        <button
          type="button"
          className="inline-link"
          onClick={() => navigate("manage-shul", id)}
        >
          Manage Schedules
        </button>
      )}
    </div>
  )
}
