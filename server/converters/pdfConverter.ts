import fsp from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { Document, Packer, Paragraph, HeadingLevel } from 'docx';
import JSZip from 'jszip';
import sharp from 'sharp';
import {
  buildEpubFromHtml,
  escapeXml,
  replaceExt,
  safeExecFile,
  sanitizeWinAnsi,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

async function extractPdfTextPages(filePath: string): Promise<{ pages: string[]; numPages: number; info: Record<string, string> }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await fsp.readFile(filePath));
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true, disableFontFace: true });
  const doc = await loadingTask.promise;
  const pages: string[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const strings = content.items
      .map((item: unknown) => (typeof item === 'object' && item && 'str' in item ? String((item as { str: string }).str) : ''))
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    pages.push(strings);
  }

  let info: Record<string, string> = {};
  try {
    const meta = await doc.getMetadata();
    if (meta?.info && typeof meta.info === 'object') {
      for (const [k, v] of Object.entries(meta.info as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) info[k] = v;
      }
    }
  } catch {
    // ignore metadata extraction failure
  }

  await loadingTask.destroy();
  return { pages, numPages: pages.length, info };
}

function parsePageSelection(spec: string, totalPages: number): number[] {
  if (!spec || !spec.trim()) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const indices: number[] = [];
  const parts = spec.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-');
      const start = Math.max(1, Math.min(totalPages, parseInt(startStr, 10)));
      const end = Math.max(1, Math.min(totalPages, parseInt(endStr, 10)));
      if (!Number.isNaN(start) && !Number.isNaN(end)) {
        if (start <= end) {
          for (let i = start; i <= end; i++) indices.push(i - 1);
        } else {
          for (let i = start; i >= end; i--) indices.push(i - 1);
        }
      }
    } else {
      const n = parseInt(part, 10);
      if (!Number.isNaN(n) && n >= 1 && n <= totalPages) {
        indices.push(n - 1);
      }
    }
  }
  return indices.length > 0 ? indices : [0];
}

export class PdfConverter implements ConverterAdapter {
  name = 'PDFConverter';
  engine = 'pdf-lib + PDF.js + Ghostscript';
  inputFormats = ['pdf', 'jpg', 'png', 'webp'];
  outputFormats = ['pdf', 'txt', 'html', 'md', 'docx', 'epub', 'png', 'jpg', 'webp'];
  operations = [
    'convert',
    'compress',
    'merge',
    'split',
    'remove-pages',
    'duplicate-pages',
    'rotate',
    'crop',
    'watermark',
    'protect',
    'unlock',
    'metadata',
    'remove-metadata',
    'repair',
    'linearize',
    'pdfa',
  ];

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (operation === 'ocr' || operation === 'sign') return false;
    if (['jpg', 'png', 'webp'].includes(inputFormat) && outputFormat === 'pdf') return true;
    if (inputFormat === 'pdf' && this.outputFormats.includes(outputFormat)) {
      return this.operations.includes(operation);
    }
    return false;
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'At least one input file is required.';
    if (ctx.operation === 'merge' && ctx.inputs.length < 2) {
      return 'Merging PDFs requires uploading at least 2 PDF files.';
    }
    if ((ctx.operation === 'protect' || ctx.operation === 'unlock') && !String(ctx.options.password || '').trim()) {
      return `Please provide a password to ${ctx.operation} the PDF.`;
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 1. Images -> PDF (single or batch)
    if (['jpg', 'png', 'webp'].includes(ctx.inputFormat) && ctx.outputFormat === 'pdf') {
      ctx.onProgress(20, 'Creating PDF pages from images');
      const pdfDoc = await PDFDocument.create();
      pdfDoc.setCreator('Kestrel Universal Converter');

      for (let i = 0; i < ctx.inputs.length; i++) {
        const file = ctx.inputs[i];
        const raw = await fsp.readFile(file.diskPath);
        const pngBuf = file.format === 'png' || file.format === 'jpg'
          ? raw
          : await sharp(raw).png().toBuffer();

        const embedded =
          file.format === 'jpg'
            ? await pdfDoc.embedJpg(pngBuf)
            : await pdfDoc.embedPng(pngBuf);

        const { width, height } = embedded.scale(1);
        const page = pdfDoc.addPage([Math.max(width, 72), Math.max(height, 72)]);
        page.drawImage(embedded, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
        ctx.onProgress(20 + Math.round(((i + 1) / ctx.inputs.length) * 65), `Embedded image ${i + 1}/${ctx.inputs.length}`);
      }

      const outName = replaceExt(primary.originalName, 'pdf');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await pdfDoc.save());
      await verifyNonEmptyFile(outPath);
      return { outputPath: outPath, outputFormat: 'pdf', outputFileName: outName, mimeType: 'application/pdf', warnings };
    }

    // 2. Merge multiple PDFs
    if (ctx.operation === 'merge') {
      ctx.onProgress(15, 'Loading PDF documents');
      const merged = await PDFDocument.create();
      for (let i = 0; i < ctx.inputs.length; i++) {
        const srcBytes = await fsp.readFile(ctx.inputs[i].diskPath);
        const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
        const copiedPages = await merged.copyPages(srcDoc, srcDoc.getPageIndices());
        for (const p of copiedPages) merged.addPage(p);
        ctx.onProgress(15 + Math.round(((i + 1) / ctx.inputs.length) * 70), `Merged document ${i + 1}/${ctx.inputs.length}`);
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await merged.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-merged'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 3. Split / Extract / Reorder PDF pages
    if (ctx.operation === 'split') {
      ctx.onProgress(25, 'Parsing page selection');
      const srcBytes = await fsp.readFile(primary.diskPath);
      const srcDoc = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
      const selected = parsePageSelection(String(ctx.options.pages || '1'), srcDoc.getPageCount());
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(srcDoc, selected);
      for (const p of copied) outDoc.addPage(p);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await outDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-extracted'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 3b. Remove PDF pages
    if (ctx.operation === 'remove-pages') {
      ctx.onProgress(25, 'Removing selected pages');
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      const total = srcDoc.getPageCount();
      const toRemove = new Set(parsePageSelection(String(ctx.options.pages || '1'), total));
      const kept = Array.from({ length: total }, (_, i) => i).filter((i) => !toRemove.has(i));
      if (kept.length === 0) {
        throw new Error('Cannot remove every page from a PDF; leave at least one page.');
      }
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(srcDoc, kept);
      for (const p of copied) outDoc.addPage(p);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await outDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-trimmed'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 3c. Duplicate PDF pages
    if (ctx.operation === 'duplicate-pages') {
      ctx.onProgress(25, 'Duplicating selected pages');
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      const total = srcDoc.getPageCount();
      const targets = new Set(parsePageSelection(String(ctx.options.pages || ''), total));
      const copies = Math.max(2, Math.min(10, Number(ctx.options.copies || 2)));
      const expandedIndices: number[] = [];
      for (let i = 0; i < total; i++) {
        const count = targets.has(i) ? copies : 1;
        for (let c = 0; c < count; c++) expandedIndices.push(i);
      }
      const outDoc = await PDFDocument.create();
      const copied = await outDoc.copyPages(srcDoc, expandedIndices);
      for (const p of copied) outDoc.addPage(p);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await outDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-duplicated'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 3d. Crop PDF margins
    if (ctx.operation === 'crop') {
      ctx.onProgress(30, 'Cropping PDF page margins');
      const margin = Math.max(4, Math.min(200, Number(ctx.options.margin || 36)));
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      for (const page of srcDoc.getPages()) {
        const { width, height } = page.getSize();
        const safeM = Math.min(margin, Math.floor(Math.min(width, height) / 4));
        page.setCropBox(safeM, safeM, width - safeM * 2, height - safeM * 2);
        page.setMediaBox(safeM, safeM, width - safeM * 2, height - safeM * 2);
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await srcDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-cropped'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 4. Rotate PDF pages
    if (ctx.operation === 'rotate') {
      ctx.onProgress(30, 'Rotating PDF pages');
      const angle = Number(ctx.options.angle || 90);
      const safeAngle = [90, 180, 270].includes(angle) ? angle : 90;
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      const selected = parsePageSelection(String(ctx.options.pages || ''), srcDoc.getPageCount());
      const pages = srcDoc.getPages();
      for (const idx of selected) {
        const p = pages[idx];
        if (p) {
          const current = p.getRotation().angle;
          p.setRotation(degrees((current + safeAngle) % 360));
        }
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await srcDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', `-rot${safeAngle}`),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 5. Watermark, Page Numbers, and Top Margin Annotation
    if (ctx.operation === 'watermark') {
      ctx.onProgress(30, 'Applying watermark and page stamps');
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      const font = await srcDoc.embedFont(StandardFonts.HelveticaBold);
      const regular = await srcDoc.embedFont(StandardFonts.Helvetica);
      const watermarkText = sanitizeWinAnsi(String(ctx.options.watermarkText || '')).trim();
      const opacity = Math.max(0.05, Math.min(0.9, Number(ctx.options.opacity || 25) / 100));
      const addPageNumbers = Boolean(ctx.options.addPageNumbers ?? true);
      const annotation = sanitizeWinAnsi(String(ctx.options.annotation || '')).trim();
      const pages = srcDoc.getPages();

      pages.forEach((page, i) => {
        const { width, height } = page.getSize();
        if (watermarkText) {
          const fontSize = Math.max(24, Math.min(64, width / Math.max(watermarkText.length, 6)));
          const tw = font.widthOfTextAtSize(watermarkText, fontSize);
          page.drawText(watermarkText, {
            x: (width - tw * 0.7) / 2,
            y: height / 2 - fontSize / 2,
            size: fontSize,
            font,
            color: rgb(0.15, 0.25, 0.55),
            opacity,
            rotate: degrees(35),
          });
        }
        if (addPageNumbers) {
          const label = `Page ${i + 1} of ${pages.length}`;
          const tw = regular.widthOfTextAtSize(label, 9);
          page.drawText(label, {
            x: (width - tw) / 2,
            y: 22,
            size: 9,
            font: regular,
            color: rgb(0.35, 0.38, 0.44),
          });
        }
        if (annotation) {
          page.drawText(annotation.slice(0, 120), {
            x: 36,
            y: height - 24,
            size: 9,
            font: regular,
            color: rgb(0.18, 0.32, 0.68),
          });
        }
      });

      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await srcDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-stamped'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 6. Edit PDF Metadata
    if (ctx.operation === 'metadata') {
      ctx.onProgress(40, 'Updating PDF document metadata');
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      if (ctx.options.title !== undefined) srcDoc.setTitle(String(ctx.options.title));
      if (ctx.options.author !== undefined) srcDoc.setAuthor(String(ctx.options.author));
      if (ctx.options.subject !== undefined) srcDoc.setSubject(String(ctx.options.subject));
      srcDoc.setModificationDate(new Date());
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await srcDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-metadata'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 6b. Remove PDF Metadata
    if (ctx.operation === 'remove-metadata') {
      ctx.onProgress(40, 'Stripping embedded PDF metadata');
      const srcDoc = await PDFDocument.load(await fsp.readFile(primary.diskPath), { ignoreEncryption: true });
      srcDoc.setTitle('');
      srcDoc.setAuthor('');
      srcDoc.setSubject('');
      srcDoc.setKeywords([]);
      srcDoc.setCreator('');
      srcDoc.setProducer('');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      await fsp.writeFile(outPath, await srcDoc.save());
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', '-sanitized'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 7. Ghostscript operations: Compress, Repair, Protect, Unlock, Linearize, PDF/A
    if (['compress', 'repair', 'protect', 'unlock', 'linearize', 'pdfa'].includes(ctx.operation)) {
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pdf`);
      const args = [
        '-sDEVICE=pdfwrite',
        '-dCompatibilityLevel=1.4',
        '-dNOPAUSE',
        '-dQUIET',
        '-dBATCH',
      ];

      if (ctx.operation === 'compress') {
        const presetMap: Record<string, string> = {
          screen: '/screen',
          ebook: '/ebook',
          printer: '/printer',
          prepress: '/prepress',
        };
        const preset = presetMap[String(ctx.options.preset || 'ebook')] || '/ebook';
        args.push(`-dPDFSETTINGS=${preset}`);
        ctx.onProgress(35, `Optimizing PDF streams with Ghostscript (${preset.slice(1)})`);
      } else if (ctx.operation === 'linearize') {
        args.push('-dFastWebView=true');
        ctx.onProgress(35, 'Linearizing PDF for Fast Web View');
      } else if (ctx.operation === 'pdfa') {
        args.push('-dPDFA=2', '-dPDFACompatibilityPolicy=1', '-sColorConversionStrategy=RGB');
        ctx.onProgress(35, 'Converting PDF to archival PDF/A-2 format');
      } else if (ctx.operation === 'protect') {
        const pwd = String(ctx.options.password || '');
        args.push('-dEncryptionR=3', '-dKeyLength=128', `-sOwnerPassword=${pwd}`, `-sUserPassword=${pwd}`);
        ctx.onProgress(35, 'Encrypting PDF with 128-bit password protection');
      } else if (ctx.operation === 'unlock') {
        const pwd = String(ctx.options.password || '');
        args.push(`-sPDFPassword=${pwd}`);
        ctx.onProgress(35, 'Decrypting authorized PDF');
      } else {
        ctx.onProgress(35, 'Rebuilding PDF cross-reference table');
      }

      args.push(`-sOutputFile=${outPath}`, primary.diskPath);
      await safeExecFile('gs', args, { signal: ctx.signal, timeoutMs: 60_000 });
      await verifyNonEmptyFile(outPath);

      const suffixMap: Record<string, string> = {
        compress: '-compressed',
        protect: '-protected',
        unlock: '-unlocked',
        linearize: '-web-optimized',
        pdfa: '-pdfa',
        repair: '-repaired',
      };
      return {
        outputPath: outPath,
        outputFormat: 'pdf',
        outputFileName: replaceExt(primary.originalName, 'pdf', suffixMap[ctx.operation] || '-processed'),
        mimeType: 'application/pdf',
        warnings,
      };
    }

    // 8. PDF -> PNG / JPG / WEBP via Ghostscript (+ Sharp for WEBP)
    if (ctx.outputFormat === 'png' || ctx.outputFormat === 'jpg' || ctx.outputFormat === 'webp') {
      const dpi = Math.max(72, Math.min(300, Number(ctx.options.dpi || 150)));
      const workDir = path.join(ctx.tempDir, `pdfimg_${ctx.jobId}`);
      await fsp.mkdir(workDir, { recursive: true });
      const gsExt = ctx.outputFormat === 'jpg' ? 'jpg' : 'png';
      const device = gsExt === 'png' ? 'png16m' : 'jpeg';
      const pattern = path.join(workDir, `page-%03d.${gsExt}`);
      ctx.onProgress(30, `Rasterizing PDF pages at ${dpi} DPI`);

      await safeExecFile(
        'gs',
        [
          `-sDEVICE=${device}`,
          `-r${dpi}`,
          '-dNOPAUSE',
          '-dQUIET',
          '-dBATCH',
          `-sOutputFile=${pattern}`,
          primary.diskPath,
        ],
        { signal: ctx.signal, timeoutMs: 60_000 }
      );

      const gsFiles = (await fsp.readdir(workDir)).filter((f) => f.endsWith(`.${gsExt}`)).sort();
      if (gsFiles.length === 0) throw new Error('Ghostscript produced no rasterized pages.');

      const renderedFiles: { name: string; fullPath: string }[] = [];
      for (const f of gsFiles) {
        const full = path.join(workDir, f);
        if (ctx.outputFormat === 'webp') {
          const webpName = f.replace(/\.png$/, '.webp');
          const webpPath = path.join(workDir, webpName);
          await sharp(full).webp({ quality: 86 }).toFile(webpPath);
          renderedFiles.push({ name: webpName, fullPath: webpPath });
        } else {
          renderedFiles.push({ name: f, fullPath: full });
        }
      }

      if (renderedFiles.length === 1) {
        const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
        await fsp.copyFile(renderedFiles[0].fullPath, outPath);
        await fsp.rm(workDir, { recursive: true, force: true });
        return {
          outputPath: outPath,
          outputFormat: ctx.outputFormat,
          outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
          mimeType: getMimeForFormat(ctx.outputFormat),
          warnings,
        };
      }

      // Multiple pages -> ZIP package of rendered images
      ctx.onProgress(80, `Packaging ${renderedFiles.length} rendered pages into ZIP`);
      const zip = new JSZip();
      for (const rf of renderedFiles) {
        zip.file(rf.name, await fsp.readFile(rf.fullPath));
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await fsp.rm(workDir, { recursive: true, force: true });
      warnings.push(`PDF had ${renderedFiles.length} pages; packaged all rendered ${ctx.outputFormat.toUpperCase()} pages into a ZIP archive.`);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', `-${ctx.outputFormat}-pages`),
        mimeType: 'application/zip',
        warnings,
      };
    }

    // 9. PDF -> TXT / HTML / MD / DOCX / EPUB via PDF.js text extraction
    ctx.onProgress(25, 'Extracting text layer via PDF.js');
    const extracted = await extractPdfTextPages(primary.diskPath);
    const title = extracted.info.Title || path.basename(primary.originalName, path.extname(primary.originalName));
    const joinedText = extracted.pages.map((p, i) => `--- Page ${i + 1} ---\n${p}`).join('\n\n');

    if (ctx.outputFormat === 'txt') {
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.txt`);
      await fsp.writeFile(outPath, joinedText, 'utf8');
      return {
        outputPath: outPath,
        outputFormat: 'txt',
        outputFileName: replaceExt(primary.originalName, 'txt'),
        mimeType: 'text/plain',
        warnings,
      };
    }

    if (ctx.outputFormat === 'md') {
      const md = `# ${title}\n\n` + extracted.pages.map((p, i) => `## Page ${i + 1}\n\n${p}`).join('\n\n');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.md`);
      await fsp.writeFile(outPath, md, 'utf8');
      return {
        outputPath: outPath,
        outputFormat: 'md',
        outputFileName: replaceExt(primary.originalName, 'md'),
        mimeType: 'text/markdown',
        warnings,
      };
    }

    if (ctx.outputFormat === 'html') {
      const body = extracted.pages
        .map((p, i) => `<section><h2>Page ${i + 1}</h2><p>${escapeXml(p).replace(/\n/g, '<br/>')}</p></section>`)
        .join('\n');
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>${escapeXml(title)}</title></head><body><h1>${escapeXml(title)}</h1>${body}</body></html>`;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.html`);
      await fsp.writeFile(outPath, html, 'utf8');
      return {
        outputPath: outPath,
        outputFormat: 'html',
        outputFileName: replaceExt(primary.originalName, 'html'),
        mimeType: 'text/html',
        warnings,
      };
    }

    if (ctx.outputFormat === 'epub') {
      const body = extracted.pages
        .map((p, i) => `<section><h2>Page ${i + 1}</h2><p>${escapeXml(p)}</p></section>`)
        .join('\n');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.epub`);
      await buildEpubFromHtml(title, body, outPath);
      return {
        outputPath: outPath,
        outputFormat: 'epub',
        outputFileName: replaceExt(primary.originalName, 'epub'),
        mimeType: 'application/epub+zip',
        warnings,
      };
    }

    if (ctx.outputFormat === 'docx') {
      ctx.onProgress(65, 'Building editable DOCX document');
      const children: Paragraph[] = [
        new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }),
      ];
      extracted.pages.forEach((p, idx) => {
        children.push(new Paragraph({ text: `Page ${idx + 1}`, heading: HeadingLevel.HEADING_2 }));
        children.push(new Paragraph({ text: p || '(No text layer on this page)' }));
      });
      const docxDoc = new Document({ sections: [{ children }] });
      const buf = await Packer.toBuffer(docxDoc);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.docx`);
      await fsp.writeFile(outPath, buf);
      warnings.push('Text and page flow converted cleanly; complex multi-column print layouts are flattened to standard Word paragraphs.');
      return {
        outputPath: outPath,
        outputFormat: 'docx',
        outputFileName: replaceExt(primary.originalName, 'docx'),
        mimeType: getMimeForFormat('docx'),
        warnings,
      };
    }

    throw new Error(`Unsupported PDF operation (${ctx.operation} -> ${ctx.outputFormat}).`);
  }
}
