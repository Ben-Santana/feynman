import { checklistItems, checklistText } from './rubricChecklist.js'
import type { EmotionId } from './components/Bloub'
import type { Paper, Review } from './components/PaperReview'
import type { LearningType } from './learningTypes.js'
import { restoreQueue, type QueuedMessage } from './messageQueue.ts'
import type { ConceptGuide } from './teachingGuide.js'
import type { PointAward } from './points.ts'

export type Level = 'remember' | 'understand' | 'apply' | 'analyze'
export type ConceptRubric = Record<Level, string>
export type BackgroundQuestion = { topic: string; taskLevel: Level; phase: 'probe' | 'return' | 'exit'; originalMessageIndex: number; targetMessageIndex: number; targetQuote: string; rubricItem: string; prerequisite: string; probeLevel: 'remember' | 'understand' | 'apply'; returnTarget: string; probeCount: number }
export type Message = { id?: string; role: 'assistant' | 'user'; content: string; paper?: Paper; review?: Review; boardImage?: string; passedLevel?: Level; rubricFocus?: string; skipRubricItem?: string; skipOfferDeclined?: boolean; helpRequest?: boolean; assistance?: boolean; independentCheck?: boolean; finishAssessment?: boolean; background?: BackgroundQuestion }
export type Judgment = { status: 'supported' | 'needs_clarification' | 'flawed' | 'missing'; result: 'correct' | 'incorrect' | 'undetermined' | 'not_applicable'; evidence: { messageIndex: number; quote: string }[] }
export type Assessment = { complete: boolean; readyToAdvance?: boolean; reason: string; criteria: (Judgment & { aspect: string; skipped?: boolean })[]; task: Judgment; refined?: Record<string, unknown>; skipRecovery?: { level: Level; aspect: string; status: string }[] }
export type LearnerModel = { state: { understands: string[]; potentialMisconceptions: string[]; missingConcepts: string[]; uncertainty: string[]; diagnosticObjective: string; evidence: { messageIndex: number; quote: string }[] }; strategyId: string | null; questionPlan?: unknown; coverageGap?: unknown }
export type Session = { messages: Message[]; draft: string; queue?: QueuedMessage[]; queuePaused?: boolean; sending?: string; assessment: Assessment | null; expression?: EmotionId }
export type Concept = Session & { id: string; name: string; target: Level; rubric: ConceptRubric; guide?: ConceptGuide; mistakes?: Partial<Record<Level, string[]>>; assessmentRecords?: Partial<Record<Level, AssessmentRecord>>; assessments?: Partial<Record<Level, Assessment>>; learnerModel?: LearnerModel; passed: number; stageStart: number; finalSummary?: string; analysisGrade?: number }
export type AssessmentRecord = { id: string; sequence: number; goals: { id: string; credit: number | null; status: string; reason: string }[] }
export type ChatResult = { assessmentRecord?: AssessmentRecord; points?: PointAward[]; rubricFocus?: string; message: string; paper?: Paper; assessment: Assessment | null; expression: EmotionId; finalSummary?: string; analysisGrade?: number; learnerModel?: LearnerModel; assistance?: boolean; independentCheck?: boolean; evaluationReused?: boolean; background?: BackgroundQuestion }

export const levelIds: Level[] = ['remember', 'understand', 'apply', 'analyze']
export const conceptOpening = (name: string): Message => ({ role: 'assistant', content: `Teach me about ${name}.` })
export const startConcepts = (concepts: Concept[]): Concept[] => concepts.map(concept => ({ ...concept, name: concept.name.trim(), rubric: Object.fromEntries(levelIds.map(level => [level, checklistText(checklistItems(concept.rubric[level]))])) as ConceptRubric, passed: 0, stageStart: 0, messages: [conceptOpening(concept.name.trim())], draft: '', assessment: null, assessments: {}, expression: 'attentive' }))
export const targetCount = (level: Level) => levelIds.indexOf(level) + 1
export const conceptFinished = (concept: Concept) => concept.passed >= targetCount(concept.target) || (concept.target === 'analyze' && concept.passed === 3 && Boolean(concept.finalSummary))
export const sessionComplete = (concepts: Concept[]) => concepts.length > 0 && concepts.every(conceptFinished)

export const assessmentTranscript = (concept: Concept, learnerMessage: Message, learningType: LearningType) => levelIds[concept.passed] === 'analyze' && learningType === 'quantitative' ? [...concept.messages.map((message, index) => index < concept.stageStart ? (({ rubricFocus: _focus, skipRubricItem: _skip, ...rest }) => rest)(message) : message), learnerMessage] : stageTranscript(concept, learnerMessage)
export const stageTranscript = (concept: Concept, learnerMessage: Message) => [...concept.messages.slice(concept.stageStart), learnerMessage]

export function restoreLearning(saved: { concepts: Concept[]; activeId: string | null; started?: boolean } | null): { concepts: Concept[]; activeId: string | null; started: boolean } | null {
  if (!Array.isArray(saved?.concepts) || !saved.concepts.length) return null
  const concepts = saved.concepts.filter(concept => concept && typeof concept.id === 'string' && typeof concept.name === 'string' && levelIds.includes(concept.target)).map(concept => restoreQueue({ ...concept, rubric: Object.fromEntries(levelIds.map(level => [level, typeof concept.rubric?.[level] === 'string' ? concept.rubric[level] : ''])) as ConceptRubric, passed: Math.max(0, Math.min(4, Number(concept.passed) || 0)), messages: Array.isArray(concept.messages) ? concept.messages : [], draft: concept.draft || '', stageStart: Number(concept.stageStart) || 0 }))
  if (!concepts.length) return null
  const started = Boolean(saved.started ?? concepts.some(concept => concept.messages.length > 0 || concept.passed > 0))
  const ready = started ? concepts.map(concept => concept.messages.length ? concept : { ...concept, messages: [conceptOpening(concept.name)] }) : concepts
  return { concepts: ready, started, activeId: started ? ready.some(concept => concept.id === saved.activeId) ? saved.activeId : ready[0].id : null }
}

// Later teaching can check off an item skipped at an earlier level.
function withRecoveredSkips(assessments: Concept['assessments'], result: ChatResult): Concept['assessments'] {
  const next = { ...assessments }
  for (const { level, aspect, status } of result.assessment?.skipRecovery ?? []) {
    const saved = next[level]
    if (status !== 'demonstrated' || !saved) continue
    next[level] = { ...saved, criteria: saved.criteria.map(({ skipped, ...item }) => item.aspect === aspect ? { ...item, status: 'supported' as const } : { ...item, ...(skipped ? { skipped } : {}) }) }
  }
  return next
}

// Rubric items the student has stated wrongly at some point. An item fixed later
// earns half a point in the report, so the checklist marks it differently.
function withMistakes(concept: Concept, assessment: Assessment | null): Concept['mistakes'] {
  const judgments = assessment?.refined?.judgments as { contradictions?: unknown[] }[] | undefined
  const wrong = (assessment?.criteria ?? []).filter((item, index) => item.status === 'flawed' || Boolean(judgments?.[index]?.contradictions?.length)).map(item => item.aspect)
  if (!wrong.length) return concept.mistakes
  const level = levelIds[concept.passed]
  return { ...concept.mistakes, [level]: [...new Set([...(concept.mistakes?.[level] ?? []), ...wrong])] }
}

export function advanceConcept(concept: Concept, messages: Message[], result: ChatResult, nextOpening?: { message: string; paper?: Paper }): Concept {
  const passed = concept.passed + ((result.assessment?.complete || result.assessment?.readyToAdvance) ? 1 : 0)
  const continuing = passed > concept.passed && passed < targetCount(concept.target)
  if (continuing && !nextOpening) throw new Error('The next level needs an opening message.')
  const response: Pick<ChatResult, 'rubricFocus' | 'message' | 'paper' | 'assistance' | 'independentCheck' | 'background'> = continuing ? nextOpening! : result
  const showResponse = continuing || (!result.finalSummary && passed < targetCount(concept.target))
  return {
    ...concept, passed,
    stageStart: continuing ? messages.length : concept.stageStart,
    messages: showResponse ? [...messages, { role: 'assistant', content: response.message, ...('rubricFocus' in response && response.rubricFocus ? { rubricFocus: response.rubricFocus } : {}), ...('background' in response && response.background ? { background: response.background } : {}), ...('assistance' in response && response.assistance ? { assistance: true, id: crypto.randomUUID() } : {}), ...('independentCheck' in response && response.independentCheck ? { independentCheck: true } : {}), ...(passed > concept.passed ? { passedLevel: levelIds[concept.passed] } : {}), ...(response.paper ? { paper: response.paper } : {}) }] : messages,
    draft: '', assessment: result.assessment, mistakes: withMistakes(concept, result.assessment), assessments: withRecoveredSkips({ ...concept.assessments, ...(result.assessment ? { [levelIds[concept.passed]]: result.assessment } : {}) }, result), expression: result.expression,
    learnerModel: continuing ? undefined : result.learnerModel,
    ...(result.assessmentRecord ? { assessmentRecords: { ...concept.assessmentRecords, [levelIds[concept.passed]]: result.assessmentRecord } } : {}),
    ...(result.finalSummary ? { finalSummary: result.finalSummary, analysisGrade: result.analysisGrade } : {}),
  }
}
