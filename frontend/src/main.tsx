import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AccountGate } from './components/AccountGate.tsx'
import { ToastProvider } from './components/Toast.tsx'
import { ConfirmProvider } from './components/ConfirmDialog.tsx'
import { initializeDisplayPreferences } from './displayPreferences.ts'

initializeDisplayPreferences()

// A shared link like /courses?survey opens the learning survey; keep the request through sign-in redirects.
const surveyLink = new URL(window.location.href)
if (surveyLink.searchParams.has('survey')) {
  sessionStorage.setItem('feynman:open-survey', '1')
  surveyLink.searchParams.delete('survey')
  window.history.replaceState(null, '', surveyLink.pathname + surveyLink.search + surveyLink.hash)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider><ConfirmProvider><AccountGate>{(account, onProfileUpdated, authMode) => <App key={account.id} account={account} onProfileUpdated={onProfileUpdated} authMode={authMode} />}</AccountGate></ConfirmProvider></ToastProvider>
  </StrictMode>,
)
