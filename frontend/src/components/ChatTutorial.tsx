import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { Bloub, type EmotionId } from './Bloub'
import type { CharacterAppearance } from '../characterAppearance'
import './ConceptChecklist.css'
import './Onboarding.css'

type Rect = { x: number; y: number; w: number; h: number }
type Side = 'below' | 'above' | 'right' | 'left' | 'over'
type Step = { id: string; find: () => Element | null; expression: EmotionId; text: string; round?: boolean; demo?: boolean }
type Layout = { spot: Rect; guide: { x: number; y: number }; side: Side; pointer: { x: number; y: number } | null; demo: { x: number; y: number } | null }

const edge = 12
const gap = 44
const pointerSize = 28
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)))

function shown(element: Element) {
  const bounds = element.getBoundingClientRect()
  return bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility !== 'hidden'
}
// The chat lays out differently by screen size, so each step names its targets in order of preference.
function find(...selectors: string[]) {
  for (const selector of selectors) {
    const element = [...document.querySelectorAll(selector)].findLast(shown)
    if (element) return element
  }
  return null
}

function tutorialSteps(conceptName: string, conceptCount: number): Step[] {
  const hover = window.matchMedia('(hover: hover)').matches
  return [
    { id: 'teach', expression: 'excited', find: () => find('.chat-messages .chat-message.assistant', '.chat-messages'), text: `You're the teacher and I'm your student. I ask questions here, and you explain ${conceptName} to me.` },
    { id: 'composer', expression: 'attentive', find: () => find('.chat-composer'), text: 'Type your explanation here, in your own words. I’ll ask about anything I don’t follow.' },
    { id: 'concepts', expression: 'attentive', find: () => find('.concept-tracker'), text: conceptCount > 1 ? 'Each circle is a concept in this topic. Its ring fills as you pass each level. Select a circle to switch concepts.' : 'This circle is your concept. Its ring fills as you pass each level.' },
    { id: 'checklist', expression: 'excited', round: true, demo: true, find: () => find('.concept-tracker .concept-orb[aria-current="true"]', '.concept-tracker .concept-orb'), text: `${hover ? 'Hover over' : 'Tap'} a circle to see its checklist. Each item appears after you reply, and gets checked once you’ve taught it.` },
    { id: 'board', expression: 'attentive', find: () => find('.whiteboard-toggle', '.chat-board-toggle', '.composer-menu-toggle'), text: 'Open the whiteboard here to draw a diagram or work through a problem. I see the board when you send a message.' },
    { id: 'progress', expression: 'excited', find: () => find('.session-progress-bar'), text: 'The bar along the top tracks the whole topic. When every concept is finished, you get a report on how you did.' },
  ]
}

function placeGuide(target: Rect, width: number, height: number): { x: number; y: number; side: Side } {
  const viewWidth = window.innerWidth, viewHeight = window.innerHeight
  const x = clamp(target.x + target.w / 2 - width / 2, edge, viewWidth - edge - width)
  const y = clamp(target.y + target.h / 2 - height / 2, edge, viewHeight - edge - height)
  const sides = [
    { side: 'below' as const, x, y: target.y + target.h + gap, fits: target.y + target.h + gap + height <= viewHeight - edge },
    { side: 'above' as const, x, y: target.y - gap - height, fits: target.y - gap - height >= edge },
    { side: 'right' as const, x: target.x + target.w + gap, y, fits: target.x + target.w + gap + width <= viewWidth - edge },
    { side: 'left' as const, x: target.x - gap - width, y, fits: target.x - gap - width >= edge },
  ]
  // A target with no room beside it gets the guide laid over its lower edge.
  return sides.find(option => option.fits) ?? { side: 'over', x, y: clamp(target.y + target.h - height - 16, edge, viewHeight - edge - height) }
}

const demoItems = ['Say what it is in your own words', 'Give an example', 'Explain why it works']

/** A sample checklist that fills in on a loop, the way a real one does while the student teaches. */
function ChecklistDemo({ name, style, ref }: { name: string; style: CSSProperties; ref: Ref<HTMLDivElement> }) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [tick, setTick] = useState(still ? 5 : 0)
  useEffect(() => {
    if (still) return
    const timer = setInterval(() => setTick(value => (value + 1) % 10), 850)
    return () => clearInterval(timer)
  }, [still])
  const visible = Math.min(demoItems.length, Math.ceil(tick / 2))
  const done = Math.min(demoItems.length, Math.floor(tick / 2))
  return <div ref={ref} className="concept-checklist tutorial-checklist" aria-hidden="true" style={style}>
    <p className="concept-checklist-name">{name}</p>
    <p className="concept-checklist-level">Example checklist</p>
    {visible > 0 && <ul className="concept-checklist-groups"><li><ul className="concept-checklist-prompts">{demoItems.slice(0, visible).map((text, index) => <li key={text} data-state={index < done ? 'done' : 'open'}>
      <svg className="concept-checklist-mark" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6" />{index < done && <path d="M4 7.2 6.2 9.4 10 5" />}</svg>
      <span>{text}</span>
    </li>)}</ul></li></ul>}
    {visible < demoItems.length && <div className="concept-checklist-waiting"><span className="concept-checklist-veil"><i /><i /></span></div>}
  </div>
}

/** Walks a student through the chat the first time they open one, with their character as the guide. */
export function ChatTutorial({ appearance, conceptName, conceptCount, onClose }: { appearance: CharacterAppearance; conceptName: string; conceptCount: number; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const guide = useRef<HTMLDivElement>(null)
  const demo = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [index, setIndex] = useState(0)
  const [layout, setLayout] = useState<Layout | null>(null)
  const [settled, setSettled] = useState(false)
  const [closing, setClosing] = useState(false)
  const step = steps?.[index]
  const last = steps ? index === steps.length - 1 : false

  // Wait for the chat to finish arriving, then keep only the steps this layout has on screen.
  const names = useRef({ conceptName, conceptCount, onClose })
  useEffect(() => { names.current = { conceptName, conceptCount, onClose } })
  useEffect(() => {
    const timer = setTimeout(() => {
      const available = tutorialSteps(names.current.conceptName, names.current.conceptCount).filter(item => item.find())
      if (available.length) setSteps(available)
      else names.current.onClose()
    }, 700)
    return () => { clearTimeout(timer); clearTimeout(closeTimer.current) }
  }, [])

  const ready = Boolean(steps)
  useEffect(() => {
    if (!ready) return
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [ready])

  // Targets move when the window resizes, the chat scrolls, or the avatar settles, so follow them every frame.
  useEffect(() => {
    if (!step) return
    let frame = 0
    let previous = ''
    const follow = () => {
      frame = requestAnimationFrame(follow)
      const target = step.find()
      const card = guide.current
      if (!target || !card) return
      const bounds = target.getBoundingClientRect()
      const pad = step.round ? 6 : 8
      const left = Math.max(4, bounds.left - pad), top = Math.max(4, bounds.top - pad)
      const spot: Rect = { x: left, y: top, w: Math.min(window.innerWidth - 4, bounds.right + pad) - left, h: Math.min(window.innerHeight - 4, bounds.bottom + pad) - top }
      let area = spot
      let demoPlace: Layout['demo'] = null
      if (step.demo && demo.current) {
        const width = demo.current.offsetWidth, height = demo.current.offsetHeight
        const vertical = target.parentElement ? getComputedStyle(target.parentElement).flexDirection === 'column' : false
        // Beside a vertical rail the checklist opens to the left, as the real one does.
        demoPlace = vertical && spot.x - 12 - width >= edge
          ? { x: spot.x - 12 - width, y: clamp(spot.y, edge, window.innerHeight - edge - height) }
          : { x: clamp(spot.x + spot.w / 2 - width / 2, edge, window.innerWidth - edge - width), y: spot.y + spot.h + 12 }
        const x = Math.min(spot.x, demoPlace.x), y = Math.min(spot.y, demoPlace.y)
        area = { x, y, w: Math.max(spot.x + spot.w, demoPlace.x + width) - x, h: Math.max(spot.y + spot.h, demoPlace.y + height) - y }
      }
      const width = card.offsetWidth, height = card.offsetHeight
      const placed = placeGuide(area, width, height)
      const offset = (gap - pointerSize) / 2
      const alongX = clamp(area.x + area.w / 2 - pointerSize / 2, placed.x + 16, placed.x + width - 16 - pointerSize)
      const alongY = clamp(area.y + area.h / 2 - pointerSize / 2, placed.y + 16, placed.y + height - 16 - pointerSize)
      const pointer = placed.side === 'below' ? { x: alongX, y: area.y + area.h + offset }
        : placed.side === 'above' ? { x: alongX, y: area.y - offset - pointerSize }
        : placed.side === 'right' ? { x: area.x + area.w + offset, y: alongY }
        : placed.side === 'left' ? { x: area.x - offset - pointerSize, y: alongY }
        : null
      const next: Layout = { spot, guide: { x: placed.x, y: placed.y }, side: placed.side, pointer, demo: demoPlace }
      const signature = JSON.stringify(next, (_key, value) => typeof value === 'number' ? Math.round(value) : value)
      if (signature === previous) return
      previous = signature
      setLayout(next)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [step])

  // The first placement appears in place; later ones glide.
  const placed = Boolean(layout)
  useEffect(() => {
    if (!placed) return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [placed])

  const finish = useCallback(() => {
    if (closeTimer.current) return
    setClosing(true)
    closeTimer.current = setTimeout(() => names.current.onClose(), 240)
  }, [])
  const move = (change: number) => {
    if (!steps || closing) return
    if (index + change >= steps.length) finish()
    else setIndex(value => clamp(value + change, 0, steps.length - 1))
  }

  if (!steps || !step) return null
  const translate = (place: { x: number; y: number } | null | undefined) => place ? { transform: `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)` } : { visibility: 'hidden' as const }
  return <dialog ref={dialog} className="chat-tutorial" aria-label="Chat tutorial" data-settled={settled && !closing} data-glide={settled}
    onCancel={event => { event.preventDefault(); finish() }}
    onKeyDown={event => { if (event.key === 'ArrowRight') move(1); else if (event.key === 'ArrowLeft') move(-1) }}>
    <div className="tutorial-spot" data-round={Boolean(step.round)} style={layout ? { left: layout.spot.x, top: layout.spot.y, width: layout.spot.w, height: layout.spot.h } : { visibility: 'hidden' }} />
    {step.demo && <ChecklistDemo ref={demo} name={conceptName} style={translate(layout?.demo)} />}
    <div className="tutorial-pointer" data-side={layout?.side} style={translate(layout?.pointer)} aria-hidden="true">
      <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21V5m-6.5 6.5L12 5l6.5 6.5" /></svg></span>
    </div>
    <div ref={guide} className="tutorial-guide" style={translate(layout?.guide)}>
      <div className="tutorial-character" aria-hidden="true"><Bloub appearance={appearance} entranceExpression="excited" expression={step.expression} showControls={false} /></div>
      <div className="tutorial-bubble">
        {!last && <button type="button" className="tutorial-skip" onClick={finish}>Skip</button>}
        <p className="tutorial-speaker">{appearance.name}</p>
        <p className="tutorial-text" key={step.id} aria-live="polite">{step.text.split(' ').map((word, position) => <Fragment key={position}><span style={{ '--i': position } as CSSProperties}>{word}</span>{' '}</Fragment>)}</p>
        <div className="tutorial-footer">
          <div className="tutorial-dots" role="img" aria-label={`Step ${index + 1} of ${steps.length}`}>{steps.map((item, position) => <i key={item.id} data-current={position === index} />)}</div>
          <div className="tutorial-buttons">
            {index > 0 && <button type="button" className="setup-secondary" onClick={() => move(-1)}>Back</button>}
            <button type="button" className="send-button" autoFocus onClick={() => move(1)}>{last ? 'Start teaching' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>
  </dialog>
}
