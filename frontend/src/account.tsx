import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { Page, Row } from './parts'
import { deleteAccount, useEmail } from './session'
import { useText } from './text'

const focus = (el: HTMLElement | null) => el?.focus()

/** Who you are here, and the two ways out. */
export function AccountPage() {
  const t = useText()
  const navigate = useNavigate()
  const [current, setEmail] = useEmail()
  // Kept, so the page does not change under you while it fades to home.
  const [email] = useState(current)
  const [sure, setSure] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  if (!email) return <Navigate to="/login" replace state={{ from: '/account' }} />

  const goHome = () => void navigate('/', { replace: true, viewTransition: true })
  return (
    <Page title={t.account}>
      <Row left={<h1 className="display font-light">{t.account}</h1>}>
        <p className="text-xl font-semibold break-words">{email}</p>
        <button
          type="button"
          className="button mt-6"
          onClick={() => {
            setEmail(() => '')
            goHome()
          }}
        >
          {t.signOut}
        </button>
        {sure ? (
          <div className="appear mt-12">
            <p id="delete-what">{t.deleteWhat}</p>
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
              <button
                type="button"
                className="button"
                aria-describedby="delete-what"
                onClick={() => {
                  deleteAccount(email)
                  goHome()
                }}
              >
                {t.deleteSure}
              </button>
              {/* Focus lands on the safe choice. */}
              <button type="button" ref={focus}
                className="link"
                onClick={() => {
                  setSure(false)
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
      </Row>
    </Page>
  )
}
