import { useEffect, useRef } from 'react'
import { Bloub } from './Bloub'
import type { CharacterAppearance } from '../characterAppearance'
import './Onboarding.css'

/** Explains what Feynman is the first time a student opens it. */
export function WelcomeDialog({ appearance, onClose }: { appearance: CharacterAppearance; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const name = appearance.name
  return <dialog ref={dialog} className="welcome-dialog" aria-labelledby="welcome-title" aria-describedby="welcome-description" onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="welcome-stage" aria-hidden="true">
      <div className="welcome-avatar"><Bloub appearance={appearance} entranceExpression="excited" expression="excited" showControls={false} followPointer /></div>
    </div>
    <h2 id="welcome-title">What is Feynman?</h2>
    <p id="welcome-description">You learn here by teaching. {name} is your student.</p>
    <ol className="welcome-steps">
      <li><span aria-hidden="true">1</span><p><strong>Teach.</strong> Explain each concept to {name} in your own words.</p></li>
      <li><span aria-hidden="true">2</span><p><strong>Answer.</strong> {name} asks questions about anything that is unclear.</p></li>
      <li><span aria-hidden="true">3</span><p><strong>Review.</strong> A report shows how you did on each concept.</p></li>
    </ol>
    <button type="button" className="send-button welcome-ok" autoFocus onClick={onClose}>OK</button>
  </dialog>
}
