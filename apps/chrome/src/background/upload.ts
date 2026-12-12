import { MAX_BROWSER_UPLOAD_BYTES, type BrowserUploadFile } from '../protocol'
import { ActionError } from './action-error'
import { base64 } from './picture'

/** The file's contents, fetched without any cookies: the address the server sent is its own permission. */
export async function uploadContents(file: BrowserUploadFile, get: typeof fetch = fetch): Promise<string> {
  if (file.contentsBase64 !== undefined) return file.contentsBase64
  const failed = () => new ActionError('no_file', 'The file could not be fetched. Try again.')
  if (!file.url || !/^https:\/\/|^http:\/\/localhost[:/]/.test(file.url)) throw failed()
  const response = await get(file.url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }).catch(() => { throw failed() })
  if (!response.ok) throw failed()
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_BROWSER_UPLOAD_BYTES) throw new ActionError('file_too_large', 'That file is too large to upload.')
  return base64(bytes)
}
