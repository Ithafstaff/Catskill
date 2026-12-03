import { createContext, useContext } from "react"
import { defaultSiteContent } from "./lib/siteContent"
export {
  defaultSiteContent,
  resolveSiteContent,
  type SiteContent,
  type SiteContentKey,
} from "./lib/siteContent"

export const SiteContentContext = createContext(defaultSiteContent)
export const useSiteContent = () => useContext(SiteContentContext)
