/** An agent's question and what the person answered, as the thread shows them. */
export type AnsweredQuestion = { prompt: string; description?: string; answer: string }

export const RUN_QUESTION_TOOL_NAME = 'harness_report_blocker'
export const SKIPPED_ANSWER = '(skipped)'

/**
 * Pairs each question of an answered question call with its answer, or null while it waits. One question's answer is
 * the whole text. Several travel as "question, new line, answer" blocks (`formatRunAnswers`), in the order asked.
 */
export function readAnsweredQuestions(input: unknown, output: unknown): AnsweredQuestion[] | null {
  const asked = (input as { questions?: unknown } | null | undefined)?.questions
  const reply = (output as { answer?: unknown } | null | undefined)?.answer
  if (!Array.isArray(asked) || typeof reply !== 'string' || !reply.trim()) return null
  const questions = asked.flatMap((entry) => {
    const { prompt, description } = (entry ?? {}) as { prompt?: unknown; description?: unknown }
    return typeof prompt === 'string' && prompt.trim()
      ? [{ prompt, ...(typeof description === 'string' && description ? { description } : {}) }] : []
  })
  if (!questions.length) return null
  if (questions.length === 1) return [{ ...questions[0]!, answer: reply.trim() }]

  const starts: number[] = []
  let from = 0
  for (const [index, { prompt }] of questions.entries()) {
    const heading = `${index ? '\n\n' : ''}${prompt}\n`
    const at = reply.indexOf(heading, from)
    // Not the usual blocks (the text was cut, or written by hand), so the answer is shown whole.
    if (at < 0) return [{ prompt: questions.map(question => question.prompt).join('\n'), answer: reply.trim() }]
    starts.push(at)
    from = at + heading.length
  }
  return questions.map((question, index) => ({
    ...question,
    answer: reply.slice(starts[index]! + (index ? 2 : 0) + question.prompt.length + 1, starts[index + 1]).trim(),
  }))
}
