import { useState } from 'react'
import { downloadResearchFile } from '../topicReports'
import { downloadResearchRows, downloadTrackingDictionary, type ResearchAssignment } from '../research'
import { DownloadList, type DownloadItem } from './analyticsShared'
import { Select } from './Select'

export function ResearchExports({ course, courseName, assignments, assignmentsLoading, assignmentsError }: {
  course: string; courseName?: string; assignments: ResearchAssignment[] | null; assignmentsLoading: boolean; assignmentsError: string
}) {
  const [incomplete, setIncomplete] = useState(false)
  const [history, setHistory] = useState(false)
  const [selection, setSelection] = useState({ course: '', module: '' })
  const assignment = selection.course === course ? assignments?.find(item => item.id === selection.module) : undefined
  const download = (kind: string) => downloadResearchFile(new URLSearchParams({ course, kind, includeIncomplete: incomplete ? '1' : '0', history: history ? '1' : '0' }))
  const downloadRoster = () => downloadResearchFile(new URLSearchParams({ course, kind: 'roster', ...(assignment ? { module: assignment.id } : {}) }))
  const needsCourse = course ? '' : 'Choose a course above.'
  const scores: DownloadItem[] = [
    { label: 'Topic scores', detail: 'One row per participant and topic: first-attempt and final rubric scores, coverage, versions.', disabled: needsCourse, run: () => download('topics') },
    { label: 'Criterion details', detail: 'One row per rubric goal: credits, attempts, assistance, evaluator versions.', disabled: needsCourse, run: () => download('criteria') },
    { label: 'Scoring data dictionary', detail: 'Definitions for both score files.', run: () => download('dictionary') },
  ]
  return <section className="analytics-section" aria-labelledby="research-exports-title">
    <header className="analytics-section-header"><div><h2 id="research-exports-title">Exports</h2><p className="analytics-section-note">Research files for consented participants{courseName ? ` in ${courseName}` : ''}. Rows use participant codes, never names or emails.</p></div></header>
    <h3 className="analytics-downloads-title">Topic scores</h3>
    <div className="analytics-panel">
      <p className="analytics-panel-note">Score exports are per course. By default, only each participant's latest report with full first-attempt and final coverage is included.</p>
      <label className="analytics-check"><input type="checkbox" checked={incomplete} onChange={event => setIncomplete(event.target.checked)} /> Include incomplete coverage</label>
      <label className="analytics-check"><input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)} /> Include earlier report snapshots</label>
    </div>
    <DownloadList items={scores} />
    <h3 className="analytics-downloads-title">Activity and pre-topic questions</h3>
    <DownloadList items={[
      { label: 'Activity summary', detail: 'One row per participant: first and last activity, active days, weeks and minutes, topics started and completed.', run: () => downloadResearchRows('activity_summary', course) },
      { label: 'Activity events', detail: 'Every recorded event with its time, session and topic.', run: () => downloadResearchRows('activity', course) },
      { label: 'Pre-topic answers', detail: 'One row per participant, topic and concept: answers, completion, topic, concept and rubric scores.', run: () => downloadResearchRows('prequestionnaire', course) },
      { label: 'Tracking data dictionary', detail: 'Question wording, scales and definitions for the activity and pre-topic files.', run: downloadTrackingDictionary },
    ]} />
    <details className="analytics-restricted"><summary>Restricted roster matching</summary>
      <p>Maps participant codes to names and emails for joining classroom grades. It applies to every research file. Store it separately from the analysis files.</p>
      {course && assignments && <Select label="Assignment" className="analytics-roster-assignment" value={assignment?.id || ''}
        onChange={module => setSelection({ course, module })}
        options={[{ value: '', label: 'All assignments' }, ...assignments.map(item => ({ value: item.id, label: item.title || 'Untitled assignment' }))]} />}
      {assignmentsLoading && <p role="status">Loading assignments…</p>}
      {assignmentsError && <p role="status">{assignmentsError}</p>}
      <DownloadList items={[{ label: 'Roster mapping', detail: assignment ? 'Participant code, name, email and Feynman grade (0–100) for students with a grade on this assignment.' : 'Participant code, name, email and Feynman grade (0–100) across attempted rubric items in the course.', disabled: needsCourse, run: downloadRoster }]} />
    </details>
  </section>
}
