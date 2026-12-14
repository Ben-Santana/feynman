import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { characterColors } from '../characterAppearance'
import { refreshWallet, useWallet, type PointGain, type Wallet } from '../points'
import './SessionPoints.css'

// Each tier is a bigger celebration than the one before it.
const tiers = {
  item: { pieces: 0, count: 500, life: 1300 },
  level: { pieces: 14, count: 900, life: 1800 },
  concept: { pieces: 48, count: 1400, life: 2800 },
} as const
const confetti = characterColors.filter(color => color.id !== 'graphite').map(color => color.hex)
const between = (low: number, high: number) => low + Math.random() * (high - low)
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function useCountUp(value: number | null, duration: number) {
  const [shown, setShown] = useState(value)
  const current = useRef(value)
  useEffect(() => {
    const from = current.current
    // Only earned points roll up. A first load or a purchase shows at once.
    if (value === null || from === null || value <= from || reducedMotion()) {
      current.current = value
      setShown(value)
      return
    }
    const start = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      current.current = Math.round(from + (value - from) * (1 - (1 - progress) ** 3))
      setShown(current.current)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, duration])
  return shown
}

function pieces(gain: PointGain) {
  const count = reducedMotion() ? 0 : tiers[gain.tier].pieces
  return Array.from({ length: count }, (_, index) => {
    if (gain.tier === 'level') {
      const angle = index / count * Math.PI * 2 + between(-.2, .2), reach = between(26, 50)
      return { '--x': `${Math.cos(angle) * reach}px`, '--y': `${Math.sin(angle) * reach}px`, '--delay': `${between(0, 90)}ms`, '--color': index % 3 ? 'var(--primary)' : confetti[index % confetti.length] }
    }
    return { '--x': `${between(-70, 360)}px`, '--peak': `${between(-26, 30)}px`, '--fall': `${between(180, 460)}px`, '--spin': `${between(-720, 720)}deg`, '--delay': `${between(0, 260)}ms`, '--time': `${between(1500, 2300)}ms`, '--color': confetti[index % confetti.length], '--width': `${between(6, 10)}px`, '--height': `${between(8, 14)}px` }
  }) as CSSProperties[]
}

export function SessionPoints() {
  const { wallet, gain } = useWallet()
  useEffect(() => { void refreshWallet() }, [])
  return wallet && <PointsPill wallet={wallet} gain={gain} />
}

export function PointsPill({ wallet, gain }: { wallet: Wallet; gain?: PointGain }) {
  // A gain from an earlier visit to the chat is not replayed.
  const seen = useRef(gain?.id)
  const [burst, setBurst] = useState<PointGain | null>(null)
  useEffect(() => {
    if (!gain || gain.id === seen.current) return
    seen.current = gain.id
    setBurst(gain)
    const timer = window.setTimeout(() => setBurst(null), tiers[gain.tier].life)
    return () => window.clearTimeout(timer)
  }, [gain])
  const shown = useCountUp(wallet.points, tiers[burst?.tier ?? 'item'].count)
  const sparks = useMemo(() => burst ? pieces(burst) : [], [burst])
  const unlimited = wallet.points === null
  return <div className="chat-points" data-tier={burst?.tier}>
    <div key={`pill-${burst?.id}`} className="points-balance chat-points-pill" role="img" title="Points" aria-label={unlimited ? 'Unlimited points' : `${wallet.points} points`}>
      <span className="points-dot" />{unlimited ? '∞' : shown}
    </div>
    {burst && <span key={burst.id} className="chat-points-effects" aria-hidden="true">
      <span className="chat-points-ring" />
      {burst.tier === 'concept' && <span className="chat-points-ring chat-points-ring-late" />}
      {sparks.map((style, index) => <i key={index} style={style} />)}
      <span className="chat-points-gain">+{burst.amount}</span>
    </span>}
    <span className="sr-only" role="status">{burst ? `${burst.amount} points earned` : ''}</span>
  </div>
}
