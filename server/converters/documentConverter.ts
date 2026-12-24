import fsp from 'node:fs/promises';
import path from 'node:path';
import mammoth from 'mammoth';
import { Document, HeadingLevel, Packer, Paragraph } from 'docx';
import { marked } from 'marked';
import TurndownService from 'turndown';
import JSZip from 'jszip';
import {
  buildEpubFromHtml,
  escapeXml,
  renderTextToPdf,
  replaceExt,
  stripHtmlToText,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

function parseRtfToText(rtf: string): string {
  return rtf
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\line/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildRtfFromText(text: string): string {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\par\n');
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs22 ${escaped}}`;
}

async function extractOdtText(filePath: string): Promise<string> {
  const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
  const contentXml = zip.file('content.xml');
  if (!contentXml) throw new Error('Invalid ODT document: missing content.xml');
  const xml = await contentXml.async('string');
  return xml
    .replace(/<\/text:p>/g, '\n')
    .replace(/<\/text:h>/g, '\n\n')
    .replace(/<text:line-break\s*\/>/g, '\n')
    .replace(/<text:tab\s*\/>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractEpubHtml(filePath: string): Promise<{ html: string; text: string; chapters: { name: string; html: string; text: string }[] }> {
  const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
  const htmlFiles = Object.keys(zip.files)
    .filter((name) => /\.(x?html?|xml)$/i.test(name) && !name.includes('META-INF') && !name.endsWith('.opf') && !name.endsWith('.ncx') && !name.endsWith('nav.xhtml'))
    .sort();
  if (htmlFiles.length === 0) throw new Error('EPUB contains no readable chapter documents.');
  const parts: string[] = [];
  const chapters: { name: string; html: string; text: string }[] = [];
  for (const name of htmlFiles) {
    const file = zip.file(name);
    if (!file) continue;
    const content = await file.async('string');
    const bodyMatch = content.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const bodyHtml = bodyMatch ? bodyMatch[1] : content;
    parts.push(bodyHtml);
    chapters.push({ name: path.basename(name), html: bodyHtml, text: stripHtmlToText(bodyHtml) });
  }
  const html = parts.join('\n<hr/>\n');
  return { html, text: stripHtmlToText(html), chapters };
}

export async function readDocumentContent(filePath: string, format: string): Promise<{ html: string; markdown: string; plainText: string }> {
  const turndown = new TurndownService({ headingStyle: 'atx' });
  if (format === 'docx') {
    const htmlRes = await mammoth.convertToHtml({ path: filePath });
    const rawRes = await mammoth.extractRawText({ path: filePath });
    return { html: htmlRes.value, plainText: rawRes.value.trim(), markdown: turndown.turndown(htmlRes.value) };
  }
  if (format === 'md') {
    const markdown = await fsp.readFile(filePath, 'utf8');
    const html = await marked.parse(markdown);
    return { html, markdown, plainText: stripHtmlToText(html) };
  }
  if (format === 'html') {
    const html = await fsp.readFile(filePath, 'utf8');
    return { html, markdown: turndown.turndown(html), plainText: stripHtmlToText(html) };
  }
  if (format === 'rtf') {
    const plainText = parseRtfToText(await fsp.readFile(filePath, 'utf8'));
    const html = plainText.split(/\n{2,}/).map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`).join('\n');
    return { html, markdown: plainText, plainText };
  }
  if (format === 'odt') {
    const plainText = await extractOdtText(filePath);
    const html = plainText.split(/\n{2,}/).map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`).join('\n');
    return { html, markdown: plainText, plainText };
  }
  if (format === 'epub') {
    const epub = await extractEpubHtml(filePath);
    return { html: epub.html, plainText: epub.text, markdown: turndown.turndown(epub.html) };
  }
  const plainText = await fsp.readFile(filePath, 'utf8');
  const html = plainText.split(/\n{2,}/).map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`).join('\n');
  return { html, markdown: plainText, plainText };
}

async function buildDocxFromLines(title: string, text: string, outPath: string): Promise<void> {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const children: Paragraph[] = [];
  if (title) {
    children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  }
  for (const line of lines) {
    if (line.startsWith('### ')) {
      children.push(new Paragraph({ text: line.slice(4), heading: HeadingLevel.HEADING_3 }));
    } else if (line.startsWith('## ')) {
      children.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
    } else if (line.startsWith('# ')) {
      children.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 }));
    } else {
      children.push(new Paragraph({ text: line }));
    }
  }
  const doc = new Document({ sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  await fsp.writeFile(outPath, buf);
}

const DOC_OPS = new Set([
  'convert',
  'merge-docs',
  'compare-docs',
  'extract-images',
  'find-replace-doc',
  'strip-doc-metadata',
  'extract-chapters',
  'edit-ebook-meta',
]);

export class DocumentConverter implements ConverterAdapter {
  name = 'DocumentConverter';
  engine = 'Mammoth + Marked + Turndown + docx + pdf-lib';
  inputFormats = ['docx', 'md', 'html', 'txt', 'rtf', 'odt', 'epub'];
  outputFormats = ['pdf', 'docx', 'html', 'md', 'txt', 'rtf', 'epub', 'zip'];
  operations = Array.from(DOC_OPS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!DOC_OPS.has(operation)) return false;
    if (!this.inputFormats.includes(inputFormat)) return false;
    if (operation === 'extract-images') return inputFormat === 'docx' && outputFormat === 'zip';
    if (operation === 'extract-chapters') return inputFormat === 'epub' && outputFormat === 'zip';
    if (operation === 'edit-ebook-meta') return inputFormat === 'epub' && outputFormat === 'epub';
    if (operation === 'strip-doc-metadata') return inputFormat === 'docx' && outputFormat === 'docx';
    if (operation === 'compare-docs') return ['md', 'txt'].includes(outputFormat);
    if (operation === 'merge-docs' || operation === 'find-replace-doc') {
      return ['docx', 'pdf', 'md', 'html', 'txt'].includes(outputFormat);
    }
    if (inputFormat === outputFormat) return false;
    return this.outputFormats.includes(outputFormat) && outputFormat !== 'zip';
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'A document file is required.';
    if ((ctx.operation === 'merge-docs' || ctx.operation === 'compare-docs') && ctx.inputs.length < 2) {
      return `${ctx.operation === 'merge-docs' ? 'Merging' : 'Comparing'} documents requires uploading at least 2 files.`;
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];
    const title = path.basename(primary.originalName, path.extname(primary.originalName));

    // 1. Extract embedded images from DOCX -> ZIP
    if (ctx.operation === 'extract-images' && ctx.inputFormat === 'docx') {
      ctx.onProgress(35, 'Extracting embedded images from DOCX');
      const srcZip = await JSZip.loadAsync(await fsp.readFile(primary.diskPath));
      const mediaEntries = Object.keys(srcZip.files).filter((n) => n.startsWith('word/media/') && !srcZip.files[n].dir);
      if (mediaEntries.length === 0) {
        throw new Error('No embedded images were found inside this DOCX document.');
      }
      const outZip = new JSZip();
      for (const entry of mediaEntries) {
        outZip.file(path.basename(entry), await srcZip.file(entry)!.async('nodebuffer'));
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await outZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', '-images'),
        mimeType: 'application/zip',
        warnings,
      };
    }

    // 2. Strip DOCX core metadata
    if (ctx.operation === 'strip-doc-metadata' && ctx.inputFormat === 'docx') {
      ctx.onProgress(40, 'Sanitizing DOCX document properties');
      const zip = await JSZip.loadAsync(await fsp.readFile(primary.diskPath));
      if (zip.file('docProps/core.xml')) {
        zip.file(
          'docProps/core.xml',
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title></dc:title>
  <dc:creator></dc:creator>
  <cp:lastModifiedBy></cp:lastModifiedBy>
</cp:coreProperties>`
        );
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.docx`);
      await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'docx',
        outputFileName: replaceExt(primary.originalName, 'docx', '-sanitized'),
        mimeType: getMimeForFormat('docx'),
        warnings,
      };
    }

    // 3. Extract EPUB chapters -> ZIP of Markdown files
    if (ctx.operation === 'extract-chapters' && ctx.inputFormat === 'epub') {
      ctx.onProgress(40, 'Unpacking EPUB chapters');
      const epub = await extractEpubHtml(primary.diskPath);
      const turndown = new TurndownService({ headingStyle: 'atx' });
      const outZip = new JSZip();
      epub.chapters.forEach((ch, idx) => {
        const num = String(idx + 1).padStart(2, '0');
        outZip.file(`chapter-${num}.md`, turndown.turndown(ch.html));
      });
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await outZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', '-chapters'),
        mimeType: 'application/zip',
        warnings,
      };
    }

    // 4. Edit EPUB Metadata (title & author in OPF)
    if (ctx.operation === 'edit-ebook-meta' && ctx.inputFormat === 'epub') {
      ctx.onProgress(40, 'Updating EPUB OPF metadata');
      const zip = await JSZip.loadAsync(await fsp.readFile(primary.diskPath));
      const opfName = Object.keys(zip.files).find((n) => n.endsWith('.opf'));
      if (!opfName) throw new Error('Invalid EPUB: missing .opf package manifest.');
      let opf = await zip.file(opfName)!.async('string');
      const newTitle = String(ctx.options.title || '').trim();
      const newAuthor = String(ctx.options.author || '').trim();
      if (newTitle) {
        opf = opf.includes('<dc:title')
          ? opf.replace(/<dc:title[^>]*>[\s\S]*?<\/dc:title>/i, `<dc:title>${escapeXml(newTitle)}</dc:title>`)
          : opf.replace(/<\/metadata>/i, `  <dc:title>${escapeXml(newTitle)}</dc:title>\n</metadata>`);
      }
      if (newAuthor) {
        opf = opf.includes('<dc:creator')
          ? opf.replace(/<dc:creator[^>]*>[\s\S]*?<\/dc:creator>/i, `<dc:creator>${escapeXml(newAuthor)}</dc:creator>`)
          : opf.replace(/<\/metadata>/i, `  <dc:creator>${escapeXml(newAuthor)}</dc:creator>\n</metadata>`);
      }
      zip.file(opfName, opf);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.epub`);
      await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'epub',
        outputFileName: replaceExt(primary.originalName, 'epub', '-updated'),
        mimeType: getMimeForFormat('epub'),
        warnings,
      };
    }

    // 5. Merge multiple documents
    if (ctx.operation === 'merge-docs') {
      ctx.onProgress(35, `Merging ${ctx.inputs.length} documents`);
      const sections: string[] = [];
      for (const inp of ctx.inputs) {
        const parsed = await readDocumentContent(inp.diskPath, inp.format);
        sections.push(`# ${path.basename(inp.originalName, path.extname(inp.originalName))}\n\n${parsed.markdown || parsed.plainText}`);
      }
      const mergedText = sections.join('\n\n---\n\n');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      if (ctx.outputFormat === 'docx') {
        await buildDocxFromLines(`${title} (Merged)`, mergedText, outPath);
      } else if (ctx.outputFormat === 'pdf') {
        await renderTextToPdf(mergedText, outPath, { title: `${title} (Merged)` });
      } else {
        await fsp.writeFile(outPath, mergedText, 'utf8');
      }
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-merged'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 6. Compare two documents (line diff)
    if (ctx.operation === 'compare-docs') {
      ctx.onProgress(40, 'Comparing document revisions');
      const first = await readDocumentContent(ctx.inputs[0].diskPath, ctx.inputs[0].format);
      const second = await readDocumentContent(ctx.inputs[1].diskPath, ctx.inputs[1].format);
      const aLines = first.plainText.split(/\r?\n/);
      const bLines = second.plainText.split(/\r?\n/);
      const maxLen = Math.max(aLines.length, bLines.length);
      const diffs: string[] = [
        `# Document Comparison`,
        `- Base: \`${ctx.inputs[0].originalName}\` (${aLines.length} lines)`,
        `- Revised: \`${ctx.inputs[1].originalName}\` (${bLines.length} lines)`,
        '',
        '```diff',
      ];
      let changes = 0;
      for (let i = 0; i < maxLen; i++) {
        const a = aLines[i];
        const b = bLines[i];
        if (a === b) continue;
        changes++;
        if (a !== undefined) diffs.push(`- [L${i + 1}] ${a}`);
        if (b !== undefined) diffs.push(`+ [L${i + 1}] ${b}`);
      }
      if (changes === 0) diffs.push('  (Documents have identical text content)');
      diffs.push('```');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      await fsp.writeFile(outPath, diffs.join('\n'), 'utf8');
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-diff'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 7. Standard conversion or Find & Replace
    ctx.onProgress(25, `Reading ${ctx.inputFormat.toUpperCase()} content`);
    const parsed = await readDocumentContent(primary.diskPath, ctx.inputFormat);
    let { html, markdown, plainText } = parsed;

    if (ctx.operation === 'find-replace-doc') {
      const findStr = String(ctx.options.find || '');
      const replaceStr = String(ctx.options.replace || '');
      const cs = Boolean(ctx.options.caseSensitive);
      if (findStr) {
        const escaped = findStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, cs ? 'g' : 'gi');
        plainText = plainText.replace(re, replaceStr);
        markdown = markdown.replace(re, replaceStr);
        html = html.replace(re, replaceStr);
      }
    }

    ctx.onProgress(65, `Writing ${ctx.outputFormat.toUpperCase()} document`);
    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);

    if (ctx.outputFormat === 'txt') {
      await fsp.writeFile(outPath, plainText, 'utf8');
    } else if (ctx.outputFormat === 'md') {
      await fsp.writeFile(outPath, markdown, 'utf8');
    } else if (ctx.outputFormat === 'html') {
      const fullHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeXml(title)}</title>
  <style>body{font-family:system-ui,-apple-system,sans-serif;max-width:740px;margin:40px auto;padding:0 20px;line-height:1.65;color:#111827}pre{background:#f3f4f6;padding:12px;border-radius:6px;overflow:auto}</style>
</head>
<body>
${html}
</body>
</html>`;
      await fsp.writeFile(outPath, fullHtml, 'utf8');
    } else if (ctx.outputFormat === 'rtf') {
      await fsp.writeFile(outPath, buildRtfFromText(plainText), 'utf8');
    } else if (ctx.outputFormat === 'docx') {
      await buildDocxFromLines(title, markdown || plainText, outPath);
    } else if (ctx.outputFormat === 'epub') {
      await buildEpubFromHtml(title, html, outPath);
    } else if (ctx.outputFormat === 'pdf') {
      await renderTextToPdf(markdown || plainText, outPath, {
        title,
        subtitle: `Converted from ${ctx.inputFormat.toUpperCase()} via Kestrel`,
      });
    } else {
      throw new Error(`Unsupported document output format: ${ctx.outputFormat}`);
    }

    await verifyNonEmptyFile(outPath);
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
    };
  }
}
