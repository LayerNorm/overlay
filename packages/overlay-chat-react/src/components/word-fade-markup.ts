/**
 * For tests: markup without the spans that let the words of a streaming reply fade in, so it can be compared with the
 * finished reply.
 */
export function withoutWordFade(html: string): string {
  return html.replace(/<span data-sd-animate="true"[^>]*>([^<]*)<\/span>/g, '$1').replaceAll(' data-sd-animated="true"', '')
}
