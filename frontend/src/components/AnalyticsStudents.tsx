import { useMemo, useState } from 'react'
import { priorExposureOptions, ratingScale, type ResearchModule, type ResearchStudent, type ResearchStudents, type StudentTopic } from '../research'
import { ago, attemptNote, BarChart, Crumbs, DataTable, dayLabel, daysSince, duration, fullDate, Meter, money, number, PageLink, percent, signed, Spark, Stats, Status, statusLabels, studentPath, summarize, Switch, topicGap, topicPath, topicStatus, windowDates, type AttemptScore, type Column, type Navigate, type StudentSummary } from './analyticsShared'
import type { StudentFilter } from './AnalyticsResearch'

const filters: readonly (readonly [StudentFilter, string])[] = [['all', 'All'], ['active', 'Active'], ['returning', 'Returning'], ['inactive', 'Inactive']]
const matches: Record<StudentFilter, (student: ResearchStudent) => boolean> = {
  all: () => true, active: student => student.activeDays > 0, returning: student => student.activeDays >= 2, inactive: student => !student.activeDays,
}
type Row = { student: ResearchStudent; summary: StudentSummary; series: number[] }

export function StudentsSection({ roster, days, attempts, filter, onFilter, onNavigate }: { roster: ResearchStudents; days: number; attempts?: Map<string, AttemptScore>; filter: StudentFilter; onFilter: (filter: StudentFilter) => void; onNavigate: Navigate }) {
  const [search, setSearch] = useState('')
  const rows = useMemo(() => {
    const dates = windowDates(days)
    return roster.students.map(student => {
      const minutes = new Map(student.daily.map(day => [day.date, day.minutes || 1]))
      return { student, summary: summarize(student, roster.modules), series: dates.map(date => minutes.get(date) ?? 0) }
    })
  }, [roster, days])
  const query = search.trim().toLowerCase()
  const shown = rows.filter(row => matches[filter](row.student) && (!query || `${row.student.name} ${row.student.email} ${row.student.courses.map(course => course.name).join(' ')}`.toLowerCase().includes(query)))
  const columns: Column<Row>[] = [
    { key: 'name', label: 'Student', sort: row => row.student.name, render: row => <span className="analytics-person"><PageLink path={studentPath(row.student.id)} onNavigate={onNavigate}>{row.student.name}</PageLink><span>{row.student.email}</span></span> },
    { key: 'last', label: 'Last active', sort: row => row.student.lastAt ? Date.parse(row.student.lastAt) : null, render: row => <span title={row.student.lastAt ? new Date(row.student.lastAt).toLocaleString() : undefined}>{ago(row.student.lastAt)}</span> },
    { key: 'days', label: 'Active days', align: 'right', sort: row => row.student.activeDays, render: row => number.format(row.student.activeDays) },
    { key: 'minutes', label: 'Active time', align: 'right', sort: row => row.student.minutes, render: row => row.student.minutes ? duration(row.student.minutes) : '—' },
    { key: 'activity', label: `Last ${days} days`, render: row => <Spark values={row.series} /> },
    { key: 'topics', label: 'Topics done', align: 'right', sort: row => row.summary.completed, render: row => <span className="analytics-fraction">{number.format(row.summary.completed)}<span> of {number.format(row.summary.assigned)}</span></span> },
    ...(attempts ? [{ key: 'attempt', label: 'Attempt score', align: 'right', sort: (row: Row) => attempts.get(row.student.id)?.percent ?? null, render: (row: Row) => <span title={attemptNote(attempts.get(row.student.id))}>{percent(attempts.get(row.student.id)?.percent)}</span> } satisfies Column<Row>] : []),
    { key: 'score', label: 'Mean score', align: 'right', sort: row => row.summary.score, render: row => percent(row.summary.score) },
    { key: 'gap', label: 'Calibration', align: 'right', sort: row => row.summary.gap, render: row => signed(row.summary.gap) },
    { key: 'spend', label: 'AI spend', align: 'right', sort: row => row.student.aiCalls ? Number(row.student.aiCost ?? 0) : null, render: row => row.student.aiCalls ? money(row.student.aiCost) : '—' },
  ]
  return <section className="analytics-section" aria-labelledby="students-title">
    <header className="analytics-section-header"><div><h2 id="students-title">Students</h2><p className="analytics-section-note">Consented students. Activity covers the last {days} days; topics and scores are all time. Calibration is expected minus actual score. Attempt score is credit on the rubric items a student has answered: 1 correct, ½ fixed or partly correct, 0 incorrect.</p></div></header>
    <div className="analytics-toolbar">
      <label className="analytics-search"><span className="credit-sr-only">Search students</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name, email or course" /></label>
      <Switch label="Activity in this period" value={filter} onChange={onFilter} options={filters} />
      <span className="analytics-count" aria-live="polite">{number.format(shown.length)} of {number.format(rows.length)}</span>
    </div>
    <section className="credit-panel analytics-table-panel">
      <DataTable key={`${filter}:${query}`} caption="Students" columns={columns} rows={shown} rowKey={row => row.student.id} initialSort={{ key: 'last', descending: true }} onOpen={row => onNavigate(studentPath(row.student.id))}
        empty={rows.length ? 'No students match these filters.' : 'Students appear here once they sign the consent agreement.'} />
    </section>
  </section>
}

type TopicRow = { id: string; title: string; course: string; topic: StudentTopic | null }
function TopicDetail({ topic }: { topic: StudentTopic }) {
  const prior = priorExposureOptions.find(([value]) => value === topic.prior)?.[1]
  return <div className="analytics-topic-detail">
    <dl className="analytics-facts">
      <div><dt>Pre-topic answers</dt><dd>{topic.answeredAt ? fullDate(topic.answeredAt) : 'Not asked'}</dd></div>
      <div><dt>Studied before</dt><dd>{prior || '—'}</dd></div>
      <div><dt>Rubric score, first attempt</dt><dd>{percent(topic.firstScore)}</dd></div>
      <div><dt>Rubric score, final</dt><dd>{percent(topic.finalScore)}</dd></div>
      {topic.restarted && <div><dt>Score after restart</dt><dd>{percent(topic.latestScore)}</dd></div>}
      <div><dt>Last worked on</dt><dd>{topic.lastAt ? ago(topic.lastAt) : '—'}</dd></div>
    </dl>
    {topic.concepts.length > 0 && <table className="analytics-table analytics-concepts">
      <thead><tr><th scope="col">Concept</th><th scope="col">Self-rating</th><th scope="col">Score</th></tr></thead>
      <tbody>{topic.concepts.map(concept => <tr key={concept.id}><th scope="row">{concept.name}</th>
        <td>{concept.rating === null ? '—' : `${concept.rating} · ${ratingScale[concept.rating - 1]}`}</td>
        <td><span className="analytics-meter-cell"><Meter value={concept.score} label={`${concept.name} score`} text={percent(concept.score)} /><span>{percent(concept.score)}</span></span></td>
      </tr>)}</tbody>
    </table>}
  </div>
}

export function StudentDetail({ student, modules, days, attempts, onNavigate }: { student: ResearchStudent; modules: ResearchModule[]; days: number; attempts?: AttemptScore | null | string; onNavigate: Navigate }) {
  const [metric, setMetric] = useState<'minutes' | 'events'>('minutes')
  const [copied, setCopied] = useState(false)
  const summary = summarize(student, modules)
  const idle = daysSince(student.lastAt)
  const byDate = new Map(student.daily.map(day => [day.date, day]))
  const topics: TopicRow[] = [
    ...student.topics.map(topic => ({ id: topic.moduleId, title: topic.title || 'Untitled topic', course: topic.course, topic })),
    ...modules.filter(module => student.courses.some(course => course.id === module.courseId) && !student.topics.some(topic => topic.moduleId === module.id)).map(module => ({ id: module.id, title: module.title || 'Untitled topic', course: module.course, topic: null })),
  ]
  const columns: Column<TopicRow>[] = [
    { key: 'title', label: 'Topic', sort: row => row.title, render: row => <span className="analytics-person"><PageLink path={topicPath(row.id)} onNavigate={onNavigate}>{row.title}</PageLink><span>{row.course}</span></span> },
    { key: 'status', label: 'Status', sort: row => statusLabels[topicStatus(row.topic)], render: row => <Status status={topicStatus(row.topic)} /> },
    { key: 'expected', label: 'Expected', align: 'right', sort: row => row.topic?.expected ?? null, render: row => percent(row.topic?.expected) },
    { key: 'score', label: 'Score', align: 'right', sort: row => row.topic?.score ?? null, render: row => percent(row.topic?.score) },
    { key: 'gap', label: 'Gap', align: 'right', sort: row => topicGap(row.topic), render: row => signed(topicGap(row.topic)) },
    { key: 'time', label: 'Active time', align: 'right', sort: row => row.topic?.minutes ?? null, render: row => row.topic?.minutes ? duration(row.topic.minutes) : '—' },
    { key: 'completed', label: 'Completed', align: 'right', sort: row => row.topic?.completedAt ? Date.parse(row.topic.completedAt) : null, render: row => row.topic?.completedAt ? fullDate(row.topic.completedAt) : '—' },
  ]
  async function copy() {
    try { await navigator.clipboard.writeText(student.code); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) }
  }
  return <section className="analytics-section" aria-labelledby="student-title">
    <Crumbs parent="Students" path="/admin/analytics/students" current={student.name} onNavigate={onNavigate} />
    <header className="analytics-entity">
      <div><h2 id="student-title">{student.name}</h2><p>{student.email}{student.courses.length > 0 && <> · {student.courses.map(course => course.name).join(', ')}</>}</p></div>
      <div className="analytics-code"><span>Participant code</span><code>{student.code}</code><button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button></div>
    </header>
    <Stats items={[
      { label: 'Last active', value: ago(student.lastAt), note: student.firstAt ? `First active ${fullDate(student.firstAt)}` : 'No recorded activity' },
      { label: 'Active days', value: number.format(student.activeDays), note: `Last ${days} days · ${number.format(student.totalDays)} all time` },
      { label: 'Active time', value: duration(student.minutes), note: `Last ${days} days · ${duration(student.totalMinutes)} all time` },
      { label: 'Topics completed', value: `${number.format(summary.completed)} of ${number.format(summary.assigned)}`, note: `${number.format(summary.started)} started` },
      { label: 'Attempt score', value: typeof attempts === 'object' ? percent(attempts?.percent) : '—', note: attempts === undefined ? 'Loading…' : typeof attempts === 'string' ? attempts : attemptNote(attempts ?? undefined) },
      { label: 'Mean score', value: percent(summary.score), note: summary.expected === null ? 'No expected scores' : `Expected ${percent(summary.expected)}` },
      { label: 'Calibration gap', value: signed(summary.gap), note: summary.gap === null ? 'Expected minus actual' : summary.gap > 0 ? 'Overconfident on average' : summary.gap < 0 ? 'Underconfident on average' : 'Accurate on average' },
      { label: 'AI spend', value: student.aiCalls ? money(student.aiCost) : '—', note: `${number.format(student.aiCalls)} AI calls · ${days} days` },
    ]} />
    <section className="credit-panel analytics-chart-panel"><header><h3>Activity</h3><Switch label="Activity metric" value={metric} onChange={setMetric} options={[['minutes', 'Active minutes'], ['events', 'Events']]} /></header>
      <BarChart rows={windowDates(days).map(date => ({ key: date, label: dayLabel(date), value: byDate.get(date)?.[metric] ?? 0 }))} unit={metric === 'minutes' ? 'active minutes' : 'recorded events'}
        caption={`Daily ${metric === 'minutes' ? 'active minutes' : 'recorded events'} · UTC · ${number.format(student.appOpens)} app opens, ${number.format(student.topicOpens)} topic opens, ${number.format(student.reportViews)} report views`}
        empty={idle === null ? 'No recorded activity yet.' : `No activity in this period. Last active ${ago(student.lastAt).toLowerCase()}.`} />
    </section>
    <section className="credit-panel analytics-table-panel"><header><h3>Assigned topics</h3><span>Select a started topic for its concepts and answers</span></header>
      <DataTable caption={`Assigned topics for ${student.name}`} columns={columns} rows={topics} rowKey={row => row.id} initialSort={{ key: 'status', descending: false }}
        expand={row => row.topic ? <TopicDetail topic={row.topic} /> : <p className="analytics-people-empty">Not started. There are no answers or scores yet.</p>} empty="This student has no assigned topics." />
    </section>
  </section>
}
