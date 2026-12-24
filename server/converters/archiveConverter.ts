import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import {
  replaceExt,
  safeExecFile,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';
import { safeResolvePath } from '../security/storage.ts';

const gunzipAsync = promisify(zlib.gunzip);

export interface ArchiveEntrySummary {
  name: string;
  isDirectory: boolean;
  uncompressedSize: number;
  compressedSize: number;
}

const MAX_ARCHIVE_ENTRIES = 500;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB safety ceiling
const MAX_COMPRESSION_RATIO = 100;

function isUnsafeArchiveEntryName(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return true;
  const segments = normalized.split('/');
  return segments.some((seg) => seg === '..');
}

export async function inspectZipSafely(buf: Buffer): Promise<ArchiveEntrySummary[]> {
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    throw new Error(`Archive rejected: exceeds maximum ${MAX_ARCHIVE_ENTRIES} entries.`);
  }

  let totalUncompressed = 0;
  let totalCompressed = 0;
  const list: ArchiveEntrySummary[] = [];

  for (const entry of entries) {
    if (isUnsafeArchiveEntryName(entry.name)) {
      throw new Error(`Archive rejected: unsafe path traversal entry "${entry.name}".`);
    }
    const internal = entry as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } };
    const uncompressedSize = Number(internal._data?.uncompressedSize || 0);
    const compressedSize = Number(internal._data?.compressedSize || 0);
    totalUncompressed += uncompressedSize;
    totalCompressed += compressedSize;

    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Archive rejected: uncompressed size exceeds 100 MB archive-bomb safety ceiling.');
    }
    list.push({
      name: entry.name,
      isDirectory: entry.dir,
      uncompressedSize,
      compressedSize,
    });
  }

  if (totalCompressed > 0 && totalUncompressed / totalCompressed > MAX_COMPRESSION_RATIO && totalUncompressed > 10 * 1024 * 1024) {
    throw new Error('Archive rejected: suspicious compression ratio (potential archive bomb).');
  }

  return list;
}

export async function inspectArchiveFile(filePath: string, format: string): Promise<ArchiveEntrySummary[]> {
  if (format === 'zip') {
    const buf = await fsp.readFile(filePath);
    return inspectZipSafely(buf);
  }
  if (format === 'tar' || format === 'gz') {
    const flag = format === 'gz' ? '-tzf' : '-tf';
    const { stdout } = await safeExecFile('tar', [flag, filePath], { timeoutMs: 20_000 });
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    if (lines.length > MAX_ARCHIVE_ENTRIES) {
      throw new Error(`Archive rejected: exceeds maximum ${MAX_ARCHIVE_ENTRIES} entries.`);
    }
    const entries: ArchiveEntrySummary[] = [];
    for (const name of lines) {
      if (isUnsafeArchiveEntryName(name)) {
        throw new Error(`Archive rejected: unsafe path entry "${name}".`);
      }
      entries.push({
        name,
        isDirectory: name.endsWith('/'),
        uncompressedSize: 0,
        compressedSize: 0,
      });
    }
    return entries;
  }
  return [];
}

export class ArchiveConverter implements ConverterAdapter {
  name = 'ArchiveConverter';
  engine = 'JSZip + POSIX tar/gzip';
  inputFormats = ['zip', 'tar', 'gz'];
  outputFormats = ['zip', 'tar', 'gz', 'json'];
  operations = ['convert', 'archive-create', 'extract', 'merge-zip'];

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (operation === 'archive-create') {
      return ['zip', 'tar', 'gz'].includes(outputFormat);
    }
    if (operation === 'merge-zip') {
      return inputFormat === 'zip' && outputFormat === 'zip';
    }
    if (operation === 'extract') {
      return this.inputFormats.includes(inputFormat) && ['zip', 'json'].includes(outputFormat);
    }
    return this.inputFormats.includes(inputFormat) && this.outputFormats.includes(outputFormat);
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'At least one file is required.';
    if (ctx.operation === 'merge-zip' && ctx.inputs.length < 2) {
      return 'Merging ZIP archives requires uploading at least 2 ZIP files.';
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 0. Merge multiple ZIP archives safely
    if (ctx.operation === 'merge-zip') {
      ctx.onProgress(30, `Validating & merging ${ctx.inputs.length} ZIP archives`);
      const merged = new JSZip();
      for (let idx = 0; idx < ctx.inputs.length; idx++) {
        const inp = ctx.inputs[idx];
        const buf = await fsp.readFile(inp.diskPath);
        await inspectZipSafely(buf);
        const srcZip = await JSZip.loadAsync(buf);
        const folderPrefix = path.basename(inp.originalName, path.extname(inp.originalName)).replace(/[^\w.-]+/g, '_');
        for (const [entryName, entry] of Object.entries(srcZip.files)) {
          if (entry.dir) continue;
          const targetName = merged.file(entryName) ? `${folderPrefix}/${entryName}` : entryName;
          merged.file(targetName, await entry.async('nodebuffer'));
        }
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await merged.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', '-merged'),
        mimeType: 'application/zip',
        warnings,
      };
    }

    // 1. Create archive from any uploaded files
    if (ctx.operation === 'archive-create') {
      if (ctx.outputFormat === 'zip') {
        ctx.onProgress(35, `Compressing ${ctx.inputs.length} file(s) into ZIP`);
        const zip = new JSZip();
        for (const inp of ctx.inputs) {
          const safeName = path.basename(inp.originalName);
          zip.file(safeName, await fsp.readFile(inp.diskPath));
        }
        const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
        await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
        await verifyNonEmptyFile(outPath);
        return {
          outputPath: outPath,
          outputFormat: 'zip',
          outputFileName: ctx.inputs.length > 1 ? 'kestrel-bundle.zip' : replaceExt(primary.originalName, 'zip'),
          mimeType: 'application/zip',
          warnings,
        };
      }

      // Create TAR or TAR.GZ
      const stageDir = path.join(ctx.tempDir, `stage_${ctx.jobId}`);
      await fsp.mkdir(stageDir, { recursive: true });
      for (const inp of ctx.inputs) {
        const safeName = path.basename(inp.originalName);
        await fsp.copyFile(inp.diskPath, safeResolvePath(stageDir, safeName));
      }
      const isGz = ctx.outputFormat === 'gz';
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${isGz ? 'tar.gz' : 'tar'}`);
      ctx.onProgress(50, `Packing ${isGz ? 'TAR.GZ' : 'TAR'} archive`);
      await safeExecFile('tar', [isGz ? '-czf' : '-cf', outPath, '-C', stageDir, '.'], { signal: ctx.signal });
      await fsp.rm(stageDir, { recursive: true, force: true });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: isGz ? replaceExt(primary.originalName, 'tar.gz') : replaceExt(primary.originalName, 'tar'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 2. Inspect archive -> JSON manifest
    if (ctx.outputFormat === 'json') {
      ctx.onProgress(40, 'Inspecting archive contents safely');
      const entries = await inspectArchiveFile(primary.diskPath, ctx.inputFormat);
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.json`);
      await fsp.writeFile(
        outPath,
        JSON.stringify({ archive: primary.originalName, format: ctx.inputFormat, entryCount: entries.length, entries }, null, 2),
        'utf8'
      );
      return {
        outputPath: outPath,
        outputFormat: 'json',
        outputFileName: replaceExt(primary.originalName, 'json', '-manifest'),
        mimeType: 'application/json',
        warnings,
      };
    }

    // 3. Convert between ZIP <-> TAR <-> TAR.GZ safely
    const extractDir = path.join(ctx.tempDir, `extract_${ctx.jobId}`);
    await fsp.mkdir(extractDir, { recursive: true });

    try {
      ctx.onProgress(25, 'Validating archive safety & extracting entries');
      if (ctx.inputFormat === 'zip') {
        const buf = await fsp.readFile(primary.diskPath);
        await inspectZipSafely(buf);
        const zip = await JSZip.loadAsync(buf);
        let extractedBytes = 0;
        for (const [entryName, entry] of Object.entries(zip.files)) {
          const targetPath = safeResolvePath(extractDir, entryName);
          if (entry.dir) {
            await fsp.mkdir(targetPath, { recursive: true });
          } else {
            await fsp.mkdir(path.dirname(targetPath), { recursive: true });
            const content = await entry.async('nodebuffer');
            extractedBytes += content.length;
            if (extractedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
              throw new Error('Archive exceeded 100 MB extraction safety limit.');
            }
            await fsp.writeFile(targetPath, content);
          }
        }
      } else if (ctx.inputFormat === 'tar' || ctx.inputFormat === 'gz') {
        try {
          await inspectArchiveFile(primary.diskPath, ctx.inputFormat);
          const flag = ctx.inputFormat === 'gz' ? '-xzf' : '-xf';
          await safeExecFile('tar', [flag, primary.diskPath, '-C', extractDir], { signal: ctx.signal });
        } catch {
          // Might be a raw single-file .gz (not .tar.gz)
          if (ctx.inputFormat === 'gz') {
            const rawGz = await fsp.readFile(primary.diskPath);
            const inflated = await gunzipAsync(rawGz);
            if (inflated.length > MAX_TOTAL_UNCOMPRESSED_BYTES) {
              throw new Error('Gzip payload exceeded 100 MB safety limit.');
            }
            const innerName = path.basename(primary.originalName, '.gz') || 'extracted-file';
            await fsp.writeFile(safeResolvePath(extractDir, innerName), inflated);
          } else {
            throw new Error('Failed to validate or extract TAR archive.');
          }
        }
      }

      ctx.onProgress(70, `Repacking into ${ctx.outputFormat.toUpperCase()}`);
      if (ctx.outputFormat === 'zip') {
        const outZip = new JSZip();
        await this.addDirToZip(outZip, extractDir, '');
        const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
        await fsp.writeFile(outPath, await outZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
        await verifyNonEmptyFile(outPath);
        return {
          outputPath: outPath,
          outputFormat: 'zip',
          outputFileName: replaceExt(primary.originalName, 'zip'),
          mimeType: 'application/zip',
          warnings,
        };
      }

      const isGz = ctx.outputFormat === 'gz';
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${isGz ? 'tar.gz' : 'tar'}`);
      await safeExecFile('tar', [isGz ? '-czf' : '-cf', outPath, '-C', extractDir, '.'], { signal: ctx.signal });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: isGz ? replaceExt(primary.originalName, 'tar.gz') : replaceExt(primary.originalName, 'tar'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    } finally {
      await fsp.rm(extractDir, { recursive: true, force: true });
    }
  }

  private async addDirToZip(zip: JSZip, dir: string, prefix: string): Promise<void> {
    const items = await fsp.readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.isDirectory()) {
        await this.addDirToZip(zip, fullPath, rel);
      } else if (item.isFile()) {
        zip.file(rel, await fsp.readFile(fullPath));
      }
    }
  }
}
