/**
 * A small page writer on top of pdf-lib: A4 pages, wrapped text, tables that carry on over pages, English and
 * Arabic. Positions are counted from the side where reading starts, so the same document code lays out both.
 * PDF text has no notion of direction or joined letters: lines are put in visual order here (bidi-js) and the
 * Arabic font's own rules pick the joined letter forms (fontkit).
 */
import bidiFactory from 'bidi-js';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type Color, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { fromBase64 } from '@gracelink/core';
import { CAIRO, CAIRO_BOLD, INTER, INTER_BOLD, LOGO_JPEG } from './assets';

const hex = (h: string): Color => rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
export const INK = hex('141a2e'), NAVY = hex('0e1735'), MUTED = hex('5d6578'), LINE = hex('dfe2ea'), PAPER = hex('f5f6f9'), BLUE = hex('2f6fd0');
export const TONES = { ok: [hex('e5f4ee'), hex('0f6b4a')], warn: [hex('fdf1dc'), hex('7a4a00')], bad: [hex('fdeceb'), hex('a11d12')] } as const;

const bidi = bidiFactory();
const ARABIC_LETTER = /[\u0620-\u064a\u0671-\u06d3\u060c\u061b\u061f\u06d4]/;
const LINE_HEIGHT = 1.42;
const LEFT = 45, TOP = 42, BOTTOM = 52;

/** Keeps a value such as a phone number or a date in digits in one left-to-right piece inside Arabic text. */
export const ltr = (s: string) => `\u2066${s}\u2069`;
/** The same for a piece of Arabic inside English text. */
export const rtl = (s: string) => `\u2067${s}\u2069`;
const ISOLATES = /[\u2066-\u2069]/g;

export type Align = 'start' | 'end' | 'center';
export interface TextStyle { size?: number; bold?: boolean; color?: Color; align?: Align; /** text that may be in the other language: written in its own direction, and with `true` also on its own side */ auto?: boolean | 'dir' }
export type Cell = string | ({ t: string; sub?: string } & Pick<TextStyle, 'bold' | 'color'>);
export interface Column { label: string; /** share of the width */ w: number; align?: Align }

interface Face { font: PDFFont; has: Set<number>; /** widths of single letters */ letter: Map<string, number>; /** and of pieces of Arabic, for this document only: they can be names */ width: Map<string, number> }
interface Run { text: string; face: Face }

/** What every document needs alike is decoded once. Reading a font takes longer than writing a page with it. */
interface Source { bytes: Uint8Array; font: ReturnType<typeof fontkit.create>; has: Set<number>; letter: Map<string, number> }
let kept: { faces: Source[]; logo: Uint8Array } | undefined;
export function readFonts() {
  return (kept ??= {
    faces: [INTER, INTER_BOLD, CAIRO, CAIRO_BOLD].map((b64) => {
      const bytes = fromBase64(b64), font = fontkit.create(bytes);
      return { bytes, font, has: new Set(font.characterSet), letter: new Map() };
    }),
    logo: fromBase64(LOGO_JPEG),
  });
}
/**
 * Hands a document a font that is already read. The list of letter shapes is the document's own: a shape remembers the
 * letter it was first used for, and that is what gets copied out of the PDF.
 */
const ownShapes: typeof fontkit = {
  create: (bytes, ...rest) => {
    const f = kept?.faces.find((x) => x.bytes === bytes);
    return f ? Object.create(f.font, { _glyphs: { value: {}, writable: true } }) : fontkit.create(bytes, ...rest);
  },
};

export interface SheetOptions { title: string; author: string; rtl?: boolean; landscape?: boolean; /** small text at the bottom of every page */ footer?: string; /** e.g. "Page {n} of {m}" */ pageText?: string; /** a line around the page instead of the footer and page numbers */ framed?: boolean }

export class Sheet {
  readonly width: number;
  readonly height: number;
  /** where the next thing goes, from the top of the page */
  y = TOP;
  page!: PDFPage;
  private pages: PDFPage[] = [];
  private latin!: Face; private latinBold!: Face; private arabic!: Face; private arabicBold!: Face;
  private logoImage!: PDFImage;
  private constructor(private doc: PDFDocument, readonly o: SheetOptions) {
    const [w, h] = o.landscape ? [841.89, 595.28] : [595.28, 841.89];
    this.height = h; this.width = w - 2 * LEFT;
  }

  static async create(o: SheetOptions): Promise<Sheet> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(ownShapes);
    doc.setTitle(o.title, { showInWindowTitleBar: true }); doc.setAuthor(o.author); doc.setCreator('GraceLink'); doc.setProducer('GraceLink'); doc.setLanguage(o.rtl ? 'ar' : 'en-GB');
    const s = new Sheet(doc, o);
    const { faces, logo } = readFonts();
    [s.latin, s.latinBold, s.arabic, s.arabicBold] = await Promise.all(faces.map(async (f): Promise<Face> => ({ font: await doc.embedFont(f.bytes, { subset: true }), has: f.has, letter: f.letter, width: new Map() })));
    s.logoImage = await doc.embedJpg(logo);
    s.addPage();
    return s;
  }

  addPage() {
    this.page = this.doc.addPage([this.width + 2 * LEFT, this.height]);
    this.pages.push(this.page);
    this.y = TOP;
  }

  /** Starts a new page when less than `h` is left. */
  need(h: number): boolean {
    if (this.y + h <= this.height - BOTTOM) return false;
    this.addPage();
    return true;
  }

  // ---------------- text ----------------

  /** Only letters the fonts have; what is left out is replaced by its plain letter or a question mark. */
  private clean(s: string): string {
    let out = '';
    for (const ch of s.normalize('NFC').replace(/[\u200b-\u200f\u202a-\u202e\u064b-\u065f\u0670\ufeff]/g, '').replace(/[\u00a0\u2000-\u200a\u202f\t\r]/g, ' ').replace(/[\ud800-\udfff]{2}/g, '')) {
      const c = ch.codePointAt(0)!;
      if (ch === '\n' || (c >= 0x2066 && c <= 0x2069) || this.latin.has.has(c) || this.arabic.has.has(c)) { out += ch; continue; }
      const plain = ch.normalize('NFKD')[0];
      if (c >= 32) out += plain !== ch && this.latin.has.has(plain.codePointAt(0)!) ? plain : '?';
    }
    return out;
  }

  private face(ch: string, bold: boolean, inArabic: boolean): Face {
    const c = ch.charCodeAt(0);
    const a = bold ? this.arabicBold : this.arabic, l = bold ? this.latinBold : this.latin;
    return (inArabic || !l.has.has(c)) && a.has.has(c) ? a : l;
  }

  /** One line in the order it is seen from left to right. */
  private runs(line: string, bold: boolean, rtl: boolean): Run[] {
    if (!line) return [];
    const plain = !rtl && !ARABIC_LETTER.test(line);
    if (plain) return [{ text: line.replace(ISOLATES, ''), face: bold ? this.latinBold : this.latin }].filter((r) => r.text);
    const levels = bidi.getEmbeddingLevels(line, rtl ? 'rtl' : 'ltr');
    const order = bidi.getReorderedIndices(line, levels);
    const mirrored = bidi.getMirroredCharactersMap(line, levels.levels);
    // neighbours of one direction belong together; whether they hold Arabic letters decides who puts them in order
    const groups: { odd: boolean; at: number[] }[] = [];
    for (const i of order) {
      if (line[i] >= '\u2066' && line[i] <= '\u2069') continue;
      const odd = (levels.levels[i] & 1) === 1, last = groups[groups.length - 1];
      if (last && last.odd === odd) last.at.push(i); else groups.push({ odd, at: [i] });
    }
    const out: Run[] = [];
    for (const g of groups) {
      const chars = g.at.map((i) => ({ ch: mirrored.get(i) ?? line[i], face: this.face(line[i], bold, g.odd) }));
      // seen from left to right, cut where the font changes
      const pieces: { chars: string[]; face: Face }[] = [];
      for (const c of chars) { const last = pieces[pieces.length - 1]; if (last && last.face === c.face) last.chars.push(c.ch); else pieces.push({ chars: [c.ch], face: c.face }); }
      for (const p of pieces) {
        const seen = p.chars.join('');
        // fontkit turns Arabic around itself: give it the text as it is read
        out.push({ text: ARABIC_LETTER.test(seen) ? p.chars.reverse().join('') : seen, face: p.face });
      }
    }
    return out;
  }

  private runWidth(r: Run, size: number): number {
    const one = (t: string, known: Map<string, number>) => { let w = known.get(t); if (w === undefined) { w = r.face.font.widthOfTextAtSize(t, 1000); known.set(t, w); } return w; };
    if (ARABIC_LETTER.test(r.text)) return (one(r.text, r.face.width) * size) / 1000;
    let w = 0;
    for (const ch of r.text) w += one(ch, r.face.letter);
    return (w * size) / 1000;
  }

  private lineWidth(line: string, size: number, bold: boolean, rtl: boolean) { return this.runs(line, bold, rtl).reduce((a, r) => a + this.runWidth(r, size), 0); }

  private rtlOf(s: string, auto?: TextStyle['auto']): boolean {
    if (!auto) return !!this.o.rtl;
    const first = /[A-Za-z\u00c0-\u058f\u0620-\u06d3]/.exec(s)?.[0];
    return first ? ARABIC_LETTER.test(first) : !!this.o.rtl;
  }

  /** Breaks text into lines no wider than `w`. */
  wrap(text: string, w: number, st: TextStyle = {}): string[] {
    const { size = 10, bold = false } = st;
    const lines: string[] = [];
    for (const para of this.clean(text).split('\n')) {
      const rtl = this.rtlOf(para, st.auto);
      const measure = (s: string) => this.lineWidth(s, size, bold, rtl);
      const space = measure('a a') - 2 * measure('a');
      let line = '', used = 0;
      for (let word of para.split(/ +/)) {
        if (!word) continue;
        let ww = measure(word);
        if (line && used + space + ww > w) { lines.push(line); line = ''; used = 0; }
        while (ww > w && word.length > 1) { // a word longer than the line, e.g. a web address
          let n = Math.max(1, Math.floor((word.length * w) / ww));
          while (n > 1 && measure(word.slice(0, n)) > w) n--;
          lines.push(word.slice(0, n)); word = word.slice(n); ww = measure(word);
        }
        line = line ? `${line} ${word}` : word; used = used ? used + space + ww : ww;
      }
      lines.push(line);
    }
    while (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
    return lines;
  }

  /** The left edge of something `w` wide that starts `at` from the reading side. */
  private left(at: number, w: number) { return LEFT + (this.o.rtl ? this.width - at - w : at); }

  private drawLine(line: string, at: number, w: number, top: number, st: TextStyle) {
    const { size = 10, bold = false, color = INK, align = 'start' } = st;
    const rtl = this.rtlOf(line, st.auto), sideRtl = st.auto === true ? rtl : !!this.o.rtl;
    const runs = this.runs(line, bold, rtl);
    const widths = runs.map((r) => this.runWidth(r, size)), lw = widths.reduce((a, b) => a + b, 0);
    const toRight = align === 'center' ? null : (align === 'start') === sideRtl;
    let x = this.left(at, w) + (toRight === null ? (w - lw) / 2 : toRight ? w - lw : 0);
    runs.forEach((r, i) => { this.page.drawText(r.text, { x, y: this.height - top - size * 1.06, size, font: r.face.font, color }); x += widths[i]; });
  }

  /** Puts text in a box without moving `y`; gives back the height used. */
  put(text: string, at: number, top: number, w: number, st: TextStyle = {}): number {
    const lines = this.wrap(text, w, st), h = (st.size ?? 10) * LINE_HEIGHT;
    lines.forEach((l, i) => this.drawLine(l, at, w, top + i * h, st));
    return lines.length * h;
  }

  /** A paragraph at `y`, over several pages if it is long. */
  para(text: string, st: TextStyle & { gap?: number; at?: number } = {}) {
    if (!text.trim()) return;
    const h = (st.size ?? 10) * LINE_HEIGHT, at = st.at ?? 0;
    for (const l of this.wrap(text, this.width - at, st)) { this.need(h); this.drawLine(l, at, this.width - at, this.y, st); this.y += h; }
    this.y += st.gap ?? 6;
  }

  /** `keep`: the height that has to fit on the same page, with what comes below the heading. */
  heading(text: string, keep = 96) { this.need(keep); this.y += 8; this.para(text, { size: 12.5, bold: true, color: NAVY, gap: 5 }); }

  // ---------------- shapes ----------------

  rule(top = this.y, color = LINE, thickness = 0.7, at = 0, w = this.width) {
    const x = this.left(at, w), y = this.height - top;
    this.page.drawLine({ start: { x, y }, end: { x: x + w, y }, color, thickness });
  }

  box(at: number, top: number, w: number, h: number, fill: Color, border?: Color, r = 6) {
    const k = Math.min(r, w / 2, h / 2);
    this.page.drawSvgPath(`M${k} 0H${w - k}Q${w} 0 ${w} ${k}V${h - k}Q${w} ${h} ${w - k} ${h}H${k}Q0 ${h} 0 ${h - k}V${k}Q0 0 ${k} 0Z`,
      { x: this.left(at, w), y: this.height - top, color: fill, ...(border ? { borderColor: border, borderWidth: 0.8 } : {}) });
  }

  /** A label with a coloured background that ends at the far side of the page. Gives back its height. */
  tag(text: string, tone: keyof typeof TONES, top: number): number {
    const size = 9, w = this.lineWidth(this.clean(text), size, true, !!this.o.rtl) + 18, h = 18;
    this.box(this.width - w, top, w, h, TONES[tone][0], undefined, 9);
    this.put(text, this.width - w, top + 2.7, w, { size, bold: true, color: TONES[tone][1], align: 'center' });
    return h;
  }

  /** Vertical bars, one series, from a zero line. */
  bars(values: number[], h: number, first: string, last: string, top: string) {
    this.need(h + 34);
    const max = Math.max(1, ...values), step = this.width / Math.max(1, values.length), bw = Math.max(1, Math.min(18, step * 0.72));
    this.put(top, 0, this.y, this.width, { size: 8, color: MUTED });
    const base = this.y + 14 + h;
    this.rule(this.y + 14, LINE, 0.5);
    values.forEach((v, i) => { const bh = (h * Math.max(0, v)) / max; if (bh > 0) this.page.drawRectangle({ x: this.left(i * step + (step - bw) / 2, bw), y: this.height - base, width: bw, height: bh, color: BLUE }); });
    this.rule(base, MUTED, 0.7);
    this.put(first, 0, base + 3, this.width / 2, { size: 8, color: MUTED });
    this.put(last, this.width / 2, base + 3, this.width / 2, { size: 8, color: MUTED, align: 'end' });
    this.y = base + 22;
  }

  logo(h: number) {
    const w = (this.logoImage.width * h) / this.logoImage.height;
    this.page.drawImage(this.logoImage, { x: this.left(0, w), y: this.height - this.y - h, width: w, height: h });
  }

  // ---------------- tables ----------------

  /** Rows never break in the middle; the column names come back on every page. */
  table(cols: Column[], rows: Cell[][], o: { size?: number; empty?: string } = {}) {
    const size = o.size ?? 9.5, pad = 5, gap = 10;
    const sum = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map((c) => (c.w / sum) * this.width);
    const at = widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, 0));
    // columns keep clear of each other
    const cell = (i: number) => (cols[i].align === 'end' ? { at: at[i] + gap / 2, w: widths[i] - gap / 2 } : { at: at[i], w: widths[i] - gap / 2 });
    const head = () => {
      const hs = cols.map((c, i) => this.put(this.o.rtl ? c.label : c.label.toUpperCase(), cell(i).at, this.y, cell(i).w, { size: 7.5, bold: true, color: MUTED, align: c.align }));
      this.y += Math.max(...hs) + 3;
      this.rule(this.y, NAVY, 0.9);
    };
    this.need(60);
    head();
    if (!rows.length && o.empty) { this.y += pad; this.para(o.empty, { size, color: MUTED }); return; }
    for (const row of rows) {
      const cells = row.map((c) => (typeof c === 'string' ? { t: c } : c));
      const lines = cells.map((c, i) => ({ main: this.wrap(c.t, cell(i).w, { size, bold: c.bold, auto: 'dir' }), sub: c.sub ? this.wrap(c.sub, cell(i).w, { size: size - 1.5, auto: 'dir' }) : [] }));
      const h = Math.max(...lines.map((l) => l.main.length * size * LINE_HEIGHT + l.sub.length * (size - 1.5) * LINE_HEIGHT)) + 2 * pad;
      if (this.need(h)) head();
      cells.forEach((c, i) => {
        let y = this.y + pad;
        for (const l of lines[i].main) { this.drawLine(l, cell(i).at, cell(i).w, y, { size, bold: c.bold, color: c.color, auto: 'dir', align: cols[i].align }); y += size * LINE_HEIGHT; }
        for (const l of lines[i].sub) { this.drawLine(l, cell(i).at, cell(i).w, y, { size: size - 1.5, color: MUTED, auto: 'dir', align: cols[i].align }); y += (size - 1.5) * LINE_HEIGHT; }
      });
      this.y += h;
      this.rule();
    }
    this.y += 10;
  }

  /** The page as one picture-like sheet: a thin line all around. */
  private frame(p: PDFPage) {
    const m = 27;
    p.drawRectangle({ x: m, y: m, width: this.width + 2 * (LEFT - m), height: this.height - 2 * m, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  }

  /** A tick, a cross or a question in a circle, `d` wide. */
  sign(kind: 'yes' | 'no' | 'unknown', at: number, top: number, d: number, color: Color) {
    const o = { x: this.left(at, d), y: this.height - top, scale: d / 24, borderColor: color, borderWidth: 2.2, borderLineCap: 1 } as const;
    this.page.drawSvgPath('M12 2A10 10 0 1 1 12 22A10 10 0 1 1 12 2', o);
    this.page.drawSvgPath(kind === 'yes' ? 'M8 12.2L11 15.2L16.2 9.4' : kind === 'no' ? 'M8.5 8.5L15.5 15.5M15.5 8.5L8.5 15.5' : 'M7.5 12H16.5', o);
  }

  async save(): Promise<Uint8Array> {
    if (this.o.framed) { this.pages.forEach((p) => this.frame(p)); return this.doc.save(); }
    this.pages.forEach((p, i) => {
      this.page = p;
      const top = this.height - 36, n = (this.o.pageText ?? 'Page {n} of {m}').replace('{n}', String(i + 1)).replace('{m}', String(this.pages.length));
      this.rule(top - 6);
      if (this.o.footer) this.put(this.wrap(this.o.footer, this.width - 90, { size: 7.5 })[0], 0, top, this.width - 90, { size: 7.5, color: MUTED });
      this.put(n, this.width - 90, top, 90, { size: 7.5, color: MUTED, align: 'end' });
    });
    return this.doc.save();
  }
}
