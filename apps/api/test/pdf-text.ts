/** Reads the words back out of a PDF made by src/pdf: each piece of text is a list of letter shapes, and the font says which letter each shape is. */
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, type PDFContext } from 'pdf-lib';

const bytes = (ctx: PDFContext, o: unknown) => {
  const s = (o instanceof PDFRef ? ctx.lookup(o) : o) as PDFRawStream;
  return Buffer.from(s.dict.get(PDFName.of('Filter')) ? inflateSync(s.contents) : s.contents).toString('latin1');
};
const utf16 = (h: string) => Buffer.from(h, 'hex').swap16().toString('utf16le');

export async function pdfText(data: Uint8Array | ArrayBuffer): Promise<{ pages: string[]; text: string; title?: string }> {
  const doc = await PDFDocument.load(data, { updateMetadata: false }), ctx = doc.context;
  const pages = doc.getPages().map((p) => {
    const maps = new Map<string, Map<string, string>>();
    const fonts = p.node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    for (const [name, ref] of fonts?.entries() ?? []) {
      const m = new Map<string, string>();
      const cmap = bytes(ctx, (ctx.lookup(ref) as PDFDict).get(PDFName.of('ToUnicode')));
      for (const [, a, b] of cmap.matchAll(/^<([0-9A-Fa-f]{4})> <([0-9A-Fa-f]+)>$/gm)) m.set(a.toUpperCase(), utf16(b));
      maps.set(name.asString(), m);
    }
    const c = p.node.Contents();
    const code = (c instanceof PDFArray ? c.asArray() : [c]).map((x) => bytes(ctx, x)).join('\n');
    const out: string[] = [];
    let font = new Map<string, string>();
    for (const t of code.matchAll(/(\/\S+) [\d.]+ Tf|<([0-9A-Fa-f]*)> Tj/g)) {
      if (t[1]) font = maps.get(t[1]) ?? new Map();
      else out.push((t[2].match(/.{4}/g) ?? []).map((g) => font.get(g.toUpperCase()) ?? '□').join(''));
    }
    return out.join('\n');
  });
  return { pages, text: pages.join('\n'), title: doc.getTitle() };
}
