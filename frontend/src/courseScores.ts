import type { StudentProgress } from './courseStore'
import { conceptFinished, type Concept } from './learningFlow'

export type StudentModuleProgress = StudentProgress['modules'][number]

export function progressStatus(progress?: StudentModuleProgress) {
  if (!progress?.started) return 'Not started'
  const concepts = progress.concepts.map(concept => ({ ...concept, finalSummary: concept.finalSummary ? 'saved' : undefined }) as Concept)
  return concepts.length > 0 && concepts.every(conceptFinished) ? 'Complete' : 'In progress'
}

export const formatScore = (score: number) => `${Math.round(score)}%`
