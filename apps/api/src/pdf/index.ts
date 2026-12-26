/** PDF downloads. The fonts and the writer are only loaded when somebody asks for a PDF. */
import type { Context } from 'hono';

export const pdfDocs = () => import('./documents');
/** Loads them ahead, when a download is likely to come. */
export const warmPdf = async () => { (await import('./sheet')).readFonts(); await pdfDocs(); };

/** Always saved as a file, never kept in a cache: these hold names, prices and references. */
export function sendPdf(c: Context, bytes: Uint8Array, name: string): Response {
  c.header('content-type', 'application/pdf');
  c.header('content-disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 90)}.pdf"`);
  c.header('cache-control', 'no-store');
  c.header('x-content-type-options', 'nosniff');
  return c.body(bytes as Uint8Array<ArrayBuffer>);
}
