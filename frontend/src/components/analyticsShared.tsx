import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { AttemptTopic, ResearchModule, ResearchStudent, StudentTopic } from '../research'

export const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const fineCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 })
export const money = (value: number | null | undefined) => value === null || value === undefined ? '—' : (value > 0 && value < .01 ? fineCents : cents).format(Number(value))
export const percent = (value: number | null | undefined) => value === null || value === undefined ? '—' : `${Math.round(Number(value))}%`
export const share = (part: number, whole: number) => whole ? percent(part / whole * 100) : '—'
export function signed(value: number | null | undefined) {
  if (value === null || value === undefined) return '—'
  const points = Math.round(Number(value))
  return `${points > 0 ? '+' : points < 0 ? '−' : ''}${Math.abs(points)} pts`
}
export const dayLabel = (date: string) => new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export const fullDate = (value: string) => new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const duration = (minutes: number) => minutes < 60 ? `${number.format(minutes)} min` : `${number.format(Math.floor(minutes / 60))} h ${minutes % 60} min`
export const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
export function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const utcDay = (value: string | number) => Math.floor(new Date(value).getTime() / 864e5)
// Whole UTC days since the timestamp, matching the UTC dates used for activity.
export const daysSince = (value: string | null) => value ? utcDay(Date.now()) - utcDay(value) : null
export function ago(value: string | null) {
  const days = daysSince(value)
  return days === null ? 'Never' : days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 31 ? `${days} days ago` : fullDate(value!)
}
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10)
// Every UTC date in the range, oldest first, ending today.
export const windowDates = (days: number) => Array.from({ length: days }, (_, index) => addDays(new Date().toISOString(), index - days + 1))

export type TopicStatus = 'completed' | 'progress' | 'none'
export const topicStatus = (topic: StudentTopic | null | undefined): TopicStatus => !topic?.started ? 'none' : topic.completedAt ? 'completed' : 'progress'
export const statusLabels: Record<TopicStatus, string> = { completed: 'Completed', progress: 'In progress', none: 'Not started' }
export function Status({ status }: { status: TopicStatus }) { return <span className="analytics-status" data-status={status}>{statusLabels[status]}</span> }
export const topicGap = (topic: StudentTopic | null | undefined) => topic && topic.expected !== null && topic.score !== null ? Number(topic.expected) - Number(topic.score) : null

export type StudentSummary = { assigned: number; started: number; completed: number; score: number | null; expected: number | null; gap: number | null }
export function summarize(student: ResearchStudent, modules: ResearchModule[]): StudentSummary {
  const scored = student.topics.filter(topic => topic.score !== null)
  const assigned = new Set([...modules.filter(module => student.courses.some(course => course.id === module.courseId)).map(module => module.id), ...student.topics.map(topic => topic.moduleId)])
  return {
    assigned: assigned.size,
    started: student.topics.filter(topic => topic.started).length,
    completed: student.topics.filter(topic => topic.completedAt).length,
    score: mean(scored.map(topic => Number(topic.score))),
    expected: mean(student.topics.filter(topic => topic.expected !== null).map(topic => Number(topic.expected))),
    gap: mean(scored.filter(topic => topic.expected !== null).map(topic => Number(topic.expected) - Number(topic.score))),
  }
}

export type TopicRollup = {
  id: string; title: string; course: string; concepts: { id: string; name: string }[]
  rows: { student: ResearchStudent; topic: StudentTopic | null }[]
  enrolled: number; started: number; completed: number; score: number | null; expected: number | null; gap: number | null; minutes: number | null
}
// One entry per published topic, with every enrolled student and their attempt.
export function topicRollups(students: ResearchStudent[], modules: ResearchModule[]): TopicRollup[] {
  const known = new Map(modules.map(module => [module.id, { id: module.id, title: module.title, course: module.course, courseId: module.courseId, concepts: module.concepts }]))
  for (const student of students) for (const topic of student.topics) if (!known.has(topic.moduleId)) known.set(topic.moduleId, { id: topic.moduleId, title: topic.title, course: topic.course, courseId: topic.courseId, concepts: topic.concepts })
  return [...known.values()].map(module => {
    const rows = students.flatMap(student => {
      const topic = student.topics.find(item => item.moduleId === module.id) ?? null
      return topic || student.courses.some(course => course.id === module.courseId) ? [{ student, topic }] : []
    })
    const taken = rows.flatMap(row => row.topic ? [row.topic] : [])
    const scored = taken.filter(topic => topic.score !== null)
    return {
      id: module.id, title: module.title || 'Untitled topic', course: module.course, concepts: module.concepts, rows,
      enrolled: rows.length, started: taken.filter(topic => topic.started).length, completed: taken.filter(topic => topic.completedAt).length,
      score: mean(scored.map(topic => Number(topic.score))), expected: mean(taken.filter(topic => topic.expected !== null).map(topic => Number(topic.expected))),
      gap: mean(scored.filter(topic => topic.expected !== null).map(topic => Number(topic.expected) - Number(topic.score))),
      minutes: median(taken.filter(topic => topic.started).map(topic => topic.minutes)),
    }
  })
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) groups.set(key(row), [...groups.get(key(row)) ?? [], row])
  return groups
}
export type AttemptScore = { attempted: number; earned: number; percent: number | null }
const attemptScore = (rows: AttemptTopic[]): AttemptScore => {
  const attempted = rows.reduce((sum, row) => sum + row.attempted, 0), earned = rows.reduce((sum, row) => sum + row.earned, 0)
  return { attempted, earned, percent: attempted ? earned / attempted * 100 : null }
}
// Each student's credit across every item they attempted, pooled over topics.
export function studentAttemptScores(rows: AttemptTopic[]) {
  const byStudent = groupBy(rows, row => row.studentId)
  return new Map([...byStudent].map(([id, items]) => [id, attemptScore(items)]))
}
export type CourseAttempts = { id: string; students: { id: string; score: AttemptScore }[]; average: number | null }
// A course's average is the mean of its students' scores on that course's
// topics, counting only students who attempted at least one item.
export function courseAttemptScores(rows: AttemptTopic[]): CourseAttempts[] {
  return [...groupBy(rows, row => row.courseId)].map(([id, items]) => {
    const students = [...groupBy(items, row => row.studentId)].map(([student, topics]) => ({ id: student, score: attemptScore(topics) })).filter(row => row.score.attempted > 0)
    return { id, students, average: mean(students.map(row => row.score.percent!)) }
  })
}
export const attemptNote = (score: AttemptScore | undefined) => score?.attempted ? `${score.earned % 1 ? score.earned.toFixed(1) : score.earned} of ${number.format(score.attempted)} attempted items` : 'No items attempted'

export type Navigate = (path: string) => void
export const studentPath = (id: string) => `/admin/analytics/students/${id}`
export const topicPath = (id: string) => `/admin/analytics/topics/${id}`
// A real link, so it opens in a new tab; plain clicks stay in the app.
export function PageLink({ path, onNavigate, className = 'analytics-link', children }: { path: string; onNavigate: Navigate; className?: string; children: ReactNode }) {
  function open(event: MouseEvent) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return
    event.preventDefault(); onNavigate(path)
  }
  return <a className={className} href={path} onClick={open}>{children}</a>
}

export const Chevron = () => <svg className="analytics-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>

export function Crumbs({ parent, path, current, onNavigate }: { parent: string; path: string; current: string; onNavigate: Navigate }) {
  return <nav className="analytics-crumbs" aria-label="Breadcrumb"><PageLink path={path} onNavigate={onNavigate}>{parent}</PageLink><Chevron /><span aria-current="page">{current}</span></nav>
}

export type Stat = { label: string; value: ReactNode; note?: string; onClick?: () => void; action?: string }
export function Stats({ items }: { items: Stat[] }) {
  return <dl className="analytics-stats" style={{ ['--columns' as string]: items.length, ['--half' as string]: Math.ceil(items.length / 2) }}>{items.map(item => <div key={item.label} className={item.onClick ? 'is-link' : undefined}>
    <dt>{item.label}</dt><dd>{item.value}</dd>{item.note && <span>{item.note}</span>}
    {item.onClick && <button type="button" className="analytics-stat-open" aria-label={`${item.label}: ${item.action || 'view details'}`} onClick={item.onClick}><Chevron /></button>}
  </div>)}</dl>
}

export function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return <div className="credit-metric-switch" role="group" aria-label={label}>{options.map(([id, name]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{name}</button>)}</div>
}

export function Meter({ value, max = 100, label, text }: { value: number | null; max?: number; label: string; text: string }) {
  return <span className="credit-bar-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value ?? 0} aria-valuetext={text}><span style={{ width: `${max ? Math.min(100, Number(value ?? 0) / max * 100) : 0}%` }} /></span>
}

export function useWidth(initial: number) {
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(Math.max(240, entries[0].contentRect.width)))
    if (container.current) observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  return [container, width] as const
}

export type Bar = { key: string; label: string; value: number; detail?: string }
// Column chart with a hover readout. With onSelect, a column can be picked to
// show what is behind it.
export function BarChart({ rows, unit, caption, empty, format = number.format, selected, onSelect }: {
  rows: Bar[]; unit: string; caption: string; empty: string; format?: (value: number) => string; selected?: string | null; onSelect?: (key: string | null) => void
}) {
  const [active, setActive] = useState<number | null>(null)
  const [container, width] = useWidth(680)
  const max = Math.max(...rows.map(row => row.value), 0)
  const step = max <= 4 ? 1 : Math.pow(10, Math.floor(Math.log10(max / 2)))
  const ceiling = Math.max(1, Math.ceil(max / step) * step)
  const left = 48, right = width - 12, top = 16, bottom = 168
  const slot = (right - left) / Math.max(rows.length, 1)
  const shown = active !== null ? rows[active] : rows.find(row => row.key === selected) ?? null
  const describe = (row: Bar) => `${row.label}: ${format(row.value)} ${unit}${row.detail ? `, ${row.detail}` : ''}`
  return <div className="credit-daily-chart" ref={container}>
    <div className="credit-chart-readout" aria-live="polite">{shown ? <><span>{shown.label}</span><strong>{format(shown.value)}</strong><span>{unit}{shown.detail ? ` · ${shown.detail}` : ''}</span></> : <span>{caption}</span>}</div>
    <svg viewBox={`0 0 ${width} 206`} role={onSelect ? 'group' : 'img'} aria-label={`${caption}. ${rows.length} days. Peak ${format(max)}.`}>
      {[0, .5, 1].map(fraction => <g key={fraction}><line x1={left} x2={right} y1={bottom - fraction * (bottom - top)} y2={bottom - fraction * (bottom - top)} className="credit-gridline" /><text x={left - 10} y={bottom - fraction * (bottom - top) + 4} textAnchor="end">{format(ceiling * fraction)}</text></g>)}
      {rows.map((row, index) => {
        const height = row.value / ceiling * (bottom - top)
        const pick = onSelect && row.value > 0 ? () => onSelect(selected === row.key ? null : row.key) : undefined
        return <g key={row.key} className={`credit-day${active === index ? ' is-active' : ''}${selected === row.key ? ' is-selected' : ''}${pick ? ' is-pickable' : ''}`} tabIndex={0}
          role={pick ? 'button' : 'img'} aria-pressed={pick ? selected === row.key : undefined} aria-label={describe(row)}
          onClick={pick} onKeyDown={event => { if (pick && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); pick() } }}
          onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(index)} onBlur={() => setActive(null)}>
          <rect className="credit-day-slot" x={left + index * slot} y={top} width={slot} height={bottom - top} />
          {height > 0 && <rect className="credit-column" x={left + index * slot + slot * .18} y={bottom - height} width={slot * .64} height={height} rx={Math.min(3, slot * .2)} />}
        </g>
      })}
      {rows.length > 0 && [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])].map(index => <text key={index} x={left + index * slot + slot / 2} y={194} textAnchor={index === 0 ? 'start' : index === rows.length - 1 ? 'end' : 'middle'}>{rows[index].label}</text>)}
    </svg>
    {!max && <p className="credit-chart-empty">{empty}</p>}
  </div>
}

// Activity across the date range in at most 30 columns; decorative beside the numbers.
export function Spark({ values }: { values: number[] }) {
  const size = Math.ceil(values.length / 30)
  const buckets = Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, index * size + size).reduce((sum, value) => sum + value, 0))
  const max = Math.max(...buckets, 1), slot = 96 / buckets.length
  return <svg className="analytics-spark" viewBox="0 0 96 20" aria-hidden="true">{buckets.map((value, index) => <rect key={index} className={value ? undefined : 'is-empty'} x={index * slot + slot * .15} width={slot * .7} y={value ? 20 - Math.max(2, value / max * 20) : 18} height={value ? Math.max(2, value / max * 20) : 2} rx={Math.min(1, slot * .3)} />)}</svg>
}

export type Column<T> = { key: string; label: string; align?: 'left' | 'right'; sort?: (row: T) => number | string | null; render: (row: T) => ReactNode }
type Sort = { key: string; descending: boolean }
// Sortable table. Empty values sort last in both directions. A row opens its
// path, or toggles the detail from `expand` when there is one.
export function DataTable<T>({ caption, columns, rows, rowKey, initialSort, empty, onOpen, expand, pageSize = 50 }: {
  caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; initialSort: Sort; empty: string
  onOpen?: (row: T) => void; expand?: (row: T) => ReactNode; pageSize?: number
}) {
  const [sort, setSort] = useState(initialSort)
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const column = columns.find(item => item.key === sort.key)
  const sorted = column?.sort ? [...rows].sort((a, b) => {
    const x = column.sort!(a), y = column.sort!(b)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    const order = typeof x === 'string' ? x.localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true }) : x - Number(y)
    return sort.descending ? -order : order
  }) : rows
  const visible = all ? sorted : sorted.slice(0, pageSize)
  if (!rows.length) return <p className="credit-empty">{empty}</p>
  function activate(event: MouseEvent, row: T) {
    if ((event.target as HTMLElement).closest('a, button, input')) return
    if (expand) setOpen(value => value === rowKey(row) ? null : rowKey(row))
    else onOpen?.(row)
  }
  return <><div className="analytics-table-scroll"><table className="analytics-table analytics-data-table">
    <caption className="credit-sr-only">{caption}</caption>
    <thead><tr>{expand && <th scope="col" className="analytics-expand-cell"><span className="credit-sr-only">Details</span></th>}{columns.map(item => <th scope="col" key={item.key} data-align={item.align || 'left'} aria-sort={sort.key === item.key ? sort.descending ? 'descending' : 'ascending' : undefined}>
      {item.sort ? <button type="button" className="analytics-sort" onClick={() => setSort(value => ({ key: item.key, descending: value.key === item.key ? !value.descending : typeof item.sort!(rows[0]) !== 'string' }))}>{item.label}<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M5 1 8.5 5h-7z" className="analytics-sort-up" /><path d="M5 11 1.5 7h7z" className="analytics-sort-down" /></svg></button> : item.label}
    </th>)}</tr></thead>
    <tbody>{visible.map(row => {
      const key = rowKey(row), expanded = open === key
      return <Fragment key={key}>
        <tr className={onOpen || expand ? 'is-clickable' : undefined} data-open={expanded || undefined} onClick={onOpen || expand ? event => activate(event, row) : undefined}>
          {expand && <td className="analytics-expand-cell"><button type="button" className="analytics-expand" aria-expanded={expanded} aria-label={expanded ? 'Hide details' : 'Show details'} onClick={() => setOpen(expanded ? null : key)}><Chevron /></button></td>}
          {columns.map((item, index) => index === 0 ? <th scope="row" key={item.key}>{item.render(row)}</th> : <td key={item.key} data-align={item.align || 'left'}>{item.render(row)}</td>)}
        </tr>
        {expand && expanded && <tr className="analytics-detail-row"><td colSpan={columns.length + 1}>{expand(row)}</td></tr>}
      </Fragment>
    })}</tbody>
  </table></div>
    {sorted.length > pageSize && <button type="button" className="credit-show-all" onClick={() => setAll(value => !value)}>{all ? `Show first ${pageSize}` : `Show all ${number.format(sorted.length)}`}</button>}
  </>
}

export type DownloadItem = { label: string; detail: string; disabled?: string; run: () => Promise<void> | void }
export function DownloadList({ items }: { items: DownloadItem[] }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function run(item: DownloadItem) {
    setBusy(item.label); setError('')
    try { await item.run() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not download the file.') } finally { setBusy('') }
  }
  return <div className="analytics-downloads">
    <ul>{items.map(item => <li key={item.label}>
      <div><strong>{item.label}</strong><span>{item.disabled || item.detail}</span></div>
      <button type="button" disabled={Boolean(busy) || Boolean(item.disabled)} onClick={() => void run(item)}>{busy === item.label ? 'Preparing…' : 'Download'}</button>
    </li>)}</ul>
    {error && <p role="alert" className="admin-error">{error}</p>}
  </div>
}
