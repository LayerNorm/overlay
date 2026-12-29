import { type NextRequest, NextResponse } from 'next/server'
import { fileErrorResponse, fileService } from '@/server/files/http'

/** The text of a PDF or Word file, for adding to memory. Nothing is stored. */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData().catch((_error: unknown) => null)
    const file = form?.get('file')
    return NextResponse.json({ text: await fileService.readDocumentText(file instanceof File ? file : null) })
  } catch (error) {
    return fileErrorResponse(error, 'Could not read the file')
  }
}
