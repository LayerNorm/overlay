import {
  decodeRunQuestions,
  formatRunAnswers,
  MAX_RUN_ANSWER_LENGTH,
  type RunQuestion,
} from '@layernorm/overlay-agent-bridge-protocol/run-questions'
import { stripVTControlCharacters } from 'node:util'
import { CliError } from './stream'

function display(question: RunQuestion) {
  const { prompt, description, choices = [], multiple, optional, allowCustomAnswer } = question
  const lines = [prompt, description]
  choices.forEach(({ label, description }, index) => {
    lines.push(`${index + 1}. ${label}${description ? ' — ' + description : ''}`)
  })
  if (choices.length) {
    lines.push(multiple ? 'Choose one or more numbers, separated by commas.' : 'Choose a number or label.')
    if (allowCustomAnswer) lines.push('Or type your own answer.')
  }
  if (optional) lines.push('Press Enter to skip.')
  return stripVTControlCharacters(lines.filter(Boolean).join('\n')).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
}

function select(question: RunQuestion, reply: string): string[] {
  if (!reply) {
    if (question.optional) return []
    throw new CliError('Question left pending.')
  }
  const { choices = [], multiple, allowCustomAnswer } = question
  if (!choices.length) return [reply]
  const labels = choices.map(choice => choice.label)
  const parts = multiple && !labels.includes(reply) ? reply.split(',').map(item => item.trim()) : [reply]
  const selected = parts.map(part => labels.includes(part) ? part : /^[1-9]\d*$/.test(part) ? labels[Number(part) - 1] : undefined)
  if (selected.every((item): item is string => item !== undefined)) return [...new Set(selected)]
  if (allowCustomAnswer) return [reply]
  throw new CliError('Choose a listed answer. The question is still pending.')
}

export async function answerQuestions(encoded: string, ask: (prompt: string) => Promise<string>) {
  const questions = decodeRunQuestions(encoded)
  const answers = []
  for (const question of questions) {
    answers.push(select(question, (await ask(display(question) + '\nReply › ')).trim()))
  }
  const text = formatRunAnswers(questions, answers).trim()
  if (text.length > MAX_RUN_ANSWER_LENGTH) throw new CliError('Answer too long. The question is still pending.')
  return text
}
