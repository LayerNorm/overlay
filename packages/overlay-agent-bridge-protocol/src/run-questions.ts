/**
 * Questions an agent asks the person during a run. They travel as JSON inside
 * the run's existing `question` string, so every stored wait and message part
 * carries them unchanged. A plain string is a single free-text question.
 */
export type RunQuestionChoice = {
  label: string
  description?: string
}

export type RunQuestion = {
  prompt: string
  description?: string
  choices?: RunQuestionChoice[]
  multiple?: boolean
  allowCustomAnswer?: boolean
  optional?: boolean
}

const PLACEHOLDER_PROMPT = /^(?:placeholder|question|todo|tbd|n\/?a|none|test|\?+|\.+)$/i
const MIN_PROMPT_LENGTH = 8

export function encodeRunQuestions(questions: readonly RunQuestion[]): string {
  return JSON.stringify({ overlayRunQuestions: 1, questions })
}

function readChoice(value: unknown): RunQuestionChoice | null {
  if (!value || typeof value !== 'object') return null
  const { label, description } = value as Record<string, unknown>
  if (typeof label !== 'string' || !label.trim()) return null
  return { label, ...(typeof description === 'string' && description ? { description } : {}) }
}

function readQuestion(value: unknown): RunQuestion | null {
  if (!value || typeof value !== 'object') return null
  const { prompt, description, choices, multiple, allowCustomAnswer, optional } = value as Record<string, unknown>
  if (typeof prompt !== 'string' || !prompt.trim()) return null
  const readChoices = Array.isArray(choices) ? choices.map(readChoice).filter(choice => choice !== null) : []
  return {
    prompt,
    ...(typeof description === 'string' && description ? { description } : {}),
    ...(readChoices.length ? { choices: readChoices } : {}),
    ...(multiple === true ? { multiple } : {}),
    ...(allowCustomAnswer === true ? { allowCustomAnswer } : {}),
    ...(optional === true ? { optional } : {}),
  }
}

export function decodeRunQuestions(question: string): RunQuestion[] {
  try {
    const parsed = JSON.parse(question) as { overlayRunQuestions?: unknown; questions?: unknown }
    if (parsed?.overlayRunQuestions === 1 && Array.isArray(parsed.questions)) {
      const questions = parsed.questions.map(readQuestion).filter(item => item !== null)
      if (questions.length) return questions
    }
  } catch {
    // Not encoded, so it's a plain question.
  }
  return [{ prompt: question }]
}

/** Why these questions can't be shown to a person, or null when they can. */
export function runQuestionIssue(questions: readonly RunQuestion[]): string | null {
  for (const { prompt } of questions) {
    const text = prompt.trim()
    if (text.length < MIN_PROMPT_LENGTH || PLACEHOLDER_PROMPT.test(text)) {
      return `"${text}" is not a real question. Ask the person something specific they can answer, or continue without asking.`
    }
  }
  return null
}

/** One question replies with just the answer; several pair each with its question. */
export function formatRunAnswers(questions: readonly RunQuestion[], answers: ReadonlyArray<readonly string[] | undefined>): string {
  if (questions.length === 1) return (answers[0] ?? []).join(', ') || (questions[0]?.optional ? '(skipped)' : '')
  return questions.map((question, index) => `${question.prompt}\n${answers[index]?.join(', ') || '(skipped)'}`).join('\n\n')
}

/** Questions and answers travel as plain text; these limits are the same for cloud runs and private threads. */
export const MAX_RUN_QUESTIONS_LENGTH = 2_000
export const MAX_RUN_ANSWER_LENGTH = 32_000

/** Why a set of questions can't be asked, or null when it can. */
export function runQuestionsIssue(questions: readonly RunQuestion[]): string | null {
  return runQuestionIssue(questions)
    ?? (encodeRunQuestions(questions).length > MAX_RUN_QUESTIONS_LENGTH ? 'These questions are too long. Shorten them or ask fewer.' : null)
}

/** The answer to a question tool call in a private thread: one object with the text `formatRunAnswers` wrote. */
export function readRunAnswer(output: unknown): { answer: string } | null {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return null
  const keys = Object.keys(output)
  const { answer } = output as { answer?: unknown }
  if (keys.length !== 1 || typeof answer !== 'string') return null
  const text = answer.trim()
  return text && text.length <= MAX_RUN_ANSWER_LENGTH ? { answer: text } : null
}
