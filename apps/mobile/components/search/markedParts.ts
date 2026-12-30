/** Splits text around what was typed: the whole of it when it is there, else each word of it. */
export function markedParts(text: string, query: string): { text: string; marked: boolean }[] {
  const typed = query.trim()
  if (!typed) return [{ text, marked: false }]
  const words = text.toLowerCase().includes(typed.toLowerCase()) ? [typed] : typed.split(/\s+/)
  // Longest first, so "plan" doesn't cut "planning" short.
  const pattern = words.sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  return text.split(new RegExp(`(${pattern})`, 'gi')).map((part, index) => ({ text: part, marked: index % 2 === 1 })).filter((part) => part.text)
}
