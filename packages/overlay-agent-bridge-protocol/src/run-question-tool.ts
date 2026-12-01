import { z } from 'zod'

/** The question tool's name and input, shared by cloud runs and private threads. */
export const RUN_QUESTION_TOOL = 'harness_report_blocker'

export const RUN_QUESTION_TOOL_DESCRIPTION =
  'Pause and ask the person when you need a decision only they can make. Ask real questions they can answer without knowing how you work, and offer choices whenever you can. Never use this to report internal problems or to end your turn.'

const runQuestionSchema = z.object({
  prompt: z.string().min(1).max(300).describe('The question, written for the person reading it'),
  description: z.string().max(300).optional().describe('Why it matters, or what the answer changes'),
  choices: z.array(z.object({
    label: z.string().min(1).max(80),
    description: z.string().max(160).optional(),
  })).max(6).optional().describe('Likely answers. Offer these whenever the options are knowable'),
  multiple: z.boolean().optional().describe('true when more than one choice can apply'),
  allowCustomAnswer: z.boolean().optional().describe('true to also let the person write their own answer'),
  optional: z.boolean().optional().describe('true when the person can skip this and you can continue without it'),
})

export const runQuestionToolInputSchema = z.object({ questions: z.array(runQuestionSchema).min(1).max(4) })
