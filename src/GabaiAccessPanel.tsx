import { useEffect, useRef, useState, type FormEvent } from "react"
import { CommunityButton } from "./Community"
import { backendError } from "./lib/backend"
import {
  loadGabaiAccess,
  sendGabaiInvitation,
  sendGabaiPasswordReset,
  updateGabaiAccess,
  type GabaiAccess,
} from "./lib/gabaiAccess"

type Action = "assign" | "rename" | "remove"

export default function GabaiAccessPanel({
  listingId,
  onRefresh,
}: {
  listingId: string
  onRefresh: () => Promise<void>
}) {
  const [access, setAccess] = useState<GabaiAccess | null>(null)
  const [reload, setReload] = useState(0)
  const [action, setAction] = useState<Action | null>(null)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const formRef = useRef<HTMLFormElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const openedAction = useRef(false)
  const account = access?.account

  useEffect(() => {
    if (action && !openedAction.current) {
      openedAction.current = true
      formRef.current?.querySelector<HTMLElement>("input, button")?.focus()
    } else if (!action && !busy && openedAction.current) {
      openedAction.current = false
      actionsRef.current?.querySelector<HTMLElement>("button")?.focus()
    }
  }, [action, busy])

  useEffect(() => {
    let active = true
    loadGabaiAccess(listingId)
      .then((result) => {
        if (active) setAccess(result)
      })
      .catch((err) => {
        if (active) setError(backendError(err))
      })
    return () => {
      active = false
    }
  }, [listingId, reload])

  function edit(next: Action | null) {
    setAction(next)
    setName(next === "rename" ? account?.name || "" : "")
    setEmail("")
    setError("")
    setNotice("")
  }

  function reloadAccount() {
    edit(null)
    setAccess(null)
    setReload((value) => value + 1)
  }

  async function run(label: string, operation: () => Promise<void>) {
    if (busy) return
    setBusy(label)
    setError("")
    setNotice("")
    try {
      await operation()
    } catch (err) {
      setError(backendError(err))
    } finally {
      setBusy("")
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!access || !action) return
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (action === "assign" && submitter?.getAttribute("value") === "invite") {
      void run("Sending invitation…", async () => {
        await sendGabaiInvitation(listingId, access.revision, name, email)
        setNotice(
          `Invitation sent to ${email.trim()}. Once they choose a password, return here and select Assign Gabai.`,
        )
      })
      return
    }
    void run("Saving Gabai access…", async () => {
      const next = await updateGabaiAccess(
        listingId,
        access.revision,
        action === "remove"
          ? { action }
          : action === "rename"
            ? { action, name }
            : { action, name, email },
      )
      setAccess(next)
      edit(null)
      setNotice(
        action === "remove"
          ? "Gabai access removed."
          : action === "rename"
            ? "Gabai account name saved."
            : `Gabai access assigned to ${next.account?.email}.`,
      )
      await onRefresh().catch(() => {
        setNotice(
          "Gabai changes saved. Use Refresh data to update the directory workspace.",
        )
      })
    })
  }

  return (
    <section
      className="admin-panel gabai-panel"
      id="gabai-login"
      aria-labelledby="gabai-heading"
    >
      <h2 id="gabai-heading">Gabai login & access</h2>
      {!access && !error && <p role="status">Loading Gabai account…</p>}
      {access && (
        <>
          {account ? (
            <dl className="admin-fields gabai-account">
              <div>
                <dt>Account name</dt>
                <dd>{account.name || "No name on file"}</dd>
              </div>
              <div>
                <dt>Login email</dt>
                <dd>{account.email || "No email on file"}</dd>
              </div>
              <div>
                <dt>Email status</dt>
                <dd>
                  {account.verified ? "Verified" : "Pending verification"}
                </dd>
              </div>
            </dl>
          ) : (
            <p>No Gabai login is assigned to this Shul.</p>
          )}
          {account?.isAdmin && (
            <p>
              This account also has administrator access. Changes here apply to
              its Gabai assignment.
            </p>
          )}
          {access.archived && (
            <p>Restore this Shul before assigning a Gabai.</p>
          )}
          {!action && (
            <div className="admin-action-bar" ref={actionsRef}>
              {!access.archived && (
                <CommunityButton
                  disabled={Boolean(busy)}
                  onClick={() => edit("assign")}
                >
                  {account ? "Replace Gabai" : "Assign Gabai"}
                </CommunityButton>
              )}
              {account && (
                <>
                  {!account.isAdmin && (
                    <CommunityButton
                      variant="secondary"
                      disabled={Boolean(busy)}
                      onClick={() => edit("rename")}
                    >
                      Edit name
                    </CommunityButton>
                  )}
                  {account.verified && account.email && !account.isAdmin && (
                    <CommunityButton
                      variant="secondary"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void run("Sending password reset…", async () => {
                          await sendGabaiPasswordReset(listingId, access)
                          setNotice(
                            `Password reset email sent to ${account.email}.`,
                          )
                        })
                      }
                    >
                      Send password reset
                    </CommunityButton>
                  )}
                  <CommunityButton
                    variant="secondary"
                    disabled={Boolean(busy)}
                    onClick={() => edit("remove")}
                  >
                    Remove access
                  </CommunityButton>
                </>
              )}
            </div>
          )}
          {action && (
            <form className="gabai-form" ref={formRef} onSubmit={submit}>
              <fieldset disabled={Boolean(busy)}>
                <legend>
                  {action === "remove"
                    ? "Confirm removal"
                    : action === "rename"
                      ? "Edit account name"
                      : "New Gabai"}
                </legend>
                {action === "remove" ? (
                  <p>
                    {account?.email || account?.name || "The current account"}{" "}
                    will immediately lose contributor access to this Shul.
                  </p>
                ) : (
                  <div className="gabai-form-fields">
                    <label>
                      {action === "rename"
                        ? "Account name"
                        : "New Gabai’s name"}
                      <input
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        maxLength={200}
                        required
                      />
                    </label>
                    {action === "assign" && (
                      <label>
                        New Gabai’s login email
                        <input
                          type="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          maxLength={254}
                          required
                        />
                      </label>
                    )}
                  </div>
                )}
                {action === "assign" && (
                  <p>
                    Send an account invitation if the new Gabai needs a login.
                    Once they set up their account, select Assign Gabai.
                    {account &&
                      " Assigning the new Gabai immediately removes the current Gabai’s contributor access to this Shul."}
                  </p>
                )}
                {action !== "remove" && (
                  <p>The account name appears anywhere this login is used.</p>
                )}
                <div className="admin-action-bar">
                  <CommunityButton
                    type="submit"
                    variant={action === "remove" ? "danger" : "primary"}
                  >
                    {action === "remove"
                      ? "Confirm removal"
                      : action === "rename"
                        ? "Save name"
                        : "Assign Gabai"}
                  </CommunityButton>
                  {action === "assign" && (
                    <button
                      className="button button--secondary"
                      type="submit"
                      value="invite"
                    >
                      Send account invitation
                    </button>
                  )}
                  <CommunityButton
                    variant="secondary"
                    onClick={() => edit(null)}
                  >
                    Cancel
                  </CommunityButton>
                </div>
              </fieldset>
            </form>
          )}
        </>
      )}
      {(notice || busy) && (
        <p className="save-note" role="status">
          {busy || notice}
        </p>
      )}
      {error && (
        <>
          <p className="form-alert" role="alert">
            {error}
          </p>
          <button className="inline-link" type="button" onClick={reloadAccount}>
            Reload account
          </button>
        </>
      )}
      <details className="gabai-help">
        <summary>How to hand over Gabai access</summary>
        <ol>
          <li>Check the account name and login email above.</li>
          <li>
            Open Replace Gabai or Assign Gabai, then enter the incoming Gabai’s
            name and email.
          </li>
          <li>
            If they need a login, send an invitation and wait for them to choose
            a password.
          </li>
          <li>
            Select Assign Gabai. Ask the incoming Gabai to sign in and open My
            Listings. If they need a new password, select Send password reset.
          </li>
        </ol>
        <p>If the position is vacant, select Remove access and confirm.</p>
      </details>
    </section>
  )
}
