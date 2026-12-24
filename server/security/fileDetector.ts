import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import type { FormatCategory } from '../../shared/types.ts';
import { FORMAT_CATALOG } from '../../shared/catalog.ts';

export interface DetectionResult {
  format: string;
  category: FormatCategory | 'unknown';
  mimeType: string;
  size: number;
  sha256: string;
  metadata: Record<string, string | number | boolean | undefined>;
  blocked?: string;
}

const MIME_BY_EXT: Record<string, string> = Object.fromEntries(
  FORMAT_CATALOG.map((f) => [f.ext, f.mimeTypes[0]])
);
MIME_BY_EXT.jpeg = 'image/jpeg';
MIME_BY_EXT.yml = 'application/yaml';
MIME_BY_EXT.tgz = 'application/gzip';

const CATEGORY_BY_EXT: Record<string, FormatCategory> = Object.fromEntries(
  FORMAT_CATALOG.map((f) => [f.ext, f.category])
);

export function getMimeForFormat(ext: string): string {
  const normalized = ext.toLowerCase().replace(/^\./, '');
  if (normalized === 'jpeg') return 'image/jpeg';
  if (normalized === 'yml') return 'application/yaml';
  return MIME_BY_EXT[normalized] || 'application/octet-stream';
}

export function getCategoryForFormat(ext: string): FormatCategory | 'unknown' {
  const normalized = ext.toLowerCase().replace(/^\./, '');
  if (normalized === 'jpeg') return 'image';
  if (normalized === 'yml') return 'data';
  return CATEGORY_BY_EXT[normalized] || 'unknown';
}

export function normalizeExt(filename: string): string {
  const lower = path.basename(filename).toLowerCase();
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'gz';
  const ext = path.extname(lower).replace(/^\./, '');
  if (ext === 'jpeg') return 'jpg';
  if (ext === 'yml') return 'yaml';
  if (ext === 'htm') return 'html';
  if (ext === 'markdown') return 'md';
  if (ext === 'tif') return 'tiff';
  return ext;
}

function isBlockedExecutable(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  // Windows PE / DOS MZ executable
  if (buf[0] === 0x4d && buf[1] === 0x5a) {
    return 'Executable binary (MZ/PE) rejected by security policy.';
  }
  // Linux ELF executable
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    return 'Executable binary (ELF) rejected by security policy.';
  }
  // macOS Mach-O binaries
  const magic32 = buf.readUInt32BE(0);
  if (
    magic32 === 0xfeedface ||
    magic32 === 0xfeedfacf ||
    magic32 === 0xcefaedfe ||
    magic32 === 0xcffaedfe ||
    magic32 === 0xcafebabe
  ) {
    return 'Executable binary (Mach-O/Java class) rejected by security policy.';
  }
  return null;
}

async function detectZipContainerFormat(buf: Buffer, fallbackExt: string): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    if (names.includes('mimetype')) {
      const mimeFile = zip.file('mimetype');
      if (mimeFile) {
        const mimeText = (await mimeFile.async('string')).trim();
        if (mimeText.includes('epub')) return 'epub';
        if (mimeText.includes('opendocument.text')) return 'odt';
        if (mimeText.includes('opendocument.spreadsheet')) return 'ods';
        if (mimeText.includes('opendocument.presentation')) return 'odp';
      }
    }
    if (names.some((n) => n.startsWith('word/document.xml'))) return 'docx';
    if (names.some((n) => n.startsWith('xl/workbook.xml'))) return 'xlsx';
    if (names.some((n) => n.startsWith('ppt/presentation.xml'))) return 'pptx';
    if (names.includes('META-INF/container.xml')) return 'epub';
    if (names.includes('content.xml') && fallbackExt === 'odt') return 'odt';
    if (names.includes('content.xml') && fallbackExt === 'ods') return 'ods';
    return 'zip';
  } catch {
    return fallbackExt === 'zip' ? 'zip' : fallbackExt || 'zip';
  }
}

function detectTextFormat(text: string, ext: string): string {
  const trimmed = text.trim();
  if (!trimmed) return ext || 'txt';

  if (trimmed.startsWith('{\\rtf')) return 'rtf';
  if (/^<svg[\s>]/i.test(trimmed) || (trimmed.startsWith('<?xml') && /<svg[\s>]/i.test(trimmed))) {
    return 'svg';
  }
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return 'html';
  if (trimmed.startsWith('<?xml') || (/^<[a-zA-Z_][\w:.-]*[\s>]/.test(trimmed) && ext === 'xml')) {
    return 'xml';
  }
  if (trimmed.startsWith('solid ') && trimmed.includes('facet normal') && trimmed.includes('endsolid')) {
    return 'stl';
  }
  if (trimmed.startsWith('ply\n') || trimmed.startsWith('ply\r\n')) {
    return 'ply';
  }
  if (ext === 'obj' || (/^v\s+-?\d/m.test(trimmed) && /^f\s+\d/m.test(trimmed))) {
    return 'obj';
  }
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // fall through
    }
  }
  if (['yaml', 'toml', 'csv', 'tsv', 'sql', 'css', 'js', 'ts', 'md', 'html', 'xml', 'txt'].includes(ext)) {
    return ext;
  }
  if (/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH)\s+/i.test(trimmed)) return 'sql';
  return ext || 'txt';
}

export async function detectFileFromDisk(filePath: string, originalName: string): Promise<DetectionResult> {
  const buf = await fs.readFile(filePath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const size = buf.length;
  const ext = normalizeExt(originalName);
  const metadata: Record<string, string | number | boolean | undefined> = {
    originalExtension: ext || 'none',
    signatureVerified: true,
  };

  const blockedReason = isBlockedExecutable(buf);
  if (blockedReason) {
    return {
      format: 'blocked',
      category: 'unknown',
      mimeType: 'application/octet-stream',
      size,
      sha256,
      metadata: { ...metadata, signatureVerified: false },
      blocked: blockedReason,
    };
  }

  let detected = ext;

  // Binary magic signatures
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    detected = 'pdf';
    metadata.pdfHeader = buf.subarray(0, 8).toString('ascii').trim();
  } else if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    detected = 'png';
  } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    detected = 'jpg';
  } else if (buf.length >= 6 && (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    detected = 'gif';
  } else if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    detected = 'webp';
  } else if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
    detected = 'wav';
  } else if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'AVI ') {
    detected = 'avi';
  } else if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'FORM' && buf.length >= 12 && buf.subarray(8, 12).toString('ascii') === 'AIFF') {
    detected = 'aiff';
  } else if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'fLaC') {
    detected = 'flac';
  } else if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') {
    detected = ext === 'opus' ? 'opus' : 'ogg';
  } else if (buf.length >= 3 && buf.subarray(0, 3).toString('ascii') === 'ID3') {
    detected = 'mp3';
  } else if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && ['mp3', 'aac'].includes(ext)) {
    detected = ext;
  } else if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.includes('avif') || brand.includes('avis')) detected = 'avif';
    else if (brand.includes('heic') || brand.includes('heix')) detected = 'heic';
    else if (brand.includes('qt')) detected = 'mov';
    else if (brand.includes('m4a')) detected = 'm4a';
    else if (brand.includes('3gp')) detected = '3gp';
    else detected = ext === 'm4a' || ext === 'mov' || ext === '3gp' ? ext : 'mp4';
  } else if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    detected = ext === 'webm' ? 'webm' : 'mkv';
  } else if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    detected = 'bmp';
  } else if (
    buf.length >= 4 &&
    ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a))
  ) {
    detected = 'tiff';
  } else if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    detected = 'ico';
  } else if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    detected = 'gz';
  } else if (buf.length >= 265 && buf.subarray(257, 262).toString('ascii') === 'ustar') {
    detected = 'tar';
  } else if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
    detected = await detectZipContainerFormat(buf, ext);
  } else if (buf.length >= 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    // OLE2 Compound Document (legacy xls / doc / ppt)
    detected = ext === 'xls' ? 'xls' : ext || 'doc';
  } else {
    // Inspect UTF-8 sample for text/code/data/3d formats
    const sample = buf.subarray(0, Math.min(buf.length, 32768));
    const hasNull = sample.includes(0x00);
    if (!hasNull) {
      const text = sample.toString('utf8');
      detected = detectTextFormat(text, ext);
      metadata.lineCount = buf.toString('utf8').split(/\r?\n/).length;
      metadata.encoding = 'UTF-8';
    }
  }

  return {
    format: detected || 'unknown',
    category: getCategoryForFormat(detected),
    mimeType: getMimeForFormat(detected),
    size,
    sha256,
    metadata,
  };
}
