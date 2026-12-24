import fsp from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  replaceExt,
  safeExecFile,
  stripHtmlToText,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

const AI_OPERATIONS = new Set([
  'ai-summarize',
  'ai-translate',
  'ai-ask',
  'ai-extract-tables',
  'ai-structured-data',
  'ai-grammar',
  'ai-toc',
  'ai-ocr',
  'ai-image-describe',
  'ai-data-analysis',
  'ai-formulas',
  'ai-presentation-outline',
  'ai-speaker-notes',
  'ai-transcribe',
  'ai-subtitles',
  'ai-sql-analyze',
  'ai-code-review',
  'ai-book-notes',
]);

const TEXT_MODEL = 'gemini-4-hydrogen';
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
const MAX_INLINE_BYTES = 18 * 1024 * 1024; // stay safely under 20 MB inline ceiling

let sharedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add your key in the environment secrets panel to use Intelligence tools.');
  }
  if (!sharedAiClient) {
    sharedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAiClient;
}

async function extractTextPayload(filePath: string, format: string): Promise<string> {
  const f = format.toLowerCase();
  if (f === 'docx') {
    const res = await mammoth.extractRawText({ path: filePath });
    return res.value.trim();
  }
  if (['xlsx', 'xls', 'ods'].includes(f)) {
    const wb = XLSX.readFile(filePath);
    const parts = wb.SheetNames.slice(0, 6).map((name) => {
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
      return `=== Sheet: ${name} ===\n${csv.slice(0, 25_000)}`;
    });
    return parts.join('\n\n');
  }
  if (f === 'pptx') {
    const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)\.xml/)?.[1] || '0', 10);
        const nb = parseInt(b.match(/slide(\d+)\.xml/)?.[1] || '0', 10);
        return na - nb;
      });
    const out: string[] = [];
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i])!.async('string');
      const texts = (xml.match(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g) || []).map((t) => t.replace(/<[^>]+>/g, ''));
      out.push(`Slide ${i + 1}: ${texts.join(' ')}`);
    }
    return out.join('\n\n');
  }
  if (f === 'epub') {
    const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
    const htmlFiles = Object.keys(zip.files)
      .filter((name) => /\.(x?html?)$/i.test(name) && !name.includes('META-INF') && !name.endsWith('nav.xhtml'))
      .sort();
    const chapters: string[] = [];
    for (const name of htmlFiles.slice(0, 20)) {
      const html = await zip.file(name)!.async('string');
      chapters.push(stripHtmlToText(html));
    }
    return chapters.join('\n\n---\n\n');
  }
  if (f === 'odt') {
    const zip = await JSZip.loadAsync(await fsp.readFile(filePath));
    const xml = await zip.file('content.xml')?.async('string');
    return xml ? xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
  }
  return await fsp.readFile(filePath, 'utf8');
}

function buildInstruction(operation: string, options: Record<string, string | number | boolean | undefined>): string {
  switch (operation) {
    case 'ai-summarize':
      return 'Provide a concise, well-structured Markdown summary with an Executive Overview, Key Points, Important Data/Entities, and Action Items.';
    case 'ai-translate': {
      const lang = String(options.targetLanguage || 'Spanish');
      return `Translate the entire document accurately into ${lang}. Preserve headings, lists, and meaning cleanly in Markdown.`;
    }
    case 'ai-ask': {
      const question = String(options.prompt || 'Summarize the key takeaways and notable details.');
      return `Answer the user's question accurately using only the provided file content. Cite section headings or page references when visible.\n\nQuestion: ${question}`;
    }
    case 'ai-extract-tables':
      return 'Extract all tabular data found in this file and output ONLY valid CSV (RFC 4180) with a clean header row. Do not wrap in markdown code fences.';
    case 'ai-structured-data':
      return 'Extract the primary structured entities, metadata, line items, dates, and key-value fields from this file and output ONLY valid JSON (no markdown code fences).';
    case 'ai-grammar':
      return 'Proofread this document thoroughly. Provide: 1) Summary of tone & clarity, 2) Specific grammar/spelling/style corrections (original -> suggested), and 3) A polished revised version in Markdown.';
    case 'ai-toc':
      return 'Generate a clean hierarchical Markdown Table of Contents and brief 1-sentence abstract for each section of this document.';
    case 'ai-ocr':
      return 'Extract all visible text from this image accurately, preserving reading order, headings, and line breaks. Output clean plain text only.';
    case 'ai-image-describe':
      return 'Analyze this image and provide in Markdown: 1) Concise accessible Alt Text (1-2 sentences), 2) Detailed Visual Description, 3) Detected Objects/Elements & Colors, and 4) Any visible text.';
    case 'ai-data-analysis':
      return 'Analyze this dataset and provide a structured Markdown report covering: schema/columns, row/record observations, summary trends, notable outliers, and suggested schema or data-quality improvements.';
    case 'ai-formulas': {
      const goal = String(options.prompt || 'Suggest useful Excel formulas and KPI calculations for these columns.');
      return `Inspect this spreadsheet and respond in Markdown with exact ready-to-paste Excel formulas, explaining how each works.\n\nGoal: ${goal}`;
    }
    case 'ai-presentation-outline':
      return 'Create a clear slide-by-slide presentation outline in Markdown (using ## Slide N: Title headings and 3-4 concise bullets per slide) based on this source material.';
    case 'ai-speaker-notes':
      return 'Write clear, natural presenter speaker notes and smooth transition cues for each slide in Markdown.';
    case 'ai-transcribe':
      return 'Transcribe this audio accurately with proper punctuation and paragraph breaks.';
    case 'ai-subtitles':
      return 'Transcribe the spoken audio and output ONLY valid SubRip (.srt) subtitle format with sequential numbers and HH:MM:SS,mmm --> HH:MM:SS,mmm timestamps. Do not include markdown fences.';
    case 'ai-sql-analyze':
      return 'Analyze this SQL query/script in Markdown: explain what it does step-by-step, identify performance bottlenecks or missing index opportunities, flag potential SQL risks, and provide an optimized version.';
    case 'ai-code-review':
      return 'Review this source file in Markdown: check syntax, logic bugs, edge cases, security considerations, and suggest clear improvements.';
    case 'ai-book-notes':
      return 'Produce comprehensive Markdown book notes including Core Thesis, Major Themes, Chapter/Section Highlights, and Key Quotes or Takeaways.';
    default:
      return 'Analyze the provided file and produce a helpful, structured Markdown output.';
  }
}

export class AiIntelligenceConverter implements ConverterAdapter {
  name = 'AiIntelligenceConverter';
  engine = 'Gemini Intelligence (@google/genai)';
  inputFormats = [
    'pdf', 'docx', 'md', 'html', 'txt', 'rtf', 'odt', 'epub',
    'png', 'jpg', 'webp',
    'xlsx', 'xls', 'csv', 'tsv', 'ods',
    'pptx',
    'mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff',
    'mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp',
    'json', 'yaml', 'xml', 'toml', 'sql', 'css', 'js', 'ts',
  ];
  outputFormats = ['md', 'txt', 'json', 'csv', 'srt'];
  operations = Array.from(AI_OPERATIONS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!AI_OPERATIONS.has(operation)) return false;
    return this.inputFormats.includes(inputFormat) && this.outputFormats.includes(outputFormat);
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'At least one file is required.';
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];
    const ai = getAiClient();
    const instruction = buildInstruction(ctx.operation, ctx.options);

    const isImage = ['png', 'jpg', 'webp'].includes(ctx.inputFormat);
    const isPdf = ctx.inputFormat === 'pdf';
    const isAudio = ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].includes(ctx.inputFormat);
    const isVideo = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'].includes(ctx.inputFormat);

    ctx.onProgress(20, 'Preparing file for Gemini analysis');

    let outputText = '';

    if (isAudio || isVideo) {
      let mediaPath = primary.diskPath;
      let mediaMime = getMimeForFormat(ctx.inputFormat);
      let tempAudioPath: string | null = null;

      try {
        const stat = await fsp.stat(primary.diskPath);
        if (isVideo || stat.size > MAX_INLINE_BYTES || !['mp3', 'wav', 'ogg', 'aac'].includes(ctx.inputFormat)) {
          ctx.onProgress(35, 'Extracting compact audio stream via FFmpeg');
          tempAudioPath = path.join(ctx.tempDir, `${ctx.jobId}_ai_audio.mp3`);
          await safeExecFile(
            'ffmpeg',
            ['-y', '-i', primary.diskPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', tempAudioPath],
            { signal: ctx.signal, timeoutMs: 120_000 }
          );
          mediaPath = tempAudioPath;
          mediaMime = 'audio/mp3';
        }

        const audioBuf = await fsp.readFile(mediaPath);
        if (audioBuf.length > MAX_INLINE_BYTES) {
          throw new Error('Extracted audio exceeds the 18 MB inline analysis limit. Trim the clip first and try again.');
        }

        const model = ctx.operation === 'ai-transcribe' ? TRANSCRIBE_MODEL : TEXT_MODEL;
        ctx.onProgress(60, `Running ${model} audio analysis`);

        const response = await ai.models.generateContent({
          model,
          contents: {
            parts: [
              { inlineData: { mimeType: mediaMime, data: audioBuf.toString('base64') } },
              { text: instruction },
            ],
          },
        });
        outputText = (response.text || '').trim();
      } finally {
        if (tempAudioPath) await fsp.unlink(tempAudioPath).catch(() => {});
      }
    } else if (isImage || isPdf) {
      const buf = await fsp.readFile(primary.diskPath);
      if (buf.length > MAX_INLINE_BYTES) {
        throw new Error('File exceeds the 18 MB inline Gemini limit. Compress or split the file first.');
      }
      ctx.onProgress(55, `Analyzing ${ctx.inputFormat.toUpperCase()} with ${TEXT_MODEL}`);
      const response = await ai.models.generateContent({
        model: TEXT_MODEL,
        contents: {
          parts: [
            { inlineData: { mimeType: getMimeForFormat(ctx.inputFormat), data: buf.toString('base64') } },
            { text: instruction },
          ],
        },
      });
      outputText = (response.text || '').trim();
    } else {
      ctx.onProgress(35, `Extracting ${ctx.inputFormat.toUpperCase()} content`);
      let textContent = await extractTextPayload(primary.diskPath, ctx.inputFormat);
      if (textContent.length > 160_000) {
        textContent = textContent.slice(0, 160_000);
        warnings.push('Large document was truncated to 160,000 characters for AI analysis.');
      }
      if (!textContent.trim()) {
        throw new Error('No readable text content found in the uploaded file.');
      }
      ctx.onProgress(60, `Generating analysis with ${TEXT_MODEL}`);
      const response = await ai.models.generateContent({
        model: TEXT_MODEL,
        contents: `${instruction}\n\n--- FILE: ${primary.originalName} ---\n${textContent}`,
      });
      outputText = (response.text || '').trim();
    }

    if (!outputText) {
      throw new Error('Gemini returned an empty response for this file.');
    }

    // Strip accidental markdown code fences when JSON/CSV/SRT raw output was requested
    if (['json', 'csv', 'srt'].includes(ctx.outputFormat)) {
      outputText = outputText
        .replace(/^```[a-zA-Z]*\r?\n/, '')
        .replace(/\r?\n```$/, '')
        .trim();
    }

    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    await fsp.writeFile(outPath, outputText, 'utf8');
    await verifyNonEmptyFile(outPath);

    const suffix = `-${ctx.operation.replace(/^ai-/, '')}`;
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat, suffix),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
      metadata: { aiModel: ctx.operation === 'ai-transcribe' ? TRANSCRIBE_MODEL : TEXT_MODEL },
    };
  }
}
