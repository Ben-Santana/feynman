import { AccountError } from './accounts.js';
import { assessmentPayload, attemptSummaryFromHistory, buildTopicReport, openSkippedGoals, pointAwardKeys, eventKey, digest, researchCsv, csv, dataDictionary, levels, statedMistake } from './topicReports.js';
import { checklistItems } from '../../frontend/src/rubricChecklist.js';

export const validUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const filenamePart = (name, fallback) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').slice(0, 72).replace(/^-|-$/g, '') || fallback;
export function createTopicReportService(getClient) {
  async function rpc(name, args) {
    const { data, error } = await getClient().rpc(name, args);
    if (error) throw new AccountError(error.code === '42501' ? 'Session access or signed consent required.' : error.code === 'PT409' ? 'The assessment changed. Retry saving the report.' : error.code === '23514' ? error.message : ['PGRST202', '42P01'].includes(error.code) ? 'Topic reports are not configured. Apply the latest database migration and retry.' : 'Could not save or load the topic report. Please retry.', error.code === '42501' ? 403 : ['40001', '23514'].includes(error.code) ? 409 : 503);
    return data;
  }
  async function context(account, sessionId) {
    if (!validUuid(sessionId)) throw new AccountError('Choose a valid session.', 400);
    return rpc('topic_score_context', { actor_id: account.id, target_session: sessionId });
  }
  async function attemptTopics(account, course) {
    const sessions = await rpc('admin_attempt_sessions', { actor_id: account.id, target_course: course });
    return sessions.map(s => ({ studentId: s.studentId, moduleId: s.moduleId, courseId: s.courseId, ...attemptSummaryFromHistory(s.goals || []) }));
  }
  async function rows(query) {
    const results = [];
    const pageSize = 100;
    for (let offset = 0;; offset += pageSize) {
      const { data, error } = await query().range(offset, offset + pageSize - 1);
      if (error) throw new AccountError('Could not load Feynman grades. Please retry.', 503);
      results.push(...data);
      if (data.length < pageSize) return results;
    }
  }
  async function rosterGrades(account, course, module) {
    const totals = new Map();
    for (const { studentId, moduleId, attempted, earned } of await attemptTopics(account, course)) {
      if (module && moduleId !== module) continue;
      const total = totals.get(studentId) ?? { attempted: 0, earned: 0 };
      total.attempted += attempted;
      total.earned += earned;
      totals.set(studentId, total);
    }
    const graded = [...totals].filter(([, score]) => score.attempted > 0).map(([id]) => id);
    const grades = new Map();
    for (let start = 0; start < graded.length; start += 100) {
      const { data, error } = await getClient().from('research_participants').select('student_id,research_code').in('student_id', graded.slice(start, start + 100));
      if (error) throw new AccountError('Could not match Feynman grades to the roster. Please retry.', 503);
      for (const { student_id, research_code } of data) {
        const { earned, attempted } = totals.get(student_id);
        grades.set(research_code, 100 * earned / attempted);
      }
    }
    return grades;
  }
  return {
    async prepare(account, input) {
      const sessionId = input.assignmentSessionId || input.sessionId;
      const conceptId = input.assignmentConceptId || input.conceptId;
      const state = await context(account, sessionId);
      const concept = state.configuration.concepts.find(c => c.id === conceptId);
      if (!concept || !levels.includes(input.level) || levels.indexOf(input.level) > levels.indexOf(concept.target)) throw new AccountError('Choose a concept and level from the saved topic.', 400);
      const canonical = { ...input, conceptId, topic: concept.name, learningType: state.configuration.learningType, criterion: concept.rubric[input.level], aspects: checklistItems(concept.rubric[input.level]), researchScoring: true };
      const key = eventKey(canonical);
      const previous = state.events.find(e => e.event_key === key);
      return { input: canonical, state, sessionId, key, previous, openSkips: openSkippedGoals(state, conceptId, input.level) };
    },
    async record(account, prepared, assessment, versions) {
      const event = await rpc('append_topic_assessment', { actor_id: account.id, target_session: prepared.sessionId, request_key: prepared.key, event_payload: assessmentPayload(prepared.input, assessment, { ...versions, rubric: digest(prepared.state.configuration) }) });
      // Points are a reward on top of the turn, so a failure here must not lose the recorded assessment.
      const points = await rpc('award_rubric_points', { actor_id: account.id, target_session: prepared.sessionId,
        award_keys: pointAwardKeys(prepared.state.configuration, [...prepared.state.events.filter(e => e.id !== event.id), event]) })
        .catch(error => { console.error('Could not award points:', error.message); return []; });
      return { ...event, points };
    },
    async report(account, sessionId, { save = false, mode = 'early', snapshotId, onlyIfComplete = false } = {}) {
      if (!validUuid(sessionId)) throw new AccountError('Choose a valid session.', 400);
      if (!['early', 'completed'].includes(mode)) throw new AccountError('Choose a valid finish mode.', 400);
      if (snapshotId) {
        if (!validUuid(snapshotId)) throw new AccountError('Choose a valid report.', 400);
        const saved = await rpc('read_topic_report', { actor_id: account.id, target_session: sessionId, snapshot_id: snapshotId });
        if (!saved) throw new AccountError('Report not found.', 404);
        const state = await context(account, sessionId);
        return { ...saved, snapshots: state.snapshots };
      }
      const state = await context(account, sessionId);
      const report = buildTopicReport(state, sessionId, mode);
      // Completion is computed from recorded assessments, never a browser flag.
      const completed = state.configuration.concepts.every(c => levels.slice(0, levels.indexOf(c.target) + 1).every(level => {
        const latest = state.events.findLast(e => e.payload.conceptId === c.id && e.payload.level === level)?.payload.assessment;
        return latest?.complete || latest?.readyToAdvance;
      }));
      if (onlyIfComplete && !completed) return null;
      report.finishMode = completed ? 'completed' : 'early';
      if (!save) return { report, snapshots: state.snapshots };
      const saved = await rpc('save_topic_report', { actor_id: account.id, target_session: sessionId, expected_watermark: report.watermark, mode: report.finishMode, report_document: report });
      // A snapshot saved earlier at this watermark holds the same evidence but may predate newer report fields.
      return { ...saved, report, snapshots: [{ id: saved.id, createdAt: saved.createdAt, watermark: report.watermark, finishMode: report.finishMode }, ...state.snapshots.filter(s => s.id !== saved.id)] };
    },
    async attempts(account, params) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const course = params.get('course') || null;
      if (course && !validUuid(course)) throw new AccountError('Choose a valid course.', 400);
      return { topics: await attemptTopics(account, course) };
    },
    async courseAttempts(userClient, course, params) {
      const student = params.get('student'), module = params.get('module');
      if (!validUuid(course) || (student !== null && !validUuid(student)) || (module !== null && !validUuid(module)) || (student && module)) {
        throw new AccountError('Choose a valid course and student or topic.', 400);
      }
      // The existing progress RPC authorizes the signed-in teacher and supplies
      // the enrolled students and published topics this teacher can see.
      const { data: progress, error } = await userClient.rpc('course_progress', { target_course: course });
      if (error) throw new AccountError(error.code === '42501' ? 'Instructor access required.' : 'Could not load course progress. Please retry.', error.code === '42501' ? 403 : 503);
      const allowed = new Set(progress.filter(row => row.status === 'enrolled' && (!student || row.studentId === student))
        .flatMap(row => row.modules.filter(topic => topic.started && (!module || topic.moduleId === module)).map(topic => `${row.studentId}:${topic.moduleId}`)));
      if (!allowed.size) return { topics: [] };
      const client = getClient();
      const assignments = (await rows(() => {
        const query = client.from('course_assignments').select('student_id,module_id,session_id,course_modules!inner(course_id)')
          .eq('course_modules.course_id', course).order('student_id').order('module_id');
        if (student) return query.eq('student_id', student);
        if (module) return query.eq('module_id', module);
        return query;
      })).filter(row => allowed.has(`${row.student_id}:${row.module_id}`));
      const topics = [];
      for (let start = 0; start < assignments.length; start += 50) {
        const batch = assignments.slice(start, start + 50);
        const histories = new Map(batch.map(row => [row.session_id, { studentId: row.student_id, goals: [] }]));
        const events = await rows(() => client.from('topic_assessment_events')
          .select('student_id,session_id,goals:payload->goals,judgments:payload->assessment->refined->judgments')
          .in('session_id', [...histories.keys()]).order('sequence'));
        for (const event of events) {
          const history = histories.get(event.session_id);
          if (!history || history.studentId !== event.student_id) continue;
          const judgments = new Map((event.judgments ?? []).map(judgment => [judgment.criterionId, judgment]));
          for (const [index, goal] of (event.goals ?? []).entries()) {
            const { id, status } = goal;
            history.goals.push({ id, status, mistake: goal.mistake ?? statedMistake(goal, judgments.get(`criterion_${index + 1}`)) });
          }
        }
        for (const { student_id, module_id, session_id } of batch) {
          const { attempted, earned } = attemptSummaryFromHistory(histories.get(session_id).goals);
          if (attempted) topics.push({ studentId: student_id, moduleId: module_id, score: 100 * earned / attempted });
        }
      }
      return { topics };
    },
    async export(account, params) {
      if (account.role !== 'admin') throw new AccountError('Admin access required.', 403);
      const kind = params.get('kind') || 'topics';
      if (!['topics', 'criteria', 'dictionary', 'roster'].includes(kind)) throw new AccountError('Choose a valid export.', 400);
      if (kind === 'dictionary') return { content: dataDictionary, type: 'text/plain; charset=utf-8', filename: 'scoring-data-dictionary.txt' };
      const course = params.get('course');
      if (!validUuid(course)) throw new AccountError('Enter a course ID.', 400);
      if (kind === 'roster') {
        const module = params.get('module');
        if (module !== null && !validUuid(module)) throw new AccountError('Choose a valid assignment.', 400);
        const scope = { actor_id: account.id, target_course: course };
        const details = await rpc('admin_view_course', scope);
        const assignment = module ? details.modules.find(item => item.id === module && item.published_at) : null;
        if (module && !assignment) throw new AccountError('Choose a published assignment in this course.', 400);
        const roster = await rpc('topic_research_export', { ...scope, roster: true });
        const grades = roster.length ? await rosterGrades(account, course, module) : new Map();
        const participants = assignment ? roster.filter(p => grades.has(p.researchCode)) : roster;
        const columns = assignment ? ['email', 'feynman_grade', 'participant_code', 'name'] : ['participant_code', 'name', 'email', 'feynman_grade'];
        const content = csv(participants.map(p => ({
          participant_code: p.researchCode,
          name: p.name,
          email: assignment ? p.email?.replace(/@wpi\.edu$/i, '') : p.email,
          feynman_grade: grades.get(p.researchCode),
        })), columns);
        const courseName = filenamePart(details.course.name, 'course');
        const assignmentName = assignment ? `-${filenamePart(assignment.title || '', 'assignment')}` : '';
        return { content, type: 'text/csv; charset=utf-8', filename: `${courseName}${assignmentName}-roster.csv` };
      }
      const snapshots = await rpc('topic_research_export', { actor_id: account.id, target_course: course, roster: false });
      const content = researchCsv(snapshots, kind, { includeIncomplete: params.get('includeIncomplete') === '1', history: params.get('history') === '1' });
      return { content, type: 'text/csv; charset=utf-8', filename: `feynman-${kind}.csv` };
    },
  };
}
