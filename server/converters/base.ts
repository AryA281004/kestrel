import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);

export interface InputFileDescriptor {
  id: string;
  originalName: string;
  diskPath: string;
  format: string;
  size: number;
}

export interface ConversionContext {
  jobId: string;
  inputs: InputFileDescriptor[];
  inputFormat: string;
  outputFormat: string;
  operation: string;
  options: Record<string, string | number | boolean | undefined>;
  outputDir: string;
  tempDir: string;
  onProgress: (percent: number, stage: string) => void;
  signal: AbortSignal;
}

export interface ConversionOutput {
  outputPath: string;
  outputFormat: string;
  outputFileName: string;
  mimeType: string;
  warnings: string[];
  metadata?: Record<string, string | number | boolean>;
}

export interface ConverterAdapter {
  name: string;
  engine: string;
  inputFormats: string[];
  outputFormats: string[];
  operations?: string[];
  supports(inputFormat: string, outputFormat: string, operation: string): boolean;
  validate(ctx: ConversionContext): Promise<string | null>;
  convert(ctx: ConversionContext): Promise<ConversionOutput>;
}

export async function safeExecFile(
  binary: string,
  args: string[],
  options: { timeoutMs?: number; cwd?: string; signal?: AbortSignal } = {}
): Promise<{ stdout: string; stderr: string }> {
  const { timeoutMs = 60_000, cwd, signal } = options;
  // NEVER pass shell: true — strict argument array execution only.
  const { stdout, stderr } = await execFileAsync(binary, args, {
    shell: false,
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    cwd,
    signal,
  });
  return { stdout: String(stdout || ''), stderr: String(stderr || '') };
}

export function replaceExt(originalName: string, newExt: string, suffix = ''): string {
  const base = path.basename(originalName, path.extname(originalName));
  const cleanBase = base.replace(/\.tar$/i, '').replace(/[^\w.\- ()]/g, '_') || 'document';
  const ext = newExt.replace(/^\./, '');
  return `${cleanBase}${suffix}.${ext}`;
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function sanitizeWinAnsi(text: string): string {
  // Standard pdf-lib Helvetica uses WinAnsi encoding; replace unsupported glyphs safely
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
}

export async function renderTextToPdf(
  text: string,
  outPath: string,
  meta: { title?: string; subtitle?: string } = {}
): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  if (meta.title) pdfDoc.setTitle(meta.title);
  pdfDoc.setCreator('Kestrel Document Engine');

  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 56;
  const marginTop = 64;
  const marginBottom = 56;
  const maxWidth = pageWidth - marginX * 2;
  const fontSize = 11;
  const lineHeight = 16;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginTop;

  if (meta.title) {
    const cleanTitle = sanitizeWinAnsi(meta.title).slice(0, 120);
    page.drawText(cleanTitle, {
      x: marginX,
      y: cursorY,
      size: 18,
      font: boldFont,
      color: rgb(0.08, 0.1, 0.14),
    });
    cursorY -= 24;
    if (meta.subtitle) {
      page.drawText(sanitizeWinAnsi(meta.subtitle).slice(0, 140), {
        x: marginX,
        y: cursorY,
        size: 10,
        font: regularFont,
        color: rgb(0.4, 0.44, 0.5),
      });
      cursorY -= 20;
    }
    page.drawLine({
      start: { x: marginX, y: cursorY + 6 },
      end: { x: pageWidth - marginX, y: cursorY + 6 },
      thickness: 0.75,
      color: rgb(0.84, 0.86, 0.9),
    });
    cursorY -= 14;
  }

  const rawLines = sanitizeWinAnsi(text).replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of rawLines) {
    const isHeading = /^#{1,3}\s+/.test(rawLine);
    const cleaned = isHeading ? rawLine.replace(/^#{1,3}\s+/, '') : rawLine;
    const activeFont = isHeading ? boldFont : regularFont;
    const activeSize = isHeading ? 14 : fontSize;
    const activeLH = isHeading ? 21 : lineHeight;

    if (!cleaned.trim()) {
      cursorY -= lineHeight * 0.75;
      if (cursorY < marginBottom) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - marginTop;
      }
      continue;
    }

    const words = cleaned.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (activeFont.widthOfTextAtSize(candidate, activeSize) <= maxWidth) {
        line = candidate;
      } else {
        if (cursorY < marginBottom) {
          page = pdfDoc.addPage([pageWidth, pageHeight]);
          cursorY = pageHeight - marginTop;
        }
        if (line) {
          page.drawText(line, {
            x: marginX,
            y: cursorY,
            size: activeSize,
            font: activeFont,
            color: rgb(0.12, 0.14, 0.18),
          });
          cursorY -= activeLH;
        }
        line = word;
      }
    }
    if (line) {
      if (cursorY < marginBottom) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - marginTop;
      }
      page.drawText(line, {
        x: marginX,
        y: cursorY,
        size: activeSize,
        font: activeFont,
        color: rgb(0.12, 0.14, 0.18),
      });
      cursorY -= activeLH;
    }
  }

  const bytes = await pdfDoc.save();
  await fsp.writeFile(outPath, bytes);
}

export async function buildEpubFromHtml(title: string, bodyHtml: string, outPath: string): Promise<void> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  const safeTitle = escapeXml(title || 'Untitled Document');
  const uid = `urn:uuid:kestrel-${Date.now()}`;
  const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>${safeTitle}</title><meta charset="utf-8"/></head>
<body>
<h1>${safeTitle}</h1>
${bodyHtml}
</body>
</html>`;

  zip.file('OEBPS/chapter1.xhtml', xhtml);
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body><nav epub:type="toc"><h1>Contents</h1><ol><li><a href="chapter1.xhtml">${safeTitle}</a></li></ol></nav></body>
</html>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${uid}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`
  );

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await fsp.writeFile(outPath, buffer);
}

export async function verifyNonEmptyFile(filePath: string): Promise<number> {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error('Conversion produced an empty output file.');
  }
  return stat.size;
}
