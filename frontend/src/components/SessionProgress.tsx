import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { sessionProgress } from '../sessionProgress'
import type { Concept } from '../learningFlow'
import './SessionProgress.css'

export function SessionProgress({ concepts }: { concepts: Concept[] }) {
  const { percent, score } = sessionProgress(concepts)
  const [left, setLeft] = useState<number | null>(null)
  const id = useId()
  const scoreText = score === null ? 'none yet' : `${score}%`
  return <div className="session-progress-bar" tabIndex={0} role="progressbar" aria-label="Session completion" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}% completed, current score ${scoreText}`} aria-describedby={left === null ? undefined : id}
    onPointerEnter={event => setLeft(event.clientX)} onPointerMove={event => setLeft(event.clientX)} onPointerLeave={() => setLeft(null)}
    onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setLeft(window.innerWidth / 2) }} onBlur={() => setLeft(null)}>
    <span className="session-progress-fill" style={{ width: `${percent}%` }} />
    {left !== null && createPortal(<span id={id} className="board-tooltip floating-button-tooltip session-progress-tooltip" role="tooltip" style={{ left: Math.max(96, Math.min(left, window.innerWidth - 96)) }}>
      <span>Percent completed: <strong>{percent}%</strong></span>
      <span>Current score: <strong>{scoreText}</strong></span>
    </span>, document.body)}
  </div>
}
