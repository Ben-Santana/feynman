import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { accountFetch } from '../accounts'

export type DictationState = 'idle' | 'starting' | 'listening' | 'finishing'
export const dictationSupported = typeof window !== 'undefined' && 'MediaRecorder' in window && 'WebSocket' in window && Boolean(navigator.mediaDevices?.getUserMedia)

// Below this level the microphone is hearing room noise, not speech.
const silenceLevel = .008
// Dictation is billed by the second, so it ends itself when nobody is talking.
const idleSeconds = 30
const limitSeconds = 300
const startError = 'Could not start dictation. Please retry.'

// Streams the microphone to Deepgram and reports the words heard so far.
// `onText` gets everything said since the start, including words that may
// still change; `onEnd` runs once when dictation is over.
export function useDictation({ wave, onText, onEnd, fetcher = accountFetch }: {
  wave: RefObject<HTMLElement | null>; onText: (text: string) => void; onEnd: () => void; fetcher?: typeof accountFetch
}) {
  const [state, setState] = useState<DictationState>('idle')
  const [error, setError] = useState('')
  const handlers = useRef({ onText, onEnd })
  useLayoutEffect(() => { handlers.current = { onText, onEnd } }, [onText, onEnd])
  const session = useRef<{ stop: (keepListening: boolean) => void } | null>(null)

  const start = useCallback(async () => {
    if (session.current) return
    setError(''); setState('starting')
    let ended = false, opened = false, closing = false
    let stream: MediaStream | undefined, socket: WebSocket | undefined, recorder: MediaRecorder | undefined, audio: AudioContext | undefined
    let meter = 0, cap = 0, patience = 0
    const finals: string[] = []
    let interim = ''
    const finish = (message = '') => {
      if (ended) return
      ended = true; session.current = null
      clearInterval(meter); clearTimeout(cap); clearTimeout(patience)
      if (recorder && recorder.state !== 'inactive') { recorder.onstop = null; recorder.stop() }
      stream?.getTracks().forEach(track => track.stop())
      void audio?.close()
      if (socket && socket.readyState <= WebSocket.OPEN) socket.close()
      setState('idle'); setError(message)
      if (opened) handlers.current.onEnd()
    }
    // Waiting lets the last words arrive before the text is handed back.
    const stop = (wait: boolean) => {
      if (!wait || !opened || !recorder || recorder.state === 'inactive') return finish()
      if (closing) return
      closing = true; setState('finishing')
      clearInterval(meter)
      recorder.stop()
      patience = window.setTimeout(finish, 2500)
    }
    session.current = { stop }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (reason) {
      return finish((reason as Error).name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it in your browser settings.' : 'No microphone was found.')
    }
    if (ended) return stream.getTracks().forEach(track => track.stop())
    let access: { token?: unknown; url?: unknown; error?: unknown }
    try {
      const response = await fetcher('/api/dictation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      access = await response.json()
      if (!response.ok) return finish(typeof access.error === 'string' ? access.error : startError)
    } catch { return finish(startError) }
    if (ended) return
    if (typeof access.token !== 'string' || typeof access.url !== 'string') return finish(startError)
    try {
      // Browsers cannot set headers on a WebSocket, so the token rides in the subprotocol.
      socket = new WebSocket(access.url, ['bearer', access.token])
      const type = ['audio/webm;codecs=opus', 'audio/webm'].find(item => MediaRecorder.isTypeSupported(item))
      recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32000 })
    } catch { return finish(startError) }
    const live = socket, input = recorder
    input.ondataavailable = event => { if (event.data.size && live.readyState === WebSocket.OPEN) live.send(event.data) }
    input.onstop = () => { if (live.readyState === WebSocket.OPEN) live.send(JSON.stringify({ type: 'CloseStream' })) }
    live.onmessage = event => {
      let data
      try { data = JSON.parse(event.data as string) } catch { return }
      const text = data?.type === 'Results' ? data.channel?.alternatives?.[0]?.transcript : undefined
      if (typeof text !== 'string') return
      if (data.is_final) { if (text.trim()) finals.push(text.trim()); interim = '' } else interim = text.trim()
      handlers.current.onText([...finals, interim].filter(Boolean).join(' '))
    }
    live.onclose = () => finish(!opened ? startError : closing ? '' : 'Dictation stopped. Start it again to continue.')
    live.onopen = () => {
      if (ended) return
      opened = true; setState('listening')
      input.start(250)
      cap = window.setTimeout(() => stop(true), limitSeconds * 1000)
      audio = new AudioContext()
      const analyser = audio.createAnalyser()
      analyser.fftSize = 1024
      audio.createMediaStreamSource(input.stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      const levels: number[] = []
      let lastSound = performance.now()
      meter = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
        // Draw the wave straight to the page; a render every 50 ms would be wasteful.
        levels.push(level)
        const bars = wave.current?.children
        if (bars && levels.length > bars.length) levels.shift()
        for (let index = 0; bars && index < bars.length; index++) {
          const value = levels[levels.length - bars.length + index]
          const bar = bars[index] as HTMLElement
          // The square root lifts quiet speech so it is visible beside loud speech.
          bar.style.height = `${value === undefined ? 10 : Math.max(10, Math.min(100, Math.sqrt(value / .2) * 100))}%`
          bar.classList.toggle('is-heard', value !== undefined && value >= silenceLevel)
        }
        if (level >= silenceLevel) lastSound = performance.now()
        else if (performance.now() - lastSound >= idleSeconds * 1000) stop(true)
      }, 50)
    }
  }, [fetcher, wave])

  const stop = useCallback((wait = true) => session.current?.stop(wait), [])
  useEffect(() => () => session.current?.stop(false), [])
  return { state, error, start, stop }
}
