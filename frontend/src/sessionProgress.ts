import { checklistItems } from './rubricChecklist.js'
import { conceptFinished, levelIds, sessionComplete, targetCount, type Concept } from './learningFlow.ts'

// Completion includes goals passed or skipped, rather than measuring mastery.
// The score covers only those completed goals, using the report's points:
// 1 for a goal shown, half after fixing a stated mistake, 0 for a skip.
export function sessionProgress(concepts: Concept[]) {
  let completed = 0
  let total = 0
  let earned = 0
  for (const concept of concepts) {
    for (const [index, level] of levelIds.slice(0, targetCount(concept.target)).entries()) {
      const items = checklistItems(concept.rubric[level])
      const count = Math.max(items.length, 1)
      total += count
      const closed = conceptFinished(concept) || index < concept.passed
      if (!closed && index !== concept.passed) continue
      const assessment = concept.assessments?.[level] ?? (!concept.assessments || index === concept.passed ? concept.assessment : null)
      if (closed && !items.length) earned += 1
      let settled = 0
      for (const item of items) {
        const judgment = assessment?.criteria.find(criterion => criterion.aspect.trim() === item)
        const shown = !judgment?.skipped && (judgment?.status === 'supported' || (!judgment && index < concept.passed))
        if (shown) earned += concept.mistakes?.[level]?.includes(item) ? .5 : 1
        if (shown || judgment?.skipped) settled++
      }
      completed += closed ? count : settled
    }
  }
  const percent = total ? sessionComplete(concepts) ? 100 : Math.min(99, Math.round(completed / total * 100)) : 0
  return { completed, total, percent, score: completed ? Math.round(earned / completed * 100) : null }
}
