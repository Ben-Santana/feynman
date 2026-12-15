import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { accountFetch } from '../accounts'
import { aiHeaders } from '../aiPreferences'
import { LoadingAnimation } from './AccountLoading'
import { Whiteboard, type WhiteboardHandle } from './Whiteboard'
import './SpokenExplanation.css'

// Draft developer tool: explain a topic aloud on a full-screen board, take
// timestamped board snapshots, and get the holes named before submitting.
type Snapshot = { seconds: number; image: string }
// A silence left out of the audio: where it falls in the trimmed audio, and its length.
type Gap = { at: number; seconds: number }
type Segment = { start: number; end: number; text: string }
// Wrong: something the student said or drew. Missed: something they never covered.
type Kind = 'wrong' | 'missed'
const kindLabels: Record<Kind, string> = { wrong: 'Wrong', missed: 'Missed' }
type Hole = { kind: Kind; seconds: number; claim: string; problem: string; question: string }
type Review = { verdict: string; suggestions: string; ready: boolean; holes: Hole[] }
type Result = { duration: number; segments: Segment[]; breaks: number[]; review: Review }
// What was already recorded when the student chose to continue instead of starting again.
type Prior = { duration: number; segments: Segment[]; breaks: number[]; snapshots: Snapshot[] }
// Draw on the built-in board, or point a webcam at a real one.
type Mode = 'board' | 'camera'
type Phase = 'idle' | 'recording' | 'reviewing' | 'reviewed' | 'submitted'
const limitSeconds = 180
// One is kept back for the board as it stands when the recording stops.
const maxSnapshots = 8
// Longest edge, in pixels, of a webcam frame sent as a snapshot.
const frameMaxEdge = 1568
// A silence is recorded for this long, then left out until sound returns.
const silenceSeconds = 3
// Root-mean-square level below which the microphone counts as silent. Kept low
// so quiet speech is never dropped; browsers already suppress background noise.
const silenceLevel = .008
// Bars in the voice wave; one is added every 50 ms, so it shows the last 1.4 seconds.
const waveBars = 28
const now = () => performance.now()
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const errorText = (error: unknown) => error instanceof Error ? error.name === 'TimeoutError' ? 'The review took too long. Please retry.' : error.message : 'The request failed. Please retry.'
function base64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.onerror = () => reject(new Error('The recording could not be read. Record again.'))
    reader.readAsDataURL(blob)
  })
}

// The fetcher is replaceable so the tool can be previewed without an account.
export function SpokenExplanation({ fetcher = accountFetch }: { fetcher?: typeof accountFetch }) {
  const [topic, setTopic] = useState('')
  const [status, setStatus] = useState<{ configured: boolean } | null>(null)
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [mode, setMode] = useState<Mode>('board')
  const [camera, setCamera] = useState<MediaStream | null>(null)
  const cameraRef = useRef<MediaStream | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [quiet, setQuiet] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  // The last review, kept at hand while the student records again.
  const [feedback, setFeedback] = useState<Review | null>(null)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  // Questions still to cover; the student removes each one once it is explained.
  const [questions, setQuestions] = useState<{ kind: Kind; question: string }[]>([])
  const [prior, setPrior] = useState<Prior | null>(null)
  const [preview, setPreview] = useState('')
  const board = useRef<WhiteboardHandle>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const startedAt = useRef(0)
  const shots = useRef<Snapshot[]>([])
  const discard = useRef(false)
  const gaps = useRef<Gap[]>([])
  const listening = useRef(() => {})
  const wave = useRef<HTMLSpanElement>(null)
  const request = useRef<AbortController | null>(null)
  const stopRef = useRef(() => {})

  useEffect(() => {
    const controller = new AbortController()
    fetcher('/api/developer/explanation', { signal: controller.signal }).then(response => response.json()).then(setStatus).catch(() => {})
    return () => { controller.abort(); request.current?.abort(); discard.current = true; listening.current(); cameraRef.current?.getTracks().forEach(track => track.stop()); if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop() }
  }, [fetcher])

  useEffect(() => { if (video.current) video.current.srcObject = camera }, [camera, mode])

  useEffect(() => {
    if (phase !== 'recording') return
    const timer = setInterval(() => {
      const seconds = (now() - startedAt.current) / 1000
      setElapsed(seconds)
      if (seconds >= limitSeconds) stopRef.current()
    }, 250)
    return () => clearInterval(timer)
  }, [phase])

  // A snapshot message is momentary; left up, it would hide the silence message.
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4000)
    return () => clearTimeout(timer)
  }, [notice])

  // The board reports nothing when it is empty; an unchanged board is skipped here.
  function frame() {
    const source = video.current
    if (!source?.videoWidth) return undefined
    const scale = Math.min(1, frameMaxEdge / Math.max(source.videoWidth, source.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(source.videoWidth * scale); canvas.height = Math.round(source.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
    // Photographs stay far smaller as JPEG than as PNG.
    return canvas.toDataURL('image/jpeg', .85)
  }
  function stopCamera() {
    cameraRef.current?.getTracks().forEach(track => track.stop())
    cameraRef.current = null; setCamera(null)
  }
  async function choose(next: Mode) {
    if (next === mode) return
    setError(''); setNotice('')
    if (next === 'board') { stopCamera(); setMode('board'); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'environment' } })
      cameraRef.current = stream; setCamera(stream); setMode('camera')
    } catch (reason) { setError(reason instanceof DOMException && reason.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it in your browser settings.' : 'No camera is available.') }
  }
  function capture(seconds: number) {
    const image = mode === 'camera' ? frame() : board.current?.snapshot()?.image
    if (!image) return 'empty'
    if (shots.current.at(-1)?.image === image) return 'unchanged'
    if (shots.current.length >= maxSnapshots) return 'full'
    shots.current = [...shots.current, { seconds, image }]
    setSnapshots(shots.current)
    return 'taken'
  }
  function takeSnapshot() {
    if (phase !== 'recording') return
    if (shots.current.length >= maxSnapshots - 1) { setNotice(`${maxSnapshots - 1} snapshots is the limit. The final board is added when you stop.`); return }
    const seconds = (prior?.duration ?? 0) + (now() - startedAt.current) / 1000
    const outcome = capture(seconds)
    setNotice(outcome === 'taken' ? `Snapshot ${shots.current.length} at ${clock(seconds)}` : outcome === 'empty' ? mode === 'camera' ? 'The camera is not ready.' : 'The board is empty.' : 'The board has not changed since the last snapshot.')
  }
  async function record() {
    if (phase !== 'idle' || !status?.configured) return
    setError(''); setNotice('')
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) }
    catch (reason) { setError(reason instanceof DOMException && reason.name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it in your browser settings to record.' : 'No microphone is available.'); return }
    const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type))
    // Speech stays clear at this rate, and three minutes stays well under the upload limit.
    const next = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 })
    const chunks: Blob[] = []
    next.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    // Listen to the microphone level and pause the recorder through long
    // silences. Paused time is absent from the audio, so each gap is noted to
    // put transcript times back on the clock the snapshots use.
    const audio = new AudioContext()
    const analyser = audio.createAnalyser()
    analyser.fftSize = 1024
    audio.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let lastSound = now(), pausedAt = 0, removed = 0
    const closeGap = () => {
      if (!pausedAt) return
      gaps.current.push({ at: (pausedAt - startedAt.current) / 1000 - removed, seconds: (now() - pausedAt) / 1000 })
      removed += (now() - pausedAt) / 1000; pausedAt = 0
    }
    const levels: number[] = []
    const meter = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      const level = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
      // Draw the wave straight to the page; a render every 50 ms would be wasteful.
      levels.push(level)
      if (levels.length > waveBars) levels.shift()
      const bars = wave.current?.children
      for (let index = 0; bars && index < bars.length; index++) {
        const value = levels[levels.length - bars.length + index]
        const bar = bars[index] as HTMLElement
        // The square root lifts quiet speech so it is visible beside loud speech.
        bar.style.height = `${value === undefined ? 10 : Math.max(10, Math.min(100, Math.sqrt(value / .2) * 100))}%`
        bar.classList.toggle('is-heard', value !== undefined && value >= silenceLevel)
      }
      if (level >= silenceLevel) {
        lastSound = now()
        if (next.state === 'paused') { next.resume(); closeGap(); setQuiet(false) }
      } else if (next.state === 'recording' && now() - lastSound >= silenceSeconds * 1000) {
        next.pause(); pausedAt = now(); setQuiet(true)
      }
    }, 50)
    listening.current = () => { clearInterval(meter); closeGap(); void audio.close().catch(() => {}); listening.current = () => {} }
    next.onstop = () => {
      stream.getTracks().forEach(track => track.stop())
      if (discard.current) return
      void review(new Blob(chunks, { type: next.mimeType }), shots.current, gaps.current)
    }
    shots.current = prior?.snapshots ?? []; gaps.current = []; setSnapshots(shots.current); setElapsed(0); setQuiet(false); discard.current = false
    recorder.current = next; startedAt.current = now()
    next.start(); setPhase('recording')
  }
  function stop() {
    if (!recorder.current || recorder.current.state === 'inactive') return
    capture((prior?.duration ?? 0) + (now() - startedAt.current) / 1000)
    listening.current()
    setNotice(''); setQuiet(false); setPhase('reviewing'); recorder.current.stop()
  }
  useEffect(() => { stopRef.current = stop })
  async function review(audio: Blob, taken: Snapshot[], skipped: Gap[]) {
    request.current = new AbortController()
    try {
      const response = await fetcher('/api/developer/explanation', {
        method: 'POST', headers: { ...aiHeaders(), 'Content-Type': 'application/json' },
        signal: AbortSignal.any([request.current.signal, AbortSignal.timeout(150_000)]),
        body: JSON.stringify({ topic: topic.trim(), mimeType: audio.type.split(';')[0], audio: await base64(audio), snapshots: taken, gaps: skipped, ...(prior ? { prior: { duration: prior.duration, segments: prior.segments, breaks: prior.breaks } } : {}) }),
      })
      let data
      try { data = await response.json() } catch { throw new Error('Could not reach the API. Start the app with npm run dev.') }
      if (!response.ok) throw new Error(data.error || 'The request failed. Please retry.')
      setResult(data as Result); setPhase('reviewed')
    } catch (reason) {
      if (request.current?.signal.aborted) return
      setError(errorText(reason)); setPhase('idle')
    }
  }
  // With `continued`, the next recording is added to what was already said.
  function reset(keep: Review | null = null, continued: Prior | null = null) {
    request.current?.abort()
    if (keep !== feedback) setQuestions(keep?.holes.map(hole => ({ kind: hole.kind, question: hole.question })) ?? [])
    setFeedback(keep); setFeedbackOpen(false); setPreview(''); setPrior(continued)
    shots.current = continued?.snapshots ?? []; setSnapshots(shots.current); setResult(null); setElapsed(0); setError(''); setNotice(''); setQuiet(false); setPhase('idle')
  }
  function close() {
    if (recorder.current && recorder.current.state !== 'inactive') { discard.current = true; listening.current(); recorder.current.stop() }
    if (phase === 'recording' || phase === 'reviewing') reset(feedback, prior)
    stopCamera(); setMode('board'); setOpen(false)
  }

  const timeline = result ? [
    ...result.breaks.map(seconds => ({ seconds, text: '', image: '', resumed: true })),
    ...result.segments.map(item => ({ seconds: item.start, text: item.text, image: '', resumed: false })),
    ...snapshots.map(item => ({ seconds: item.seconds, text: '', image: item.image, resumed: false })),
  ].sort((a, b) => a.seconds - b.seconds) : []
  const holes = (kind: Kind) => result?.review.holes.filter(hole => hole.kind === kind) ?? []
  const recording = phase === 'recording'

  return <div className="explain-setup">
    <label htmlFor="explain-topic">Topic</label>
    <input id="explain-topic" value={topic} maxLength={300} placeholder="e.g. Ohm’s law" onChange={event => setTopic(event.target.value)} />
    <button type="button" className="send-button" disabled={!topic.trim()} onClick={() => { setMounted(true); setOpen(true) }}>Open whiteboard</button>
    <p className="developer-config-note">Recordings stop at 3 minutes. Silences longer than 3 seconds are left out. The audio goes to Deepgram for transcription and is not saved.</p>
    {status?.configured === false && <p className="developer-warning">Set DEEPGRAM_API_KEY in backend/.env, then restart the app.</p>}
    {mounted && createPortal(<div className="explain-board board-fullscreen" hidden={!open} role="dialog" aria-modal="true" aria-label={`Spoken explanation: ${topic.trim()}`}>
      <div className="explain-board-area">
        <div className="explain-drawing" hidden={mode !== 'board'}><Whiteboard ref={board} open={open && mode === 'board'} /></div>
        {mode === 'camera' && <video ref={video} className="explain-camera" autoPlay playsInline muted aria-label="Webcam" />}
        <div className="explain-modes" role="group" aria-label="Snapshot source">
          <button type="button" aria-pressed={mode === 'board'} onClick={() => void choose('board')}>Whiteboard</button>
          <button type="button" aria-pressed={mode === 'camera'} onClick={() => void choose('camera')}>Webcam</button>
        </div>
        {feedback && (phase === 'idle' || recording) && <div className={mode === 'camera' ? 'explain-feedback is-camera' : 'explain-feedback'}>
          <button type="button" className="explain-feedback-toggle" aria-expanded={feedbackOpen} aria-controls="explain-feedback" onClick={() => setFeedbackOpen(value => !value)}>{feedbackOpen ? 'Hide feedback' : 'Feedback'}</button>
          <ul id="explain-feedback" className={feedbackOpen ? 'is-open' : undefined} inert={!feedbackOpen}>
            <li><h3>Suggestions</h3><p>{feedback.suggestions}</p></li>
            {(['wrong', 'missed'] as const).flatMap(kind => questions.filter(item => item.kind === kind)).map(item => <li key={item.question} className={`explain-feedback-question is-${item.kind}`}>
              <div><span className="explain-kind">{kindLabels[item.kind]}</span><p>{item.question}</p></div>
              <button type="button" aria-label={`Remove question: ${item.question}`} onClick={() => setQuestions(current => current.filter(other => other !== item))}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
            </li>)}
          </ul>
        </div>}
        <button type="button" className="explain-close" onClick={close}>Close</button>
        {(phase === 'idle' || recording) && <div className={mode === 'camera' ? 'explain-controls is-camera' : 'explain-controls'}>
          {(notice || error || quiet) && <p className={error ? 'explain-notice is-error' : 'explain-notice'} role={error ? 'alert' : 'status'}>{error || notice || 'Silence is not being recorded.'}</p>}
          <div className="explain-buttons">
            {recording
              ? <button type="button" className="explain-record is-recording" aria-label="Stop recording" onClick={stop}><span className="explain-dot" aria-hidden="true" /><span className="explain-time">{clock(elapsed)} / {clock(limitSeconds)}</span></button>
              : <button type="button" className="explain-record" disabled={!status?.configured} onClick={() => void record()}><span className="explain-dot" aria-hidden="true" />{prior ? `Continue from ${clock(prior.duration)}` : 'Start'}</button>}
            {recording && <button type="button" className="explain-snapshot explain-emerge" onClick={takeSnapshot}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
              Snapshot{snapshots.length > 0 && <span className="explain-count" aria-label={`${snapshots.length} taken`}>{snapshots.length}</span>}
            </button>}
            {recording && <span ref={wave} className="explain-wave explain-emerge" aria-hidden="true">{Array.from({ length: waveBars }, (_, index) => <i key={index} />)}</span>}
          </div>
        </div>}
      </div>
      {phase !== 'idle' && !recording && <aside className="explain-review" aria-label="Review">
        {phase === 'reviewing' && <LoadingAnimation label="Transcribing and reviewing" delayMs={0} />}
        {result && <>
          <div className="explain-review-scroll">
            <h2>{topic.trim()}</h2>
            <p className="explain-verdict">{result.review.verdict}</p>
            <h3>Suggestions</h3>
            <p>{result.review.suggestions}</p>
            {!result.review.holes.length && <><h3>Holes</h3><p className="explain-muted">None found.</p></>}
            {(['wrong', 'missed'] as const).map(kind => holes(kind).length > 0 && <section key={kind} className={`explain-kind-section is-${kind}`}>
              <h3><span className="explain-kind">{kindLabels[kind]}</span><span>{holes(kind).length}</span></h3>
              <ol className="explain-holes">{holes(kind).map((hole, index) => <li key={index}>
                {kind === 'wrong' ? <><span className="explain-stamp">{clock(hole.seconds)}</span><blockquote>{hole.claim}</blockquote></> : <p className="explain-missing">{hole.claim}</p>}
                <p>{hole.problem}</p>
                <p className="explain-question">{hole.question}</p>
              </li>)}</ol>
            </section>)}
            <h3>Recording <span>{clock(result.duration)}</span></h3>
            <ol className="explain-timeline">{timeline.map((item, index) => <li key={index} className={item.resumed ? 'explain-break' : undefined}>
              <span className="explain-stamp">{clock(item.seconds)}</span>
              {item.resumed ? <p>Continued after feedback</p> : item.image
                ? <button type="button" className="explain-thumb" aria-label={`Enlarge snapshot at ${clock(item.seconds)}`} onMouseEnter={() => setPreview(item.image)} onMouseLeave={() => setPreview('')} onFocus={() => setPreview(item.image)} onBlur={() => setPreview('')}><img src={item.image} alt="" /></button>
                : <p>{item.text}</p>}
            </li>)}</ol>
          </div>
          <footer>
            {phase === 'submitted'
              ? <><p className="explain-muted" role="status">Submitted. This draft does not save or grade it.</p><button type="button" className="explain-secondary" onClick={() => reset()}>Start over</button></>
              : <><button type="button" className="explain-secondary" onClick={() => reset(result.review)}>Record again</button><button type="button" className="explain-secondary" onClick={() => reset(result.review, { duration: result.duration, segments: result.segments, breaks: result.breaks, snapshots })}>Continue recording</button><button type="button" className="send-button" onClick={() => setPhase('submitted')}>Submit</button></>}
          </footer>
        </>}
      </aside>}
      {preview && <div className="explain-preview"><img src={preview} alt="" /></div>}
    </div>, document.body)}
  </div>
}
