import type { ConverterAdapter } from './base.ts';
import { PdfConverter } from './pdfConverter.ts';
import { ImageConverter } from './imageConverter.ts';
import { DocumentConverter } from './documentConverter.ts';
import { SpreadsheetConverter } from './spreadsheetConverter.ts';
import { PresentationConverter } from './presentationConverter.ts';
import { AudioConverter } from './audioConverter.ts';
import { VideoConverter } from './videoConverter.ts';
import { ArchiveConverter } from './archiveConverter.ts';
import { DataConverter } from './dataConverter.ts';
import { Model3dConverter } from './model3dConverter.ts';
import { AiIntelligenceConverter } from './aiIntelligenceConverter.ts';

class ConverterRegistry {
  private adapters: ConverterAdapter[] = [];

  constructor() {
    this.register(new AiIntelligenceConverter());
    this.register(new PdfConverter());
    this.register(new ImageConverter());
    this.register(new SpreadsheetConverter());
    this.register(new PresentationConverter());
    this.register(new DocumentConverter());
    this.register(new AudioConverter());
    this.register(new VideoConverter());
    this.register(new ArchiveConverter());
    this.register(new DataConverter());
    this.register(new Model3dConverter());
  }

  public register(adapter: ConverterAdapter): void {
    this.adapters.push(adapter);
  }

  public resolve(inputFormat: string, outputFormat: string, operation = 'convert'): ConverterAdapter | null {
    const inFmt = inputFormat.toLowerCase();
    const outFmt = outputFormat.toLowerCase();
    for (const adapter of this.adapters) {
      if (adapter.supports(inFmt, outFmt, operation)) {
        return adapter;
      }
    }
    return null;
  }

  public getSupportedOutputs(inputFormat: string): string[] {
    const inFmt = inputFormat.toLowerCase();
    const outputs = new Set<string>();
    const allCandidateOutputs = [
      'pdf', 'docx', 'html', 'md', 'txt', 'rtf', 'epub',
      'jpg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'ico',
      'xlsx', 'xls', 'csv', 'tsv', 'ods',
      'pptx',
      'mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff',
      'mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp',
      'zip', 'tar', 'gz',
      'json', 'yaml', 'xml', 'toml', 'sql', 'css', 'js', 'ts',
      'obj', 'stl', 'ply',
    ];

    for (const out of allCandidateOutputs) {
      if (this.resolve(inFmt, out, 'convert')) {
        outputs.add(out);
      }
    }
    // Any file can also be packaged into a ZIP or TAR.GZ archive
    outputs.add('zip');
    outputs.add('gz');
    return Array.from(outputs);
  }

  public getSmartSuggestions(inputFormat: string): string[] {
    const map: Record<string, string[]> = {
      pdf: ['docx', 'png', 'txt', 'html', 'epub'],
      docx: ['pdf', 'html', 'md', 'txt', 'epub'],
      md: ['pdf', 'html', 'docx', 'pptx', 'epub'],
      html: ['pdf', 'docx', 'md', 'txt'],
      txt: ['pdf', 'docx', 'html', 'md'],
      rtf: ['docx', 'pdf', 'html', 'txt'],
      odt: ['docx', 'pdf', 'html', 'txt'],
      epub: ['pdf', 'html', 'md', 'txt'],
      png: ['webp', 'jpg', 'avif', 'ico', 'pdf'],
      jpg: ['webp', 'png', 'avif', 'pdf'],
      webp: ['png', 'jpg', 'avif', 'pdf'],
      avif: ['png', 'jpg', 'webp'],
      svg: ['png', 'webp', 'jpg', 'ico'],
      gif: ['mp4', 'webp', 'png'],
      bmp: ['png', 'jpg', 'webp'],
      tiff: ['png', 'jpg', 'webp'],
      ico: ['png', 'webp', 'jpg'],
      xlsx: ['csv', 'json', 'ods', 'html', 'pdf'],
      xls: ['xlsx', 'csv', 'json', 'ods'],
      csv: ['xlsx', 'json', 'xml', 'html', 'ods'],
      tsv: ['xlsx', 'csv', 'json'],
      ods: ['xlsx', 'csv', 'json', 'pdf'],
      pptx: ['pdf', 'html', 'txt', 'json'],
      mp3: ['wav', 'flac', 'ogg', 'm4a', 'opus'],
      wav: ['mp3', 'flac', 'aac', 'ogg', 'opus'],
      flac: ['mp3', 'wav', 'aac', 'm4a'],
      aac: ['mp3', 'wav', 'm4a', 'ogg'],
      ogg: ['mp3', 'wav', 'flac', 'opus'],
      opus: ['mp3', 'wav', 'ogg'],
      m4a: ['mp3', 'wav', 'flac', 'aac'],
      aiff: ['mp3', 'wav', 'flac'],
      mp4: ['webm', 'gif', 'mp3', 'mov', 'png'],
      mov: ['mp4', 'webm', 'gif', 'mp3'],
      avi: ['mp4', 'webm', 'mkv', 'mp3'],
      mkv: ['mp4', 'webm', 'mov', 'mp3'],
      webm: ['mp4', 'gif', 'mp3', 'png'],
      mpeg: ['mp4', 'webm', 'mp3'],
      '3gp': ['mp4', 'mp3'],
      zip: ['gz', 'tar', 'json'],
      tar: ['zip', 'gz', 'json'],
      gz: ['zip', 'tar', 'json'],
      json: ['yaml', 'xml', 'toml', 'csv', 'xlsx'],
      yaml: ['json', 'xml', 'toml'],
      xml: ['json', 'yaml', 'csv', 'xlsx'],
      toml: ['json', 'yaml', 'xml'],
      sql: ['sql'],
      css: ['css'],
      js: ['js'],
      ts: ['ts'],
      obj: ['stl', 'ply'],
      stl: ['obj', 'ply'],
      ply: ['obj', 'stl'],
    };
    const inFmt = inputFormat.toLowerCase();
    return map[inFmt] || this.getSupportedOutputs(inFmt).slice(0, 5);
  }

  public getAdaptersSummary() {
    return this.adapters.map((a) => ({
      name: a.name,
      engine: a.engine,
      inputFormats: a.inputFormats,
      outputFormats: a.outputFormats,
      operations: a.operations || ['convert'],
    }));
  }
}

export const converterRegistry = new ConverterRegistry();
