import { useEffect, useState } from "react"
import { CommunityButton } from "./Community"
import { backendError } from "./lib/backend"
import {
  defaultSiteContent,
  type SiteContent,
  type SiteContentKey,
} from "./SiteContent"

const groups: {
  title: string
  fields: [SiteContentKey, string][]
}[] = [
  {
    title: "Announcement banner",
    fields: [
      ["announcementBanner", "Site-wide announcement (leave blank to hide)"],
    ],
  },
  {
    title: "Homepage & About copy",
    fields: [
      ["homeHeroEyebrow", "Hero eyebrow"],
      ["homeHeroTitle", "Hero heading"],
      ["homeHeroSubtitle", "Hero description"],
      ["aboutTitle", "About heading"],
      ["aboutBody", "About text"],
    ],
  },
  {
    title: "Mikvah & Shabbos notices",
    fields: [
      ["mikvahHeroTitle", "Mikvah heading"],
      ["mikvahHeroSubtitle", "Mikvah description"],
      ["mikvahDisclaimer", "Mikvah visiting notice"],
      ["shulDisclaimer", "Shul schedule notice"],
      ["shabbosNotice", "Shabbos regional times notice"],
    ],
  },
  {
    title: "Footer & contact info",
    fields: [
      ["footerDedication", "Dedication"],
      ["contactEmail", "Contact email"],
    ],
  },
]

export default function WebsiteContentEditor({
  content,
  loading,
  onSave,
}: {
  content: SiteContent
  loading: boolean
  onSave: (content: SiteContent) => Promise<void>
}) {
  const [draft, setDraft] = useState(content)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  useEffect(() => {
    if (!dirty) setDraft(content)
  }, [content, dirty])
  return (
    <form
      className="website-content-editor"
      aria-busy={saving || loading}
      onSubmit={async (event) => {
        event.preventDefault()
        if (saving || loading) return
        setSaving(true)
        setError("")
        setNotice("")
        try {
          await onSave(draft)
          setDirty(false)
          setNotice("Website content saved. Your updates are now live.")
        } catch (error) {
          setError(backendError(error))
        } finally {
          setSaving(false)
        }
      }}
    >
      <p>
        Update public website text. Line breaks are preserved; content is
        displayed as plain text.
      </p>
      {loading && <p role="status">Loading website content…</p>}
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="save-note" role="status">
          {notice}
        </p>
      )}
      <fieldset disabled={saving || loading}>
        <div className="website-content-grid">
          {groups.map((group) => (
            <section key={group.title} className="website-content-group">
              <h2>{group.title}</h2>
              {group.fields.map(([key, label]) => (
                <label key={key}>
                  {label}
                  {key === "contactEmail" ? (
                    <input
                      type="email"
                      required
                      maxLength={5000}
                      value={draft[key]}
                      onChange={(event) => {
                        setDraft({ ...draft, [key]: event.target.value })
                        setDirty(true)
                        setNotice("")
                      }}
                    />
                  ) : (
                    <textarea
                      rows={
                        key.endsWith("Title") || key === "homeHeroEyebrow"
                          ? 2
                          : 4
                      }
                      maxLength={5000}
                      value={draft[key]}
                      onChange={(event) => {
                        setDraft({ ...draft, [key]: event.target.value })
                        setDirty(true)
                        setNotice("")
                      }}
                    />
                  )}
                </label>
              ))}
            </section>
          ))}
        </div>
        <div className="admin-action-bar">
          <CommunityButton type="submit">
            {saving ? "Saving…" : "Save Website Content"}
          </CommunityButton>
          <CommunityButton
            variant="secondary"
            onClick={() => {
              setDraft({ ...defaultSiteContent })
              setDirty(true)
              setNotice(
                "Defaults loaded into the editor. Save Website Content to publish them.",
              )
            }}
          >
            Reset to Defaults
          </CommunityButton>
        </div>
      </fieldset>
    </form>
  )
}
