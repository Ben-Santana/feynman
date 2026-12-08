import { validateCourseBannerFile, type CourseBanner } from './courseAppearance'
import { accountFetch, accountSignal, requireAccount, supabase } from './accounts'
import { canTeachCourses } from './coursePermissions'
import { COMMUNITY_LIBRARY_ENABLED } from './features'
import { decodeSession, encodeSession, flushSessionSaves, getSaveStatus, type CloudSession, type SavedSession } from './learningStore'
import { sessionComplete, startConcepts, type Concept, type Level, type Session } from './learningFlow'
import { canStart } from './rubricSetup'
import type { DashboardModule } from './dashboardData'
import { normalizeAppearance, type CharacterAppearance } from './characterAppearance'

export const COURSE_SUBJECTS = ['General STEM', 'Mathematics', 'Physics', 'Chemistry', 'Biology', 'Computer Science', 'Electrical Engineering', 'Mechanical Engineering', 'Civil Engineering', 'Chemical Engineering', 'Biomedical Engineering', 'Aerospace Engineering', 'Materials Science', 'Environmental Science', 'Earth Science', 'Astronomy', 'Statistics', 'Data Science', 'Robotics', 'Other'] as const
export type CourseCollection = 'enrolled' | 'community'

export type EnrollmentMode = 'open' | 'approval'
export type EnrollmentStatus = 'pending' | 'enrolled' | 'rejected'
export type Course = { id: string; instructor_id: string; name: string; code: string; enrollment_mode: EnrollmentMode; created_at: string; banner?: CourseBanner; appearance_revision?: number; bannerUrl?: string | null; pinned?: boolean; is_public?: boolean; subject?: string; subjects?: string[]; starred?: boolean; star_count?: number; /** The account owns or co-teaches the course. */ teaching?: boolean }
export const courseSubjects = (course: Course): string[] => course.subjects ?? [course.subject ?? 'General STEM']
export type Enrollment = { course_id: string; student_id: string; status: EnrollmentStatus }
export type CourseModule = { id: string; course_id: string; title: string; document: CloudSession['document']; revision: number; published_at: string | null; created_at: string }
export type StudentProgress = { studentId: string; name: string; email: string; status: EnrollmentStatus; modules: { moduleId: string; started: boolean; score: number | null; temporaryScore?: number | null; concepts: { id: string; name: string; target: Level; passed: number; finalSummary: boolean }[] }[] }
export type ModuleProgress = { moduleId: string; sessionId: string; complete: boolean; score: number | null }
/** `owner`, `invited`, and `email` describe teachers and are sent only to the course's teachers. */
export type CoursePerson = { id: string; name: string; role: 'instructor' | 'student'; appearance: CharacterAppearance; owner?: boolean; invited?: boolean; email?: string }
export type ModuleSession = SavedSession<Concept, Session>

export async function loadCourseAttemptScores(courseId: string, signal: AbortSignal, selection?: { kind: 'student' | 'module'; id: string }) {
  const query = selection ? `?${new URLSearchParams({ [selection.kind]: selection.id })}` : ''
  const response = await accountFetch(`/api/courses/${encodeURIComponent(courseId)}/attempt-scores${query}`, { signal })
  if (!response.ok) throw new Error('Could not load temporary grades.')
  const { topics }: { topics: { studentId: string; moduleId: string; score: number }[] } = await response.json()
  return new Map(topics.map(topic => [`${topic.studentId}:${topic.moduleId}`, topic.score]))
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const signal = accountSignal()
  const { data, error } = await supabase().rpc(name, args).abortSignal(signal)
  signal.throwIfAborted()
  if (error) {
    if (error.code === 'PGRST202' || error.code === '42P01') throw new Error('Courses are not configured. Apply the latest course migrations, then retry.')
    throw Object.assign(new Error(error.message || 'Could not save changes. Please retry.'), { code: error.code })
  }
  return data as T
}
// The first start of an assigned topic waits for the pre-topic questions.
export const needsPreTopic = (reason: unknown) => (reason as { code?: string } | null)?.code === 'FA010'
export const moduleConcepts = (module: CourseModule) => ((module.document.session.concepts as { id: string; name: string }[] | undefined) ?? []).map(({ id, name }) => ({ id, name }))
const coTeaching = (signal: AbortSignal) => supabase().from('course_teachers').select('course_id').eq('teacher_id', requireAccount().id).eq('status', 'active').abortSignal(signal)
function markTeaching<T extends Course>(courses: T[], rows: { course_id: string }[]): T[] {
  const ids = new Set(rows.map(row => row.course_id))
  const account = requireAccount().id
  return courses.map(course => ({ ...course, teaching: course.instructor_id === account || ids.has(course.id) }))
}
export async function loadCourses() {
  const signal = accountSignal()
  const [courses, enrollments, pins, community, stars, counts, teaching] = await Promise.all([
    supabase().from('courses').select('*').order('created_at', { ascending: false }).abortSignal(signal),
    supabase().from('course_enrollments').select('*').eq('student_id', requireAccount().id).abortSignal(signal),
    supabase().from('course_pins').select('course_id').eq('user_id', requireAccount().id).abortSignal(signal),
    COMMUNITY_LIBRARY_ENABLED ? rpc<Course[]>('community_courses', {}) : [] as Course[],
    COMMUNITY_LIBRARY_ENABLED ? supabase().from('course_stars').select('course_id').eq('user_id', requireAccount().id).abortSignal(signal) : { data: [] as { course_id: string }[], error: null },
    COMMUNITY_LIBRARY_ENABLED ? rpc<Record<string, number>>('course_star_counts', {}) : {} as Record<string, number>,
    coTeaching(signal),
  ])
  signal.throwIfAborted()
  if (courses.error || enrollments.error) throw new Error('Could not load courses. Apply the courses migration if this is a new setup, then retry.')
  if (pins.error) throw new Error('Could not load pinned courses. Apply the latest course migrations, then retry.')
  if (stars.error) throw new Error('Could not load starred courses. Please retry.')
  if (teaching.error) throw new Error('Could not load course teachers. Apply the latest course migrations, then retry.')
  const starredIds = new Set(stars.data.map(star => star.course_id))
  const allCourses = new Map(community.map(course => [course.id, course]))
  for (const course of courses.data as Course[]) allCourses.set(course.id, course)
  const pinnedIds = new Set(pins.data.map(pin => pin.course_id))
  const resolved = await Promise.all(markTeaching([...allCourses.values()], teaching.data).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map(course => resolveCourseBanner({ ...course, pinned: pinnedIds.has(course.id), starred: starredIds.has(course.id), star_count: counts[course.id] ?? 0 })))
  signal.throwIfAborted()
  return { courses: resolved, enrollments: enrollments.data as Enrollment[] }
}
export async function loadDashboardCourses() {
  const signal = accountSignal()
  const [courses, enrollments, teaching] = await Promise.all([
    supabase().from('courses').select('id,instructor_id,name,code,enrollment_mode,created_at,banner').order('created_at', { ascending: false }).abortSignal(signal),
    supabase().from('course_enrollments').select('course_id,student_id,status').eq('student_id', requireAccount().id).abortSignal(signal),
    coTeaching(signal),
  ])
  signal.throwIfAborted()
  if (courses.error || enrollments.error || teaching.error) throw new Error('Could not load classes. Please retry.')
  const modules = courses.data.length
    ? await supabase().from('course_modules').select('id,course_id,title,published_at,created_at').in('course_id', courses.data.map(course => course.id)).order('created_at', { ascending: false }).abortSignal(signal)
    : { data: [], error: null }
  signal.throwIfAborted()
  if (modules.error) throw new Error('Could not load class tasks. Please retry.')
  const resolved = await Promise.all(markTeaching(courses.data as Course[], teaching.data).map(resolveCourseBanner))
  signal.throwIfAborted()
  return { courses: resolved, enrollments: enrollments.data as Enrollment[], modules: modules.data as DashboardModule[] }
}

export async function loadCourse(id: string) {
  const signal = accountSignal()
  const { courses, enrollments } = await loadCourses()
  const course = courses.find(value => value.id === id)
  if (!course) throw new Error('Course not found.')
  const account = requireAccount()
  const instructor = Boolean(course.teaching) && canTeachCourses(account.role)
  const enrollment = enrollments.find(value => value.course_id === id)
  if (!instructor && enrollment?.status !== 'enrolled' && !(COMMUNITY_LIBRARY_ENABLED && course.is_public)) return { course, enrollment, modules: [] as CourseModule[], progress: [] as StudentProgress[], ownProgress: [] as ModuleProgress[], people: [] as CoursePerson[] }
  const [modules, progress, people] = await Promise.all([
    supabase().from('course_modules').select('*').eq('course_id', id).order('published_at').order('created_at').order('id').abortSignal(signal),
    instructor ? rpc<StudentProgress[]>('course_progress', { target_course: id }) : Promise.resolve([]),
    instructor || enrollment?.status === 'enrolled' ? rpc<CoursePerson[]>('course_people', { target_course: id }) : Promise.resolve([]),
  ])
  signal.throwIfAborted()
  if (modules.error) throw new Error('Could not load topics. Please retry.')
  const ownProgress: ModuleProgress[] = []
  if (!instructor) {
    const enrolled = enrollment?.status === 'enrolled'
    const links = await supabase().from(enrolled ? 'course_assignments' : 'community_topic_copies').select('module_id,session_id').eq(enrolled ? 'student_id' : 'owner_id', requireAccount().id).abortSignal(signal)
    if (links.error) throw new Error('Could not load assignment progress. Please retry.')
    const relevant = links.data.filter(link => modules.data.some(module => module.id === link.module_id))
    if (relevant.length) {
      const sessionIds = relevant.map(link => link.session_id)
      const [saved, scores] = await Promise.all([
        supabase().from('learning_sessions').select('id,concepts:document->session->concepts').eq('owner_id', requireAccount().id).in('id', sessionIds).abortSignal(signal),
        rpc<{ sessionId: string; score: number | null }[]>('own_topic_scores', { target_sessions: sessionIds }),
      ])
      if (saved.error) throw new Error('Could not load assignment progress. Please retry.')
      for (const link of relevant) {
        const concepts = saved.data.find(row => row.id === link.session_id)?.concepts
        ownProgress.push({ moduleId: link.module_id, sessionId: link.session_id, complete: Array.isArray(concepts) && sessionComplete(concepts as Concept[]), score: scores.find(value => value.sessionId === link.session_id)?.score ?? null })
      }
    }
  }
  signal.throwIfAborted()
  return { course, enrollment, modules: modules.data as CourseModule[], progress, ownProgress, people: people.map(person => ({ ...person, appearance: normalizeAppearance(person.appearance) })) }
}
export const createCourse = (name: string, mode: EnrollmentMode, shared = false, subjects = ['General STEM']) => rpc<Course>('create_tagged_course', { course_name: name, enrollment: mode, shared, course_subjects: subjects })
export const setCourseSharing = (course: Course, shared: boolean, subjects: string[]) => rpc<Course>('set_course_subjects', { target_course: course.id, shared, course_subjects: subjects, expected_revision: course.appearance_revision ?? 1 })
export const setCourseStar = (id: string, starred: boolean) => rpc<void>('set_course_star', { target_course: id, starred })
export const setCoursePin = (id: string, pinned: boolean) => rpc<void>('set_course_pin', { target_course: id, pinned })
export const deleteCourse = (id: string) => rpc<void>('delete_course', { target_course: id })
export const joinCourse = (code: string) => rpc<Enrollment>('join_course', { course_code: code.trim().toUpperCase() })
export async function leaveCourse(id: string) {
  const signal = accountSignal()
  await flushSessionSaves()
  signal.throwIfAborted()
  if (getSaveStatus().state !== 'saved') throw new Error('Save your work and resolve any save conflicts before leaving a course.')
  await rpc<void>('leave_course', { target_course: id })
}
export const inviteCourseTeacher = (id: string, email: string) => rpc<void>('invite_course_teacher', { target_course: id, teacher_email: email })
export const removeCourseTeacher = (id: string, teacher: string) => rpc<void>('remove_course_teacher', { target_course: id, target_teacher: teacher })
export const respondCourseInvitation = (id: string, accept: boolean) => rpc<void>('respond_course_invitation', { target_course: id, accept })
export const setEnrollmentMode = (id: string, mode: EnrollmentMode) => rpc<Course>('set_course_enrollment', { target_course: id, enrollment: mode })
export const decideEnrollment = (id: string, student: string, decision: 'enrolled' | 'rejected') => rpc<void>('decide_course_enrollment', { target_course: id, target_student: student, decision })
export async function saveModule(courseId: string, record: ModuleSession, revision: number) {
  const signal = accountSignal()
  const document = await encodeSession(record)
  signal.throwIfAborted()
  return rpc<CourseModule>('save_course_module', { target_course: courseId, target_module: record.id, module_title: record.title, module_document: document, expected_revision: revision })
}
export const deleteModule = (id: string, revision: number) => rpc<void>('delete_course_module', { target_module: id, expected_revision: revision })
export const publishModule = (id: string, revision: number) => rpc<CourseModule>('publish_course_module', { target_module: id, expected_revision: revision })
/** Another teacher saved, published, or deleted the draft after this copy was loaded. */
export const moduleChanged = (reason: unknown) => (reason as { code?: string } | null)?.code === '40001'
/** The draft's saved revision, or null once it is published or deleted. */
export async function loadModuleRevision(courseId: string, id: string) {
  const signal = accountSignal()
  const { data, error } = await supabase().from('course_modules').select('revision,published_at').eq('course_id', courseId).eq('id', id).abortSignal(signal).maybeSingle()
  signal.throwIfAborted()
  if (error) throw new Error('Could not check the topic. Please retry.')
  return data && !data.published_at ? data.revision as number : null
}
export async function loadModuleDraft(courseId: string, id: string) {
  const signal = accountSignal()
  const { data, error } = await supabase().from('course_modules').select('*').eq('course_id', courseId).eq('id', id).abortSignal(signal).single()
  signal.throwIfAborted()
  if (error || !data) throw new Error('Could not load the topic. Please retry.')
  const module = data as CourseModule
  if (module.published_at) throw new Error('Published topics cannot be edited.')
  const record = await decodeSession<Concept, Session>({ owner_id: requireAccount().id, id, title: module.title, document: module.document, revision: module.revision, updated_at: module.created_at })
  return { record, revision: module.revision }
}
/** An unsaved copy of a topic's title, learning type, concepts, and rubrics. Its source files are not copied. */
export async function copyModule(courseId: string, id: string, newId: string): Promise<ModuleSession> {
  const signal = accountSignal()
  const { data, error } = await supabase().from('course_modules').select('*').eq('course_id', courseId).eq('id', id).abortSignal(signal).single()
  signal.throwIfAborted()
  if (error || !data) throw new Error('Could not load the topic. Please retry.')
  const module = data as CourseModule
  const document = { ...module.document, session: { ...module.document.session, files: [] } }
  const record = await decodeSession<Concept, Session>({ owner_id: requireAccount().id, id: newId, title: module.title, document, revision: 0, updated_at: module.created_at })
  return { ...record, started: false, activeId: null }
}
/** A teacher's own practice run of a draft or published topic. It is an ordinary personal session: not an assignment, never in course progress or scores. */
export async function tryModule(courseId: string, id: string): Promise<ModuleSession> {
  const record = await copyModule(courseId, id, crypto.randomUUID())
  if (!record.learningType || !canStart(record.concepts)) throw new Error('Finish this draft’s concepts and rubric before trying it.')
  const concepts = startConcepts(record.concepts)
  return { ...record, title: `${record.title || 'Untitled topic'} (trial)`.slice(0, 120), started: true, concepts, activeId: concepts[0].id, updatedAt: Date.now(), setupStep: 'rubric', files: [] }
}
export async function startModule(id: string, personal = false) {
  const signal = accountSignal()
  await flushSessionSaves()
  signal.throwIfAborted()
  if (getSaveStatus().state === 'conflict') throw new Error('Resolve the session save conflict before opening a topic.')
  const row = await rpc<CloudSession>(personal ? 'take_community_topic' : 'start_course_module', { target_module: id })
  signal.throwIfAborted()
  return decodeSession<Concept, Session>(row, true)
}

export async function restartModule(moduleId: string, sessionId: string) {
  const signal = accountSignal()
  const row = await rpc<CloudSession>('restart_course_module', { target_module: moduleId, previous_session: sessionId })
  signal.throwIfAborted()
  return decodeSession<Concept, Session>(row, true)
}

async function resolveCourseBanner(course: Course): Promise<Course> {
  if (course.banner?.type !== 'image') return course
  const signal = accountSignal()
  const { data } = await supabase().storage.from('course-banners').createSignedUrl(course.banner.path, 3600)
  signal.throwIfAborted()
  return { ...course, bannerUrl: data?.signedUrl ?? null }
}
export async function updateCourseDetails(course: Course, changes: { name?: string; banner?: CourseBanner; enrollment?: EnrollmentMode }) {
  const signal = accountSignal()
  const saved = await rpc<Course>('update_course_details', { target_course: course.id, course_name: changes.name ?? null, course_banner: changes.banner ?? null, enrollment: changes.enrollment ?? null, expected_revision: course.appearance_revision ?? 1 })
  signal.throwIfAborted()
  return resolveCourseBanner(saved)
}

export async function uploadCourseBanner(courseId: string, file: File) {
  validateCourseBannerFile(file)
  const signal = accountSignal()
  const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp'
  const path = `${courseId}/${crypto.randomUUID()}.${extension}`
  const { error } = await supabase().storage.from('course-banners').upload(path, file, { contentType: file.type, upsert: false })
  signal.throwIfAborted()
  if (error) throw new Error('Could not upload the banner. Please retry.')
  return path
}
export async function removeUnusedCourseBanner(path: string) {
  const signal = accountSignal()
  await supabase().storage.from('course-banners').remove([path])
  signal.throwIfAborted()
}

export type StudentTopicSession = { sessionId: string; updatedAt: string; concepts: Concept[] }
/** A student's chat and rubric judgments for one published topic. Null until they start it. */
export const loadStudentTopicSession = (courseId: string, moduleId: string, studentId: string) =>
  rpc<StudentTopicSession | null>('course_student_session', { target_course: courseId, target_module: moduleId, target_student: studentId })
