import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { MathfieldElement } from 'mathlive'
import { draftEquationLine, equationDraftIssue, messageLimit, replaceDraft, splitComposerDraft } from '../mathDraft'
import { draftDomText, draftSelection, equationRange, focusDraft } from './mathComposerDom'
import EquationTools from './EquationEditor'
import { createEquationField } from './inlineEquation'
import { ComposerMenu } from './ComposerMenu'
import './ChatComposer.css'
import { TooltipButton } from './TooltipButton'
import { dictationSupported, useDictation } from './useDictation'
import { accountFetch } from '../accounts'

// Bars in the dictation wave; one is added every 50 ms.
const waveBars = 12

function EquationIcon({ size }: { size: number }) {
  return <svg viewBox="0 0 28 28" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 24c4 0 5-3 6-8l2-9c1-4 4-4 6-2M7 11h9" />
    <path d="M17 13c3 0 3 8 7 8m0-8c-3 0-4 8-8 8" />
  </svg>
}

function MicrophoneIcon({ size }: { size: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
}

export function ChatComposer({ value: draft, onChange, onSend, busy, className, sendLabel = 'Send', menuActions, fetcher = accountFetch }: {
  value: string; onChange: (value: string) => void; onSend: () => void; busy: boolean; className: string; sendLabel?: string
  menuActions?: (close: () => void) => ReactNode; fetcher?: typeof accountFetch
}) {
  // Hide the submitted draft while waiting; the caller keeps it for retries.
  const value = busy ? '' : draft
  const [activeField, setActiveField] = useState<MathfieldElement | null>(null)
  const [toolbarField, setToolbarField] = useState<MathfieldElement | null>(null)
  const [error, setError] = useState('')
  const [attemptedSend, setAttemptedSend] = useState(false)
  const warningId = useId()
  const cursor = useRef({ start: value.length, end: value.length })
  const editor = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const pendingEquation = useRef<number | null>(null)
  const callbacks = useRef({ onChange, busy })
  useLayoutEffect(() => { callbacks.current = { onChange, busy } }, [onChange, busy])
  const issue = equationDraftIssue(value)
  const warning = attemptedSend ? issue || (value.length > messageLimit ? 'Your message is too long. Shorten it before sending.' : '') || error : ''
  const showSend = Boolean(value.trim())
  const showToolbar = Boolean(activeField) && !busy && !warning
  useLayoutEffect(() => { setAttemptedSend(false) }, [value])

  const focusText = useCallback((position: number) => {
    requestAnimationFrame(() => {
      if (editor.current) focusDraft(editor.current, position)
      cursor.current = { start: position, end: position }
      setActiveField(null)
    })
  }, [])
  // Dictated words go where the cursor was when dictation started. The draft
  // is locked meanwhile, so the text on each side of them cannot move.
  const wave = useRef<HTMLSpanElement>(null)
  const spoken = useRef<{ before: string; after: string; end: number } | null>(null)
  const dictation = useDictation({
    wave, fetcher,
    onText: text => {
      const place = spoken.current
      if (!place) return
      const lead = text && place.before && !/\s$/.test(place.before) ? ' ' : ''
      const trail = text && place.after && !/^\s/.test(place.after) ? ' ' : ''
      place.end = place.before.length + lead.length + text.length
      callbacks.current.onChange(place.before + lead + text + trail + place.after)
    },
    onEnd: () => {
      const place = spoken.current
      spoken.current = null
      if (place && editor.current) focusText(place.end)
    },
  })
  const dictating = dictation.state !== 'idle'
  const locked = busy || dictating
  function toggleDictation() {
    if (dictating) return dictation.stop()
    const start = Math.min(cursor.current.start, value.length), end = Math.min(cursor.current.end, value.length)
    spoken.current = { before: value.slice(0, start), after: value.slice(end), end: start }
    void dictation.start()
  }

  function attemptSend() {
    if (busy || !value.trim()) return
    setAttemptedSend(true)
    if (!issue && value.length <= messageLimit) { setError(''); dictation.stop(false); onSend() }
  }

  const commitInput = useCallback(() => {
    const host = editor.current
    if (!host || composing.current || callbacks.current.busy) return
    const next = draftDomText(host)
    if (!next) host.replaceChildren()
    callbacks.current.onChange(next)
    setError(next.length > messageLimit ? 'Your message is too long. Shorten it before adding more.' : '')
  }, [])
  const leaveEquation = useCallback((line: HTMLElement, direction: 'before' | 'after') => {
    if (!editor.current) return
    const range = equationRange(editor.current, line)
    focusText(direction === 'before' ? range.start : range.end)
  }, [focusText])
  const removeEmptyEquation = useCallback((line: HTMLElement) => {
    if (!editor.current) return
    const range = equationRange(editor.current, line)
    line.remove(); setActiveField(null); commitInput(); focusText(range.start)
  }, [commitInput, focusText])

  // Keep each live math field mounted while it is being typed in. Its source
  // updates immediately; text, equations, saved drafts and sends share one value.
  useLayoutEffect(() => {
    const host = editor.current
    if (!host || draftDomText(host) === value) return
    // Keep the toolbar mounted while an inserted equation takes over focus.
    if (pendingEquation.current === null) setActiveField(null)
    host.replaceChildren()
    for (const part of splitComposerDraft(value)) {
      if (part.latex === undefined) { host.append(document.createTextNode(part.text)); continue }
      const line = document.createElement('span')
      line.className = 'inline-equation-line'
      line.contentEditable = 'false'
      line.dataset.equation = part.text
      const math = createEquationField(part.latex)
      math.addEventListener('input', () => {
        const before = line.dataset.equation?.startsWith('\n') ? '\n' : ''
        const after = line.dataset.equation?.endsWith('\n') ? '\n' : ''
        line.dataset.equation = `${before}$$${math.value.trim() || ' '}$$${after}`
        commitInput()
      })
      math.addEventListener('focus', () => { setActiveField(math); setToolbarField(math) })
      math.addEventListener('blur', () => {
        // Equation-to-equation focus moves briefly blur the old field. Wait
        // for the new focus before deciding whether to close the toolbar.
        requestAnimationFrame(() => {
          if (math.isConnected && !math.hasFocus()) {
            setActiveField(current => current === math ? null : current)
          }
        })
      })
      math.addEventListener('keydown', event => {
        if (event.isComposing) return
        if (callbacks.current.busy) return
        if (event.key === 'Backspace' && !math.value.trim()) {
          event.preventDefault(); event.stopPropagation(); removeEmptyEquation(line)
        } else if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation(); leaveEquation(line, 'after')
        }
      }, true)
      math.addEventListener('move-out', event => {
        event.preventDefault()
        leaveEquation(line, ['backward', 'upward'].includes(event.detail.direction) ? 'before' : 'after')
      })
      line.append(math); host.append(line)
      if (pendingEquation.current !== null && part.start <= pendingEquation.current && part.end > pendingEquation.current) {
        pendingEquation.current = null
        requestAnimationFrame(() => { math.position = -1; math.focus(); setActiveField(math) })
      }
    }
    if (value && !host.lastChild?.textContent) {
      const tail = document.createElement('br'); tail.dataset.tail = ''; host.append(tail)
    }
  }, [value, commitInput, leaveEquation, removeEmptyEquation])
  useLayoutEffect(() => {
    editor.current?.querySelectorAll<MathfieldElement>('math-field').forEach(math => { math.disabled = locked })
  }, [locked, value])

  function rememberCursor() {
    if (!editor.current || activeField?.hasFocus()) return
    const selection = draftSelection(editor.current)
    if (selection) cursor.current = selection
  }
  function insertText(text: string) {
    if (!editor.current) return
    const selection = draftSelection(editor.current) ?? cursor.current
    try {
      onChange(replaceDraft(value, selection.start, selection.end, text)); setError('')
      focusText(selection.start + text.length)
    } catch (reason) { setError((reason as Error).message) }
  }
  function addEquation() {
    let { start, end } = cursor.current
    const line = activeField?.closest<HTMLElement>('[data-equation]')
    if (line && editor.current) { start = equationRange(editor.current, line).end; end = start }
    start = Math.min(start, value.length); end = Math.min(end, value.length)
    try {
      const equation = draftEquationLine(value, start, end, '')
      pendingEquation.current = start
      onChange(replaceDraft(value, start, end, equation)); setError('')
    } catch (reason) { pendingEquation.current = null; setError((reason as Error).message) }
  }
  return <form className={`${className} math-composer`} onSubmit={event => { event.preventDefault(); attemptSend() }}>
    <ComposerMenu onOpen={rememberCursor}>{close => <>
      <button type="button" disabled={locked} onClick={() => { close(); addEquation() }}><EquationIcon size={20} />Add equation</button>
      {menuActions?.(close)}
    </>}</ComposerMenu>
    <div className="math-composer-body">
      {(warning || dictation.error) && <p id={warningId} className="equation-hint" role="alert">{warning || dictation.error}</p>}
      {toolbarField && <div className="equation-tools-slot" data-visible={showToolbar} inert={!showToolbar} aria-hidden={!showToolbar}><EquationTools field={toolbarField} /></div>}
      <div ref={editor} className="mixed-draft" role="textbox" aria-label="Your explanation" aria-multiline="true" aria-disabled={busy} aria-invalid={Boolean(warning)} aria-describedby={warning ? warningId : undefined} data-placeholder="Explain your reasoning…" contentEditable={!locked} suppressContentEditableWarning
        onPointerDownCapture={event => {
          const math = (event.target as HTMLElement).closest<MathfieldElement>('math-field')
          if (math && !busy) { setActiveField(math); setToolbarField(math) }
        }}
        onInput={event => { if (!(event.target as HTMLElement).closest('math-field')) { rememberCursor(); commitInput() } }}
        onKeyUp={rememberCursor} onMouseUp={rememberCursor} onBlur={rememberCursor}
        onCompositionStart={event => { if (!(event.target as HTMLElement).closest('math-field')) composing.current = true }}
        onCompositionEnd={event => { if (!(event.target as HTMLElement).closest('math-field')) { composing.current = false; commitInput() } }}
        onPaste={event => { if ((event.target as HTMLElement).closest('math-field')) return; event.preventDefault(); if (!busy) insertText(event.clipboardData.getData('text/plain')) }}
        onKeyDown={event => {
          if ((event.target as HTMLElement).closest('math-field') || event.nativeEvent.isComposing || busy) return
          const selection = editor.current && draftSelection(editor.current)
          if (selection && selection.start === selection.end && ['Backspace', 'Delete'].includes(event.key)) {
            const lines = editor.current!.querySelectorAll<HTMLElement>('[data-equation]')
            for (const line of lines) {
              const range = equationRange(editor.current!, line)
              if ((event.key === 'Backspace' && range.end === selection.start) || (event.key === 'Delete' && range.start === selection.start)) {
                event.preventDefault()
                const math = line.querySelector<MathfieldElement>('math-field')!
                if (!math.value.trim()) removeEmptyEquation(line)
                else { math.position = event.key === 'Backspace' ? -1 : 0; math.focus() }
                return
              }
            }
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) insertText('\n')
            else attemptSend()
          }
        }} />
    </div>
    <TooltipButton type="button" className="insert-equation" disabled={locked} aria-label="Add equation" tooltip="Add equation" onMouseDown={event => { rememberCursor(); event.preventDefault() }} onClick={addEquation}>
      <EquationIcon size={26} />
    </TooltipButton>
    {dictationSupported && <TooltipButton type="button" className="dictate" data-state={dictation.state} disabled={busy || dictation.state === 'finishing'} aria-pressed={dictating} aria-label={dictating ? 'Stop dictating' : 'Dictate'} tooltip={dictating ? 'Stop dictating' : 'Dictate'} onMouseDown={event => { rememberCursor(); event.preventDefault() }} onClick={toggleDictation}>
      {dictating ? <span className="dictate-stop" /> : <MicrophoneIcon size={22} />}
      {dictating && <span ref={wave} className="dictate-wave" aria-hidden="true">{Array.from({ length: waveBars }, (_, index) => <i key={index} />)}</span>}
    </TooltipButton>}
    <div className="composer-send-slot" data-visible={showSend} inert={!showSend} aria-hidden={!showSend}>
      <button type="submit" className="send-button" disabled={!showSend} aria-label={sendLabel}>
        <span className="send-label">{sendLabel}</span>
        <svg className="send-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={sendLabel === 'Save' ? 'M5 13l4 4L19 7' : 'M12 19V5M6 11l6-6 6 6'} /></svg>
      </button>
    </div>
  </form>
}
