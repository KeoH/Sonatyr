/**
 * Pure-TypeScript vector PDF 1.4 sheet-music exporter (zero external dependencies).
 *
 * Reuses `layoutPattern`, `buildScoreDraw`, `drawKeySignature`, `xOfTick`, `LINE_SPACING`,
 * and `activeStaves` from `pattern-score.ts` to render crisp A4 black-on-white scores with
 * automatic multi-page pagination and an exact byte-offset `xref` table.
 */

import { PatternDocument } from '../models';
import {
  activeStaves,
  buildScoreDraw,
  drawKeySignature,
  layoutPattern,
  LINE_SPACING,
  NoteDraw,
  SystemBox,
  xOfTick,
} from './pattern-score';

export interface ScorePdfOptions {
  songTitle: string;
  bpm: number;
  timeSigNum: number;
  timeSigDen: number;
  keyFifths: number;
  pattern: PatternDocument;
}

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 42;
const MARGIN_TOP = 42;
const MARGIN_BOTTOM = 44;
const HEADER_H = 56;
const FOOTER_H = 20;
const UNIT = 0.62; // pt per layout unit
const LAYOUT_VIEW_W = (PAGE_W - 2 * MARGIN_X) / UNIT;
const LAYOUT_PPQ = 140;

const r2 = (n: number): string => (Math.round(n * 100) / 100).toString();

/** Converts Unicode symbols to safe WinAnsi/ASCII text for standard Type1 Helvetica. */
export function sanitizePdfText(input: string): string {
  const mapped = input
    .replaceAll('♯', '#')
    .replaceAll('♭', 'b')
    .replaceAll('♮', 'nat')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('·', '.');
  let out = '';
  for (const ch of mapped) {
    const code = ch.codePointAt(0) ?? 32;
    if (code >= 32 && code <= 126) {
      out += ch;
    } else if (code >= 160 && code <= 255) {
      // Keep common Latin-1 accented characters supported by WinAnsiEncoding.
      out += ch;
    } else if (code === 9 || code === 10 || code === 13) {
      out += ' ';
    } else {
      out += '?';
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function pdfStr(text: string): string {
  const safe = sanitizePdfText(text)
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
  return `(${safe})`;
}

function keyLabel(fifths: number): string {
  const names: Record<number, string> = {
    [-5]: 'Db major / Bb minor',
    [-4]: 'Ab major / F minor',
    [-3]: 'Eb major / C minor',
    [-2]: 'Bb major / G minor',
    [-1]: 'F major / D minor',
    0: 'C major / A minor',
    1: 'G major / E minor',
    2: 'D major / B minor',
    3: 'A major / F# minor',
    4: 'E major / C# minor',
    5: 'B major / G# minor',
  };
  return names[fifths] ?? (fifths > 0 ? `${fifths}#` : `${Math.abs(fifths)}b`);
}

/** Converts layout coordinates `(lx, ly)` inside a system into PDF page coordinates `(px, py)`. */
interface SystemTransform {
  sysTopLayout: number;
  pageTopPt: number;
}

function px(lx: number): number {
  return MARGIN_X + lx * UNIT;
}

function py(ly: number, tf: SystemTransform): number {
  return PAGE_H - (tf.pageTopPt + (ly - tf.sysTopLayout) * UNIT);
}

/** Appends a rotated Bézier ellipse representing a standard engraved oval notehead. */
function appendEllipse(cmds: string[], cx: number, cy: number, rx: number, ry: number, angleDeg: number): void {
  const k = 0.5522847498;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pt = (x: number, y: number): string =>
    `${r2(cx + x * cos - y * sin)} ${r2(cy + x * sin + y * cos)}`;

  cmds.push(`${pt(rx, 0)} m`);
  cmds.push(`${pt(rx, k * ry)} ${pt(k * rx, ry)} ${pt(0, ry)} c`);
  cmds.push(`${pt(-k * rx, ry)} ${pt(-rx, k * ry)} ${pt(-rx, 0)} c`);
  cmds.push(`${pt(-rx, -k * ry)} ${pt(-k * rx, -ry)} ${pt(0, -ry)} c`);
  cmds.push(`${pt(k * rx, -ry)} ${pt(rx, -k * ry)} ${pt(rx, 0)} c`);
}

function drawText(cmds: string[], font: 'F1' | 'F2', size: number, x: number, y: number, text: string): void {
  cmds.push(`BT /${font} ${r2(size)} Tf 1 0 0 1 ${r2(x)} ${r2(y)} Tm ${pdfStr(text)} Tj ET`);
}

function drawLine(cmds: string[], x1: number, y1: number, x2: number, y2: number, width: number): void {
  cmds.push(`${r2(width)} w ${r2(x1)} ${r2(y1)} m ${r2(x2)} ${r2(y2)} l S`);
}

function drawClefVector(cmds: string[], staff: 'treble' | 'bass', x: number, topY: number, bottomY: number): void {
  const midY = (topY + bottomY) / 2;
  const h = topY - bottomY;
  if (staff === 'treble') {
    // Stylized G-clef vector glyph + crisp curve
    cmds.push(`1.1 w`);
    cmds.push(`${r2(x + 3)} ${r2(bottomY - h * 0.14)} m`);
    cmds.push(`${r2(x + 11)} ${r2(bottomY - h * 0.16)} ${r2(x + 10)} ${r2(midY + h * 0.65)} ${r2(x + 7)} ${r2(topY + h * 0.25)} c`);
    cmds.push(`${r2(x + 2)} ${r2(topY + h * 0.28)} ${r2(x + 1)} ${r2(midY)} ${r2(x + 10)} ${r2(bottomY + h * 0.12)} c`);
    cmds.push(`${r2(x + 16)} ${r2(bottomY + h * 0.35)} ${r2(x + 8)} ${r2(midY + h * 0.15)} ${r2(x + 4)} ${r2(bottomY + h * 0.32)} c S`);
    drawText(cmds, 'F2', 8.5, x + 5.5, bottomY - 1, 'G');
  } else {
    // Stylized F-clef curve + double dots
    cmds.push(`1.3 w`);
    cmds.push(`${r2(x + 3)} ${r2(topY - h * 0.26)} m`);
    cmds.push(`${r2(x + 13)} ${r2(topY + h * 0.08)} ${r2(x + 15)} ${r2(midY - h * 0.12)} ${r2(x + 3)} ${r2(bottomY + h * 0.08)} c S`);
    appendEllipse(cmds, x + 4.2, topY - h * 0.24, 2.0, 2.0, 0);
    cmds.push('f');
    appendEllipse(cmds, x + 15.5, topY - h * 0.15, 1.35, 1.35, 0);
    cmds.push('f');
    appendEllipse(cmds, x + 15.5, topY - h * 0.38, 1.35, 1.35, 0);
    cmds.push('f');
  }
}

function drawQuadraticAsCubic(cmds: string[], d: string, tf: SystemTransform): void {
  const m = /^M\s+([-\d.]+)\s+([-\d.]+)\s+Q\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)$/.exec(d.trim());
  if (!m) return;
  const x0 = px(Number(m[1]));
  const y0 = py(Number(m[2]), tf);
  const qx = px(Number(m[3]));
  const qy = py(Number(m[4]), tf);
  const x2 = px(Number(m[5]));
  const y2 = py(Number(m[6]), tf);
  // Elevate quadratic Bezier to cubic Bezier
  const c1x = x0 + (2 / 3) * (qx - x0);
  const c1y = y0 + (2 / 3) * (qy - y0);
  const c2x = x2 + (2 / 3) * (qx - x2);
  const c2y = y2 + (2 / 3) * (qy - y2);
  cmds.push(`0.8 w ${r2(x0)} ${r2(y0)} m ${r2(c1x)} ${r2(c1y)} ${r2(c2x)} ${r2(c2y)} ${r2(x2)} ${r2(y2)} c S`);
}

function drawNote(cmds: string[], n: NoteDraw, tf: SystemTransform): void {
  const x = px(n.x);
  const y = py(n.y, tf);

  // Ledger lines
  for (const ly of n.ledgers) {
    const pyLedger = py(ly, tf);
    drawLine(cmds, x - 6.2, pyLedger, x + 6.2, pyLedger, 0.55);
  }

  // Accidental
  if (n.accidental) {
    drawText(cmds, 'F2', 8.5, x - 11.5, y - 3, n.accidental);
  }

  // Oval notehead
  if (n.kind === 'whole') {
    appendEllipse(cmds, x, y, 4.4, 2.8, 0);
    cmds.push('1.05 w S');
  } else if (n.hollow) {
    appendEllipse(cmds, x, y, 3.8, 2.45, 22);
    cmds.push('0.95 w S');
  } else {
    appendEllipse(cmds, x, y, 3.6, 2.35, 22);
    cmds.push('f');
  }

  // Augmentation dot
  if (n.dotted) {
    appendEllipse(cmds, x + 6.2, y + 0.6, 1.1, 1.1, 0);
    cmds.push('f');
  }

  // Stem & flags
  if (n.hasStem) {
    const sx = px(n.stemX);
    const se = py(n.stemEnd, tf);
    drawLine(cmds, sx, y, sx, se, 0.72);
    const dir = n.up ? -1 : 1;
    for (let f = 0; f < n.flags; f++) {
      const fy = se + f * dir * 4.2;
      cmds.push(`0.95 w ${r2(sx)} ${r2(fy)} m`);
      cmds.push(`${r2(sx + 5.2)} ${r2(fy + dir * 2.8)} ${r2(sx + 6.2)} ${r2(fy + dir * 6.5)} ${r2(sx + 3.2)} ${r2(fy + dir * 9.8)} c S`);
    }
  }
}

function drawSystem(
  cmds: string[],
  sys: SystemBox,
  opts: ScorePdfOptions,
  layoutBarTicks: number,
  notes: NoteDraw[],
  beams: { x1: number; y1: number; x2: number; y2: number }[],
  ties: { d: string }[],
  rests: { x: number; y: number; staff: 'treble' | 'bass' }[],
  tf: SystemTransform,
): void {
  const staves = activeStaves(opts.pattern.clef);
  const startX = px(12);
  const endX = px(sys.right);

  // Bar number above system start
  const firstStaff = sys.staves.treble ?? sys.staves.bass!;
  drawText(cmds, 'F1', 8, startX, py(firstStaff.top - 10, tf), String(sys.firstBar + 1));

  // Staff lines & clefs
  for (const staff of staves) {
    const box = sys.staves[staff];
    if (!box) continue;
    for (let line = 0; line < 5; line++) {
      const y = py(box.top + line * LINE_SPACING, tf);
      drawLine(cmds, startX, y, endX, y, 0.55);
    }
    drawClefVector(cmds, staff, startX + 2, py(box.top, tf), py(box.bottom, tf));
  }

  // Time signature on first system
  if (sys.index === 0) {
    const tsX = px(44);
    for (const staff of staves) {
      const box = sys.staves[staff];
      if (!box) continue;
      drawText(cmds, 'F2', 11.5, tsX, py(box.top + 14, tf), String(opts.timeSigNum));
      drawText(cmds, 'F2', 11.5, tsX, py(box.top + 34, tf), String(opts.timeSigDen));
    }
  }

  // Key signature
  for (const ks of drawKeySignature(sys, opts.keyFifths)) {
    drawText(cmds, 'F2', 8.5, px(ks.x), py(ks.y, tf), ks.glyph);
  }

  // Vertical connectors and barlines
  const topStaff = sys.staves.treble ?? sys.staves.bass!;
  const botStaff = sys.staves.bass ?? sys.staves.treble!;
  const sysTopY = py(topStaff.top, tf);
  const sysBotY = py(botStaff.bottom, tf);

  drawLine(cmds, startX, sysTopY, startX, sysBotY, staves.length === 2 ? 1.5 : 0.85);
  if (staves.length === 2) {
    drawLine(cmds, startX - 3.2, sysTopY + 1, startX - 3.2, sysBotY - 1, 1.0);
    drawLine(cmds, startX - 3.2, sysTopY + 1, startX, sysTopY + 1, 0.9);
    drawLine(cmds, startX - 3.2, sysBotY - 1, startX, sysBotY - 1, 0.9);
  }

  for (let b = sys.firstBar; b <= sys.lastBar; b++) {
    const barEndX = px(xOfTick(sys, (b + 1) * layoutBarTicks));
    const isFinal = b === opts.pattern.bars - 1;
    drawLine(cmds, barEndX, sysTopY, barEndX, sysBotY, isFinal ? 1.4 : 0.6);
    if (isFinal) {
      drawLine(cmds, barEndX - 3, sysTopY, barEndX - 3, sysBotY, 0.55);
    }
  }

  // Rests
  for (const rest of rests) {
    const rx = px(rest.x);
    const ry = py(rest.y, tf);
    cmds.push(`${r2(rx - 3.2)} ${r2(ry - 2.2)} 6.4 2.4 re f`);
  }

  // Notes, beams, and ties belonging to this system
  const sysBottomLayout = sys.top + (sys.staves.bass?.bottom ?? sys.staves.treble!.bottom) + 60;
  for (const n of notes) {
    drawNote(cmds, n, tf);
  }
  for (const b of beams) {
    const x1 = px(b.x1);
    const y1 = py(b.y1, tf);
    const x2 = px(b.x2);
    const y2 = py(b.y2, tf);
    const h = 1.6;
    cmds.push(
      `${r2(x1)} ${r2(y1 - h)} m ${r2(x2)} ${r2(y2 - h)} l ${r2(x2)} ${r2(y2 + h)} l ${r2(x1)} ${r2(y1 + h)} l h f`,
    );
  }
  for (const t of ties) {
    drawQuadraticAsCubic(cmds, t.d, tf);
  }
  void sysBottomLayout;
}

/** Assembles raw PDF 1.4 bytes with an exact byte-offset cross-reference table. */
function serializePdf(pageStreams: string[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLen = 0;

  const pushStr = (s: string): void => {
    const bytes = encoder.encode(s);
    chunks.push(bytes);
    byteLen += bytes.length;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const addObject = (num: number, body: string): void => {
    offsets[num] = byteLen;
    pushStr(`${num} 0 obj\n${body}\nendobj\n`);
  };

  // Object allocation:
  // 1 = Catalog, 2 = Pages, 3 = Helvetica, 4 = Helvetica-Bold
  // For each page i: pageObj = 5 + i*2, streamObj = 6 + i*2
  const pageRefs: string[] = [];
  for (let i = 0; i < pageStreams.length; i++) {
    pageRefs.push(`${5 + i * 2} 0 R`);
  }

  addObject(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  addObject(2, `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageStreams.length} >>`);
  addObject(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  addObject(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);

  for (let i = 0; i < pageStreams.length; i++) {
    const pageObj = 5 + i * 2;
    const streamObj = pageObj + 1;
    const stream = pageStreams[i];
    const streamBytesLen = encoder.encode(stream).length;
    addObject(
      pageObj,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${r2(PAGE_W)} ${r2(PAGE_H)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamObj} 0 R >>`,
    );
    addObject(streamObj, `<< /Length ${streamBytesLen} >>\nstream\n${stream}\nendstream`);
  }

  const xrefOffset = byteLen;
  const totalObjs = 5 + pageStreams.length * 2;
  pushStr(`xref\n0 ${totalObjs}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < totalObjs; i++) {
    const off = String(offsets[i] ?? 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** Generates a complete A4 vector PDF 1.4 document for a melodic `PatternDocument`. */
export function buildPatternScorePdf(opts: ScorePdfOptions): Uint8Array {
  const layout = layoutPattern(
    opts.pattern,
    opts.timeSigNum,
    opts.timeSigDen,
    opts.keyFifths,
    LAYOUT_PPQ,
    LAYOUT_VIEW_W,
  );
  const draw = buildScoreDraw(opts.pattern, layout, opts.keyFifths);
  const systemPt = layout.systemH * UNIT;

  // Paginate systems across A4 pages.
  const pages: { systems: SystemBox[]; tops: number[] }[] = [];
  let pageIndex = 0;
  let cursorY = MARGIN_TOP + HEADER_H;
  const maxContentBottom = PAGE_H - MARGIN_BOTTOM - FOOTER_H;

  for (const sys of layout.systems) {
    if (!pages[pageIndex]) {
      pages[pageIndex] = { systems: [], tops: [] };
    }
    if (pages[pageIndex].systems.length > 0 && cursorY + systemPt > maxContentBottom) {
      pageIndex++;
      cursorY = MARGIN_TOP;
      pages[pageIndex] = { systems: [], tops: [] };
    }
    pages[pageIndex].systems.push(sys);
    pages[pageIndex].tops.push(cursorY);
    cursorY += systemPt + 8;
  }

  if (pages.length === 0) {
    pages.push({ systems: [], tops: [] });
  }

  const pageStreams: string[] = pages.map((page, idx) => {
    const cmds: string[] = ['0 0 0 rg', '0 0 0 RG'];

    if (idx === 0) {
      const title = opts.songTitle.trim() || 'Untitled Song';
      const patName = opts.pattern.name.trim() || 'Pattern';
      drawText(cmds, 'F2', 18, MARGIN_X, PAGE_H - MARGIN_TOP - 16, title);
      drawText(
        cmds,
        'F1',
        10.5,
        MARGIN_X,
        PAGE_H - MARGIN_TOP - 32,
        `${patName}  |  ${opts.bpm} BPM  |  ${opts.timeSigNum}/${opts.timeSigDen}  |  ${keyLabel(opts.keyFifths)}`,
      );
      drawLine(cmds, MARGIN_X, PAGE_H - MARGIN_TOP - 40, PAGE_W - MARGIN_X, PAGE_H - MARGIN_TOP - 40, 0.7);
    }

    for (let s = 0; s < page.systems.length; s++) {
      const sys = page.systems[s];
      const tf: SystemTransform = { sysTopLayout: sys.top, pageTopPt: page.tops[s] };

      const sysNotes = draw.notes.filter((n) => n.tick >= sys.startTick && n.tick < sys.endTick);
      const sysNoteIds = new Set(sysNotes.map((n) => n.id));
      const sysBeams = draw.beams.filter((b) => b.y1 >= sys.top && b.y1 < sys.top + layout.systemH);
      const sysTies = draw.ties.filter((t) => {
        const id = t.key.startsWith('tie_') ? t.key.slice(4) : t.key;
        return sysNoteIds.has(id);
      });
      const sysRests = draw.rests.filter((r) => {
        const barIdx = Number(r.key.split('_').pop());
        return barIdx >= sys.firstBar && barIdx <= sys.lastBar;
      });

      drawSystem(cmds, sys, opts, layout.barTicks, sysNotes, sysBeams, sysTies, sysRests, tf);
    }

    drawText(
      cmds,
      'F1',
      8.5,
      PAGE_W / 2 - 44,
      MARGIN_BOTTOM - 16,
      `Page ${idx + 1} / ${pages.length}  ·  Sonatyr`,
    );

    return cmds.join('\n');
  });

  return serializePdf(pageStreams);
}
