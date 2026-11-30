import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { chat } from './chat.js';
import { createApiServer } from './server.js';
import { testAuthorization, testAccountService } from './accessTestHelper.js';
import { inlineQuestionStrategies } from './inlineQuestionStrategies.js';

const input = () => ({ level: 'understand', learningType: 'theoretical', topic: 'Motion', aspects: ['Explain motion after contact ends'], messages: [{ role: 'assistant', content: 'What happens after the push ends?' }, { role: 'user', content: 'The stored push gradually runs out, so the puck slows.' }] });
function evaluatorResponse(messages, { status = 'supported', invalidQuote = false } = {}) {
  const material = JSON.parse(messages[0].content[0].text);
  const student = material.transcript.findLast(m => m.role === 'user');
  return { reason: 'Current evidence checked.', nextEvidenceObjective: status === 'supported' ? '' : 'Distinguish motion from a continuing interaction.', judgments: material.definitions.map(d => ({ criterionId: d.id, status, result: 'correct', reasoning: 'valid', opportunity: 'fair', reason: 'Checked the exact learner claim.', abstentionReason: '', observations: [{ messageId: student.messageId, quote: invalidQuote ? 'Invented evidence.' : student.content }], contradictions: [] })) };
}
function plan(request) {
  return { strategyId: 'remove-condition', rationale: 'Examine persistence after contact ends.', plan: { targetMessageIndex: 1, targetQuote: request.messages[1].content, rubricItem: request.aspects[0], objective: 'Distinguish continued motion from continuing contact.', scenario: 'A puck moves on a horizontal frictionless surface after the hand lets go.', assumptions: ['No horizontal external interaction'], heldFixed: ['Surface and puck'], varied: ['Contact with the hand'], construction: 'Ask about the claimed cause after contact ends.', prerequisitesSatisfied: 'The learner discusses motion after a push.', limitations: ['One answer is not a stable belief.'], responseSignals: [{ hypothesis: 'Stored push', responsePattern: 'Push runs out.', interpretation: 'Investigate the stored-push hypothesis.' }, { hypothesis: 'No continuing influence', responsePattern: 'Motion continues.', interpretation: 'Ask for evidence of the relationship.' }] } };
}

test('strategy shortlist prioritizes evidence operations and can omit strategy selection', () => {
  const request = input();
  const options = inlineQuestionStrategies(request, {
    objective: 'Compare the result under a changed condition and explain why.',
    blockers: ['transfer_check_needed'],
  });
  assert.deepEqual(options.strategyIds, ['controlled-comparison', 'boundary-case', 'method-applicability']);
  assert.match(options.instructions, /strategyId must be one of \["controlled-comparison","boundary-case","method-applicability","none"\]/);
  // The cached prompt prefix holds the tool schema and catalog rules, so neither may follow the shortlist.
  const other = inlineQuestionStrategies(request, { objective: 'Explain why the mechanism works.' });
  assert.notDeepEqual(other.strategyIds, options.strategyIds);
  assert.deepEqual(other.property, options.property);
  assert.equal(other.catalog, options.catalog);
  assert.doesNotMatch(options.catalog, /Reviewed strategies/);
  assert.throws(() => options.validate({ strategyId: other.strategyIds.find(id => !options.strategyIds.includes(id)), rationale: 'Outside the shortlist.', targetQuote: request.messages[1].content, rubricItem: request.aspects[0] }), /compatible with the active level/);
  assert.equal(inlineQuestionStrategies(request, { objective: 'Continue the lesson.' }), null);
});

test('ordinary chat chooses a catalog strategy and generates its question in the same call', async () => {
  const request = input(), calls = [];
  const result = await chat(request, async (instructions, messages, tool) => {
    calls.push(tool.name);
    if (tool.name === 'evaluate_refined') return evaluatorResponse(messages, { status: 'flawed' });
    assert.ok(tool.schema.required.includes('strategyChoice'));
    assert.match(instructions, /Reviewed strategies:/);
    assert.match(instructions, /Remove a condition|remove-condition/);
    assert.match(instructions, /At Understand, ask about meanings/);
    assert.match(instructions, /No separate planning call/);
    return { message: 'In your explanation, what keeps acting on the puck after contact ends?', expression: 'confused', strategyChoice: { strategyId: 'remove-condition', rationale: 'Examine the claimed remaining influence after contact ends.', targetQuote: request.messages[1].content, rubricItem: request.aspects[0] } };
  });
  assert.deepEqual(calls, ['evaluate_refined', 'reply_to_teacher']);
  assert.equal(result.learnerModel.strategyId, 'remove-condition');
  assert.equal(result.learnerModel.selectionMethod, 'inline_response');
  assert.equal(result.learnerModel.coverageGap, null);
  assert.equal(result.assessment.complete, false);
});

test('inline strategy discards fabricated grounding without retrying a valid question', async () => {
  const calls = [];
  const result = await chat(input(), async (instructions, messages, tool) => {
    calls.push(tool.name);
    if (tool.name === 'evaluate_refined') return evaluatorResponse(messages, { status: 'flawed' });
    return { message: 'What keeps acting after contact ends?', expression: 'attentive', strategyChoice: { strategyId: 'remove-condition', rationale: 'Probe the removal.', targetQuote: 'Invented student statement.', rubricItem: input().aspects[0] } };
  });
  assert.deepEqual(calls, ['evaluate_refined', 'reply_to_teacher']);
  assert.equal(result.message, 'What keeps acting after contact ends?');
  assert.equal(result.learnerModel.strategyId, null);
  assert.equal(result.learnerModel.coverageGap.stage, 'inline_selection');
});

test('ordinary conversation uses one refined primary and never legacy confirmation or shadow', async () => {
  const calls = [];
  const result = await chat(input(), async (_, messages, tool) => {
    calls.push(tool.name);
    assert.equal(tool.name, 'evaluate_refined');
    return evaluatorResponse(messages);
  });
  assert.deepEqual(calls, ['evaluate_refined']);
  assert.equal(result.assessment.complete, true);
  assert.equal(result.assessment.refined.completion.appliedToLearningSession, true);
  assert.equal(result.assessment.refined.completion.finalReview, 'disabled');
  assert.equal(result.assessment.criteria[0].evidence[0].messageIndex, 1);
});

test('explicit strategy learner applies the shared strategy pipeline to an incomplete refined assessment', async () => {
  const request = input();
  const calls = [];
  const result = await chat(request, async (instructions, messages, tool) => {
    calls.push(tool.name);
    if (tool.name === 'evaluate_refined') return evaluatorResponse(messages, { status: 'flawed' });
    if (tool.name === 'select_strategy') return plan(request);
    assert.equal(tool.name, 'reply_to_teacher');
    assert.match(instructions, /Apply the following diagnostic strategy/);
    return { strategyChoice: { strategyId: 'none', rationale: 'No suitable operation for this fixture.', targetQuote: '', rubricItem: '' }, message: 'After the hand loses contact with the puck, what could make its speed change on this frictionless surface?', expression: 'confused' };
  }, undefined, { learner: 'strategy' });
  assert.equal(result.assessment.complete, false);
  assert.equal(result.learnerModel.strategyId, 'remove-condition');
  assert.deepEqual(result.learnerModel.state.evidence, [{ messageIndex: 1, quote: request.messages[1].content }]);
  assert.equal(calls.filter(c => c === 'reply_to_teacher').length, 1, 'Do not generate an unused baseline question');
  assert.deepEqual(calls, ['evaluate_refined', 'select_strategy', 'reply_to_teacher']);
  assert.deepEqual(result.learnerModel.state.understands, []);
  assert.ok(result.learnerModel.state.potentialMisconceptions[0].includes(request.aspects[0]));
});

test('all rubric items remain mandatory and strategy abstention generates one ordinary fallback', async () => {
  const request = { ...input(), criterion: '1. Explain motion after contact ends\n2. Explain zero net force', aspects: ['stale aspect'] };
  let learnerCalls = 0;
  const result = await chat(request, async (_, messages, tool) => {
    if (tool.name === 'evaluate_refined') {
      const value = evaluatorResponse(messages);
      value.judgments[1] = { ...value.judgments[1], status: 'missing', observations: [] };
      return value;
    }
    if (tool.name === 'select_strategy') return { strategyId: 'none', rationale: 'No suitable construction for this evidence.', plan: null };
    assert.equal(tool.name, 'reply_to_teacher');
    learnerCalls++;
    return { strategyChoice: { strategyId: 'none', rationale: 'No suitable operation for this fixture.', targetQuote: '', rubricItem: '' }, message: 'What does zero net force tell you about the puck’s motion?', expression: 'attentive' };
  }, undefined, { learner: 'strategy' });
  assert.equal(result.assessment.complete, false);
  assert.equal(result.assessment.criteria.length, 2);
  assert.equal(result.assessment.criteria[1].status, 'missing');
  assert.equal(result.learnerModel.strategyId, null);
  assert.equal(result.learnerModel.coverageGap.stage, 'selection');
  assert.equal(learnerCalls, 1);
});

test('fabricated citations cannot advance a regular conversation', async () => {
  const result = await chat(input(), async (_, messages, tool) => {
    if (tool.name === 'evaluate_refined') return evaluatorResponse(messages, { invalidQuote: true });
    if (tool.name === 'select_strategy') return { strategyId: 'none', rationale: 'Need evidence.', plan: null };
    return { strategyChoice: { strategyId: 'none', rationale: 'No suitable operation for this fixture.', targetQuote: '', rubricItem: '' }, message: 'What interaction acts on the puck after contact ends?', expression: 'confused' };
  });
  assert.equal(result.assessment.complete, false);
  assert.ok(result.assessment.refined.validationIssues.some(i => i.code === 'invalid_citation'));
});

test('normal chat API activates refined evaluation even when client requests legacy controls', async t => {
  const names = [];
  const server = createApiServer({ accountService: testAccountService(), chatgpt: null, env: { ANTHROPIC_API_KEY: 'test-only' }, query: async (_, messages, tool) => { names.push(tool.name); return evaluatorResponse(messages); } });
  t.after(() => server.close());
  const req = Readable.from([JSON.stringify({ ...input(), evaluator: 'legacy', learner: 'default', shadow: true })]);
  Object.assign(req, { method: 'POST', url: '/api/chat', headers: { authorization: testAuthorization, host: 'localhost:3001', origin: 'http://localhost:5173', 'content-type': 'application/json' } });
  const result = await new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, data: JSON.parse(body) }); } }));
  assert.equal(result.status, 200);
  assert.equal(result.data.assessment.complete, true);
  assert.deepEqual(names, ['evaluate_refined']);
});

test('ordinary chat API sends actual catalog rules and returns a grounded inline strategy in two calls', async t => {
  const request = input(), names = [];
  const { strategies } = await import('./questionStrategies.js');
  const selected = strategies.find(s => s.id === 'remove-condition');
  const server = createApiServer({ accountService: testAccountService(), chatgpt: null, env: { ANTHROPIC_API_KEY: 'test-only' }, query: async (instructions, messages, tool) => {
    names.push(tool.name);
    if (tool.name === 'evaluate_refined') return evaluatorResponse(messages, { status: 'flawed' });
    assert.equal(tool.name, 'reply_to_teacher');
    const records = JSON.parse(instructions.split('Reviewed strategies: ')[1].split('\n')[0]);
    assert.deepEqual(records.find(s => s.id === selected.id).constructionRules, selected.constructionRules);
    assert.ok(records.length > 0 && records.length <= 3);
    assert.ok(instructions.includes(`strategyId must be one of ${JSON.stringify([...records.map(s => s.id), 'none'])}`));
    assert.ok(tool.schema.required.includes('strategyChoice'));
    return { message: 'In your explanation, what keeps acting on the puck after contact ends?', expression: 'confused', strategyChoice: { strategyId: selected.id, rationale: 'Examine the remaining influence after contact ends.', targetQuote: request.messages[1].content, rubricItem: request.aspects[0] } };
  } });
  t.after(() => server.close());
  const req = Readable.from([JSON.stringify({ ...request, learner: 'default' })]);
  Object.assign(req, { method: 'POST', url: '/api/chat', headers: { authorization: testAuthorization, host: 'localhost:3001', origin: 'http://localhost:5173', 'content-type': 'application/json' } });
  const result = await new Promise(resolve => server.emit('request', req, { setHeader() {}, writeHead(status) { this.status = status; }, end(body) { resolve({ status: this.status, data: JSON.parse(body) }); } }));
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(names, ['evaluate_refined', 'reply_to_teacher']);
  assert.equal(result.data.learnerModel.strategyId, selected.id);
  assert.equal(result.data.learnerModel.selectionMethod, 'inline_response');
  assert.equal(result.data.learnerModel.targetQuote, request.messages[1].content);
  assert.equal(result.data.assessment.complete, false);
});
