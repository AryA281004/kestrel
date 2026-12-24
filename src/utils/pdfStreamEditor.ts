import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
} from 'pdf-lib';
import { multiplyAffine2d, visualNormToPdfPoint } from './quickEditorUtils.ts';

export interface PdfSuppressBlockTarget {
  blockId: string;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  baselineY: number;
  fontSizePt: number;
  originalText?: string;
}

export interface PdfShiftBlockTarget extends PdfSuppressBlockTarget {
  deltaXPt: number;
}

type Affine6 = [number, number, number, number, number, number];

interface TextShowPatch {
  start: number;
  end: number;
  replacement: string;
}

export interface StreamScanState {
  ctm: Affine6;
  tm: Affine6;
  tlm: Affine6;
  tl: number;
  tr: number;
  tfSize: number;
  tfName?: string;
  th?: number;
  inTextObject: boolean;
  stack: { ctm: Affine6; tr: number; tl: number; tfSize: number; tfName?: string; th?: number }[];
}

export interface PdfNormalizedBoxTarget {
  blockId: string;
  p0: { x: number; y: number };
  unitDir: { x: number; y: number };
  lineLen: number;
  fontSizePt: number;
  normText?: string;
  deltaXPt?: number;
}

export interface PdfFontDecoder {
  singleByteMap: Map<number, string>;
  toUnicodeMap: Map<string, string>;
  keyHexLengths: number[];
}

const GLYPH_NAME_MAP: Record<string, string> = {
  space: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  quoteright: "'",
  quoteleft: "'",
  quotedblleft: '"',
  quotedblright: '"',
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  minus: '-',
  endash: '-',
  emdash: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  bullet: '*',
  fi: 'fi',
  fl: 'fl',
  ff: 'ff',
  ffi: 'ffi',
  ffl: 'ffl',
};

const WINANSI_EXTRA: Record<number, string> = {
  0x80: '\u20AC',
  0x82: '\u201A',
  0x83: '\u0192',
  0x84: '\u201E',
  0x85: '...',
  0x86: '\u2020',
  0x87: '\u2021',
  0x88: '\u02C6',
  0x89: '\u2030',
  0x8a: 'S',
  0x8b: '<',
  0x8c: 'OE',
  0x8e: 'Z',
  0x91: "'",
  0x92: "'",
  0x93: '"',
  0x94: '"',
  0x95: '*',
  0x96: '-',
  0x97: '-',
  0x98: '~',
  0x99: 'TM',
  0x9a: 's',
  0x9b: '>',
  0x9c: 'oe',
  0x9e: 'z',
  0x9f: 'Y',
};

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunkSize)));
  }
  return out;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function isPdfWhitespace(ch: number): boolean {
  return ch === 0x00 || ch === 0x09 || ch === 0x0a || ch === 0x0c || ch === 0x0d || ch === 0x20;
}

function isPdfDelimiter(ch: number): boolean {
  return (
    ch === 0x28 ||
    ch === 0x29 ||
    ch === 0x3c ||
    ch === 0x3e ||
    ch === 0x5b ||
    ch === 0x5d ||
    ch === 0x7b ||
    ch === 0x7d ||
    ch === 0x2f ||
    ch === 0x25
  );
}

interface ParsedToken {
  kind: 'number' | 'name' | 'str' | 'hex' | 'array' | 'dict' | 'word' | 'inline-image';
  start: number;
  end: number;
  value?: string;
  numValue?: number;
  glyphEstimate?: number;
  items?: ParsedToken[];
}

function countLiteralStringGlyphs(raw: string): number {
  let count = 0;
  for (let i = 1; i < raw.length - 1; i++) {
    if (raw.charCodeAt(i) === 0x5c) {
      i++;
      if (raw.charCodeAt(i) >= 0x30 && raw.charCodeAt(i) <= 0x37) {
        let oct = 1;
        while (oct < 3 && i + 1 < raw.length - 1 && raw.charCodeAt(i + 1) >= 0x30 && raw.charCodeAt(i + 1) <= 0x37) {
          i++;
          oct++;
        }
      }
    }
    count++;
  }
  return count;
}

function countHexStringGlyphs(raw: string): number {
  let hexCount = 0;
  for (let i = 1; i < raw.length - 1; i++) {
    const c = raw.charCodeAt(i);
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)) {
      hexCount++;
    }
  }
  if (hexCount === 0) return 0;
  if (hexCount >= 4 && hexCount % 4 === 0 && /^<\s*00[0-9a-fA-F]{2}/.test(raw)) {
    return hexCount / 4;
  }
  return Math.max(1, Math.round(hexCount / 2));
}

function skipInlineImage(src: string, startAfterBi: number): number {
  const len = src.length;
  let i = startAfterBi;
  while (i < len) {
    while (i < len && isPdfWhitespace(src.charCodeAt(i))) i++;
    if (src.slice(i, i + 2) === 'ID' && (i + 2 >= len || isPdfWhitespace(src.charCodeAt(i + 2)))) {
      i += 2;
      if (i < len && src.charCodeAt(i) === 0x0d && src.charCodeAt(i + 1) === 0x0a) i += 2;
      else if (i < len && isPdfWhitespace(src.charCodeAt(i))) i += 1;
      break;
    }
    while (i < len && !isPdfWhitespace(src.charCodeAt(i))) i++;
  }
  while (i < len) {
    if (
      isPdfWhitespace(src.charCodeAt(i)) &&
      src.slice(i + 1, i + 3) === 'EI' &&
      (i + 3 >= len || isPdfWhitespace(src.charCodeAt(i + 3)) || isPdfDelimiter(src.charCodeAt(i + 3)))
    ) {
      return i + 3;
    }
    i++;
  }
  return len;
}

function tokenizeContentStream(src: string): ParsedToken[] {
  const tokens: ParsedToken[] = [];
  const len = src.length;
  let i = 0;

  const readOne = (): ParsedToken | null => {
    while (i < len) {
      const ch = src.charCodeAt(i);
      if (isPdfWhitespace(ch)) {
        i++;
        continue;
      }
      if (ch === 0x25) {
        while (i < len && src.charCodeAt(i) !== 0x0a && src.charCodeAt(i) !== 0x0d) i++;
        continue;
      }
      break;
    }
    if (i >= len) return null;

    const start = i;
    const ch = src.charCodeAt(i);

    if (ch === 0x28) {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        const c = src.charCodeAt(i);
        if (c === 0x5c) {
          i += 2;
          continue;
        }
        if (c === 0x28) depth++;
        else if (c === 0x29) depth--;
        i++;
      }
      const raw = src.slice(start, i);
      return { kind: 'str', start, end: i, value: raw, glyphEstimate: countLiteralStringGlyphs(raw) };
    }

    if (ch === 0x3c) {
      if (src.charCodeAt(i + 1) === 0x3c) {
        let depth = 1;
        i += 2;
        while (i < len && depth > 0) {
          if (src.charCodeAt(i) === 0x28) {
            let pDepth = 1;
            i++;
            while (i < len && pDepth > 0) {
              if (src.charCodeAt(i) === 0x5c) {
                i += 2;
                continue;
              }
              if (src.charCodeAt(i) === 0x28) pDepth++;
              else if (src.charCodeAt(i) === 0x29) pDepth--;
              i++;
            }
            continue;
          }
          if (src.charCodeAt(i) === 0x3c && src.charCodeAt(i + 1) === 0x3c) {
            depth++;
            i += 2;
          } else if (src.charCodeAt(i) === 0x3e && src.charCodeAt(i + 1) === 0x3e) {
            depth--;
            i += 2;
          } else {
            i++;
          }
        }
        return { kind: 'dict', start, end: i };
      }
      i++;
      while (i < len && src.charCodeAt(i) !== 0x3e) i++;
      if (i < len) i++;
      const raw = src.slice(start, i);
      return { kind: 'hex', start, end: i, value: raw, glyphEstimate: countHexStringGlyphs(raw) };
    }

    if (ch === 0x5b) {
      i++;
      const items: ParsedToken[] = [];
      let glyphEstimate = 0;
      while (i < len) {
        while (i < len && isPdfWhitespace(src.charCodeAt(i))) i++;
        if (i >= len) break;
        if (src.charCodeAt(i) === 0x5d) {
          i++;
          break;
        }
        const sub = readOne();
        if (!sub) break;
        items.push(sub);
        if (sub.glyphEstimate) glyphEstimate += sub.glyphEstimate;
        if (sub.kind === 'number' && typeof sub.numValue === 'number') {
          glyphEstimate -= sub.numValue / 500;
        }
      }
      return { kind: 'array', start, end: i, items, glyphEstimate: Math.max(0, glyphEstimate) };
    }

    if (ch === 0x2f) {
      i++;
      while (i < len && !isPdfWhitespace(src.charCodeAt(i)) && !isPdfDelimiter(src.charCodeAt(i))) i++;
      return { kind: 'name', start, end: i, value: src.slice(start + 1, i) };
    }

    if (ch === 0x3e || ch === 0x5d || ch === 0x29 || ch === 0x7b || ch === 0x7d) {
      i++;
      return { kind: 'word', start, end: i, value: src.slice(start, i) };
    }

    while (i < len && !isPdfWhitespace(src.charCodeAt(i)) && !isPdfDelimiter(src.charCodeAt(i))) {
      i++;
    }
    const word = src.slice(start, i);
    if (word === 'BI') {
      const end = skipInlineImage(src, i);
      i = end;
      return { kind: 'inline-image', start, end };
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      return { kind: 'number', start, end: i, value: word, numValue: Number(word) };
    }
    return { kind: 'word', start, end: i, value: word };
  };

  while (i < len) {
    const tok = readOne();
    if (!tok) break;
    tokens.push(tok);
  }
  return tokens;
}

export function normalizeComparablePdfText(text: string): string {
  return (text || '')
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function glyphNameToText(name: string): string {
  const clean = name.replace(/^\//, '');
  if (clean in GLYPH_NAME_MAP) return GLYPH_NAME_MAP[clean];
  if (clean.length === 1) return clean;
  if (/^uni([0-9A-Fa-f]{4})$/.test(clean)) {
    return String.fromCharCode(parseInt(clean.slice(3), 16));
  }
  return '';
}

function decodeHexToUtf16(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 0) return '';
  if (clean.length <= 2) {
    return String.fromCharCode(parseInt(clean, 16));
  }
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const cp = parseInt(clean.slice(i, i + 4), 16);
    if (cp > 0) out += String.fromCharCode(cp);
  }
  return out;
}

function parseToUnicodeCMap(cmapText: string): { map: Map<string, string>; hexLens: number[] } {
  const map = new Map<string, string>();
  const lenSet = new Set<number>();

  const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null;
  while ((m = bfCharRe.exec(cmapText)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRe.exec(m[1])) !== null) {
      const srcHex = pm[1].toUpperCase();
      const dst = decodeHexToUtf16(pm[2]);
      if (dst) {
        map.set(srcHex, dst);
        lenSet.add(srcHex.length);
      }
    }
  }

  const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfRangeRe.exec(cmapText)) !== null) {
    const lineRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
    let rm: RegExpExecArray | null;
    while ((rm = lineRe.exec(m[1])) !== null) {
      const startHex = rm[1].toUpperCase();
      const endHex = rm[2].toUpperCase();
      const startCode = parseInt(startHex, 16);
      const endCode = parseInt(endHex, 16);
      const hexLen = startHex.length;
      lenSet.add(hexLen);
      if (endCode < startCode || endCode - startCode > 512) continue;

      if (rm[3]) {
        const baseDst = parseInt(rm[3], 16);
        for (let c = startCode; c <= endCode; c++) {
          const k = c.toString(16).toUpperCase().padStart(hexLen, '0');
          map.set(k, String.fromCharCode(baseDst + (c - startCode)));
        }
      } else if (rm[4]) {
        const arrItems = rm[4].match(/<([0-9a-fA-F]+)>/g) || [];
        for (let idx = 0; idx < arrItems.length && startCode + idx <= endCode; idx++) {
          const k = (startCode + idx).toString(16).toUpperCase().padStart(hexLen, '0');
          const dst = decodeHexToUtf16(arrItems[idx]);
          if (dst) map.set(k, dst);
        }
      }
    }
  }

  const hexLens = Array.from(lenSet).sort((a, b) => b - a);
  return { map, hexLens };
}

function createDefaultByteMap(): Map<number, string> {
  const m = new Map<number, string>();
  for (let c = 0x20; c <= 0x7e; c++) m.set(c, String.fromCharCode(c));
  for (const [code, ch] of Object.entries(WINANSI_EXTRA)) m.set(Number(code), ch);
  for (let c = 0xa0; c <= 0xff; c++) m.set(c, String.fromCharCode(c));
  return m;
}

export function buildPageFontDecoders(
  doc: PDFDocument,
  resources: PDFDict | undefined
): Map<string, PdfFontDecoder> {
  const decoders = new Map<string, PdfFontDecoder>();
  if (!resources) return decoders;
  const fontsDict = resources.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fontsDict) return decoders;

  for (const [k, v] of fontsDict.entries()) {
    const fontKey = k.asString().replace(/^\//, '');
    const fontObj = doc.context.lookup(v);
    if (!(fontObj instanceof PDFDict)) continue;

    const singleByteMap = createDefaultByteMap();
    const encObj = fontObj.lookup(PDFName.of('Encoding'));
    if (encObj instanceof PDFDict) {
      const diffs = encObj.lookupMaybe(PDFName.of('Differences'), PDFArray);
      if (diffs) {
        let code = 0;
        for (let i = 0; i < diffs.size(); i++) {
          const item = diffs.get(i);
          if (item instanceof PDFNumber) {
            code = item.asNumber();
          } else if (item instanceof PDFName) {
            const mapped = glyphNameToText(item.asString());
            if (mapped) singleByteMap.set(code, mapped);
            code++;
          }
        }
      }
    }

    const toUnicodeMap = new Map<string, string>();
    let keyHexLengths: number[] = [];
    const toU = fontObj.lookup(PDFName.of('ToUnicode'));
    if (toU instanceof PDFStream) {
      try {
        const cmapBytes = readStreamBytes(toU);
        const parsed = parseToUnicodeCMap(bytesToLatin1(cmapBytes));
        for (const [hk, dv] of parsed.map) toUnicodeMap.set(hk, dv);
        keyHexLengths = parsed.hexLens;
      } catch {
        // ignore unparseable CMap
      }
    }

    decoders.set(fontKey, { singleByteMap, toUnicodeMap, keyHexLengths });
  }

  return decoders;
}

function decodeLiteralBytes(raw: string): number[] {
  const bytes: number[] = [];
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw.charCodeAt(i);
    if (ch === 0x5c && i + 1 < raw.length - 1) {
      i++;
      const esc = raw.charCodeAt(i);
      if (esc === 0x6e) bytes.push(0x0a);
      else if (esc === 0x72) bytes.push(0x0d);
      else if (esc === 0x74) bytes.push(0x09);
      else if (esc === 0x62) bytes.push(0x08);
      else if (esc === 0x66) bytes.push(0x0c);
      else if (esc >= 0x30 && esc <= 0x37) {
        let oct = raw[i];
        if (i + 1 < raw.length - 1 && raw.charCodeAt(i + 1) >= 0x30 && raw.charCodeAt(i + 1) <= 0x37) {
          i++;
          oct += raw[i];
          if (i + 1 < raw.length - 1 && raw.charCodeAt(i + 1) >= 0x30 && raw.charCodeAt(i + 1) <= 0x37) {
            i++;
            oct += raw[i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(esc & 0xff);
      }
    } else {
      bytes.push(ch & 0xff);
    }
  }
  return bytes;
}

export function decodePdfShowToken(tok: ParsedToken, decoder?: PdfFontDecoder): string {
  if (tok.kind === 'array' && tok.items) {
    return tok.items.map((sub) => decodePdfShowToken(sub, decoder)).join('');
  }
  if (tok.kind === 'str' && tok.value) {
    const bytes = decodeLiteralBytes(tok.value);
    if (decoder && decoder.toUnicodeMap.size > 0 && decoder.keyHexLengths.includes(2)) {
      return bytes
        .map((b) => decoder.toUnicodeMap.get(b.toString(16).toUpperCase().padStart(2, '0')) ?? decoder.singleByteMap.get(b) ?? '')
        .join('');
    }
    return bytes
      .map((b) => decoder?.singleByteMap.get(b) ?? (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ''))
      .join('');
  }
  if (tok.kind === 'hex' && tok.value) {
    const hex = tok.value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    if (!hex) return '';
    if (decoder && decoder.toUnicodeMap.size > 0) {
      const step = decoder.keyHexLengths[0] || (hex.length % 4 === 0 ? 4 : 2);
      let out = '';
      for (let i = 0; i + step <= hex.length; i += step) {
        const key = hex.slice(i, i + step);
        const mapped = decoder.toUnicodeMap.get(key);
        if (mapped) out += mapped;
      }
      if (out) return out;
    }
    // Single-byte hex fallback
    let out = '';
    for (let i = 0; i + 1 < hex.length; i += 2) {
      const b = parseInt(hex.slice(i, i + 2), 16);
      out += decoder?.singleByteMap.get(b) ?? (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '');
    }
    return out;
  }
  return '';
}

function isEmptyShowToken(tok: ParsedToken): boolean {
  if (tok.kind === 'str') return tok.value === '()' || (tok.glyphEstimate ?? 0) === 0;
  if (tok.kind === 'hex') return tok.value === '<>' || (tok.glyphEstimate ?? 0) === 0;
  if (tok.kind === 'array') {
    if (!tok.items || tok.items.length === 0) return true;
    return tok.items.every((it) => it.kind === 'number' || isEmptyShowToken(it));
  }
  return false;
}

export function buildPdfNormalizedTargets(
  blocks: (PdfSuppressBlockTarget | PdfShiftBlockTarget)[],
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  totalRot: number
): PdfNormalizedBoxTarget[] {
  const targets: PdfNormalizedBoxTarget[] = [];
  for (const b of blocks) {
    const rel0 = visualNormToPdfPoint(b.origX, b.baselineY, cropW, cropH, totalRot);
    const rel1 = visualNormToPdfPoint(b.origX + b.origW, b.baselineY, cropW, cropH, totalRot);
    const p0 = { x: cropX + rel0.x, y: cropY + rel0.y };
    const p1 = { x: cropX + rel1.x, y: cropY + rel1.y };
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const lineLen = Math.max(2, Math.hypot(dx, dy));
    targets.push({
      blockId: b.blockId,
      p0,
      unitDir: { x: dx / lineLen, y: dy / lineLen },
      lineLen,
      fontSizePt: b.fontSizePt,
      normText: b.originalText ? normalizeComparablePdfText(b.originalText) : undefined,
      deltaXPt: 'deltaXPt' in b ? (b as PdfShiftBlockTarget).deltaXPt : undefined,
    });
  }
  return targets;
}

function scoreTextOverlap(opNorm: string, targetNorm: string): number {
  if (!opNorm || !targetNorm) return 1;
  if (opNorm === targetNorm) return 1000;
  if (targetNorm.includes(opNorm)) return 700 + opNorm.length;
  if (opNorm.includes(targetNorm)) return 600 + targetNorm.length;
  const minPrefix = Math.min(opNorm.length, targetNorm.length, 6);
  if (minPrefix >= 3 && opNorm.slice(0, minPrefix) === targetNorm.slice(0, minPrefix)) {
    return 400 + minPrefix;
  }
  // Single short token/ligature fallback only when target starts near the operator
  return 0;
}

function matchOperatorToTargets(
  eff: Affine6,
  targets: PdfNormalizedBoxTarget[],
  opNormText: string
): PdfNormalizedBoxTarget | null {
  const ex = eff[4];
  const ey = eff[5];
  const ax = eff[0];
  const ay = eff[1];
  const aLen = Math.hypot(ax, ay);
  const tx = aLen > 1e-6 ? ax / aLen : 1;
  const ty = aLen > 1e-6 ? ay / aLen : 0;

  let bestTarget: PdfNormalizedBoxTarget | null = null;
  let bestScore = -1;

  for (const t of targets) {
    // Reject non-parallel text such as diagonal 45-degree watermarks
    const dotAngle = tx * t.unitDir.x + ty * t.unitDir.y;
    if (dotAngle < 0.85) continue;

    const vx = ex - t.p0.x;
    const vy = ey - t.p0.y;
    const along = vx * t.unitDir.x + vy * t.unitDir.y;
    const perp = Math.abs(-vx * t.unitDir.y + vy * t.unitDir.x);

    const padLeft = Math.max(4, t.fontSizePt * 0.4);
    const trimRight = Math.min(1.5, t.lineLen * 0.2);
    const perpTol = Math.max(4, t.fontSizePt * 0.45);

    if (along >= -padLeft && along <= t.lineLen - trimRight && perp <= perpTol) {
      if (t.normText && opNormText) {
        const textScore = scoreTextOverlap(opNormText, t.normText);
        if (textScore <= 0) {
          // Adjacent unrelated span (e.g. "AWS (VPC..." when target is "Cloud Provider:") — DO NOT MATCH
          continue;
        }
        const totalScore = textScore - Math.abs(along) * 0.25;
        if (totalScore > bestScore) {
          bestScore = totalScore;
          bestTarget = t;
        }
      } else {
        const totalScore = 100 - Math.abs(along) * 0.5;
        if (totalScore > bestScore) {
          bestScore = totalScore;
          bestTarget = t;
        }
      }
    }
  }
  return bestTarget;
}

/**
 * Checks whether any subsequent text-show operator in the current text block
 * relies on `Tm` advanced by the current `Tj`/`TJ`/`'`/`"` before `Tm`/`Td`/`TD`/`T*`/`ET` resets `Tm`.
 */
function hasSiblingTextShowDependingOnTm(tokens: ParsedToken[], currentIndex: number): boolean {
  for (let k = currentIndex + 1; k < tokens.length; k++) {
    const tk = tokens[k];
    if (tk.kind !== 'word') continue;
    const w = tk.value || '';
    if (w === 'Tm' || w === 'Td' || w === 'TD' || w === 'T*' || w === 'ET' || w === 'BT' || w === "'" || w === '"') {
      return false;
    }
    if (w === 'Tj' || w === 'TJ') {
      return true;
    }
  }
  return false;
}

export function applyTextSuppressionPatches(bytes: Uint8Array, patches: TextShowPatch[]): Uint8Array {
  if (patches.length === 0) return bytes;
  const src = bytesToLatin1(bytes);
  const sorted = [...patches].sort((a, b) => a.start - b.start);
  const parts: string[] = [];
  let cursor = 0;
  for (const p of sorted) {
    if (p.start < cursor) continue;
    parts.push(src.slice(cursor, p.start));
    parts.push(p.replacement);
    cursor = p.end;
  }
  parts.push(src.slice(cursor));
  return latin1ToBytes(parts.join(''));
}

export function scanAndSuppressContentStream(
  rawBytes: Uint8Array,
  targets: PdfNormalizedBoxTarget[],
  state: StreamScanState,
  suppressedIds: Set<string>,
  formInvocations: { formName: string; ctm: Affine6 }[],
  fontDecoders?: Map<string, PdfFontDecoder>,
  shiftTargets: PdfNormalizedBoxTarget[] = [],
  shiftedIds?: Set<string>
): { modified: boolean; bytes: Uint8Array } {
  const src = bytesToLatin1(rawBytes);
  const tokens = tokenizeContentStream(src);
  const operands: ParsedToken[] = [];
  const patches: TextShowPatch[] = [];
  let activeShiftedBlockId: string | null = null;
  let activeLineShiftPt = 0;
  let lastPureShiftOp: { start: number; end: number; num: number } | null = null;

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    if (tok.kind === 'inline-image') {
      operands.length = 0;
      continue;
    }
    if (tok.kind !== 'word') {
      operands.push(tok);
      continue;
    }

    const op = tok.value || '';
    const numAt = (idxFromEnd: number): number => {
      const t = operands[operands.length - idxFromEnd];
      return t && typeof t.numValue === 'number' ? t.numValue : 0;
    };

    if (op === 'q') {
      state.stack.push({
        ctm: [...state.ctm] as Affine6,
        tr: state.tr,
        tl: state.tl,
        tfSize: state.tfSize,
        tfName: state.tfName,
        th: state.th,
      });
    } else if (op === 'Q') {
      const popped = state.stack.pop();
      if (popped) {
        state.ctm = popped.ctm;
        state.tr = popped.tr;
        state.tl = popped.tl;
        state.tfSize = popped.tfSize;
        if (popped.tfName !== undefined) state.tfName = popped.tfName;
        if (popped.th !== undefined) state.th = popped.th;
      }
    } else if (op === 'cm' && operands.length >= 6) {
      const m: Affine6 = [numAt(6), numAt(5), numAt(4), numAt(3), numAt(2), numAt(1)];
      state.ctm = multiplyAffine2d(state.ctm, m);
    } else if (op === 'BT') {
      state.inTextObject = true;
      state.tm = [1, 0, 0, 1, 0, 0];
      state.tlm = [1, 0, 0, 1, 0, 0];
      activeShiftedBlockId = null;
      activeLineShiftPt = 0;
      lastPureShiftOp = null;
    } else if (op === 'ET') {
      state.inTextObject = false;
      activeShiftedBlockId = null;
      activeLineShiftPt = 0;
      lastPureShiftOp = null;
    } else if (op === 'Tm' && operands.length >= 6) {
      const m: Affine6 = [numAt(6), numAt(5), numAt(4), numAt(3), numAt(2), numAt(1)];
      state.tm = [...m];
      state.tlm = [...m];
      activeShiftedBlockId = null;
      activeLineShiftPt = 0;
      lastPureShiftOp = null;
    } else if ((op === 'Td' || op === 'TD') && operands.length >= 2) {
      const tx = numAt(2);
      const ty = numAt(1);
      if (op === 'TD') state.tl = -ty;
      state.tlm = multiplyAffine2d(state.tlm, [1, 0, 0, 1, tx, ty]);
      state.tm = [...state.tlm];
      activeShiftedBlockId = null;
      activeLineShiftPt = 0;
      lastPureShiftOp = null;
    } else if (op === 'T*') {
      state.tlm = multiplyAffine2d(state.tlm, [1, 0, 0, 1, 0, -state.tl]);
      state.tm = [...state.tlm];
      activeShiftedBlockId = null;
      activeLineShiftPt = 0;
      lastPureShiftOp = null;
    } else if (op === 'TL' && operands.length >= 1) {
      state.tl = numAt(1);
    } else if (op === 'Tz' && operands.length >= 1) {
      state.th = numAt(1) || 100;
    } else if (op === 'Tf' && operands.length >= 2) {
      const nameTok = operands[operands.length - 2];
      if (nameTok.kind === 'name' && nameTok.value) {
        state.tfName = nameTok.value;
      }
      state.tfSize = Math.abs(numAt(1)) || state.tfSize;
    } else if (op === 'Tr' && operands.length >= 1) {
      state.tr = Math.round(numAt(1));
    } else if (op === 'Do' && operands.length >= 1) {
      const nameTok = operands[operands.length - 1];
      if (nameTok.kind === 'name' && nameTok.value) {
        formInvocations.push({ formName: nameTok.value, ctm: [...state.ctm] as Affine6 });
      }
    } else if ((op === 'Tj' || op === 'TJ' || op === "'" || op === '"') && operands.length >= 1) {
      if (op === "'" || op === '"') {
        state.tlm = multiplyAffine2d(state.tlm, [1, 0, 0, 1, 0, -state.tl]);
        state.tm = [...state.tlm];
        activeShiftedBlockId = null;
        activeLineShiftPt = 0;
        lastPureShiftOp = null;
      }

      const strTok = operands[operands.length - 1];
      const firstOp =
        op === '"' && operands.length >= 3
          ? operands[operands.length - 3]
          : strTok;

      const decoder = state.tfName && fontDecoders ? fontDecoders.get(state.tfName) : undefined;
      const decodedOpText = !isEmptyShowToken(strTok) ? decodePdfShowToken(strTok, decoder) : '';
      const opNormText = normalizeComparablePdfText(decodedOpText);

      const eff = multiplyAffine2d(state.ctm, state.tm);
      const matched = state.tr !== 3 && !isEmptyShowToken(strTok)
        ? matchOperatorToTargets(eff, targets, opNormText)
        : null;
      if (matched) {
        suppressedIds.add(matched.blockId);
        lastPureShiftOp = null;
        const siblingNeedsAdvance = hasSiblingTextShowDependingOnTm(tokens, idx);
        if (siblingNeedsAdvance) {
          const originalOp = src.slice(firstOp.start, tok.end);
          patches.push({
            start: firstOp.start,
            end: tok.end,
            replacement: ` 3 Tr ${originalOp} ${state.tr} Tr `,
          });
        } else if (op === 'Tj') {
          patches.push({ start: firstOp.start, end: tok.end, replacement: '() Tj' });
        } else if (op === 'TJ') {
          patches.push({ start: firstOp.start, end: tok.end, replacement: '[] TJ' });
        } else if (op === "'") {
          patches.push({ start: firstOp.start, end: tok.end, replacement: "() '" });
        } else {
          // '"' retains aw Tw ac Tc T* effect without drawing characters
          const awStr = operands[operands.length - 3].value || '0';
          const acStr = operands[operands.length - 2].value || '0';
          patches.push({ start: firstOp.start, end: tok.end, replacement: `${awStr} ${acStr} () "` });
        }
      } else if (
        op === 'TJ' &&
        strTok.kind === 'array' &&
        strTok.items &&
        strTok.items.length > 0 &&
        strTok.items.every((it) => it.kind === 'number' && typeof it.numValue === 'number')
      ) {
        const sumNum = strTok.items.reduce((acc, it) => acc + (it.numValue || 0), 0);
        lastPureShiftOp = { start: firstOp.start, end: tok.end, num: sumNum };
      } else if (
        shiftTargets.length > 0 &&
        state.tr !== 3 &&
        !isEmptyShowToken(strTok) &&
        (op === 'Tj' || op === 'TJ')
      ) {
        const shiftMatch = matchOperatorToTargets(eff, shiftTargets, opNormText);
        if (shiftMatch && shiftMatch.deltaXPt && activeShiftedBlockId !== shiftMatch.blockId) {
          const neededDeltaPt = shiftMatch.deltaXPt - activeLineShiftPt;
          if (Math.abs(neededDeltaPt) > 0.25) {
            activeShiftedBlockId = shiftMatch.blockId;
            shiftedIds?.add(shiftMatch.blockId);
            const tmScale = Math.hypot(eff[0], eff[1]) || 1;
            const th = state.th ?? 100;
            const tjAdjust = -((neededDeltaPt * 1000) / ((state.tfSize || 12) * (th / 100) * tmScale));
            const originalOp = src.slice(firstOp.start, tok.end);
            const isContiguousShift =
              lastPureShiftOp !== null &&
              lastPureShiftOp.end <= firstOp.start &&
              src.slice(lastPureShiftOp.end, firstOp.start).trim() === '';
            if (isContiguousShift && lastPureShiftOp) {
              const combined = lastPureShiftOp.num + tjAdjust;
              patches.push({
                start: lastPureShiftOp.start,
                end: tok.end,
                replacement: Math.abs(combined) < 5 ? originalOp : `[ ${combined.toFixed(1)} ] TJ ${originalOp}`,
              });
            } else {
              patches.push({
                start: firstOp.start,
                end: tok.end,
                replacement: `[ ${tjAdjust.toFixed(1)} ] TJ ${originalOp}`,
              });
            }
            activeLineShiftPt += neededDeltaPt;
          }
        }
        lastPureShiftOp = null;
      } else if (!isEmptyShowToken(strTok)) {
        lastPureShiftOp = null;
      }

      let adv = 0;
      const hScale = (state.th ?? 100) / 100;
      if (strTok.kind === 'array' && strTok.items) {
        for (const sub of strTok.items) {
          if (sub.kind === 'number' && typeof sub.numValue === 'number') {
            adv += -(sub.numValue / 1000) * state.tfSize * hScale;
          } else if (sub.glyphEstimate) {
            adv += sub.glyphEstimate * state.tfSize * 0.48 * hScale;
          }
        }
      } else if (strTok.glyphEstimate) {
        adv = strTok.glyphEstimate * state.tfSize * 0.48 * hScale;
      }
      if (Math.abs(adv) > 1e-6) {
        state.tm = multiplyAffine2d(state.tm, [1, 0, 0, 1, adv, 0]);
      }
    }

    operands.length = 0;
  }

  if (patches.length === 0) {
    return { modified: false, bytes: rawBytes };
  }
  return {
    modified: true,
    bytes: applyTextSuppressionPatches(rawBytes, patches),
  };
}

function readStreamBytes(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) {
    return decodePDFRawStream(stream).decode();
  }
  const maybeUnencoded = (stream as unknown as { getUnencodedContents?: () => Uint8Array }).getUnencodedContents;
  if (typeof maybeUnencoded === 'function') {
    return maybeUnencoded.call(stream);
  }
  return stream.getContents();
}

function createInitialState(ctm: Affine6 = [1, 0, 0, 1, 0, 0]): StreamScanState {
  return {
    ctm,
    tm: [1, 0, 0, 1, 0, 0],
    tlm: [1, 0, 0, 1, 0, 0],
    tl: 0,
    tr: 0,
    tfSize: 12,
    tfName: '',
    th: 100,
    inTextObject: false,
    stack: [],
  };
}

function collectActiveFontsInStream(rawBytes: Uint8Array, activeFonts: Set<string>): void {
  const src = bytesToLatin1(rawBytes);
  const tokens = tokenizeContentStream(src);
  const operands: ParsedToken[] = [];
  let curFont = '';
  const stack: string[] = [];

  for (const tok of tokens) {
    if (tok.kind === 'inline-image') {
      operands.length = 0;
      continue;
    }
    if (tok.kind !== 'word') {
      operands.push(tok);
      continue;
    }
    const op = tok.value || '';
    if (op === 'q') {
      stack.push(curFont);
    } else if (op === 'Q') {
      const p = stack.pop();
      if (p !== undefined) curFont = p;
    } else if (op === 'Tf' && operands.length >= 2) {
      const nameTok = operands[operands.length - 2];
      if (nameTok.kind === 'name' && nameTok.value) curFont = nameTok.value;
    } else if ((op === 'Tj' || op === 'TJ' || op === "'" || op === '"') && operands.length >= 1) {
      const strTok = operands[operands.length - 1];
      if (curFont && !isEmptyShowToken(strTok)) {
        activeFonts.add(curFont);
      }
    }
    operands.length = 0;
  }
}

export function stripRemovedFontOpsFromStream(
  rawBytes: Uint8Array,
  removedFontKeys: Set<string>
): { modified: boolean; bytes: Uint8Array } {
  if (removedFontKeys.size === 0) return { modified: false, bytes: rawBytes };
  const src = bytesToLatin1(rawBytes);
  const tokens = tokenizeContentStream(src);
  const operands: ParsedToken[] = [];
  const patches: TextShowPatch[] = [];
  let curFont = '';
  const stack: string[] = [];

  for (const tok of tokens) {
    if (tok.kind === 'inline-image') {
      operands.length = 0;
      continue;
    }
    if (tok.kind !== 'word') {
      operands.push(tok);
      continue;
    }
    const op = tok.value || '';
    if (op === 'q') {
      stack.push(curFont);
    } else if (op === 'Q') {
      const p = stack.pop();
      if (p !== undefined) curFont = p;
    } else if (op === 'Tf' && operands.length >= 2) {
      const nameTok = operands[operands.length - 2];
      if (nameTok.kind === 'name' && nameTok.value) {
        curFont = nameTok.value;
        if (removedFontKeys.has(curFont)) {
          patches.push({ start: nameTok.start, end: tok.end, replacement: '' });
        }
      }
    } else if ((op === 'Tj' || op === 'TJ' || op === "'" || op === '"') && operands.length >= 1) {
      const strTok = operands[operands.length - 1];
      if (curFont && removedFontKeys.has(curFont) && isEmptyShowToken(strTok)) {
        if (op === "'") {
          patches.push({ start: strTok.start, end: tok.end, replacement: 'T*' });
        } else if (op === '"' && operands.length >= 3) {
          const awStr = operands[operands.length - 3].value || '0';
          const acStr = operands[operands.length - 2].value || '0';
          patches.push({
            start: operands[operands.length - 3].start,
            end: tok.end,
            replacement: `${awStr} Tw ${acStr} Tc T*`,
          });
        } else {
          patches.push({ start: strTok.start, end: tok.end, replacement: '' });
        }
      }
    }
    operands.length = 0;
  }

  if (patches.length === 0) return { modified: false, bytes: rawBytes };
  return { modified: true, bytes: applyTextSuppressionPatches(rawBytes, patches) };
}

export function pruneUnusedPageFonts(doc: PDFDocument, page: PDFPage): number {
  const resDict = page.node.Resources();
  const fontsDict = resDict?.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fontsDict) return 0;

  const activeFonts = new Set<string>();
  const scanObj = (obj: PDFObject | undefined) => {
    const resolved = obj instanceof PDFRef ? doc.context.lookup(obj) : obj;
    if (resolved instanceof PDFStream) {
      try {
        collectActiveFontsInStream(readStreamBytes(resolved), activeFonts);
      } catch {
        // ignore unparseable stream
      }
    }
  };

  const contents = page.node.Contents();
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) scanObj(contents.get(i));
  } else if (contents) {
    scanObj(contents);
  }

  const xObjDict = resDict?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (xObjDict) {
    for (const [, v] of xObjDict.entries()) {
      const formObj = doc.context.lookup(v);
      if (formObj instanceof PDFStream && formObj.dict.get(PDFName.of('Subtype'))?.toString() === '/Form') {
        scanObj(formObj);
      }
    }
  }

  // Collect all PDFRefs used by OTHER pages' /Font dicts so we never delete shared fonts
  const refsUsedElsewhere = new Set<string>();
  for (const p of doc.getPages()) {
    if (p === page) continue;
    const otherFonts = p.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
    if (!otherFonts) continue;
    for (const [, v] of otherFonts.entries()) {
      if (v instanceof PDFRef) refsUsedElsewhere.add(v.toString());
    }
  }

  const keysToRemove: { key: PDFName; cleanKey: string; ref: PDFObject }[] = [];
  for (const [k, v] of fontsDict.entries()) {
    const cleanKey = k.asString().replace(/^\//, '');
    if (activeFonts.has(cleanKey)) continue;
    const fd = doc.context.lookup(v);
    if (!(fd instanceof PDFDict)) continue;
    const baseFont = fd.get(PDFName.of('BaseFont'))?.toString() || '';
    const isDynamicToolFont =
      /-(?:\d{4,12})$|Liberation|TeXGyre/.test(cleanKey) ||
      /-\d{4,}$/.test(baseFont);
    if (isDynamicToolFont) {
      keysToRemove.push({ key: k, cleanKey, ref: v });
    }
  }

  if (keysToRemove.length === 0) return 0;

  // Strip dead Tf and empty text-show operators referencing pruned keys so pdf.js never logs missing font warnings
  const removedKeySet = new Set(keysToRemove.map((r) => r.cleanKey));
  const cleanStreamRefOrObj = (refOrStream: PDFStream | PDFRef): PDFRef | null => {
    const resolved = refOrStream instanceof PDFRef ? doc.context.lookup(refOrStream) : refOrStream;
    if (!(resolved instanceof PDFStream)) return null;
    try {
      const stripped = stripRemovedFontOpsFromStream(readStreamBytes(resolved), removedKeySet);
      if (!stripped.modified) return null;
      return doc.context.register(doc.context.flateStream(stripped.bytes));
    } catch {
      return null;
    }
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const item = contents.get(i);
      if (item instanceof PDFRef || item instanceof PDFStream) {
        const updatedRef = cleanStreamRefOrObj(item);
        if (updatedRef) contents.set(i, updatedRef);
      }
    }
  } else if (contents instanceof PDFStream) {
    const rawRef = page.node.get(PDFName.of('Contents'));
    const updatedRef = cleanStreamRefOrObj(rawRef instanceof PDFRef ? rawRef : contents);
    if (updatedRef) page.node.set(PDFName.of('Contents'), updatedRef);
  }

  if (xObjDict) {
    for (const [fk, fv] of xObjDict.entries()) {
      const formObj = doc.context.lookup(fv);
      if (formObj instanceof PDFStream && formObj.dict.get(PDFName.of('Subtype'))?.toString() === '/Form') {
        try {
          const stripped = stripRemovedFontOpsFromStream(readStreamBytes(formObj), removedKeySet);
          if (stripped.modified) {
            const newDictEntries: Record<string, PDFObject> = {};
            for (const [dk, dv] of formObj.dict.entries()) {
              const name = dk.asString();
              if (name !== '/Length' && name !== '/Filter' && name !== '/DecodeParms') {
                newDictEntries[name.replace(/^\//, '')] = dv;
              }
            }
            const clonedForm = doc.context.flateStream(stripped.bytes, newDictEntries);
            xObjDict.set(fk, doc.context.register(clonedForm));
          }
        } catch {
          // ignore unparseable form stream
        }
      }
    }
  }

  for (const { key, ref } of keysToRemove) {
    fontsDict.delete(key);
    if (ref instanceof PDFRef && !refsUsedElsewhere.has(ref.toString())) {
      const fd = doc.context.lookup(ref);
      if (fd instanceof PDFDict) {
        const desc = fd.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
        if (desc) {
          for (let i = 0; i < desc.size(); i++) {
            const cidRef = desc.get(i);
            const cid = doc.context.lookup(cidRef);
            if (cid instanceof PDFDict) {
              const fdRef = cid.get(PDFName.of('FontDescriptor'));
              const fDesc = fdRef ? doc.context.lookup(fdRef) : undefined;
              if (fDesc instanceof PDFDict) {
                for (const ffKey of ['FontFile', 'FontFile2', 'FontFile3']) {
                  const ffRef = fDesc.get(PDFName.of(ffKey));
                  if (ffRef instanceof PDFRef) doc.context.delete(ffRef);
                }
              }
              if (fdRef instanceof PDFRef) doc.context.delete(fdRef);
            }
            if (cidRef instanceof PDFRef) doc.context.delete(cidRef);
          }
        }
        const toU = fd.get(PDFName.of('ToUnicode'));
        if (toU instanceof PDFRef) doc.context.delete(toU);
        const fDescRef = fd.get(PDFName.of('FontDescriptor'));
        if (fDescRef instanceof PDFRef) doc.context.delete(fDescRef);
      }
      doc.context.delete(ref);
    }
  }

  return keysToRemove.length;
}

export function suppressOriginalPdfTextInPage(
  doc: PDFDocument,
  page: PDFPage,
  blocks: PdfSuppressBlockTarget[],
  totalRot: number,
  shiftBlocks: PdfShiftBlockTarget[] = []
): Set<string> {
  const suppressedIds = new Set<string>();
  if (blocks.length === 0 && shiftBlocks.length === 0) return suppressedIds;

  const crop = page.getCropBox();
  const width = crop.width || page.getSize().width;
  const height = crop.height || page.getSize().height;
  const ox = crop.x || 0;
  const oy = crop.y || 0;

  const targets = buildPdfNormalizedTargets(blocks, ox, oy, width, height, totalRot);
  const shiftTargets = buildPdfNormalizedTargets(shiftBlocks, ox, oy, width, height, totalRot);
  const contents = page.node.Contents();
  if (!contents) return suppressedIds;

  const fontDecoders = buildPageFontDecoders(doc, page.node.Resources());
  const formInvocations: { formName: string; ctm: Affine6 }[] = [];
  const state = createInitialState();
  const shiftedIds = new Set<string>();

  const processStreamRefOrObj = (refOrStream: PDFStream | PDFRef): PDFRef | null => {
    const resolved = refOrStream instanceof PDFRef ? doc.context.lookup(refOrStream) : refOrStream;
    if (!(resolved instanceof PDFStream)) return null;
    try {
      const raw = readStreamBytes(resolved);
      const res = scanAndSuppressContentStream(
        raw,
        targets,
        state,
        suppressedIds,
        formInvocations,
        fontDecoders,
        shiftTargets,
        shiftedIds
      );
      if (!res.modified) return null;
      const newStream = doc.context.flateStream(res.bytes);
      return doc.context.register(newStream);
    } catch {
      return null;
    }
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const item = contents.get(i);
      if (item instanceof PDFRef || item instanceof PDFStream) {
        const updatedRef = processStreamRefOrObj(item);
        if (updatedRef) contents.set(i, updatedRef);
      }
    }
  } else if (contents instanceof PDFStream) {
    const rawRef = page.node.get(PDFName.of('Contents'));
    const updatedRef = processStreamRefOrObj(rawRef instanceof PDFRef ? rawRef : contents);
    if (updatedRef) page.node.set(PDFName.of('Contents'), updatedRef);
  }

  if ((suppressedIds.size < targets.length || shiftedIds.size < shiftTargets.length) && formInvocations.length > 0) {
    const remaining = targets.filter((t) => !suppressedIds.has(t.blockId));
    const remainingShifts = shiftTargets.filter((t) => !shiftedIds.has(t.blockId));
    const resDict = page.node.Resources();
    const xObjDict = resDict?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (resDict && xObjDict) {
      const visitedForms = new Set<string>();
      for (const inv of formInvocations) {
        if (suppressedIds.size >= targets.length && shiftedIds.size >= shiftTargets.length) break;
        if (visitedForms.has(inv.formName)) continue;
        const formKey = PDFName.of(inv.formName);
        const formObj = xObjDict.lookup(formKey);
        if (!(formObj instanceof PDFStream)) continue;
        const subtype = formObj.dict.get(PDFName.of('Subtype'));
        if (subtype?.toString() !== '/Form') continue;

        let formMatrix: Affine6 = [1, 0, 0, 1, 0, 0];
        const mArr = formObj.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
        if (mArr && mArr.size() === 6) {
          formMatrix = [
            (mArr.get(0) as PDFNumber)?.asNumber?.() ?? 1,
            (mArr.get(1) as PDFNumber)?.asNumber?.() ?? 0,
            (mArr.get(2) as PDFNumber)?.asNumber?.() ?? 0,
            (mArr.get(3) as PDFNumber)?.asNumber?.() ?? 1,
            (mArr.get(4) as PDFNumber)?.asNumber?.() ?? 0,
            (mArr.get(5) as PDFNumber)?.asNumber?.() ?? 0,
          ];
        }

        try {
          const raw = readStreamBytes(formObj);
          const nestedForms: { formName: string; ctm: Affine6 }[] = [];
          const formRes = formObj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resDict;
          const formDecoders = buildPageFontDecoders(doc, formRes);
          const formState = createInitialState(multiplyAffine2d(inv.ctm, formMatrix));
          const res = scanAndSuppressContentStream(
            raw,
            remaining,
            formState,
            suppressedIds,
            nestedForms,
            formDecoders,
            remainingShifts,
            shiftedIds
          );
          if (res.modified) {
            const newDictEntries: Record<string, PDFObject> = {};
            for (const [k, v] of formObj.dict.entries()) {
              const name = k.asString();
              if (name !== '/Length' && name !== '/Filter' && name !== '/DecodeParms') {
                newDictEntries[name.replace(/^\//, '')] = v;
              }
            }
            const clonedForm = doc.context.flateStream(res.bytes, newDictEntries);
            const clonedRef = doc.context.register(clonedForm);
            xObjDict.set(formKey, clonedRef);
            visitedForms.add(inv.formName);
          }
        } catch {
          // Leave untouched if unparseable
        }
      }
    }
  }

  return suppressedIds;
}
