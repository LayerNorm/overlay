/** Reads an uploaded SKILL.md: optional `name`/`description` front matter, the rest is the instructions. */
export function parseSkillMarkdown(text: string, fileName: string): { name: string; description: string; instructions: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const fields: Record<string, string> = {}
  let body = lines
  const end = lines[0]?.trim() === '---' ? lines.findIndex((line, index) => index > 0 && line.trim() === '---') : -1
  if (end > 0) {
    for (const line of lines.slice(1, end)) {
      const colon = line.indexOf(':')
      if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim().replace(/^["']|["']$/g, '')
    }
    body = lines.slice(end + 1)
  }
  const fallbackName = fileName.replace(/\.md$/i, '')
  return {
    name: fields.name || (fallbackName.toUpperCase() === 'SKILL' ? '' : fallbackName),
    description: fields.description ?? '',
    instructions: body.join('\n').trim(),
  }
}
