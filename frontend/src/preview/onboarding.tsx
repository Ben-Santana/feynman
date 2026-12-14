// The welcome popup and chat tutorial over a sample chat, for working on them without
// an account: open /onboarding-preview.html on the dev server. Not part of the build.
import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { defaultAppearance } from '../characterAppearance'
import type { Concept } from '../learningFlow'
import { BackButton } from '../components/BackButton'
import { Bloub } from '../components/Bloub'
import { ChatActionItems, ChatActions, type ChatActionProps } from '../components/ChatActions'
import { ChatComposer } from '../components/ChatComposer'
import { ChatMessage } from '../components/ChatMessage'
import { ChatTutorial } from '../components/ChatTutorial'
import { ConceptTracker } from '../components/ConceptTracker'
import { ConfirmProvider } from '../components/ConfirmDialog'
import { SessionProgress } from '../components/SessionProgress'
import { ToastProvider } from '../components/Toast'
import { WelcomeDialog } from '../components/WelcomeDialog'

const concept = (name: string, passed: number): Concept => ({ id: name, name, target: 'apply', rubric: { remember: '- Define it', understand: '- Explain it', apply: '- Use it', analyze: '' }, passed, stageStart: 0, messages: [{ role: 'assistant', content: `Teach me about ${name}.` }], draft: '', assessment: null })
const concepts = [concept('Inertia', 1), concept('Net force', 0), concept('Action and reaction', 0)]

function Preview() {
  const [welcome, setWelcome] = useState(true)
  const [tutorial, setTutorial] = useState(false)
  const [active, setActive] = useState(concepts[0].id)
  const [draft, setDraft] = useState('')
  const avatar = useRef<HTMLDivElement>(null)
  const tracker = useRef<HTMLDivElement>(null)
  const actions: ChatActionProps = { boardOpen: false, onToggleBoard: () => {}, topicComplete: false, remaining: 3, total: 3, onNextConcept: () => {}, reportDisabled: false, onFinishTopic: () => {}, assigned: false, restartDisabled: false, onRestart: () => {}, onShowTutorial: () => setTutorial(true) }
  return <main className="bg-background text-foreground">
    <nav className="back-navigation chat-nav chat-nav-started" aria-label="Learning navigation">
      <div className="chat-back-progress"><BackButton onClick={() => setWelcome(true)} destination="welcome popup" /><SessionProgress concepts={concepts} /></div>
      <h1 className="chat-page-title">{active}</h1>
      <ConceptTracker ref={tracker} concepts={concepts} active={active} waiting={{}} overflow={false} guideStatus="unavailable" onSelect={setActive} />
    </nav>
    <section className="chat-section chat-section-started board-closed composer-open" aria-label="Learning chat">
      <ChatActions {...actions} />
      <aside className="chat-avatar">
        <div className="whiteboard-container"><button type="button" className="whiteboard-toggle" aria-label="Open whiteboard"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4" /></svg></button></div>
        <div ref={avatar} className="avatar-character"><Bloub showControls={false} expression="attentive" /></div>
      </aside>
      <div className="chat-panel">
        <div className="chat-messages" role="log">
          <ChatMessage role="assistant" name="Feynman" content={`Teach me about ${active}.`} avatarRef={avatar} onArrived={() => {}} />
        </div>
        <ChatComposer className="chat-composer" value={draft} onChange={setDraft} onSend={() => setDraft('')} busy={false} menuActions={close => <ChatActionItems {...actions} onSelect={close} />} />
      </div>
    </section>
    {welcome && <WelcomeDialog appearance={defaultAppearance} onClose={() => { setWelcome(false); setTutorial(true) }} />}
    {tutorial && !welcome && <ChatTutorial appearance={defaultAppearance} conceptName={active} conceptCount={concepts.length} onClose={() => setTutorial(false)} />}
  </main>
}

createRoot(document.getElementById('root')!).render(<StrictMode><ToastProvider><ConfirmProvider><Preview /></ConfirmProvider></ToastProvider></StrictMode>)
