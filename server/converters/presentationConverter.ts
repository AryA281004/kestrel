import fsp from 'node:fs/promises';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import {
  escapeXml,
  renderTextToPdf,
  replaceExt,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

async function extractPptxSlides(filePath: string): Promise<{ slideNumber: number; lines: string[] }[]> {
  const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/)?.[1] || '0', 10);
      return na - nb;
    });

  const slides: { slideNumber: number; lines: string[] }[] = [];
  for (let i = 0; i < slideFiles.length; i++) {
    const file = zip.file(slideFiles[i]);
    if (!file) continue;
    const xml = await file.async('string');
    const paragraphs = xml.match(/<a:p[\s>][\s\S]*?<\/a:p>/g) || [];
    const lines = paragraphs
      .map((p) => {
        const texts = p.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || [];
        return texts
          .map((t) => t.replace(/<[^>]+>/g, ''))
          .join('')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .trim();
      })
      .filter(Boolean);
    slides.push({ slideNumber: i + 1, lines });
  }
  return slides;
}

export class PresentationConverter implements ConverterAdapter {
  name = 'PresentationConverter';
  engine = 'PptxGenJS + OpenXML Slide Parser';
  inputFormats = ['pptx', 'jpg', 'png', 'md', 'txt'];
  outputFormats = ['pptx', 'pdf', 'html', 'txt', 'json'];

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (operation !== 'convert') return false;
    if (['jpg', 'png', 'md', 'txt'].includes(inputFormat) && outputFormat === 'pptx') return true;
    if (inputFormat === 'pptx' && ['pdf', 'html', 'txt', 'json'].includes(outputFormat)) return true;
    return false;
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'At least one presentation, image, or document file is required.';
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 1. Images / Markdown / TXT -> PPTX
    if (ctx.outputFormat === 'pptx') {
      ctx.onProgress(25, 'Building PowerPoint slide deck');
      const pptx = new PptxGenJS();
      pptx.layout = 'LAYOUT_WIDE';
      pptx.author = 'Kestrel Universal Converter';

      if (ctx.inputFormat === 'jpg' || ctx.inputFormat === 'png') {
        for (let i = 0; i < ctx.inputs.length; i++) {
          const slide = pptx.addSlide();
          slide.background = { color: 'F8FAFC' };
          slide.addImage({
            path: ctx.inputs[i].diskPath,
            x: 0.6,
            y: 0.5,
            w: 12.1,
            h: 6.5,
            sizing: { type: 'contain', w: 12.1, h: 6.5 },
          });
          ctx.onProgress(25 + Math.round(((i + 1) / ctx.inputs.length) * 55), `Added slide ${i + 1}/${ctx.inputs.length}`);
        }
      } else {
        const raw = await fsp.readFile(primary.diskPath, 'utf8');
        const sections = raw.split(/\n(?=^#{1,2}\s+|\n---\n)/m).map((s) => s.trim()).filter(Boolean);
        const chunks = sections.length > 0 ? sections : [raw];
        for (const chunk of chunks) {
          const lines = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const heading = (lines[0] || 'Slide').replace(/^#{1,3}\s+/, '');
          const body = lines.slice(1).join('\n');
          const slide = pptx.addSlide();
          slide.background = { color: 'FFFFFF' };
          slide.addText(heading, { x: 0.7, y: 0.6, w: 11.9, h: 1.0, fontSize: 28, bold: true, color: '0F172A' });
          if (body) {
            slide.addText(body, { x: 0.7, y: 1.8, w: 11.9, h: 5.0, fontSize: 16, color: '334155', valign: 'top' });
          }
        }
      }

      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.pptx`);
      await pptx.writeFile({ fileName: outPath });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'pptx',
        outputFileName: replaceExt(primary.originalName, 'pptx'),
        mimeType: getMimeForFormat('pptx'),
        warnings,
      };
    }

    // 2. PPTX -> PDF / HTML / TXT / JSON
    ctx.onProgress(30, 'Extracting slides from PPTX package');
    const slides = await extractPptxSlides(primary.diskPath);
    const title = path.basename(primary.originalName, path.extname(primary.originalName));
    warnings.push('Extracted slide titles and text hierarchy; animations and custom slide transitions are not preserved.');

    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    if (ctx.outputFormat === 'json') {
      await fsp.writeFile(outPath, JSON.stringify({ title, slideCount: slides.length, slides }, null, 2), 'utf8');
    } else if (ctx.outputFormat === 'txt') {
      const txt = slides.map((s) => `=== Slide ${s.slideNumber} ===\n${s.lines.join('\n')}`).join('\n\n');
      await fsp.writeFile(outPath, txt, 'utf8');
    } else if (ctx.outputFormat === 'html') {
      const htmlSlides = slides
        .map(
          (s) =>
            `<article style="border:1px solid #e2e8f0;padding:24px;margin:20px 0;border-radius:8px"><h2>Slide ${s.slideNumber}</h2>${s.lines
              .map((l) => `<p>${escapeXml(l)}</p>`)
              .join('')}</article>`
        )
        .join('\n');
      await fsp.writeFile(
        outPath,
        `<!doctype html><html lang="en"><head><meta charset="utf-8"/><title>${escapeXml(title)}</title></head><body style="font-family:system-ui;max-width:860px;margin:40px auto;padding:0 20px"><h1>${escapeXml(title)}</h1>${htmlSlides}</body></html>`,
        'utf8'
      );
    } else if (ctx.outputFormat === 'pdf') {
      const text = slides.map((s) => `# Slide ${s.slideNumber}\n\n${s.lines.join('\n')}`).join('\n\n');
      await renderTextToPdf(text || '(No slide text found)', outPath, {
        title,
        subtitle: `${slides.length} slides extracted from PPTX`,
      });
    }

    await verifyNonEmptyFile(outPath);
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
      metadata: { slideCount: slides.length },
    };
  }
}
