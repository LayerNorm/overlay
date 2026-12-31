import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSkillMarkdown } from './skill-markdown'

test('front matter names a skill and the rest is its instructions', () => {
  assert.deepEqual(parseSkillMarkdown('---\r\nname: "House style"\r\ndescription: How we write\r\n---\r\n\r\nUse short sentences.\r\n', 'SKILL.md'),
    { name: 'House style', description: 'How we write', instructions: 'Use short sentences.' })
})

test('a file with no front matter takes its own name, unless that is SKILL', () => {
  assert.deepEqual(parseSkillMarkdown('Be brief.', 'brief.md'), { name: 'brief', description: '', instructions: 'Be brief.' })
  assert.equal(parseSkillMarkdown('Be brief.', 'skill.MD').name, '')
})
