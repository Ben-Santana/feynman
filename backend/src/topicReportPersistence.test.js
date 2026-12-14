import test from 'node:test';
import assert from 'node:assert/strict';
import { courseFixture, startTopic } from './courses.test.js';
import { createTopicReportService } from './topicReportService.js';

const student = '11111111-1111-4111-8111-111111111111';
const instructor = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const moduleId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const configuration = { version: 1, session: { title: 'Energy', learningType: 'theoretical', concepts: [{ id: 'energy', name: 'Energy', target: 'remember', rubric: { remember: '1. Define energy.\n2. Name its unit.', understand: '', apply: '', analyze: '' } }] } };

async function fixture(t) {
  const f = await courseFixture(t);
  await f.as(instructor);
  const course = await f.one("select * from public.create_course('Physics','open')");
  await f.one('select public.save_course_module($1,$2,$3,$4,0)', [course.id, moduleId, 'Energy', configuration]);
  await f.one('select public.publish_course_module($1,1)', [moduleId]);
  await f.as(student);
  await f.one('select public.join_course($1)', [course.code]);
  const session = await startTopic(f.one, moduleId);
  await f.db.exec('reset role');
  // Admin export is restricted independently of the service role.
  await f.db.query("update public.user_roles set role='admin' where user_id=$1", [other]);
  const client = { async rpc(name, args) {
    try {
      const keys = Object.keys(args);
      const data = await f.one(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) as data`, Object.values(args));
      return { data: data.data };
    } catch (error) { return { error }; }
  }, from(table) {
    const queries = {
      research_participants: ['select student_id,research_code from public.research_participants', {}],
      course_assignments: ['select a.student_id,a.module_id,a.session_id from public.course_assignments a join public.course_modules m on m.id=a.module_id', { 'course_modules.course_id': 'm.course_id', student_id: 'a.student_id', module_id: 'a.module_id' }],
      topic_assessment_events: ["select student_id,session_id,payload->'goals' as goals,payload->'assessment'->'refined'->'judgments' as judgments from public.topic_assessment_events", {}],
    };
    const [base, columns] = queries[table];
    const conditions = [], values = [], order = [];
    async function read(offset, end) {
      const where = conditions.length ? ' where ' + conditions.join(' and ') : '';
      const sort = order.length ? ' order by ' + order.join(',') : '';
      const limit = offset === undefined ? '' : ` limit ${end - offset + 1} offset ${offset}`;
      return { data: (await f.db.query(base + where + sort + limit, values)).rows };
    }
    return {
      select() { return this; },
      eq(column, value) { values.push(value); conditions.push(`${columns[column] || column} = $${values.length}`); return this; },
      in(column, value) { values.push(value); conditions.push(`${column} = any($${values.length}::uuid[])`); return this; },
      order(column) { order.push(columns[column] || column); return this; },
      range: read,
      then(resolve, reject) { return read().then(resolve, reject); },
    };
  } };
  function userClient(user) {
    return { async rpc(name, params) {
      await f.as(user);
      try { return await client.rpc(name, params); }
      finally { await f.db.exec('reset role'); }
    } };
  }
  const service = createTopicReportService(() => client);
  const input = { assignmentSessionId: session.id, assignmentConceptId: 'energy', level: 'remember', messages: [{ role: 'assistant', content: 'Define energy and name its unit.' }, { role: 'user', content: 'Energy is the capacity to do work. Its unit is the joule.' }] };
  const account = { id: student, role: 'student' };
  const assessment = { complete: true, criteria: ['Define energy.', 'Name its unit.'].map(aspect => ({ aspect, status: 'supported', evidence: [{ messageIndex: 1, quote: input.messages[1].content }] })), task: { status: 'supported' }, refined: { evaluatorVersion: 'test', judgments: [1,2].map(i => ({ criterionId: `criterion_${i}`, status: 'supported', result: 'correct', reasoning: 'valid', opportunity: 'fair', reason: 'Correct answer.', abstentionReason: '', observations: [{ messageId: 'u', messageIndex: 1, quote: input.messages[1].content, assistance: 'none' }], contradictions: [], blockers: [] })) } };
  return { ...f, course, session, service, input, account, assessment, userClient };
}

test('server persistence freezes configuration, deduplicates retries, preserves snapshots and checks watermark', async t => {
  const f = await fixture(t);
  const prepared = await f.service.prepare(f.account, f.input);
  assert.equal(await f.service.report(f.account, f.session.id, { save: true, mode: 'completed', onlyIfComplete: true }), null);
  assert.equal(prepared.input.topic, 'Energy'); assert.equal(prepared.input.researchScoring, true);
  const rosterParams = new URLSearchParams({ kind: 'roster', course: f.course.id });
  const admin = { id: other, role: 'admin' };
  const blankRoster = await f.service.export(admin, rosterParams);
  assert.match(blankRoster.content, /"participant_code","name","email","feynman_grade"/);
  assert.ok(blankRoster.content.includes(`"${student}@example.com",""\r\n`));
  const ungradedAssignment = new URLSearchParams(rosterParams);
  ungradedAssignment.set('module', moduleId);
  assert.equal((await f.service.export(admin, ungradedAssignment)).content, '"email","feynman_grade","participant_code","name"\r\n');
  const a = await f.service.record(f.account, prepared, f.assessment, { prompt: 'v1', model: 'm1' });
  const b = await f.service.record(f.account, prepared, { ...f.assessment, complete: false }, { prompt: 'v2', model: 'm2' });
  assert.equal(a.payload.goals[0].attempt, 1); assert.equal(a.id, b.id); assert.equal(b.payload.versions.prompt, 'v1'); assert.equal(b.payload.assessment.complete, true);
  const report = await f.service.report(f.account, f.session.id, { save: true, mode: 'completed' });
  const retry = await f.service.report(f.account, f.session.id, { save: true, mode: 'completed' });
  assert.equal(report.id, retry.id); assert.equal(report.report.first.percent, 100); assert.equal(report.report.final.percent, 100);
  assert.deepEqual(report.report.score, { earned: 2, possible: 2, percent: 100, unfinished: 0 });
  assert.equal(Number((await f.one('select public.completed_topic_score($1,$2) as score', [student, f.session.id])).score), 100);
  await f.db.query(`update public.topic_report_snapshots set report = (report - 'score') || '{"final":{"percent":90}}'::jsonb where id=$1`, [report.id]);
  assert.equal(Number((await f.one('select public.completed_topic_score($1,$2) as score', [student, f.session.id])).score), 90, 'older snapshots keep their final percentage');
  assert.equal((await f.service.report(f.account, f.session.id, { save: true, mode: 'completed' })).report.score.percent, 100, 'an older snapshot at this watermark still shows the current score');
  await f.db.query('update public.topic_report_snapshots set report = $2 where id=$1', [report.id, report.report]);
  const next = { ...f.input, messages: [...f.input.messages, { role: 'assistant', content: 'Try again with a new example.' }, { role: 'user', content: 'Energy is force.' }] };
  const changed = structuredClone(f.assessment); changed.complete = false; changed.refined.judgments[0].status = 'flawed'; changed.refined.judgments[0].result = 'incorrect'; changed.refined.judgments[0].observations[0].messageIndex = 3;
  await f.service.record(f.account, await f.service.prepare(f.account, next), changed, { prompt: 'v1' });
  const resumed = await f.service.report(f.account, f.session.id, { save: true });
  assert.notEqual(resumed.id, report.id); assert.equal(resumed.report.first.percent, 100); assert.equal(resumed.report.final.percent, 50);
  const original = await f.service.report(f.account, f.session.id, { snapshotId: report.id });
  assert.equal(original.report.final.percent, 100); assert.equal(original.snapshots.length, 2);
  await assert.rejects(f.db.query('select public.save_topic_report($1,$2,0,\'early\',\'{}\')', [student, f.session.id]), error => error.code === 'PT409');
  const exported = await f.service.export(admin, new URLSearchParams({ kind: 'topics', course: f.course.id }));
  assert.ok(exported.content.includes('"50"')); assert.ok(!exported.content.includes(student)); assert.ok(!exported.content.includes('Energy is force'));
  const roster = await f.service.export(admin, rosterParams);
  assert.equal(roster.filename, 'physics-roster.csv');
  assert.ok(roster.content.includes(`${student}@example.com`)); assert.ok(roster.content.includes(report.report.researchCode));
  const { topics: [attempt] } = await f.service.attempts(admin, rosterParams);
  const expectedGrade = 100 * attempt.earned / attempt.attempted;
  assert.equal(expectedGrade, 50);
  assert.ok(roster.content.includes(`"${student}@example.com","${expectedGrade}"\r\n`));
  const teacher = f.userClient(instructor);
  const progressParams = new URLSearchParams({ student });
  const { topics } = await f.service.courseAttempts(teacher, f.course.id, progressParams);
  assert.deepEqual(topics, [{ studentId: student, moduleId, score: expectedGrade }]);
  const byModule = await f.service.courseAttempts(teacher, f.course.id, new URLSearchParams({ module: moduleId }));
  assert.deepEqual(byModule.topics, topics);
  const allAssignments = await f.service.courseAttempts(teacher, f.course.id, new URLSearchParams());
  assert.deepEqual(allAssignments.topics, topics);
  const { data: progress } = await teacher.rpc('course_progress', { target_course: f.course.id });
  assert.equal(progress[0].modules[0].score, 100);
  assert.equal(progress[0].modules[0].temporaryScore, undefined, 'the existing database schema is sufficient');
  await assert.rejects(f.service.courseAttempts(f.userClient(student), f.course.id, progressParams), error => error.status === 403);
  await assert.rejects(f.service.courseAttempts(f.userClient(student), f.course.id, new URLSearchParams()), error => error.status === 403);

  const secondModule = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await f.as(instructor);
  await f.one('select public.save_course_module($1,$2,$3,$4,0)', [f.course.id, secondModule, 'Energy Review', configuration]);
  const byAssignment = new URLSearchParams(rosterParams);
  byAssignment.set('module', secondModule);
  await f.db.exec('reset role');
  await assert.rejects(f.service.export(admin, byAssignment), error => error.status === 400);
  await f.as(instructor);
  await f.one('select public.publish_course_module($1,1)', [secondModule]);
  await f.as(student);
  const secondSession = await startTopic(f.one, secondModule);
  await f.db.exec('reset role');
  const secondInput = { ...f.input, assignmentSessionId: secondSession.id };
  assert.equal((await f.service.export(admin, byAssignment)).content, '"email","feynman_grade","participant_code","name"\r\n');
  await f.service.record(f.account, await f.service.prepare(f.account, secondInput), f.assessment, { prompt: 'v1' });
  const assignmentRoster = await f.service.export(admin, byAssignment);
  assert.equal(assignmentRoster.filename, 'physics-energy-review-roster.csv');
  assert.ok(assignmentRoster.content.split('\r\n')[1].startsWith(`"${student}@example.com","100",`));
  assert.ok((await f.service.export(admin, rosterParams)).content.includes(`"${student}@example.com","75"\r\n`));
  await f.db.query('update public.profiles set email=$2 where id=$1', [student, 'student@wpi.edu']);
  assert.ok((await f.service.export(admin, byAssignment)).content.split('\r\n')[1].startsWith('"student","100",'));
  assert.ok((await f.service.export(admin, rosterParams)).content.includes('"student@wpi.edu","75"\r\n'));
});

test('points are earned per rubric item, level and concept, once each', async t => {
  const f = await fixture(t);
  const points = async () => { await f.as(student); const { wallet } = await f.one('select public.cosmetic_wallet() as wallet'); await f.db.exec('reset role'); return wallet.points; };
  const kinds = record => record.points.map(award => award.kind).sort();
  const one = { ...f.assessment, complete: false, criteria: [f.assessment.criteria[0], { ...f.assessment.criteria[1], status: 'missing', evidence: [] }],
    refined: { ...f.assessment.refined, judgments: f.assessment.refined.judgments.filter(j => j.criterionId !== 'criterion_2') } };
  const first = await f.service.record(f.account, await f.service.prepare(f.account, f.input), one, { prompt: 'v1' });
  assert.deepEqual(kinds(first), ['item']);
  assert.equal(await points(), 10);

  const more = { ...f.input, messages: [...f.input.messages, { role: 'user', content: 'Energy is the capacity to do work.' }] };
  const second = await f.service.record(f.account, await f.service.prepare(f.account, more), f.assessment, { prompt: 'v1' });
  assert.deepEqual(kinds(second), ['concept', 'item', 'level']);
  assert.equal(await points(), 90, 'two items, the level and the concept');
  assert.deepEqual((await f.service.record(f.account, await f.service.prepare(f.account, more), f.assessment, { prompt: 'v1' })).points, [], 'a retry pays nothing');
  await f.service.report(f.account, f.session.id, { save: true, mode: 'completed' });
  assert.equal(await points(), 90, 'finishing the topic adds nothing more');

  await f.as(student);
  const fresh = await f.one('select * from public.restart_course_module($1,$2)', [moduleId, f.session.id]);
  await f.db.exec('reset role');
  await f.service.record(f.account, await f.service.prepare(f.account, { ...f.input, assignmentSessionId: fresh.id }), f.assessment, { prompt: 'v1' });
  await f.service.report(f.account, fresh.id, { save: true, mode: 'completed' });
  assert.equal(await points(), 90, 'a restarted topic does not pay twice');
});

test('a topic already paid as a whole earns no item points', async t => {
  const f = await fixture(t);
  await f.db.query('insert into public.point_awards(student_id,module_id) values($1,$2)', [student, moduleId]);
  assert.deepEqual((await f.service.record(f.account, await f.service.prepare(f.account, f.input), f.assessment, { prompt: 'v1' })).points, []);
});

test('restarting an assigned module keeps its previous report and resumes a clean attempt', async t => {
  const f = await fixture(t);
  const args = [moduleId, f.session.id];
  const restart = 'select * from public.restart_course_module($1,$2)';
  await f.as(student);
  await assert.rejects(f.one(restart, args), error => error.code === '23514');
  await f.db.exec('reset role');
  await f.service.record(f.account, await f.service.prepare(f.account, f.input), f.assessment, { prompt: 'v1' });
  const saved = await f.service.report(f.account, f.session.id, { save: true, mode: 'completed' });

  await f.as(student);
  const fresh = await f.one(restart, args);
  assert.notEqual(fresh.id, f.session.id);
  assert.deepEqual(fresh.document.session.assignment, f.session.document.session.assignment);
  assert.equal(fresh.document.session.concepts[0].passed, 0);
  assert.equal(fresh.document.session.concepts[0].messages.length, 1);
  assert.equal((await f.one(restart, args)).id, fresh.id);
  assert.equal((await startTopic(f.one, moduleId)).id, fresh.id);
  await f.as(instructor);
  await assert.rejects(f.one(restart, args), error => error.code === '42501');
  await f.db.exec('reset role');
  assert.equal((await f.service.report(f.account, f.session.id, { snapshotId: saved.id })).report.final.percent, 100);
  assert.equal((await f.service.report(f.account, fresh.id)).report.first.scored, 0);
});

test('students cannot write score tables, call server RPCs, export, read other reports, or access after leaving', async t => {
  const f = await fixture(t);
  await f.service.prepare(f.account, f.input);
  await f.as(student);
  for (const table of ['research_participants','topic_score_topics','topic_assessment_events','topic_report_snapshots']) {
    await assert.rejects(f.db.query(`select * from public.${table}`), /permission denied/);
    await assert.rejects(f.db.query(`delete from public.${table}`), /permission denied/);
  }
  await assert.rejects(f.db.query('select public.topic_score_context($1,$2)', [student, f.session.id]), /permission denied/);
  await f.db.exec('reset role');
  await assert.rejects(f.service.prepare({ id: other }, f.input), error => error.status === 403);
  await assert.rejects(f.service.export(f.account, new URLSearchParams({ kind: 'roster', course: f.course.id })), error => error.status === 403);
  await assert.rejects(f.db.query('select public.topic_research_export($1,$2,false)', [student, f.course.id]), /Admin access required/);
  await f.as(student);
  await f.one('select public.leave_course($1)', [f.course.id]);
  await f.db.exec('reset role');
  await assert.rejects(f.service.report(f.account, f.session.id), error => error.status === 403);
});

test('research exports exclude unsigned exempt accounts while reports remain available', async t => {
  const f = await fixture(t);
  await f.db.query('delete from public.signed_consents where user_id=$1', [student]);
  await assert.rejects(f.service.prepare(f.account, f.input), error => error.status === 403);
  await f.db.query('update public.profiles set consent_required=false where id=$1', [student]);
  const prepared = await f.service.prepare(f.account, f.input);
  await f.service.record(f.account, prepared, f.assessment, { prompt: 'v1' });
  await f.service.report(f.account, f.session.id, { save: true });
  const exported = await f.service.export({ id: other, role: 'admin' }, new URLSearchParams({ kind: 'topics', course: f.course.id }));
  assert.equal(exported.content.trim().split('\r\n').length, 1);
});

test('a personal topic earns points, kept apart from course topics', async t => {
  const f = await fixture(t);
  const id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const document = structuredClone(configuration); document.session.started = true;
  document.session.concepts[0].messages = [];
  await f.db.query('insert into public.learning_sessions(owner_id,id,title,document) values($1,$2,$3,$4)', [student, id, 'Energy', document]);
  const input = { ...f.input, assignmentSessionId: undefined, assignmentConceptId: undefined, sessionId: id, conceptId: 'energy' };
  const record = input => f.service.prepare(f.account, input).then(prepared => f.service.record(f.account, prepared, f.assessment, { prompt: 'v1' }));
  assert.equal((await record(input)).points.reduce((sum, award) => sum + award.points, 0), 90);
  assert.deepEqual((await record(input)).points, [], 'a retry pays nothing');
  assert.equal((await record(f.input)).points.reduce((sum, award) => sum + award.points, 0), 90, 'the course topic with the same rubric still pays');
  assert.deepEqual((await f.db.query('select distinct module_id from public.point_awards order by 1')).rows.map(row => row.module_id), [moduleId, id]);
});

test('personal topics can extend their target while previously scored goals remain fixed', async t => {
  const f = await fixture(t);
  const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const document = structuredClone(configuration); document.session.started = true;
  document.session.concepts[0].messages = [];
  await f.db.query('insert into public.learning_sessions(owner_id,id,title,document) values($1,$2,$3,$4)', [student, id, 'Energy', document]);
  const input = { ...f.input, assignmentSessionId: undefined, assignmentConceptId: undefined, sessionId: id, conceptId: 'energy' };
  const initial = await f.service.prepare(f.account, input);
  assert.equal(initial.state.configuration.concepts[0].target, 'remember');
  await f.service.record(f.account, initial, f.assessment, { prompt: 'v1' });
  document.session.concepts[0].target = 'understand'; document.session.concepts[0].rubric.understand = 'Explain energy transfer.';
  await f.db.query('update public.learning_sessions set document=$1 where owner_id=$2 and id=$3', [document, student, id]);
  const extended = await f.service.prepare(f.account, { ...input, level: 'understand' });
  assert.equal(extended.input.criterion, 'Explain energy transfer.');
  const report = await f.service.report(f.account, id, { save: true });
  assert.equal(report.report.assigned, 3); assert.equal(report.report.first.scored, 2);
  document.session.concepts[0].rubric.remember = 'Changed goal.';
  await f.db.query('update public.learning_sessions set document=$1 where owner_id=$2 and id=$3', [document, student, id]);
  await assert.rejects(f.service.prepare(f.account, input), error => error.status === 409 && /change scored goals/.test(error.message));
});
