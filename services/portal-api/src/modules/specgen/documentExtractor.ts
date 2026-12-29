/** Extracts plain text from uploaded requirement documents (PDF, Word, text formats). */
// lib path avoids pdf-parse 1.x debug code that runs when imported via its index.js
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import mammoth from 'mammoth';

/** machine-readable API specifications (OpenAPI / Swagger) – always the specification of the target */
export const SPEC_EXTENSIONS = ['.yaml', '.yml', '.json'];
export const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.csv', ...SPEC_EXTENSIONS];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 10;

export function extensionOf(fileName: string) {
  const m = fileName.toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}

export async function extractText(fileName: string, content: Buffer): Promise<string> {
  const ext = extensionOf(fileName);
  let text: string;
  switch (ext) {
    case '.pdf':
      text = (await pdfParse(content)).text;
      break;
    case '.docx':
      text = (await mammoth.extractRawText({ buffer: content })).value;
      break;
    case '.txt':
    case '.md':
    case '.csv':
      text = content.toString('utf8');
      break;
    case '.yaml':
    case '.yml':
    case '.json':
      return content.toString('utf8').replace(/^\uFEFF/, '');
    default:
      throw new Error(`Unsupported file type ${ext} (allowed: ${ALLOWED_EXTENSIONS.join(', ')})`);
  }
  // normalise whitespace but keep line structure (the heuristic analyzer is line based)
  return text.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
}
