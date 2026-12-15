import { AIError } from './providers/LanguageModelProvider.js';

// Speech-to-text through Deepgram's prerecorded API. The key stays on the server.
export const transcriptionHelp = 'Set DEEPGRAM_API_KEY in backend/.env, then restart the app.';
export const audioTypes = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav'];

export function transcriptionStatus(env = process.env) {
  return { configured: Boolean(env.DEEPGRAM_API_KEY), model: env.DEEPGRAM_MODEL || 'nova-3' };
}

// Returns { duration, segments: [{ start, end, text }] } with times in seconds.
export async function transcribe({ audio, mimeType, keyterms = [], signal }, { env = process.env, fetcher = fetch } = {}) {
  const { configured, model } = transcriptionStatus(env);
  if (!configured) throw new AIError(transcriptionHelp, 503);
  const url = new URL('https://api.deepgram.com/v1/listen');
  url.searchParams.set('model', model);
  url.searchParams.set('smart_format', 'true');
  // Utterances split the speech at pauses, which gives each passage its own time.
  url.searchParams.set('utterances', 'true');
  for (const term of keyterms) url.searchParams.append('keyterm', term);
  const timeout = AbortSignal.timeout(60_000);
  let response;
  try {
    response = await fetcher(url, {
      method: 'POST', body: audio, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}`, 'Content-Type': mimeType },
    });
  } catch (error) {
    if (error.name === 'TimeoutError') throw new AIError('Transcription took too long. Please retry.', 504);
    if (error.name === 'AbortError') throw error;
    throw new AIError('Could not reach Deepgram. Please retry.', 502);
  }
  if (response.status === 401 || response.status === 403) throw new AIError('Deepgram rejected the API key. Check DEEPGRAM_API_KEY in backend/.env.', 502);
  if (response.status === 402) throw new AIError('The Deepgram account is out of credit.', 502);
  if (!response.ok) throw new AIError('Deepgram could not transcribe the recording. Please retry.', 502);
  let data;
  try { data = await response.json(); } catch { throw new AIError('Deepgram returned an unreadable response. Please retry.', 502); }
  const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
  const duration = time(data?.metadata?.duration);
  let segments = (Array.isArray(data?.results?.utterances) ? data.results.utterances : [])
    .filter(item => typeof item?.transcript === 'string' && item.transcript.trim())
    .map(item => ({ start: time(item.start), end: time(item.end), text: item.transcript.trim() }));
  const whole = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  if (!segments.length && typeof whole === 'string' && whole.trim()) segments = [{ start: 0, end: duration, text: whole.trim() }];
  if (!segments.length) throw new AIError('No speech was heard in the recording. Check your microphone and record again.', 422);
  return { duration: duration || segments.at(-1).end, segments };
}

// Live dictation: the browser streams the microphone straight to Deepgram with
// a token that only opens a connection for the next 30 seconds.
export async function dictationAccess({ signal } = {}, { env = process.env, fetcher = fetch } = {}) {
  const { configured, model } = transcriptionStatus(env);
  if (!configured) throw new AIError('Dictation is not set up yet.', 503);
  const timeout = AbortSignal.timeout(10_000);
  let response;
  try {
    response = await fetcher('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST', body: JSON.stringify({ ttl_seconds: 30 }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}`, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new AIError('Could not start dictation. Please retry.', 502);
  }
  // A key below Member level can transcribe recordings but cannot grant tokens.
  if (response.status === 401 || response.status === 403) throw new AIError('Dictation is not available. The Deepgram key needs Member access.', 502);
  let data;
  try { data = response.ok ? await response.json() : null; } catch { data = null; }
  if (typeof data?.access_token !== 'string' || !data.access_token) throw new AIError('Could not start dictation. Please retry.', 502);
  const url = new URL('wss://api.deepgram.com/v1/listen');
  url.searchParams.set('model', model);
  url.searchParams.set('smart_format', 'true');
  url.searchParams.set('interim_results', 'true');
  return { token: data.access_token, url: url.href };
}
