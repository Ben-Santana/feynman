// Analytics page with generated sample data, for working on the layout without
// a database: open /analytics-preview.html on the dev server. Not part of the build.
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { supabase } from '../accounts'
import { AdminAnalyticsPage } from '../components/AdminAnalyticsPage'
import type { ResearchAnalytics, ResearchModule, ResearchStudent, ResearchStudents, StudentTopic } from '../research'

let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)]
const day = (offset: number) => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10)
const monday = (date: string) => { const time = Date.parse(`${date}T00:00:00Z`); return new Date(time - ((new Date(time).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10) }
const id = (prefix: string, index: number) => `${prefix}0000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const courses = [{ id: id('c', 1), name: 'PH 1110 · Mechanics' }, { id: id('c', 2), name: 'CH 1010 · Molecularity' }]
const modules: ResearchModule[] = [
  ['Newton\'s laws of motion', 0, ['Inertia', 'Net force', 'Action and reaction']], ['Work and kinetic energy', 0, ['Work', 'Kinetic energy', 'Work–energy theorem']],
  ['Conservation of momentum', 0, ['Momentum', 'Impulse', 'Collisions']], ['Rotational dynamics', 0, ['Torque', 'Moment of inertia']],
  ['Atomic structure', 1, ['Orbitals', 'Electron configuration', 'Periodic trends']], ['Chemical bonding', 1, ['Ionic bonds', 'Covalent bonds', 'Molecular geometry']],
].map(([title, course, concepts], index) => ({ id: id('a', index + 1), title: title as string, courseId: courses[course as number].id, course: courses[course as number].name, publishedAt: `${day(60 - index * 6)}T12:00:00Z`, concepts: (concepts as string[]).map(name => ({ id: name.toLowerCase().replaceAll(' ', '-'), name })) }))
const names = ['Amara Okafor', 'Bao Nguyen', 'Carmen Ruiz', 'Dmitri Volkov', 'Elena Rossi', 'Farid Haddad', 'Grace Kim', 'Hiro Tanaka', 'Imani Brooks', 'Jonas Weber', 'Keiko Sato', 'Liam O\'Connor', 'Mei Chen', 'Noor Ahmed', 'Omar Farouk', 'Priya Nair', 'Quinn Baker', 'Rosa Alvarez', 'Sven Lindqvist', 'Tala Reyes', 'Uma Patel', 'Viktor Novak', 'Wanjiru Kamau', 'Yusuf Demir']

function student(name: string, index: number, days: number): ResearchStudent {
  const enrolled = index % 5 === 0 ? courses : [courses[index % 2]]
  const engagement = index % 8 === 7 ? 0 : .15 + random() * .7
  const joined = 14 + Math.floor(random() * 50)
  const history = Array.from({ length: joined }, (_, offset) => offset).filter(offset => random() < engagement * (offset < 10 && index % 6 === 5 ? 0 : 1)).map(offset => ({ date: day(offset), minutes: 4 + Math.floor(random() * 55), events: 0 })).map(row => ({ ...row, events: row.minutes + 2 + Math.floor(random() * 4) })).reverse()
  const daily = history.filter(row => row.date >= day(days - 1))
  const skill = 35 + random() * 60
  const topics: StudentTopic[] = modules.filter(module => enrolled.some(course => course.id === module.courseId)).flatMap((module, order) => {
    if (!history.length || random() > engagement + .35 - order * .08) return []
    const done = random() < .5 + engagement * .5
    const expected = Math.round((skill + (random() - .35) * 45) / 10) * 10
    const concepts = module.concepts.map(concept => ({ ...concept, rating: 1 + Math.floor(random() * 5), score: done ? pick([0, 50, 50, 100, 100, 100]) : null }))
    const score = done ? Math.round(concepts.reduce((sum, concept) => sum + concept.score!, 0) / concepts.length) : null
    const worked = pick(history)
    return [{ moduleId: module.id, title: module.title, courseId: module.courseId, course: module.course, started: true, restarted: done && random() < .15, answeredAt: `${worked.date}T14:00:00Z`, prior: pick(['none', 'none', 'this_course', 'elsewhere'] as const),
      expected: Math.max(0, Math.min(100, expected)), completedAt: done ? `${worked.date}T15:10:00Z` : null, score, firstScore: done ? Math.max(0, score! - 10) : null, finalScore: score, latestScore: done ? Math.min(100, score! + 15) : null,
      minutes: 12 + Math.floor(random() * 70), lastAt: `${worked.date}T15:10:00Z`, concepts }]
  })
  const calls = daily.reduce((sum, row) => sum + Math.ceil(row.minutes / 3), 0)
  return { id: id('b', index + 1), name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.edu`, code: id('d', index + 1), courses: enrolled,
    firstAt: history[0] ? `${history[0].date}T13:00:00Z` : null, lastAt: history.length ? `${history[history.length - 1].date}T16:00:00Z` : null,
    activeDays: daily.length, minutes: daily.reduce((sum, row) => sum + row.minutes, 0), totalDays: history.length, totalMinutes: history.reduce((sum, row) => sum + row.minutes, 0),
    appOpens: daily.length * 2, topicOpens: daily.length + topics.length, reportViews: topics.filter(topic => topic.completedAt).length,
    weeks: [...new Set(history.map(row => monday(row.date)))], daily, topics, aiCost: calls ? calls * .0113 : null, aiCalls: calls }
}

function roster(days: number, course: string): ResearchStudents {
  seed = 7
  const students = names.map((name, index) => student(name, index, days)).filter(item => !course || item.courses.some(entry => entry.id === course))
  return { days, generatedAt: new Date().toISOString(), students, modules: modules.filter(module => !course || module.courseId === course) }
}

function analytics(days: number, course: string): ResearchAnalytics {
  const { students } = roster(days, course)
  const active = students.filter(item => item.activeDays)
  const minutes = active.map(item => item.minutes).sort((a, b) => a - b)
  const cohortWeeks = Array.from({ length: 8 }, (_, index) => monday(day(index * 7)))
  const topics = students.flatMap(item => item.topics)
  const scored = topics.filter(topic => topic.score !== null)
  const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const ratings = topics.flatMap(topic => topic.concepts)
  return { days, generatedAt: new Date().toISOString(),
    engagement: { participants: students.length, everActive: students.filter(item => item.lastAt).length, active: active.length, returning: active.filter(item => item.activeDays > 1).length,
      minutes: minutes.reduce((sum, value) => sum + value, 0), medianMinutes: minutes.length ? minutes[minutes.length >> 1] : null, topicOpens: students.reduce((sum, item) => sum + item.topicOpens, 0),
      topicsCompleted: topics.filter(topic => topic.completedAt).length, trackingStartedAt: `${day(64)}T12:00:00Z`,
      daily: Array.from({ length: days }, (_, index) => day(days - 1 - index)).map(date => { const rows = students.flatMap(item => item.daily.filter(row => row.date === date)); return { date, students: rows.length, minutes: rows.reduce((sum, row) => sum + row.minutes, 0) } }),
      cohorts: cohortWeeks.map(week => { const members = students.filter(item => item.weeks[0] === week); return { week, size: members.length, active: [0, 1, 2, 3, 4].map(offset => { const target = new Date(Date.parse(`${week}T00:00:00Z`) + offset * 7 * 864e5).toISOString().slice(0, 10); return target > day(0) ? null : members.filter(item => item.weeks.includes(target)).length }) } }).filter(row => row.size) },
    prequestionnaire: { responses: topics.length, students: students.filter(item => item.topics.length).length, completed: scored.length, expected: average(topics.map(topic => topic.expected!)), actual: average(scored.map(topic => topic.score!)),
      gap: average(scored.map(topic => topic.expected! - topic.score!)), points: scored.map(topic => ({ expected: topic.expected!, actual: topic.score!, title: topic.title })),
      ratings: [1, 2, 3, 4, 5].map(rating => { const rows = ratings.filter(item => item.rating === rating); const withScore = rows.filter(item => item.score !== null); return { rating, count: rows.length, scored: withScore.length, score: average(withScore.map(item => item.score!)) } }),
      prior: { none: topics.filter(topic => topic.prior === 'none').length, this_course: topics.filter(topic => topic.prior === 'this_course').length, elsewhere: topics.filter(topic => topic.prior === 'elsewhere').length },
      topics: modules.filter(module => !course || module.courseId === course).map(module => { const rows = topics.filter(topic => topic.moduleId === module.id); const done = rows.filter(topic => topic.score !== null); return { moduleId: module.id, title: module.title, course: module.course, responses: rows.length, completed: done.length, expected: average(rows.map(topic => topic.expected!)), actual: average(done.map(topic => topic.score!)) } }).filter(row => row.responses) } }
}

function usage(days: number) {
  const { students } = roster(days, '')
  const daily = Array.from({ length: days }, (_, index) => day(days - 1 - index)).map(date => { const calls = students.reduce((sum, item) => sum + Math.ceil((item.daily.find(row => row.date === date)?.minutes ?? 0) / 3), 0); return { date, cost: calls * .0113, tokens: calls * 4200, calls } })
  const calls = daily.reduce((sum, row) => sum + row.calls, 0)
  return { days, generatedAt: new Date().toISOString(), totals: { cost: calls * .0113, tokens: calls * 4200, calls, users: students.filter(item => item.aiCalls).length, unpriced: 0, unreported: 0 }, daily,
    features: [['Teaching chat', .62], ['Evaluation', .27], ['Rubric generation', .11]].map(([name, part]) => ({ name, cost: calls * .0113 * (part as number), tokens: Math.round(calls * 4200 * (part as number)), calls: Math.round(calls * (part as number)) })),
    users: students.filter(item => item.aiCalls).map(item => ({ id: item.id, name: item.name, email: item.email, cost: item.aiCost, tokens: item.aiCalls * 4200, calls: item.aiCalls })) }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
const realFetch = window.fetch.bind(window)
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
  const args = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
  const rpc = /\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)?.[1]
  if (rpc === 'admin_research_courses') return json(courses)
  if (rpc === 'admin_research_analytics') return json(analytics(args.window_days, args.target_course || ''))
  if (rpc === 'admin_research_students') return location.search.includes('legacy') ? new Response(JSON.stringify({ code: 'PGRST202', message: 'missing' }), { status: 404, headers: { 'Content-Type': 'application/json' } }) : json(roster(args.window_days, args.target_course || ''))
  if (rpc === 'admin_learning_survey_responses') return json({ responses: [], pending: 0 })
  if (rpc) return json([])
  if (url.pathname === '/api/admin/research/attempts') { seed = 11; return json({ topics: roster(30, url.searchParams.get('course') || '').students.flatMap(item => item.topics.map(topic => { const attempted = 1 + Math.floor(random() * topic.concepts.length * 3); return { studentId: item.id, moduleId: topic.moduleId, courseId: topic.courseId, attempted, earned: Math.round(attempted * (.3 + random() * .7) * 2) / 2 } })) }) }
  if (url.pathname === '/api/admin/usage') return json(usage(Number(url.searchParams.get('days'))))
  return realFetch(input, init)
}
supabase().auth.getSession = (async () => ({ data: { session: { access_token: 'preview' } }, error: null })) as never

function Preview() {
  const [page, setPage] = useState(location.hash.slice(1) || '/admin/analytics')
  useEffect(() => { const sync = () => setPage(location.hash.slice(1) || '/admin/analytics'); window.addEventListener('hashchange', sync); return () => window.removeEventListener('hashchange', sync) }, [])
  return <main onClickCapture={event => { const link = (event.target as HTMLElement).closest('a'); if (link?.getAttribute('href')?.startsWith('/admin/')) { event.preventDefault(); event.stopPropagation(); location.hash = link.getAttribute('href')! } }}>
    <AdminAnalyticsPage page={page} onNavigate={path => { location.hash = path }} />
  </main>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>)
