import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { BackButton } from '../components/BackButton'
import { PointsPill } from '../components/SessionPoints'
import type { PointGain } from '../points'

const amounts = { item: 10, level: 30, concept: 80 } as const
function Preview() {
  const [points, setPoints] = useState(120)
  const [gain, setGain] = useState<PointGain>()
  return <main className="bg-background text-foreground" style={{ minHeight: '100vh' }}>
    <nav className="back-navigation chat-nav chat-nav-started" aria-label="Learning navigation">
      <div className="chat-back-points"><BackButton onClick={() => {}} destination="course" /><PointsPill wallet={{ points, owned: [] }} gain={gain} /></div>
      <h1 className="chat-page-title">Conservation of energy</h1>
    </nav>
    <div style={{ position: 'fixed', bottom: 24, left: 24, display: 'flex', gap: 8 }}>
      {(['item', 'level', 'concept'] as const).map(tier => <button key={tier} id={tier} onClick={() => { setPoints(value => value + amounts[tier]); setGain(value => ({ id: (value?.id ?? 0) + 1, amount: amounts[tier], tier })) }}>{tier}</button>)}
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Preview />)
