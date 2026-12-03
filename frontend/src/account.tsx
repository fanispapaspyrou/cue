import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { Heading, Page } from './parts'
import { authEnabled, deleteAccount, signOut, useEmail, useSession } from './session'
import { useText } from './text'

const focus = (el: HTMLElement | null) => el?.focus()

/** Who you are here, and the two ways out. */
export function AccountPage() {
  const t = useText()
  const navigate = useNavigate()
  const [current] = useEmail()
  const session = useSession()
  // Kept, so the page does not change or bounce to /login while signing out to home.
  const [frozen, setFrozen] = useState(current)
  const [sure, setSure] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(false)

  if (authEnabled && !session.ready) {
    return (
      <main tabIndex={-1} className="min-h-dvh outline-none">
        <title>cue</title>
        <p className="sr-only">{t.loading}</p>
      </main>
    )
  }
  const activeEmail = frozen || current
  if (!activeEmail) return <Navigate to="/login" replace state={{ from: '/account' }} />

  const goHome = () => void navigate('/', { replace: true, viewTransition: true })

  const handleSignOut = async () => {
    setFrozen(activeEmail)
    await signOut()
    goHome()
  }

  const handleDelete = async () => {
    if (deleting) return
    setFrozen(activeEmail)
    setDeleting(true)
    setDeleteError(false)
    const { ok } = await deleteAccount(activeEmail, session.token)
    if (!ok) {
      setDeleting(false)
      setDeleteError(true)
      return
    }
    goHome()
  }

  return (
    <Page title={t.account}>
      <Heading>{t.account}</Heading>
      <div className="max-w-xl">
        <p className="text-xl font-semibold break-words">{activeEmail}</p>
        <button
          type="button"
          className="button mt-6"
          onClick={() => void handleSignOut()}
        >
          {t.signOut}
        </button>
        {sure ? (
          <div className="appear mt-12">
            <p id="delete-what">{authEnabled ? t.deleteWhatHosted : t.deleteWhat}</p>
            {deleteError && (
              <p role="alert" className="mt-3 font-semibold">
                {t.deleteFailed}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
              <button
                type="button"
                className="button"
                disabled={deleting}
                aria-describedby="delete-what"
                onClick={() => void handleDelete()}
              >
                {t.deleteSure}
              </button>
              {/* Focus lands on the safe choice. */}
              <button
                type="button"
                ref={focus}
                className="link"
                onClick={() => {
                  setSure(false)
                  setDeleteError(false)
                  setCancelled(true)
                }}
              >
                {t.cancel}
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-12">
            <button type="button" ref={cancelled ? focus : null} className="link text-soft" onClick={() => setSure(true)}>
              {t.deleteAccount}
            </button>
          </p>
        )}
      </div>
    </Page>
  )
}
