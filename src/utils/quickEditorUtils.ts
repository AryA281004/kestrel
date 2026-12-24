import { parsePdfFontSpec } from '../../shared/fontResolver.ts';
import type { FormatCategory } from '../../shared/types.ts';

export type EditorFamilyId =
  | 'pdf'
  | 'image'
  | 'spreadsheet'
  | 'code'
  | 'audio'
  | 'video'
  | 'archive'
  | 'other';

export interface EditorFamilySpec {
  id: EditorFamilyId;
  label: string;
  tagline: string;
  category: FormatCategory;
  extensions: string[];
  acceptAttr: string;
  canStartBlank: boolean;
  defaultBlankExt: string;
  capabilities: string[];
}

export const EDITOR_FAMILIES: EditorFamilySpec[] = [
  {
    id: 'pdf',
    label: 'PDF Document',
    tagline: 'Annotate, sign, add text overlays, highlight, redact, rotate, and reorder pages',
    category: 'pdf',
    extensions: ['pdf'],
    acceptAttr: '.pdf',
    canStartBlank: false,
    defaultBlankExt: 'pdf',
    capabilities: ['Reorder & delete pages', 'Text & highlight overlays', 'Freehand draw & watermark'],
  },
  {
    id: 'image',
    label: 'Image & Graphics',
    tagline: 'Interactive crop, live color filters, freehand markup canvas, resize, and convert',
    category: 'image',
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'bmp', 'tiff', 'ico'],
    acceptAttr: '.png,.jpg,.jpeg,.webp,.avif,.gif,.svg,.bmp,.tiff,.ico',
    canStartBlank: true,
    defaultBlankExt: 'png',
    capabilities: ['Drag crop & aspect ratios', 'Brightness, contrast & blur', 'Draw, arrow & caption markup'],
  },
  {
    id: 'spreadsheet',
    label: 'Spreadsheet & CSV',
    tagline: 'Inline cell editing, multi-sheet tabs, add/remove rows & columns, sort, and export',
    category: 'spreadsheet',
    extensions: ['xlsx', 'xls', 'csv', 'tsv', 'ods'],
    acceptAttr: '.xlsx,.xls,.csv,.tsv,.ods',
    canStartBlank: true,
    defaultBlankExt: 'xlsx',
    capabilities: ['Editable cell grid', 'Add/remove rows & columns', 'Sort, deduplicate & convert'],
  },
  {
    id: 'code',
    label: 'Document, Markdown & Code',
    tagline: 'Clean editor with live Markdown/HTML split preview, JSON/YAML/XML/SQL formatting',
    category: 'text',
    extensions: ['md', 'txt', 'html', 'json', 'yaml', 'yml', 'xml', 'toml', 'sql', 'css', 'js', 'ts', 'srt', 'docx', 'rtf', 'odt'],
    acceptAttr: '.md,.txt,.html,.json,.yaml,.yml,.xml,.toml,.sql,.css,.js,.ts,.srt,.docx,.rtf,.odt',
    canStartBlank: true,
    defaultBlankExt: 'md',
    capabilities: ['Live split preview', 'Syntax validate & format', 'Compile to PDF, DOCX, EPUB'],
  },
  {
    id: 'audio',
    label: 'Audio Track',
    tagline: 'Waveform playback, visual start/end trimmer, fade, volume boost, speed, and transcode',
    category: 'audio',
    extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'],
    acceptAttr: '.mp3,.wav,.flac,.aac,.ogg,.opus,.m4a,.aiff',
    canStartBlank: false,
    defaultBlankExt: 'mp3',
    capabilities: ['Trim start & end range', 'Fade in/out & volume dB', 'Convert MP3, WAV, FLAC, AAC'],
  },
  {
    id: 'video',
    label: 'Video Clip',
    tagline: 'HTML5 video scrubber, visual range cutter, mute, rotate, frame capture, and GIF export',
    category: 'video',
    extensions: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'mpeg', '3gp'],
    acceptAttr: '.mp4,.mov,.webm,.mkv,.avi,.mpeg,.3gp',
    canStartBlank: false,
    defaultBlankExt: 'mp4',
    capabilities: ['Visual trim range', 'Extract audio or frame PNG', 'Compress, rotate, or mute'],
  },
  {
    id: 'archive',
    label: 'Archive Bundle',
    tagline: 'Inspect ZIP/TAR/GZ entry trees safely, repackage formats, or build a fresh ZIP',
    category: 'archive',
    extensions: ['zip', 'tar', 'gz'],
    acceptAttr: '.zip,.tar,.gz,.tgz',
    canStartBlank: true,
    defaultBlankExt: 'zip',
    capabilities: ['Tree entry inspector', 'Add files & build ZIP', 'Convert ZIP / TAR / TAR.GZ'],
  },
  {
    id: 'other',
    label: '3D, E-Book & Slides',
    tagline: 'Inspect and convert 3D meshes (OBJ/STL/PLY), EPUB books, or PPTX presentations',
    category: 'model3d',
    extensions: ['obj', 'stl', 'ply', 'epub', 'pptx'],
    acceptAttr: '.obj,.stl,.ply,.epub,.pptx',
    canStartBlank: false,
    defaultBlankExt: 'obj',
    capabilities: ['Mesh & source inspection', 'Metadata & slide viewer', 'Cross-format export'],
  },
];

const EXT_TO_FAMILY: Record<string, EditorFamilyId> = {
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  avif: 'image',
  gif: 'image',
  svg: 'image',
  bmp: 'image',
  tiff: 'image',
  ico: 'image',
  xlsx: 'spreadsheet',
  xls: 'spreadsheet',
  csv: 'spreadsheet',
  tsv: 'spreadsheet',
  ods: 'spreadsheet',
  md: 'code',
  txt: 'code',
  html: 'code',
  htm: 'code',
  json: 'code',
  yaml: 'code',
  yml: 'code',
  xml: 'code',
  toml: 'code',
  sql: 'code',
  css: 'code',
  js: 'code',
  ts: 'code',
  srt: 'code',
  docx: 'code',
  rtf: 'code',
  odt: 'code',
  mp3: 'audio',
  wav: 'audio',
  flac: 'audio',
  aac: 'audio',
  ogg: 'audio',
  opus: 'audio',
  m4a: 'audio',
  aiff: 'audio',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  avi: 'video',
  mpeg: 'video',
  '3gp': 'video',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  tgz: 'archive',
  obj: 'other',
  stl: 'other',
  ply: 'other',
  epub: 'other',
  pptx: 'other',
};

export function classifyExtensionToFamily(extOrFilename: string): EditorFamilyId {
  const raw = extOrFilename.trim().toLowerCase();
  const ext = raw.includes('.') ? raw.split('.').pop() || raw : raw;
  return EXT_TO_FAMILY[ext] || 'code';
}

export function createBlankSpreadsheetRows(cols = 4, rows = 6): string[][] {
  const header = Array.from({ length: cols }, (_, c) => `Column ${c + 1}`);
  const body = Array.from({ length: Math.max(1, rows - 1) }, () =>
    Array.from({ length: cols }, () => '')
  );
  return [header, ...body];
}

export function normalizeGridWidth(rows: string[][]): string[][] {
  if (rows.length === 0) return [['Column 1']];
  const maxCols = Math.max(1, ...rows.map((r) => r.length));
  return rows.map((r) => {
    const copy = r.map((cell) => String(cell ?? ''));
    while (copy.length < maxCols) copy.push('');
    return copy;
  });
}

export function addSpreadsheetRow(rows: string[][]): string[][] {
  const normalized = normalizeGridWidth(rows);
  const cols = normalized[0].length;
  return [...normalized, Array.from({ length: cols }, () => '')];
}

export function deleteSpreadsheetRow(rows: string[][], rowIndex: number): string[][] {
  if (rows.length <= 1 || rowIndex <= 0 || rowIndex >= rows.length) return rows;
  return rows.filter((_, i) => i !== rowIndex);
}

export function addSpreadsheetColumn(rows: string[][]): string[][] {
  const normalized = normalizeGridWidth(rows);
  const nextColIdx = normalized[0].length + 1;
  return normalized.map((r, rIdx) => [...r, rIdx === 0 ? `Column ${nextColIdx}` : '']);
}

export function deleteSpreadsheetColumn(rows: string[][], colIndex: number): string[][] {
  const normalized = normalizeGridWidth(rows);
  if (normalized[0].length <= 1 || colIndex < 0 || colIndex >= normalized[0].length) {
    return normalized;
  }
  return normalized.map((r) => r.filter((_, c) => c !== colIndex));
}

export function sortSpreadsheetRows(
  rows: string[][],
  colIndex: number,
  direction: 'asc' | 'desc' = 'asc'
): string[][] {
  const normalized = normalizeGridWidth(rows);
  if (normalized.length <= 2) return normalized;
  const [header, ...body] = normalized;
  const sorted = [...body].sort((a, b) => {
    const av = String(a[colIndex] ?? '').trim();
    const bv = String(b[colIndex] ?? '').trim();
    const an = Number(av);
    const bn = Number(bv);
    const cmp =
      av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn)
        ? an - bn
        : av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
    return direction === 'desc' ? -cmp : cmp;
  });
  return [header, ...sorted];
}

export function deduplicateSpreadsheetRows(rows: string[][]): { rows: string[][]; removed: number } {
  const normalized = normalizeGridWidth(rows);
  if (normalized.length <= 1) return { rows: normalized, removed: 0 };
  const [header, ...body] = normalized;
  const seen = new Set<string>();
  const kept: string[][] = [header];
  let removed = 0;
  for (const row of body) {
    const key = JSON.stringify(row.map((c) => c.trim()));
    if (seen.has(key)) {
      removed++;
    } else {
      seen.add(key);
      kept.push(row);
    }
  }
  return { rows: kept, removed };
}

export function serializeRowsToCsv(rows: string[][], delimiter = ','): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const val = String(cell ?? '');
          if (val.includes(delimiter) || val.includes('"') || val.includes('\n') || val.includes('\r')) {
            return `"${val.replace(/"/g, '""')}"`;
          }
          return val;
        })
        .join(delimiter)
    )
    .join('\n');
}

export interface PdfPageItem {
  id: string;
  sourcePageNumber: number; // 1-indexed original PDF page
  rotationDeg: number; // 0 | 90 | 180 | 270
}

export function createInitialPdfPages(totalPages: number): PdfPageItem[] {
  return Array.from({ length: Math.max(1, totalPages) }, (_, i) => ({
    id: `p_${i + 1}_${i}`,
    sourcePageNumber: i + 1,
    rotationDeg: 0,
  }));
}

export function movePdfPage(pages: PdfPageItem[], index: number, delta: -1 | 1): PdfPageItem[] {
  const target = index + delta;
  if (target < 0 || target >= pages.length) return pages;
  const next = [...pages];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function rotatePdfPage(pages: PdfPageItem[], index: number, deg = 90): PdfPageItem[] {
  return pages.map((p, i) =>
    i === index ? { ...p, rotationDeg: ((p.rotationDeg + deg) % 360 + 360) % 360 } : p
  );
}

export function duplicatePdfPage(pages: PdfPageItem[], index: number): PdfPageItem[] {
  if (index < 0 || index >= pages.length) return pages;
  const copy = { ...pages[index], id: `${pages[index].id}_dup_${pages.length}` };
  const next = [...pages];
  next.splice(index + 1, 0, copy);
  return next;
}

export function deletePdfPage(pages: PdfPageItem[], index: number): PdfPageItem[] {
  if (pages.length <= 1) return pages;
  return pages.filter((_, i) => i !== index);
}

export function insertBlankPdfPage(pages: PdfPageItem[], afterIndex: number): PdfPageItem[] {
  const blank: PdfPageItem = {
    id: `blank_${Date.now()}_${pages.length}`,
    sourcePageNumber: 0, // 0 indicates a fresh blank Letter page (612x792)
    rotationDeg: 0,
  };
  const next = [...pages];
  const insertAt = Math.max(0, Math.min(next.length, afterIndex + 1));
  next.splice(insertAt, 0, blank);
  return next;
}

/**
 * Converts normalized visual viewport coordinates (nx, ny in 0..1 from top-left)
 * into unrotated pdf-lib user-space coordinates (x, y from bottom-left)
 * accounting for clockwise page rotation (0 | 90 | 180 | 270).
 */
export function visualNormToPdfPoint(
  nx: number,
  ny: number,
  pageWidth: number,
  pageHeight: number,
  rotationCwDeg: number
): { x: number; y: number; textRotateDeg: number } {
  const rot = ((Math.round(rotationCwDeg / 90) * 90) % 360 + 360) % 360;
  if (rot === 90) {
    return { x: ny * pageWidth, y: nx * pageHeight, textRotateDeg: 90 };
  }
  if (rot === 180) {
    return { x: (1 - nx) * pageWidth, y: ny * pageHeight, textRotateDeg: 180 };
  }
  if (rot === 270) {
    return { x: (1 - ny) * pageWidth, y: (1 - nx) * pageHeight, textRotateDeg: 270 };
  }
  return { x: nx * pageWidth, y: (1 - ny) * pageHeight, textRotateDeg: 0 };
}

export function visualNormRectToPdfRect(
  nx: number,
  ny: number,
  nw: number,
  nh: number,
  pageWidth: number,
  pageHeight: number,
  rotationCwDeg: number
): { x: number; y: number; width: number; height: number } {
  const p1 = visualNormToPdfPoint(nx, ny, pageWidth, pageHeight, rotationCwDeg);
  const p2 = visualNormToPdfPoint(nx + nw, ny + nh, pageWidth, pageHeight, rotationCwDeg);
  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  return {
    x: minX,
    y: minY,
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clampNormalizedRect(rect: NormalizedRect, minSize = 0.04): NormalizedRect {
  const w = Math.max(minSize, Math.min(1, rect.w));
  const h = Math.max(minSize, Math.min(1, rect.h));
  const x = Math.max(0, Math.min(1 - w, rect.x));
  const y = Math.max(0, Math.min(1 - h, rect.y));
  return { x, y, w, h };
}

export function rotateNormalizedPoint90Cw(nx: number, ny: number): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(1, 1 - ny)),
    y: Math.max(0, Math.min(1, nx)),
  };
}

export function rotateNormalizedRect90Cw(rect: NormalizedRect): NormalizedRect {
  return {
    x: Math.max(0, Math.min(1, 1 - (rect.y + rect.h))),
    y: Math.max(0, Math.min(1, rect.x)),
    w: Math.max(0, Math.min(1, rect.h)),
    h: Math.max(0, Math.min(1, rect.w)),
  };
}

export function clampTrimWindow(
  startSec: number,
  endSec: number,
  totalDurationSec: number
): { startSec: number; endSec: number; durationSec: number } {
  const safeTotal = Math.max(0.2, Number.isFinite(totalDurationSec) ? totalDurationSec : 1);
  const s = Math.max(0, Math.min(safeTotal - 0.1, Number.isFinite(startSec) ? startSec : 0));
  const e = Math.max(s + 0.1, Math.min(safeTotal, Number.isFinite(endSec) ? endSec : safeTotal));
  return {
    startSec: Number(s.toFixed(2)),
    endSec: Number(e.toFixed(2)),
    durationSec: Number((e - s).toFixed(2)),
  };
}

export function formatSecondsClock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function validateTextBufferSyntax(
  ext: string,
  text: string
): { valid: boolean; message: string } {
  const lower = ext.toLowerCase();
  if (!text.trim()) {
    return { valid: true, message: 'Buffer is empty — ready for your input.' };
  }
  if (lower === 'json') {
    try {
      JSON.parse(text);
      return { valid: true, message: 'Valid JSON syntax.' };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Syntax error';
      return { valid: false, message: `Invalid JSON: ${detail}` };
    }
  }
  return { valid: true, message: `${lower.toUpperCase()} buffer ready (${text.length.toLocaleString()} chars).` };
}

export type PdfStandardFamily = 'helvetica' | 'times' | 'courier';

export interface PdfFontHints {
  bold?: boolean;
  italic?: boolean;
  black?: boolean;
  isSerifFont?: boolean;
  isMonospace?: boolean;
  fallbackName?: string;
}

export interface PdfRawTextSpan {
  str: string;
  xPx: number;
  baselineYPx: number;
  widthPx: number;
  heightPx: number;
  fontSizePt: number;
  fontName?: string;
  rawFontName?: string;
  fontLoadedName?: string;
  fontHints?: PdfFontHints;
  color?: string;
  bgColor?: string;
}

export interface PdfEditableTextBlock {
  id: string;
  originalText: string;
  x: number; // normalized 0..1 left
  y: number; // normalized 0..1 top
  w: number; // normalized 0..1 width
  h: number; // normalized 0..1 height
  baselineY: number; // normalized 0..1 alphabetic baseline Y
  fontSizePt: number;
  fontFamily: PdfStandardFamily;
  fontWeight: number;
  rawFontName: string;
  fontLoadedName: string;
  fontLabel: string;
  bold: boolean;
  italic: boolean;
  color: string;
  bgColor: string;
}

export function multiplyAffine2d(
  m1: readonly number[],
  m2: readonly number[]
): [number, number, number, number, number, number] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function inferPdfFontStyle(
  fontName = '',
  hints?: PdfFontHints
): {
  fontFamily: PdfStandardFamily;
  bold: boolean;
  italic: boolean;
} {
  // Strip random 6-char subset prefix like "AAAAAA+" before matching tokens
  const stripped = fontName.replace(/\b[A-Z]{6}\+/g, '');
  const lower = stripped.toLowerCase();
  const fallback = (hints?.fallbackName || '').toLowerCase();

  const isMono =
    Boolean(hints?.isMonospace) ||
    fallback === 'monospace' ||
    /(courier|mono|consolas|menlo|monaco|fira\s*code|jetbrains|inconsolata|source\s*code|cmtt)/i.test(lower);

  const isExplicitSans =
    !isMono &&
    /(helvetica|arial|calibri|segoe|roboto|inter|lato|open\s*sans|montserrat|source\s*sans|noto\s*sans|liberation\s*sans|dejavu\s*sans(?!\s*mono)|nimbussan|cmss|sans-serif|\bsans\b)/i.test(
      lower
    );

  const isSerif =
    !isMono &&
    !isExplicitSans &&
    (Boolean(hints?.isSerifFont) ||
      fallback === 'serif' ||
      /(times|(?<!sans-)serif|georgia|garamond|palatino|cambria|baskerville|caslon|century|minion|charter|nimbusrom|cmr\d|cmbx|cmti|cmsl)/i.test(
        lower
      ));

  const fontFamily: PdfStandardFamily = isMono ? 'courier' : isSerif ? 'times' : 'helvetica';

  const bold =
    Boolean(hints?.bold || hints?.black) ||
    /(bold|black|heavy|semibold|semi-bold|demibold|demi-bold|extrabold|ultrabold|cmbx|[-_,]bd\b|[-_,]b\b|bdmt\b|medi(?:um)?\b)/i.test(
      lower
    ) ||
    /[-+]bol\b/i.test(lower);

  const italic =
    Boolean(hints?.italic) ||
    /(italic|oblique|slant|cmti|cmsl|[-_,]it\b|[-_,]i\b|italicmt\b)/i.test(lower);

  return { fontFamily, bold, italic };
}

function parseHexRgbTuple(hex?: string): [number, number, number] | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function colorsAreClose(a?: string, b?: string): boolean {
  if (!a || !b) return true;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const ra = parseHexRgbTuple(a);
  const rb = parseHexRgbTuple(b);
  if (!ra || !rb) return true;
  const dist = Math.hypot(ra[0] - rb[0], ra[1] - rb[1], ra[2] - rb[2]);
  return dist <= 38;
}

export function groupPdfTextSpansIntoLines(
  spans: PdfRawTextSpan[],
  viewportWidthPx: number,
  viewportHeightPx: number
): PdfEditableTextBlock[] {
  const validW = Math.max(1, viewportWidthPx);
  const validH = Math.max(1, viewportHeightPx);
  const filtered = spans
    .filter((s) => s.str.replace(/\s+/g, '') !== '' && s.heightPx > 0)
    .sort((a, b) => {
      const dy = a.baselineYPx - b.baselineYPx;
      if (Math.abs(dy) > Math.max(4, Math.min(a.heightPx, b.heightPx) * 0.45)) return dy;
      return a.xPx - b.xPx;
    });

  const groups: PdfRawTextSpan[][] = [];
  for (const span of filtered) {
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup) {
      groups.push([span]);
      continue;
    }
    const prev = lastGroup[lastGroup.length - 1];
    const baselineTol = Math.max(3.5, Math.min(prev.heightPx, span.heightPx) * 0.38);
    const sameLine = Math.abs(span.baselineYPx - prev.baselineYPx) <= baselineTol;
    const prevRight = prev.xPx + prev.widthPx;
    const gap = span.xPx - prevRight;
    const maxJoinGap = Math.max(10, Math.min(prev.heightPx, span.heightPx) * 1.25);

    const prevStyle = inferPdfFontStyle(prev.fontName || '', prev.fontHints);
    const curStyle = inferPdfFontStyle(span.fontName || '', span.fontHints);
    const prevParsed = parsePdfFontSpec(prev.rawFontName || prev.fontName || '', {
      fallbackCategory: prevStyle.fontFamily,
      boldHint: prevStyle.bold,
      italicHint: prevStyle.italic,
    });
    const curParsed = parsePdfFontSpec(span.rawFontName || span.fontName || '', {
      fallbackCategory: curStyle.fontFamily,
      boldHint: curStyle.bold,
      italicHint: curStyle.italic,
    });
    const sameStyle =
      prevStyle.fontFamily === curStyle.fontFamily &&
      prevStyle.bold === curStyle.bold &&
      prevStyle.italic === curStyle.italic &&
      prevParsed.queryFamily === curParsed.queryFamily &&
      prevParsed.weight === curParsed.weight;
    const sameSize =
      Math.abs(span.fontSizePt - prev.fontSizePt) <= Math.max(0.6, prev.fontSizePt * 0.06);
    const sameColor = colorsAreClose(prev.color, span.color);

    if (sameLine && sameStyle && sameSize && sameColor && gap >= -prev.heightPx * 0.45 && gap <= maxJoinGap) {
      lastGroup.push(span);
    } else {
      groups.push([span]);
    }
  }

  return groups.map((grp, idx) => {
    let text = '';
    let minX = Infinity;
    let maxX = -Infinity;
    let minTop = Infinity;
    let maxBottom = -Infinity;
    let baselineSum = 0;
    let sizeSum = 0;

    for (let i = 0; i < grp.length; i++) {
      const cur = grp[i];
      if (i > 0) {
        const prev = grp[i - 1];
        const gap = cur.xPx - (prev.xPx + prev.widthPx);
        const spaceThreshold = Math.max(2, cur.heightPx * 0.18);
        if (gap > spaceThreshold && !text.endsWith(' ') && !cur.str.startsWith(' ')) {
          text += ' ';
        }
      }
      text += cur.str;
      minX = Math.min(minX, cur.xPx);
      maxX = Math.max(maxX, cur.xPx + Math.max(4, cur.widthPx));
      minTop = Math.min(minTop, cur.baselineYPx - cur.heightPx * 0.86);
      maxBottom = Math.max(maxBottom, cur.baselineYPx + cur.heightPx * 0.22);
      baselineSum += cur.baselineYPx;
      sizeSum += cur.fontSizePt;
    }

    const avgBaseline = baselineSum / grp.length;
    const avgFontSizePt = Math.max(4, Math.min(144, Math.round((sizeSum / grp.length) * 10000) / 10000));
    const lead = grp[0];
    const style = inferPdfFontStyle(lead?.fontName || '', lead?.fontHints);
    const parsed = parsePdfFontSpec(lead?.rawFontName || lead?.fontName || '', {
      fallbackCategory: style.fontFamily,
      boldHint: style.bold,
      italicHint: style.italic,
    });

    const x = Math.max(0, Math.min(0.98, minX / validW));
    const y = Math.max(0, Math.min(0.98, minTop / validH));
    const w = Math.max(0.015, Math.min(1 - x, (maxX - minX) / validW));
    const h = Math.max(0.012, Math.min(1 - y, (maxBottom - minTop) / validH));
    const baselineY = Math.max(0.01, Math.min(0.99, avgBaseline / validH));

    return {
      id: `tb_${idx}_${Math.round(minX)}_${Math.round(avgBaseline)}`,
      originalText: text.trimEnd(),
      x,
      y,
      w,
      h,
      baselineY,
      fontSizePt: avgFontSizePt,
      fontFamily: style.fontFamily,
      fontWeight: parsed.weight,
      rawFontName: lead?.rawFontName || lead?.fontName || '',
      fontLoadedName: lead?.fontLoadedName || '',
      fontLabel: parsed.displayLabel,
      bold: style.bold || parsed.weight >= 600,
      italic: style.italic || parsed.italic,
      color: lead?.color || '#0F172A',
      bgColor: lead?.bgColor || '#FFFFFF',
    };
  });
}

const WINANSI_MAP: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u2713': 'v',
  '\u2714': 'v',
  '\u2715': 'x',
  '\u2717': 'x',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2212': '-',
  '\u00A0': ' ',
  '\u200B': '',
};

export function sanitizeWinAnsiText(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch in WINANSI_MAP) {
      out += WINANSI_MAP[ch];
      continue;
    }
    const code = ch.charCodeAt(0);
    // Keep ASCII printable + Latin-1 + common WinAnsi punctuation (€ ‚ ƒ „ … † ‡ ˆ ‰ Š ‹ Œ Ž ‘ ’ “ ” • – — ˜ ™ š › œ ž Ÿ)
    const isWinAnsiExtra =
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      [
        0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
        0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122,
        0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
      ].includes(code);
    out += isWinAnsiExtra ? ch : ' ';
  }
  return out;
}

