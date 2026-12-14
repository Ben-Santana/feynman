import { useEffect, useRef, useState } from 'react'
import { TooltipButton } from './TooltipButton'
import { useConfirm } from './useConfirm'

export type ChatActionProps = {
  boardOpen: boolean
  onToggleBoard: () => void
  topicComplete: boolean
  /** Concepts not yet finished, and how many the topic has. */
  remaining: number
  total: number
  /** Set when the open concept is finished and another one is not. */
  nextConcept?: string
  onNextConcept: () => void
  reportDisabled: boolean
  onFinishTopic: () => void
  assigned: boolean
  restartDisabled: boolean
  onRestart: () => void
  /** Set only for students who have not submitted the learning survey. */
  onOpenSurvey?: () => void
  onShowTutorial: () => void
}

function useChatActionRequests({ topicComplete, remaining, total, onFinishTopic, assigned, onRestart }: ChatActionProps) {
  const confirm = useConfirm()
  // Finishing language is kept for a finished topic; leaving with concepts open is ending early.
  const reportLabel = topicComplete ? 'View topic report' : 'End topic early'

  async function requestFinish() {
    if (topicComplete || await confirm({ title: 'End topic early?', description: `${remaining} of ${total} ${total === 1 ? 'concept' : 'concepts'} ${remaining === 1 ? 'isn’t' : 'aren’t'} finished, and unfinished goals score 0. You’ll open your topic report and can’t resume this chat.`, confirmLabel: 'Hold to end' })) onFinishTopic()
  }

  async function requestRestart() {
    if (await confirm({ title: 'Restart session?', description: assigned ? 'This attempt will end and its report will be saved. You’ll start this topic over in a new session.' : 'You’ll start this topic over in a new session. This chat stays saved.', confirmLabel: 'Hold to restart' })) onRestart()
  }

  return { reportLabel, requestFinish, requestRestart }
}

function BoardIcon({ size }: { size: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="14" rx="2" />
    <path d="M8 21h8m-4-3v3M7 14l4-4 3 2 3-4" />
  </svg>
}

export function ChatActionItems({ onSelect, showBoard = true, ...props }: ChatActionProps & { onSelect: () => void; showBoard?: boolean }) {
  const { boardOpen, onToggleBoard, reportDisabled, restartDisabled, onOpenSurvey, onShowTutorial } = props
  const { reportLabel, requestFinish, requestRestart } = useChatActionRequests(props)
  return <>
    {showBoard && <button type="button" aria-expanded={boardOpen} aria-controls="whiteboard-drawing" onClick={() => { onSelect(); onToggleBoard() }}>
      <BoardIcon size={18} />
      {boardOpen ? 'Close whiteboard' : 'Open whiteboard'}
    </button>}
    <button type="button" disabled={reportDisabled} onClick={() => { onSelect(); void requestFinish() }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0" />
      </svg>
      {reportLabel}
    </button>
    <button type="button" disabled={restartDisabled} onClick={() => { onSelect(); void requestRestart() }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </svg>
      Restart session
    </button>
    {onOpenSurvey && <button type="button" onClick={() => { onSelect(); onOpenSurvey() }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4V3h6v1M9 10h6M9 14h6" />
      </svg>
      Take learning survey
    </button>}
    <button type="button" onClick={() => { onSelect(); onShowTutorial() }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 17h.01" />
      </svg>
      Show tutorial
    </button>
  </>
}

export function ChatActions(props: ChatActionProps) {
  const { reportDisabled, boardOpen, onToggleBoard, nextConcept, onNextConcept } = props
  const { reportLabel, requestFinish } = useChatActionRequests(props)
  const [open, setOpen] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !actions.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return <>
    <div
      ref={actions}
      className="chat-action-menu"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => { if (open && event.key === 'Escape') { event.stopPropagation(); close() } }}
    >
      <button ref={trigger} type="button" className="chat-actions-toggle" aria-label={open ? 'Close chat actions' : 'Open chat actions'} aria-expanded={open} aria-controls="chat-actions-panel" onClick={() => setOpen(value => !value)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path className="chat-actions-line-top" d="M4 6h16" />
          <path className="chat-actions-line-middle" d="M4 12h16" />
          <path className="chat-actions-line-bottom" d="M4 18h16" />
        </svg>
      </button>
      <div id="chat-actions-panel" className="chat-actions-panel" hidden={!open}>
        <ChatActionItems {...props} showBoard={false} onSelect={close} />
      </div>
      <TooltipButton type="button" className="chat-board-toggle" tooltip={boardOpen ? 'Close whiteboard' : 'Open whiteboard'} aria-label={boardOpen ? 'Close whiteboard' : 'Open whiteboard'} aria-expanded={boardOpen} aria-controls="whiteboard-drawing" onClick={() => { setOpen(false); onToggleBoard() }}>
        <BoardIcon size={22} />
      </TooltipButton>
    </div>
    {nextConcept
      ? <button type="button" className="finish-topic next-concept" onClick={onNextConcept}>Next concept: {nextConcept}</button>
      : <button type="button" className="finish-topic" disabled={reportDisabled} onClick={event => { event.currentTarget.focus(); void requestFinish() }}>{reportLabel}</button>}
  </>
}
