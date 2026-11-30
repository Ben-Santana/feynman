import { useMemo, useState } from 'react'
import type { ResearchStudents } from '../research'
import { ago, Crumbs, DataTable, duration, fullDate, mean, Meter, number, PageLink, percent, share, signed, Stats, Status, statusLabels, studentPath, Switch, topicGap, topicPath, topicRollups, topicStatus, type Column, type Navigate, type TopicRollup, type TopicStatus } from './analyticsShared'

export function TopicsSection({ roster, onNavigate }: { roster: ResearchStudents; onNavigate: Navigate }) {
  const [search, setSearch] = useState('')
  const rollups = useMemo(() => topicRollups(roster.students, roster.modules), [roster])
  const query = search.trim().toLowerCase()
  const shown = rollups.filter(topic => !query || `${topic.title} ${topic.course}`.toLowerCase().includes(query))
  const columns: Column<TopicRollup>[] = [
    { key: 'title', label: 'Topic', sort: row => row.title, render: row => <span className="analytics-person"><PageLink path={topicPath(row.id)} onNavigate={onNavigate}>{row.title}</PageLink><span>{row.course}</span></span> },
    { key: 'enrolled', label: 'Enrolled', align: 'right', sort: row => row.enrolled, render: row => number.format(row.enrolled) },
    { key: 'started', label: 'Started', align: 'right', sort: row => row.started, render: row => number.format(row.started) },
    { key: 'completed', label: 'Completed', align: 'right', sort: row => row.completed, render: row => number.format(row.completed) },
    { key: 'rate', label: 'Completion', sort: row => row.enrolled ? row.completed / row.enrolled : null, render: row => <span className="analytics-meter-cell"><Meter value={row.completed} max={row.enrolled} label={`${row.title} completion`} text={`${row.completed} of ${row.enrolled}`} /><span>{share(row.completed, row.enrolled)}</span></span> },
    { key: 'expected', label: 'Mean expected', align: 'right', sort: row => row.expected, render: row => percent(row.expected) },
    { key: 'score', label: 'Mean score', align: 'right', sort: row => row.score, render: row => percent(row.score) },
    { key: 'gap', label: 'Gap', align: 'right', sort: row => row.gap, render: row => signed(row.gap) },
    { key: 'time', label: 'Median time', align: 'right', sort: row => row.minutes, render: row => row.minutes === null ? '—' : duration(Math.round(row.minutes)) },
  ]
  return <section className="analytics-section" aria-labelledby="topics-title">
    <header className="analytics-section-header"><div><h2 id="topics-title">Topics</h2><p className="analytics-section-note">Published topics and consented students' first attempts. All time. Gap is mean expected minus mean actual score.</p></div></header>
    <div className="analytics-toolbar">
      <label className="analytics-search"><span className="credit-sr-only">Search topics</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by topic or course" /></label>
      <span className="analytics-count" aria-live="polite">{number.format(shown.length)} of {number.format(rollups.length)}</span>
    </div>
    <section className="credit-panel analytics-table-panel">
      <DataTable key={query} caption="Topics" columns={columns} rows={shown} rowKey={row => row.id} initialSort={{ key: 'started', descending: true }} onOpen={row => onNavigate(topicPath(row.id))}
        empty={rollups.length ? 'No topics match your search.' : 'Topics appear once a course publishes one.'} />
    </section>
  </section>
}

type Row = TopicRollup['rows'][number]
const statusFilters: readonly (readonly ['all' | TopicStatus, string])[] = [['all', 'All'], ['completed', 'Completed'], ['progress', 'In progress'], ['none', 'Not started']]

export function TopicDetail({ topic, onNavigate }: { topic: TopicRollup; onNavigate: Navigate }) {
  const [status, setStatus] = useState<'all' | TopicStatus>('all')
  const concepts = topic.concepts.map(concept => {
    const answers = topic.rows.flatMap(row => row.topic?.concepts.filter(item => item.id === concept.id) ?? [])
    return { ...concept, rating: mean(answers.flatMap(item => item.rating === null ? [] : [item.rating])), score: mean(answers.flatMap(item => item.score === null ? [] : [Number(item.score)])) }
  })
  const rows = topic.rows.filter(row => status === 'all' || topicStatus(row.topic) === status)
  const columns: Column<Row>[] = [
    { key: 'name', label: 'Student', sort: row => row.student.name, render: row => <span className="analytics-person"><PageLink path={studentPath(row.student.id)} onNavigate={onNavigate}>{row.student.name}</PageLink><span>{row.student.email}</span></span> },
    { key: 'status', label: 'Status', sort: row => statusLabels[topicStatus(row.topic)], render: row => <Status status={topicStatus(row.topic)} /> },
    { key: 'expected', label: 'Expected', align: 'right', sort: row => row.topic?.expected ?? null, render: row => percent(row.topic?.expected) },
    { key: 'score', label: 'Score', align: 'right', sort: row => row.topic?.score ?? null, render: row => percent(row.topic?.score) },
    { key: 'gap', label: 'Gap', align: 'right', sort: row => topicGap(row.topic), render: row => signed(topicGap(row.topic)) },
    { key: 'time', label: 'Active time', align: 'right', sort: row => row.topic?.minutes ?? null, render: row => row.topic?.minutes ? duration(row.topic.minutes) : '—' },
    { key: 'last', label: 'Last worked on', align: 'right', sort: row => row.topic?.lastAt ? Date.parse(row.topic.lastAt) : null, render: row => row.topic?.lastAt ? ago(row.topic.lastAt) : '—' },
    { key: 'completed', label: 'Completed', align: 'right', sort: row => row.topic?.completedAt ? Date.parse(row.topic.completedAt) : null, render: row => row.topic?.completedAt ? fullDate(row.topic.completedAt) : '—' },
  ]
  return <section className="analytics-section" aria-labelledby="topic-title">
    <Crumbs parent="Topics" path="/admin/analytics/topics" current={topic.title} onNavigate={onNavigate} />
    <header className="analytics-entity"><div><h2 id="topic-title">{topic.title}</h2><p>{topic.course}</p></div></header>
    <Stats items={[
      { label: 'Enrolled', value: number.format(topic.enrolled), note: 'Consented students' },
      { label: 'Started', value: number.format(topic.started), note: `${share(topic.started, topic.enrolled)} of enrolled` },
      { label: 'Completed', value: number.format(topic.completed), note: `${share(topic.completed, topic.started)} of started` },
      { label: 'Mean score', value: percent(topic.score), note: `Expected ${percent(topic.expected)}` },
      { label: 'Calibration gap', value: signed(topic.gap), note: topic.gap === null ? 'Expected minus actual' : topic.gap > 0 ? 'Overconfident on average' : topic.gap < 0 ? 'Underconfident on average' : 'Accurate on average' },
      { label: 'Median active time', value: topic.minutes === null ? '—' : duration(Math.round(topic.minutes)), note: 'Students who started' },
    ]} />
    <section className="credit-panel analytics-table-panel"><header><h3>Concepts</h3><span>Mean self-rating before the topic, and mean score</span></header>
      {!concepts.length ? <p className="credit-empty">This topic has no concepts.</p> : <div className="analytics-table-scroll"><table className="analytics-table analytics-concepts">
        <thead><tr><th scope="col">Concept</th><th scope="col">Self-rating</th><th scope="col">Score</th></tr></thead>
        <tbody>{concepts.map(concept => <tr key={concept.id}><th scope="row">{concept.name}</th>
          <td><span className="analytics-meter-cell"><Meter value={concept.rating} max={5} label={`${concept.name} self-rating`} text={concept.rating === null ? 'No ratings' : `${concept.rating.toFixed(1)} of 5`} /><span>{concept.rating === null ? '—' : `${concept.rating.toFixed(1)} / 5`}</span></span></td>
          <td><span className="analytics-meter-cell"><Meter value={concept.score} label={`${concept.name} score`} text={percent(concept.score)} /><span>{percent(concept.score)}</span></span></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    <section className="credit-panel analytics-table-panel"><header className="analytics-panel-controls"><h3>Students</h3><Switch label="Topic status" value={status} onChange={setStatus} options={statusFilters} /></header>
      <DataTable key={status} caption={`Students assigned ${topic.title}`} columns={columns} rows={rows} rowKey={row => row.student.id} initialSort={{ key: 'score', descending: true }} onOpen={row => onNavigate(studentPath(row.student.id))}
        empty={topic.rows.length ? 'No students with this status.' : 'No consented students are enrolled in this course.'} />
    </section>
  </section>
}
