export const defaultSiteContent = {
  announcementBanner: "",
  homeHeroEyebrow: "CATSKILLS ERUV · CATSKILLS, NY",
  homeHeroTitle: "Find a Minyan\nNear You",
  homeHeroSubtitle:
    "Find nearby minyanim, discover local shuls, and view prayer schedules throughout the Catskills.",
  aboutTitle: "One Kehillah.\nMany Minyanim.",
  aboutBody:
    "Catskills Eruv helps neighbors discover nearby prayer opportunities and participating shuls—clearly, reliably, and without distraction.",
  mikvahHeroTitle: "Find a Mikvah\nNear You",
  mikvahHeroSubtitle:
    "Discover local Mikvahs, find contact information, explore visiting hours, and plan your visit with care and privacy.",
  mikvahDisclaimer:
    "Hours and visiting requirements may change. Please confirm details with the Mikvah directly.",
  shulDisclaimer:
    "Please confirm prayer times and any schedule changes with the shul directly.",
  shabbosNotice:
    "Candle lighting is calculated for the site’s central Catskills reference (41.65° N, 74.65° W), 18 minutes before sunset. Times vary by town and local custom. Confirm with your shul before relying on this regional reference. Service schedules are recurring; contact the congregation about holiday or seasonal changes.",
  footerDedication: "לע״נ ישראל דוב בן יצחק ז״ל",
  contactEmail: "eweiss@portairexpress.com",
}
export type SiteContent = typeof defaultSiteContent
export type SiteContentKey = keyof SiteContent

/** Accept known strings only, retaining safe defaults before configuration loads. */
export function resolveSiteContent(value: unknown): SiteContent {
  const result = { ...defaultSiteContent }
  if (!value || typeof value !== "object" || Array.isArray(value)) return result
  for (const key of Object.keys(result) as SiteContentKey[]) {
    const text = (value as Record<string, unknown>)[key]
    if (typeof text === "string" && text.length <= 5000) {
      if (key === "contactEmail" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text))
        continue
      result[key] = text
    }
  }
  return result
}
