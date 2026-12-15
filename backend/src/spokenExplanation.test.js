import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createApiServer } from './server.js';
import { testAuthorization, testAccountService } from './accessTestHelper.js';
import { dictationAccess, transcribe } from './transcription.js';
import { explanationMessages, restoreTimes, validateExplanation, validateReview } from './spokenExplanation.js';

const png = `data:image/png;base64,${Buffer.from('board').toString('base64')}`;
const recording = { topic: 'Ohm\'s law', mimeType: 'audio/webm', audio: Buffer.from('sound').toString('base64'), snapshots: [{ seconds: 40, image: png }, { seconds: 5, image: png }] };
const deepgram = { metadata: { duration: 62.4 }, results: { utterances: [{ start: 1.2, end: 9, transcript: ' Voltage is current times resistance. ' }, { start: 30, end: 41, transcript: 'So doubling the resistance doubles the current.' }] } };

async function invoke(server, { body, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  Object.assign(req, { method, url: '/api/developer/explanation', headers: { authorization: testAuthorization, host: 'localhost:3001', origin: 'http://localhost:5173', 'content-type': 'application/json' } });
  return new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, data: JSON.parse(body) }); } }));
}

test('transcribe sends the audio to Deepgram and returns timed segments', async () => {
  let call;
  const result = await transcribe({ audio: Buffer.from('sound'), mimeType: 'audio/webm', keyterms: ['Ohm\'s law'] }, { env: { DEEPGRAM_API_KEY: 'test-only' }, fetcher: async (url, init) => { call = { url, init }; return Response.json(deepgram); } });
  assert.equal(call.url.origin + call.url.pathname, 'https://api.deepgram.com/v1/listen');
  assert.equal(call.url.searchParams.get('model'), 'nova-3');
  assert.equal(call.url.searchParams.get('utterances'), 'true');
  assert.deepEqual(call.url.searchParams.getAll('keyterm'), ['Ohm\'s law']);
  assert.equal(call.init.headers.Authorization, 'Token test-only');
  assert.equal(call.init.headers['Content-Type'], 'audio/webm');
  assert.deepEqual(result, { duration: 62.4, segments: [{ start: 1.2, end: 9, text: 'Voltage is current times resistance.' }, { start: 30, end: 41, text: 'So doubling the resistance doubles the current.' }] });
});

test('transcribe reports a missing key, a rejected key and silence without leaking upstream text', async () => {
  const run = (env, response) => transcribe({ audio: Buffer.from('x'), mimeType: 'audio/webm' }, { env, fetcher: async () => response });
  await assert.rejects(run({}, null), { status: 503, message: /DEEPGRAM_API_KEY/ });
  await assert.rejects(run({ DEEPGRAM_API_KEY: 'k' }, new Response('{"err_msg":"secret detail"}', { status: 401 })), error => error.status === 502 && !error.message.includes('secret'));
  await assert.rejects(run({ DEEPGRAM_API_KEY: 'k' }, Response.json({ results: { utterances: [], channels: [{ alternatives: [{ transcript: '' }] }] } })), { status: 422 });
});

test('explanation input is validated and ordered in time with its snapshots', () => {
  const input = validateExplanation(recording);
  assert.deepEqual(input.snapshots.map(item => item.seconds), [5, 40]);
  assert.deepEqual(validateExplanation({ ...recording, snapshots: [{ seconds: 1, image: png.replace('image/png', 'image/jpeg') }] }).snapshots, [{ seconds: 1, mimeType: 'image/jpeg', data: Buffer.from('board').toString('base64') }]);
  assert.throws(() => validateExplanation({ ...recording, topic: ' ' }), /topic/);
  assert.throws(() => validateExplanation({ ...recording, mimeType: 'video/mp4' }), /audio/);
  assert.throws(() => validateExplanation({ ...recording, snapshots: [{ seconds: 1, image: 'data:image/svg+xml;base64,AAAA' }] }), /snapshot/);
  assert.throws(() => validateExplanation({ ...recording, snapshots: Array(9).fill({ seconds: 1, image: png }) }), /up to 8/);
  const [message] = explanationMessages(input, { duration: 62.4, segments: [{ start: 1.2, end: 9, text: 'First.' }, { start: 30, end: 41, text: 'Second.' }] });
  assert.deepEqual(message.content.map(block => block.type === 'image' ? 'image' : block.text.split('\n')[0]), ['Topic: Ohm\'s law', '[0:01] First.', '[0:05] Whiteboard at this moment:', 'image', '[0:30] Second.', '[0:40] Whiteboard at this moment:', 'image']);
});

test('transcript times are restored across silences left out of the audio', () => {
  // Ten seconds of silence was dropped at 4s of audio, and five more at 12s.
  const gaps = [{ at: 4, seconds: 10 }, { at: 12, seconds: 5 }];
  const restored = restoreTimes({ duration: 20, segments: [{ start: 1, end: 3.5, text: 'a' }, { start: 4, end: 9, text: 'b' }, { start: 12.5, end: 20, text: 'c' }] }, gaps);
  assert.deepEqual(restored, { duration: 35, segments: [{ start: 1, end: 3.5, text: 'a' }, { start: 14, end: 19, text: 'b' }, { start: 27.5, end: 35, text: 'c' }] });
  assert.deepEqual(restoreTimes({ duration: 5, segments: [{ start: 1, end: 2, text: 'a' }] }).segments[0].start, 1);
  assert.deepEqual(validateExplanation({ ...recording, gaps: [{ at: 9, seconds: 2 }, { at: 1, seconds: 4 }] }).gaps.map(gap => gap.at), [1, 9]);
  assert.throws(() => validateExplanation({ ...recording, gaps: [{ at: -1, seconds: 2 }] }), /could not be read/);
});

test('review output is bounded to the recording and is never ready while holes remain', () => {
  const review = validateReview({ verdict: ' Weak. ', suggestions: ' Slow down. ', ready: true, holes: [{ kind: 'missed', seconds: 500, claim: 'c', problem: 'p', question: 'q' }] }, 62.4);
  assert.deepEqual(review, { verdict: 'Weak.', suggestions: 'Slow down.', ready: false, holes: [{ kind: 'missed', seconds: 62.4, claim: 'c', problem: 'p', question: 'q' }] });
  assert.throws(() => validateReview({ verdict: 'Weak.', suggestions: 'x', ready: false, holes: [{ kind: 'other', seconds: 1, claim: 'c', problem: 'p', question: 'q' }] }, 10), /unreadable/);
  assert.throws(() => validateReview({ verdict: '', suggestions: 'x', ready: true, holes: [] }, 10), /unreadable/);
  assert.throws(() => validateReview({ verdict: 'Fine.', ready: true, holes: [] }, 10), /unreadable/);
});

test('explanation endpoint reports setup, then returns the transcript and review', async t => {
  const unconfigured = createApiServer({ accountService: testAccountService(), chatgpt: null, env: { ANTHROPIC_API_KEY: 'test-only' }, query: () => ({}) });
  t.after(() => unconfigured.close());
  assert.deepEqual((await invoke(unconfigured)).data, { configured: false, model: 'nova-3' });
  assert.equal((await invoke(unconfigured, { body: recording })).status, 503);
  let asked;
  const server = createApiServer({
    accountService: testAccountService(), chatgpt: null, env: { ANTHROPIC_API_KEY: 'test-only', DEEPGRAM_API_KEY: 'test-only' },
    transcriber: async input => { assert.equal(input.audio.toString(), 'sound'); return { duration: 52.4, segments: [{ start: 20, end: 31, text: 'So doubling the resistance doubles the current.' }] }; },
    query: (instructions, messages, response) => { asked = { instructions, messages, response }; return { verdict: 'The relationship is stated backwards.', suggestions: 'Say which quantity you hold fixed before each claim.', ready: false, holes: [{ kind: 'wrong', seconds: 30, claim: 'doubling the resistance doubles the current', problem: 'The direction of the dependence is wrong.', question: 'At fixed voltage, what happens to the current when resistance rises?' }] }; },
  });
  t.after(() => server.close());
  assert.equal((await invoke(server, { body: { ...recording, audio: 'not base64!' } })).status, 400);
  const result = await invoke(server, { body: { ...recording, gaps: [{ at: 10, seconds: 10 }] } });
  assert.equal(result.status, 200);
  assert.equal(asked.response.name, 'review_spoken_explanation');
  assert.equal(asked.messages[0].content.filter(block => block.type === 'image').length, 2);
  assert.equal(result.data.segments.length, 1);
  assert.equal(result.data.segments[0].start, 30);
  assert.equal(result.data.duration, 62.4);
  assert.equal(result.data.review.holes[0].seconds, 30);
  assert.equal(result.data.review.ready, false);
  assert.equal(result.data.review.suggestions, 'Say which quantity you hold fixed before each claim.');
});

test('a continued recording follows the earlier one and tells the examiner where it resumed', async t => {
  let asked;
  const server = createApiServer({
    accountService: testAccountService(), chatgpt: null, env: { ANTHROPIC_API_KEY: 'test-only', DEEPGRAM_API_KEY: 'test-only' },
    transcriber: async () => ({ duration: 10, segments: [{ start: 2, end: 8, text: 'At fixed voltage the current halves.' }] }),
    query: (instructions, messages) => { asked = messages; return { verdict: 'Repaired.', suggestions: 'Keep stating what is fixed.', ready: true, holes: [] }; },
  });
  t.after(() => server.close());
  const prior = { duration: 62.4, breaks: [20], segments: [{ start: 30, end: 41, text: 'So doubling the resistance doubles the current.' }] };
  const result = await invoke(server, { body: { ...recording, prior } });
  assert.equal(result.status, 200);
  assert.equal(result.data.duration, 72.4);
  assert.deepEqual(result.data.breaks, [20, 62.4]);
  assert.deepEqual(result.data.segments.map(item => item.start), [30, 64.4]);
  const text = asked[0].content.filter(block => block.type === 'text').map(block => block.text);
  assert.ok(text.indexOf('[1:02] The student read your earlier review and continued the explanation from here.') < text.indexOf('[1:04] At fixed voltage the current halves.'));
  assert.equal((await invoke(server, { body: { ...recording, prior: { duration: 5, segments: [{ start: 0, end: 1, text: '' }] } } })).status, 400);
  assert.deepEqual((await invoke(server, { body: recording })).data.breaks, []);
});

test('dictation grants a short-lived token and never returns the key', async () => {
  let call;
  const env = { DEEPGRAM_API_KEY: 'test-only' };
  const access = await dictationAccess({}, { env, fetcher: async (url, init) => { call = { url, init }; return Response.json({ access_token: 'short', expires_in: 30 }); } });
  assert.equal(call.url, 'https://api.deepgram.com/v1/auth/grant');
  assert.equal(call.init.headers.Authorization, 'Token test-only');
  assert.deepEqual(JSON.parse(call.init.body), { ttl_seconds: 30 });
  assert.equal(access.token, 'short');
  const url = new URL(access.url);
  assert.equal(url.origin + url.pathname, 'wss://api.deepgram.com/v1/listen');
  assert.equal(url.searchParams.get('interim_results'), 'true');
  assert.ok(!JSON.stringify(access).includes('test-only'));
  await assert.rejects(dictationAccess({}, { env: {} }), { status: 503 });
  await assert.rejects(dictationAccess({}, { env, fetcher: async () => new Response('{"err_msg":"secret detail"}', { status: 403 }) }), error => error.status === 502 && !error.message.includes('secret'));
  await assert.rejects(dictationAccess({}, { env, fetcher: async () => Response.json({}) }), { status: 502 });

  const server = createApiServer({ chatgpt: null, env: {}, accountService: testAccountService('student'), dictation: async () => ({ token: 'short', url: 'wss://api.deepgram.com/v1/listen' }) });
  const request = method => { const req = Readable.from(method === 'POST' ? ['{}'] : []); Object.assign(req, { method, url: '/api/dictation', headers: { authorization: testAuthorization, host: 'localhost:3001', origin: 'http://localhost:5173', 'content-type': 'application/json' } }); return new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, data: JSON.parse(body) }); } })); };
  assert.deepEqual(await request('POST'), { status: 200, data: { token: 'short', url: 'wss://api.deepgram.com/v1/listen' } });
  assert.equal((await request('GET')).status, 404);
});
