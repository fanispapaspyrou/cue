import '@fontsource-variable/commissioner/flar.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app'

// The logo draws itself once per visit, not on every page.
try {
  if (!sessionStorage.getItem('cue.seen')) {
    sessionStorage.setItem('cue.seen', '1')
    document.documentElement.dataset.fresh = ''
    setTimeout(() => delete document.documentElement.dataset.fresh, 1500)
  }
} catch {
  // Storage is blocked: no drawing.
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
