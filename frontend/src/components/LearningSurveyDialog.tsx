import { useEffect, useRef, useState } from 'react'
import { gainsScale, helpfulnessScale, submitSurvey, surveySections, type SurveyStatus } from '../learningSurvey'
import './LearningSurvey.css'

export function LearningSurveyDialog({ status, open, onLater, onSubmitted, inline = false }: { inline?: boolean; open: boolean; status: SurveyStatus; onLater: () => void; onSubmitted: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const lock = useRef(false)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { const element = dialog.current; if (open) element?.showModal(); else element?.close(); return () => element?.close() }, [open])
  const change = (id: string, value: string) => setAnswers(current => ({ ...current, [id]: value }))
  function written(id: string, text: string) {
    return <label className="survey-written" key={id} htmlFor={`survey-${id}`}><strong>{/^\d+$/.test(id) ? '6. ' : ''}{text}</strong><textarea id={`survey-${id}`} required maxLength={5000} rows={3} value={answers[id] || ''} onChange={event => change(id, event.target.value)} /></label>
  }
  async function submit() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await submitSurvey(answers); onSubmitted() }
    catch (reason) { setError((reason as Error).message) }
    finally { lock.current = false; setBusy(false) }
  }
  const form = <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <header><div className="survey-dialog-heading">{inline ? <h1 id="survey-title">SALG survey</h1> : <h2 id="survey-title">Learning survey</h2>}{!inline && <button type="button" aria-label="Complete survey later" disabled={busy} onClick={onLater}>Later</button>}</div>{status && <p>{status.topicTitle}</p>}<p id="survey-requirement">{status && 'Complete this survey before your next topic. '}All questions require a response; you can write “None” where appropriate.</p></header>
      <fieldset disabled={busy} className="survey-fields">
        {surveySections.map((section, index) => <section key={section.title}>
          {section.questions.map(([id, text]) => <fieldset className="survey-question" key={id}><legend>{index + 1}. {text}</legend><div className="survey-options">{(Number(id) >= 16 ? helpfulnessScale : gainsScale).map(option => <label key={option}><input type="radio" name={`survey-${id}`} required value={option} checked={answers[id] === option} onChange={() => change(id, option)} /><span>{option}</span></label>)}</div></fieldset>)}
          {section.open && written(section.open[0], section.open[1])}
          {section.written?.map(([id, text]) => written(id, text))}
        </section>)}
      </fieldset>
      {error && <p className="account-error" role="alert">{error}</p>}
      <footer>{!inline && <button type="button" disabled={busy} onClick={onLater}>Later</button>}<button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit survey'}</button></footer>
    </form>
  return inline ? <div className="learning-survey-dialog learning-survey-page" aria-labelledby="survey-title">{form}</div> : <dialog ref={dialog} className="learning-survey-dialog" aria-labelledby="survey-title" aria-describedby="survey-requirement" onCancel={event => { event.preventDefault(); if (!busy) onLater() }}>{form}</dialog>
}
