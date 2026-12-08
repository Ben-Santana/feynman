import { useMemo, useState, type ReactNode } from 'react'
import { priorExposureOptions, ratingScale, type ResearchAnalytics, type ResearchCourse, type ResearchStudent, type ResearchStudents } from '../research'
import { addDays, ago, BarChart, DataTable, dayLabel, duration, fullDate, mean, Meter, number, PageLink, percent, share, signed, Stats, studentPath, Switch, topicPath, topicRollups, useWidth, type Column, type CourseAttempts, type Navigate } from './analyticsShared'

export type StudentFilter = 'all' | 'active' | 'returning' | 'inactive'

function People({ rows, onNavigate, empty }: { rows: { student: ResearchStudent; value: string }[]; onNavigate: Navigate; empty: string }) {
  if (!rows.length) return <p className="analytics-people-empty">{empty}</p>
  return <ul className="analytics-people">{rows.map(row => <li key={row.student.id}><PageLink path={studentPath(row.student.id)} onNavigate={onNavigate}>{row.student.name}</PageLink><span>{row.value}</span></li>)}</ul>
}

function Drilldown({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="analytics-drilldown"><header><h4>{title}</h4><button type="button" onClick={onClose}>Close</button></header>{children}</div>
}

function Retention({ cohorts, students, onNavigate }: { cohorts: ResearchAnalytics['engagement']['cohorts']; students?: ResearchStudent[]; onNavigate: Navigate }) {
  const [picked, setPicked] = useState<{ week: string; offset: number } | null>(null)
  if (!cohorts.length) return <p className="credit-empty">Cohorts appear after students' first recorded activity.</p>
  const members = picked && students ? students.filter(student => student.weeks[0] === picked.week) : []
  const week = picked ? addDays(picked.week, picked.offset * 7) : ''
  const active = members.filter(student => student.weeks.includes(week))
  return <><div className="analytics-table-scroll"><table className="analytics-table retention-table">
    <caption className="credit-sr-only">Share of each weekly cohort active in later weeks</caption>
    <thead><tr><th scope="col">First active week</th><th scope="col">Students</th>{[0, 1, 2, 3, 4].map(offset => <th scope="col" key={offset}>Week {offset}</th>)}</tr></thead>
    <tbody>{cohorts.map(row => <tr key={row.week}><th scope="row">{dayLabel(row.week)}</th><td>{number.format(row.size)}</td>
      {row.active.map((count, offset) => {
        const value = count === null || !row.size ? null : count / row.size * 100
        const selected = picked?.week === row.week && picked.offset === offset
        const label = count === null ? 'Not reached yet' : `${count} of ${row.size} students`
        return <td key={offset} className="retention-cell" data-selected={selected || undefined} style={value === null ? undefined : { ['--fill' as string]: `${Math.round(value * .45)}%` }} title={label}>
          {value === null ? '—' : students ? <button type="button" aria-pressed={selected} aria-label={`${dayLabel(row.week)} cohort, week ${offset}: ${label}`} onClick={() => setPicked(selected ? null : { week: row.week, offset })}>{percent(value)}</button> : percent(value)}
        </td>
      })}</tr>)}</tbody>
  </table></div>
    {picked && <Drilldown title={`${dayLabel(picked.week)} cohort · week ${picked.offset} (${dayLabel(week)})`} onClose={() => setPicked(null)}>
      <div className="analytics-drilldown-columns">
        <div><h5>Active · {active.length}</h5><People rows={active.map(student => ({ student, value: ago(student.lastAt) }))} onNavigate={onNavigate} empty="No one from this cohort." /></div>
        <div><h5>Not active · {members.length - active.length}</h5><People rows={members.filter(student => !active.includes(student)).map(student => ({ student, value: ago(student.lastAt) }))} onNavigate={onNavigate} empty="Everyone was active." /></div>
      </div>
    </Drilldown>}
  </>
}

function AttemptsByCourse({ rows, courses, students, error, onNavigate }: { rows?: CourseAttempts[]; courses: ResearchCourse[]; students?: ResearchStudent[]; error: string; onNavigate: Navigate }) {
  const [open, setOpen] = useState<string | null>(null)
  if (error) return <p className="credit-empty">{error}</p>
  if (!rows) return <p className="credit-loading" role="status">Loading attempt scores…</p>
  if (!rows.length) return <p className="credit-empty">Scores appear once a student answers a rubric item.</p>
  const name = (id: string) => courses.find(item => item.id === id)?.name || 'Unnamed course'
  const sorted = [...rows].sort((a, b) => name(a.id).localeCompare(name(b.id)))
  const picked = sorted.find(row => row.id === open)
  return <><ul className="credit-feature-bars">{sorted.map(row => <li key={row.id}>
    <div><button type="button" className="analytics-link" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>{name(row.id)}</button><strong>{percent(row.average)}</strong></div>
    <Meter value={row.average} label={name(row.id)} text={`Average attempt score ${percent(row.average)}`} />
    <div className="credit-row-meta"><span>{number.format(row.students.length)} {row.students.length === 1 ? 'student' : 'students'} with attempted items</span></div>
  </li>)}</ul>
    {picked && <Drilldown title={`${name(picked.id)} · ${number.format(picked.students.length)} ${picked.students.length === 1 ? 'student' : 'students'}`} onClose={() => setOpen(null)}>
      <People rows={[...picked.students].sort((a, b) => b.score.percent! - a.score.percent!).flatMap(row => { const student = students?.find(item => item.id === row.id); return student ? [{ student, value: `${percent(row.score.percent)} · ${row.score.attempted} items` }] : [] })} onNavigate={onNavigate} empty="No students." />
    </Drilldown>}
  </>
}

export function OverviewSection({ data, roster, days, course, courses, attempts, attemptsError, onNavigate, onStudents }: {
  data: ResearchAnalytics; roster: ResearchStudents | null; days: number; course: string; courses: ResearchCourse[]; attempts?: CourseAttempts[]; attemptsError: string; onNavigate: Navigate; onStudents: (filter: StudentFilter) => void
}) {
  const [metric, setMetric] = useState<'students' | 'minutes'>('students')
  const [day, setDay] = useState<string | null>(null)
  const [list, setList] = useState<'active' | 'inactive'>('active')
  const e = data.engagement
  const students = roster?.students
  const rollups = useMemo(() => roster ? topicRollups(roster.students, roster.modules).sort((a, b) => b.started - a.started || a.title.localeCompare(b.title)) : [], [roster])
  const scores = students?.flatMap(student => student.topics.flatMap(topic => topic.score === null ? [] : [Number(topic.score)])) ?? []
  const onDay = day && students ? students.flatMap(student => student.daily.filter(row => row.date === day).map(row => ({ student, minutes: row.minutes }))).sort((a, b) => b.minutes - a.minutes) : []
  const ranked = !students ? [] : list === 'active'
    ? students.filter(student => student.activeDays > 0).sort((a, b) => b.minutes - a.minutes).map(student => ({ student, value: `${duration(student.minutes)} · ${student.activeDays} ${student.activeDays === 1 ? 'day' : 'days'}` }))
    : students.filter(student => !student.activeDays).sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || '')).map(student => ({ student, value: student.lastAt ? `Last active ${ago(student.lastAt).toLowerCase()}` : 'Never active' }))
  const open = roster ? (filter: StudentFilter) => () => onStudents(filter) : () => undefined
  return <section className="analytics-section" aria-labelledby="engagement-title">
    <header className="analytics-section-header"><div><h2 id="engagement-title">Engagement and retention</h2><p className="analytics-section-note">Consented students{course ? ' enrolled in this course' : ''}. Active time counts minutes with the app visible and in use.</p></div></header>
    <Stats items={[
      { label: 'Participants', value: number.format(e.participants), note: `${number.format(e.everActive)} with any activity`, onClick: open('all'), action: 'view all students' },
      { label: 'Active students', value: number.format(e.active), note: `${share(e.active, e.participants)} of participants · ${days} days`, onClick: open('active'), action: 'view active students' },
      { label: 'Returning students', value: number.format(e.returning), note: `${share(e.returning, e.active)} active on 2+ days`, onClick: open('returning'), action: 'view returning students' },
      { label: 'Median active time', value: e.medianMinutes === null ? '—' : duration(Math.round(e.medianMinutes)), note: `${duration(e.minutes)} total` },
      { label: 'Topics completed', value: number.format(e.topicsCompleted), note: `${number.format(e.topicOpens)} topic opens`, onClick: roster ? () => onNavigate('/admin/analytics/topics') : undefined, action: 'view topics' },
      ...(roster ? [{ label: 'Mean topic score', value: percent(mean(scores)), note: `${number.format(scores.length)} scored ${scores.length === 1 ? 'topic' : 'topics'} · all time` }] : []),
    ]} />
    <div className={roster ? 'analytics-split' : undefined}>
      <section className="credit-panel analytics-chart-panel"><header><h3>Daily activity</h3><Switch label="Activity metric" value={metric} onChange={setMetric} options={[['students', 'Students'], ['minutes', 'Active minutes']]} /></header>
        <BarChart rows={e.daily.map(row => ({ key: row.date, label: dayLabel(row.date), value: row[metric], detail: metric === 'students' ? `${number.format(row.minutes)} active min` : `${number.format(row.students)} students` }))}
          unit={metric === 'students' ? 'active students' : 'active minutes'} caption={`Daily ${metric === 'students' ? 'active students' : 'active minutes'} · UTC${students ? ' · select a day to see who was active' : ''}`}
          empty="No student activity in this period." selected={day} onSelect={students ? setDay : undefined} />
        {day && <Drilldown title={`${dayLabel(day)} · ${number.format(onDay.length)} ${onDay.length === 1 ? 'student' : 'students'}`} onClose={() => setDay(null)}>
          <People rows={onDay.map(row => ({ student: row.student, value: duration(row.minutes) }))} onNavigate={onNavigate} empty="No one was active." />
        </Drilldown>}
      </section>
      {students && <section className="credit-panel analytics-ranked"><header><h3>Students</h3><Switch label="Student list" value={list} onChange={setList} options={[['active', 'Most active'], ['inactive', 'Inactive']]} /></header>
        <People rows={ranked.slice(0, 7)} onNavigate={onNavigate} empty={list === 'active' ? 'No one was active in this period.' : 'Everyone was active in this period.'} />
        {ranked.length > 7 && <button type="button" className="credit-show-all" onClick={() => onStudents(list)}>View all {number.format(ranked.length)}</button>}
      </section>}
    </div>
    <section className="credit-panel analytics-ranked"><header><h3>Attempt score by course</h3><span>Average of each student's credit on items they answered · 1 correct, ½ fixed or partly correct, 0 incorrect · all time</span></header>
      <AttemptsByCourse rows={attempts} courses={courses} students={students} error={attemptsError} onNavigate={onNavigate} />
    </section>
    <div className={roster ? 'analytics-split' : undefined}>
      <section className="credit-panel"><header><h3>Weekly retention</h3><span>Share of each cohort active N weeks after their first week · last 8 cohorts</span></header><Retention cohorts={e.cohorts} students={students} onNavigate={onNavigate} /></section>
      {roster && <section className="credit-panel analytics-ranked"><header><h3>Topic progress</h3><span>Completed of enrolled</span></header>
        {!rollups.length ? <p className="credit-empty">Topics appear once a course publishes one.</p> : <ul className="credit-feature-bars">{rollups.slice(0, 5).map(topic => <li key={topic.id}>
          <div><PageLink path={topicPath(topic.id)} onNavigate={onNavigate}>{topic.title}</PageLink><strong>{number.format(topic.completed)} of {number.format(topic.enrolled)}</strong></div>
          <Meter value={topic.completed} max={topic.enrolled} label={topic.title} text={`${topic.completed} of ${topic.enrolled} enrolled students completed`} />
          <div className="credit-row-meta"><span>{number.format(topic.started)} started · mean score {percent(topic.score)}</span></div>
        </li>)}</ul>}
        {rollups.length > 5 && <button type="button" className="credit-show-all" onClick={() => onNavigate('/admin/analytics/topics')}>View all {number.format(rollups.length)} topics</button>}
      </section>}
    </div>
    <p className="credit-note">{e.trackingStartedAt ? `Tracking started ${fullDate(e.trackingStartedAt)}. Earlier activity is not available.` : 'No activity recorded yet. Tracking starts once students open the app after this update.'}</p>
  </section>
}

type Point = { expected: number; actual: number; title: string; student?: ResearchStudent }
function CalibrationPlot({ points, onNavigate }: { points: Point[]; onNavigate: Navigate }) {
  const [active, setActive] = useState<number | null>(null)
  const [container, width] = useWidth(420)
  const size = Math.min(width, 420)
  const pad = 40, inner = size - pad - 12
  const x = (value: number) => pad + value / 100 * inner
  const y = (value: number) => 12 + (1 - value / 100) * inner
  const selected = active === null ? null : points[active]
  const linked = points.some(point => point.student)
  return <div className="calibration-plot" ref={container}>
    <div className="credit-chart-readout" aria-live="polite">{selected ? <><span>{selected.student ? `${selected.student.name} · ` : ''}{selected.title}</span><strong>Expected {percent(selected.expected)} · scored {percent(selected.actual)}</strong></> : <span>Each dot is one student's topic{linked ? ' · select a dot to open the student' : ''}</span>}</div>
    <svg viewBox={`0 0 ${size} ${size + 28}`} width={size} role={linked ? 'group' : 'img'} aria-label={`Expected score against actual score for ${points.length} completed topics. Dots below the diagonal are overconfident.`}>
      {[0, 50, 100].map(value => <g key={value}>
        <line className="credit-gridline" x1={x(0)} x2={x(100)} y1={y(value)} y2={y(value)} />
        <line className="credit-gridline" x1={x(value)} x2={x(value)} y1={y(0)} y2={y(100)} />
        <text x={pad - 8} y={y(value) + 4} textAnchor="end">{value}%</text>
        <text x={x(value)} y={y(0) + 18} textAnchor="middle">{value}%</text>
      </g>)}
      <line className="calibration-diagonal" x1={x(0)} y1={y(0)} x2={x(100)} y2={y(100)} />
      <text className="calibration-region" x={x(97)} y={y(6)} textAnchor="end">Overconfident</text>
      <text className="calibration-region" x={x(3)} y={y(92)}>Underconfident</text>
      <text x={x(50)} y={size + 24} textAnchor="middle">Expected score</text>
      {points.map((point, index) => {
        const open = point.student ? () => onNavigate(studentPath(point.student!.id)) : undefined
        return <g key={index} tabIndex={0} role={open ? 'link' : 'img'} className={`calibration-point${active === index ? ' is-active' : ''}${open ? ' is-link' : ''}`} aria-label={`${point.student ? `${point.student.name}, ` : ''}${point.title}: expected ${percent(point.expected)}, scored ${percent(point.actual)}`}
          onClick={open} onKeyDown={event => { if (open && event.key === 'Enter') open() }} onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
          <circle cx={x(point.expected)} cy={y(Number(point.actual))} r={12} fill="transparent" />
          <circle className="calibration-dot" cx={x(point.expected)} cy={y(Number(point.actual))} r={5} />
        </g>
      })}
    </svg>
    <p className="calibration-axis-note">Vertical axis: actual topic score. On the diagonal, the student predicted their score exactly.</p>
    {!points.length && <p className="credit-chart-empty">Dots appear when students finish topics they answered questions for.</p>}
  </div>
}

type ConceptPoint = { rating: number; score: number; concept: string; topic: string; student: ResearchStudent }
// One dot per student and concept: the self-rating given before the topic
// against the score for that concept. Equal dots sit side by side.
function ConceptPlot({ points, onNavigate }: { points: ConceptPoint[]; onNavigate: Navigate }) {
  const [active, setActive] = useState<number | null>(null)
  const [container, width] = useWidth(420)
  const size = Math.min(width, 420)
  const pad = 40, inner = size - pad - 12, column = inner / 5
  const y = (value: number) => 12 + (1 - value / 100) * inner
  const center = (rating: number) => pad + (rating - .5) * column
  const placed = (() => {
    const stacks = new Map<string, number[]>()
    points.forEach((point, index) => { const key = `${point.rating}:${Math.round(point.score)}`; stacks.set(key, [...(stacks.get(key) ?? []), index]) })
    // Dots with the same rating and score fill a block of rows around that score.
    const offsets: { dx: number; dy: number }[] = [], pitch = 10, perRow = Math.max(1, Math.floor((column - 8) / pitch))
    for (const [key, stack] of stacks) {
      const rows = Math.ceil(stack.length / perRow), span = (rows - 1) * pitch
      const top = Math.max(y(100), Math.min(y(Number(key.split(':')[1])) - span / 2, y(0) - span))
      stack.forEach((index, order) => {
        const inRow = Math.min(perRow, stack.length - Math.floor(order / perRow) * perRow)
        offsets[index] = { dx: (order % perRow - (inRow - 1) / 2) * pitch, dy: top + Math.floor(order / perRow) * pitch }
      })
    }
    return offsets
  })()
  const means = ratingScale.map((_, index) => mean(points.filter(point => point.rating === index + 1).map(point => point.score)))
  const selected = active === null ? null : points[active]
  return <div className="calibration-plot" ref={container}>
    <div className="credit-chart-readout" aria-live="polite">{selected ? <><span>{selected.student.name} · {selected.concept} · {selected.topic}</span><strong>Rated {selected.rating} · {ratingScale[selected.rating - 1]} · scored {percent(selected.score)}</strong></> : <span>Each dot is one student's concept · select a dot to open the student</span>}</div>
    <svg viewBox={`0 0 ${size} ${size + 28}`} width={size} role="group" aria-label={`Self-rating against concept score for ${points.length} completed concepts. Bars mark the mean score for each rating.`}>
      {[0, 50, 100].map(value => <g key={value}>
        <line className="credit-gridline" x1={pad} x2={pad + inner} y1={y(value)} y2={y(value)} />
        <text x={pad - 8} y={y(value) + 4} textAnchor="end">{value}%</text>
      </g>)}
      {ratingScale.map((label, index) => <g key={label}>
        {index > 0 && <line className="credit-gridline" x1={pad + index * column} x2={pad + index * column} y1={y(0)} y2={y(100)} />}
        <text x={center(index + 1)} y={y(0) + 18} textAnchor="middle">{size >= 400 ? label : index + 1}</text>
      </g>)}
      <text x={pad + inner / 2} y={size + 24} textAnchor="middle">Self-rating before the topic</text>
      {points.map((point, index) => {
        const open = () => onNavigate(studentPath(point.student.id))
        const cx = center(point.rating) + placed[index].dx, cy = placed[index].dy
        return <g key={index} tabIndex={0} role="link" className={`calibration-point is-link${active === index ? ' is-active' : ''}`} aria-label={`${point.student.name}, ${point.concept}, ${point.topic}: rated ${point.rating}, ${ratingScale[point.rating - 1]}, scored ${percent(point.score)}`}
          onClick={open} onKeyDown={event => { if (event.key === 'Enter') open() }} onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
          <circle cx={cx} cy={cy} r={5} fill="transparent" />
          <circle className="calibration-dot" cx={cx} cy={cy} r={4} />
        </g>
      })}
      {means.map((value, index) => value !== null && <line key={index} className="calibration-mean" x1={center(index + 1) - column / 2 + 4} x2={center(index + 1) + column / 2 - 4} y1={y(value)} y2={y(value)} />)}
    </svg>
    <p className="calibration-axis-note">Vertical axis: concept score. Bars mark the mean score for each rating.{size < 400 ? ` 1 is ${ratingScale[0]}, 5 is ${ratingScale[4]}.` : ''}</p>
    {!points.length && <p className="credit-chart-empty">Dots appear when students finish topics they rated concepts for.</p>}
  </div>
}

type ConceptRow = { key: string; name: string; moduleId: string; topic: string; ratings: number[]; scores: number[] }
const conceptColumns = (onNavigate: Navigate): Column<ConceptRow>[] => [
  { key: 'name', label: 'Concept', sort: row => row.name, render: row => <span className="analytics-person">{row.name}<span><PageLink path={topicPath(row.moduleId)} onNavigate={onNavigate}>{row.topic}</PageLink></span></span> },
  { key: 'ratings', label: 'Ratings', align: 'right', sort: row => row.ratings.length, render: row => number.format(row.ratings.length) },
  { key: 'completed', label: 'Completed', align: 'right', sort: row => row.scores.length, render: row => number.format(row.scores.length) },
  { key: 'rating', label: 'Mean self-rating', align: 'right', sort: row => mean(row.ratings), render: row => `${mean(row.ratings)!.toFixed(1)} of 5` },
  { key: 'score', label: 'Mean score', align: 'right', sort: row => mean(row.scores), render: row => percent(mean(row.scores)) },
]

function HorizontalBars({ rows, label }: { rows: { name: string; value: number | null; meta: string }[]; label: 'percent' | 'count' }) {
  const max = label === 'percent' ? 100 : Math.max(...rows.map(item => item.value || 0), 1)
  return <ul className="credit-feature-bars">{rows.map(row => <li key={row.name}>
    <div><span>{row.name}</span><strong>{row.value === null ? '—' : label === 'percent' ? percent(row.value) : number.format(row.value)}</strong></div>
    <Meter value={row.value} max={max} label={row.name} text={`${row.value === null ? 'No data' : label === 'percent' ? percent(row.value) : row.value}. ${row.meta}`} />
    <div className="credit-row-meta"><span>{row.meta}</span></div>
  </li>)}</ul>
}

export function PreTopicSection({ data, roster, onNavigate }: { data: ResearchAnalytics; roster: ResearchStudents | null; onNavigate: Navigate }) {
  const p = data.prequestionnaire
  const [view, setView] = useState<'concepts' | 'topics'>('concepts')
  // With student details loaded, each dot knows whose topic it is.
  const points: Point[] = roster
    ? roster.students.flatMap(student => student.topics.flatMap(topic => topic.expected === null || topic.score === null ? [] : [{ expected: Number(topic.expected), actual: Number(topic.score), title: topic.title, student }]))
    : p.points
  // Concept ratings and scores come with the student details.
  const { conceptPoints, conceptRows } = useMemo(() => {
    const conceptPoints: ConceptPoint[] = [], rows = new Map<string, ConceptRow>()
    for (const student of roster?.students ?? []) for (const topic of student.topics) for (const concept of topic.concepts) {
      if (concept.rating === null) continue
      const key = `${topic.moduleId}:${concept.id}`
      const row = rows.get(key) ?? { key, name: concept.name, moduleId: topic.moduleId, topic: topic.title, ratings: [], scores: [] }
      rows.set(key, row); row.ratings.push(Number(concept.rating))
      if (concept.score === null) continue
      row.scores.push(Number(concept.score))
      conceptPoints.push({ rating: Number(concept.rating), score: Number(concept.score), concept: concept.name, topic: topic.title, student })
    }
    return { conceptPoints, conceptRows: [...rows.values()] }
  }, [roster])
  const byConcept = Boolean(roster) && view === 'concepts'
  return <section className="analytics-section" aria-labelledby="pre-topic-analytics-title">
    <header className="analytics-section-header"><div><h2 id="pre-topic-analytics-title">Pre-topic questions</h2><p className="analytics-section-note">Self-assessment before each assigned topic, compared with the score from that first attempt. All time.</p></div></header>
    <Stats items={[
      { label: 'Responses', value: number.format(p.responses), note: `${number.format(p.students)} students · ${number.format(p.topics.length)} topics` },
      { label: 'Completed', value: number.format(p.completed), note: `${share(p.completed, p.responses)} finished the topic` },
      { label: 'Mean expected score', value: percent(p.expected), note: 'All responses' },
      { label: 'Mean actual score', value: percent(p.actual), note: 'Completed topics' },
      { label: 'Calibration gap', value: signed(p.gap), note: p.gap === null ? 'Expected minus actual' : Number(p.gap) > 0 ? 'Overconfident on average' : Number(p.gap) < 0 ? 'Underconfident on average' : 'Accurate on average' },
    ]} />
    <div className="analytics-two-column">
      <section className="credit-panel"><header><h3>{byConcept ? 'Self-rating vs concept score' : 'Expected vs actual score'}</h3>{roster ? <Switch label="Compare by" value={view} options={[['concepts', 'Concepts'], ['topics', 'Topics']]} onChange={setView} /> : <span>{number.format(points.length)} completed topics</span>}</header>
        {byConcept ? <ConceptPlot points={conceptPoints} onNavigate={onNavigate} /> : <CalibrationPlot points={points} onNavigate={onNavigate} />}</section>
      <div className="analytics-stack">
        <section className="credit-panel"><header><h3>Mean concept score by self-rating</h3><span>All concepts</span></header>
          <HorizontalBars label="percent" rows={p.ratings.map(row => ({ name: `${row.rating} · ${ratingScale[row.rating - 1]}`, value: row.score, meta: `${number.format(row.count)} ratings · ${number.format(row.scored)} with a score` }))} /></section>
        <section className="credit-panel"><header><h3>Studied the topic before</h3><span>Responses</span></header>
          <HorizontalBars label="count" rows={priorExposureOptions.map(([value, name]) => ({ name, value: p.prior[value], meta: share(p.prior[value], p.responses) + ' of responses' }))} /></section>
      </div>
    </div>
    {roster && <section className="credit-panel analytics-table-panel"><header><h3>By concept</h3><span>Self-rating is 1 to 5</span></header>
      <DataTable caption="Concepts" columns={conceptColumns(onNavigate)} rows={conceptRows} rowKey={row => row.key} initialSort={{ key: 'ratings', descending: true }} pageSize={15} empty="Concepts appear after students answer the pre-topic questions." />
    </section>}
    <section className="credit-panel"><header><h3>By topic</h3><span>Gap is expected minus actual</span></header>
      {!p.topics.length ? <p className="credit-empty">Topics appear after students answer the pre-topic questions.</p> : <div className="analytics-table-scroll"><table className="analytics-table">
        <thead><tr><th scope="col">Topic</th><th scope="col">Course</th><th scope="col">Responses</th><th scope="col">Completed</th><th scope="col">Expected</th><th scope="col">Actual</th><th scope="col">Gap</th></tr></thead>
        <tbody>{p.topics.map(row => <tr key={row.moduleId}><th scope="row">{roster ? <PageLink path={topicPath(row.moduleId)} onNavigate={onNavigate}>{row.title}</PageLink> : row.title}</th><td>{row.course || '—'}</td><td>{number.format(row.responses)}</td><td>{number.format(row.completed)}</td><td>{percent(row.expected)}</td><td>{percent(row.actual)}</td><td>{row.expected === null || row.actual === null ? '—' : signed(Number(row.expected) - Number(row.actual))}</td></tr>)}</tbody>
      </table></div>}
    </section>
    <p className="credit-note">Students answer before their first attempt; restarts are not asked again. Expected score is compared with the score shown to the student. Concept scores are recorded when the student finishes the topic.</p>
  </section>
}
