import { useEffect, useState } from 'react'
import { loadCourseAttemptScores, type CourseModule, type StudentProgress } from '../courseStore'
import { formatScore, progressStatus } from '../courseScores'

export function CourseScores({ courseId, modules, students, onOpenTopic, onOpenStudent }: {
  courseId: string; modules: CourseModule[]; students: StudentProgress[]; onOpenTopic: (id: string) => void; onOpenStudent: (id: string) => void
}) {
  const published = modules.filter(module => module.published_at)
  const publishedIds = new Set(published.map(module => module.id))
  const enrolled = students.filter(student => student.status === 'enrolled')
  const hasAttempts = enrolled.some(student => student.modules.some(module => publishedIds.has(module.moduleId) && progressStatus(module) === 'In progress'))
  const [attempts, setAttempts] = useState<{ courseId: string; scores?: Map<string, number> }>()
  useEffect(() => {
    if (!hasAttempts) return
    const controller = new AbortController()
    loadCourseAttemptScores(courseId, controller.signal)
      .then(scores => { if (!controller.signal.aborted) setAttempts({ courseId, scores }) })
      .catch(() => { if (!controller.signal.aborted) setAttempts({ courseId }) })
    return () => controller.abort()
  }, [courseId, hasAttempts])

  if (!published.length || !enrolled.length) return <div className="course-content-empty"><p>{published.length ? 'No enrolled students yet.' : 'No published assignments yet.'}</p></div>
  const courseAttempts = hasAttempts && attempts?.courseId === courseId ? attempts : undefined
  return <div className="course-scores">
    {hasAttempts && !courseAttempts && <p role="status">Loading grades…</p>}
    {courseAttempts && !courseAttempts.scores && <p role="status">Could not load all grades.</p>}
    <div className="course-score-table-wrap" role="region" aria-label="Assignment scores" tabIndex={0}>
      <table className="course-score-table">
        <caption className="sr-only">Assignment scores by student</caption>
        <thead><tr><th scope="col">Student</th>{published.map(module => <th scope="col" key={module.id}><button type="button" onClick={() => onOpenTopic(module.id)}>{module.title || 'Untitled topic'}</button></th>)}</tr></thead>
        <tbody>{enrolled.map(student => {
          const progressByAssignment = new Map(student.modules.map(progress => [progress.moduleId, progress]))
          return <tr key={student.studentId}>
            <th scope="row"><button type="button" onClick={() => onOpenStudent(student.studentId)}>{student.name}</button></th>
            {published.map(module => {
              const progress = progressByAssignment.get(module.id)
              const status = progressStatus(progress)
              const attemptScore = courseAttempts?.scores?.get(`${student.studentId}:${module.id}`)
              return <td key={module.id}>
                {status === 'Complete' && typeof progress?.score === 'number' ? formatScore(progress.score)
                  : status === 'In progress' && attemptScore !== undefined ? formatScore(attemptScore)
                  : status === 'Complete' ? 'No score'
                  : status === 'In progress' && !courseAttempts?.scores ? '—' : 'Not started'}
              </td>
            })}
          </tr>
        })}</tbody>
      </table>
    </div>
  </div>
}
