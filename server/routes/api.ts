import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { CATEGORY_LABELS, FORMAT_CATALOG, TOOL_DIRECTORY } from '../../shared/catalog.ts';
import type { ConversionPreset, UploadedFileRecord, WorkspaceStats } from '../../shared/types.ts';
import { converterRegistry } from '../converters/registry.ts';
import { inspectArchiveFile } from '../converters/archiveConverter.ts';
import { readDocumentContent } from '../converters/documentConverter.ts';
import { safeExecFile } from '../converters/base.ts';
import { jobQueue } from '../queue/jobQueue.ts';
import { attachPersonalWorkspace } from '../security/auth.ts';
import { detectFileFromDisk, getMimeForFormat } from '../security/fileDetector.ts';
import { createRateLimiter } from '../security/rateLimiter.ts';
import { resolvePdfFontBinary } from '../services/fontService.ts';
import {
  UPLOADS_DIR,
  ensureWorkspaceDirs,
  sanitizeDownloadFilename,
  workspaceStore,
} from '../security/storage.ts';

ensureWorkspaceDirs();

const storageEngine = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureWorkspaceDirs();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, `up_${crypto.randomUUID()}`);
  },
});

const uploadMiddleware = multer({
  storage: storageEngine,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB per file for personal use
    files: 50,
  },
});

async function enrichMetadata(
  filePath: string,
  format: string,
  base: Record<string, string | number | boolean | undefined>
): Promise<Record<string, string | number | boolean | undefined>> {
  const meta = { ...base };
  try {
    if (['jpg', 'png', 'webp', 'avif', 'gif', 'tiff', 'svg'].includes(format)) {
      const info = await sharp(filePath).metadata();
      if (info.width) meta.width = info.width;
      if (info.height) meta.height = info.height;
      if (info.space) meta.colorSpace = info.space;
      if (info.density) meta.dpi = info.density;
      if (info.hasAlpha !== undefined) meta.hasAlpha = info.hasAlpha;
    } else if (format === 'pdf') {
      const doc = await PDFDocument.load(await fsp.readFile(filePath), { ignoreEncryption: true });
      meta.pageCount = doc.getPageCount();
      if (doc.getTitle()) meta.title = doc.getTitle();
      if (doc.getAuthor()) meta.author = doc.getAuthor();
      if (doc.getSubject()) meta.subject = doc.getSubject();
    } else if (['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(format)) {
      const wb =
        format === 'csv' || format === 'tsv'
          ? XLSX.read(await fsp.readFile(filePath, 'utf8'), { type: 'string', FS: format === 'tsv' ? '\t' : ',' })
          : XLSX.read(await fsp.readFile(filePath), { type: 'buffer' });
      meta.sheetCount = wb.SheetNames.length;
      meta.sheets = wb.SheetNames.slice(0, 6).join(', ');
    } else if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff', 'mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'].includes(format)) {
      const { stdout } = await safeExecFile(
        'ffprobe',
        ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
        { timeoutMs: 10_000 }
      );
      const parsed = JSON.parse(stdout) as {
        format?: { duration?: string; bit_rate?: string };
        streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; sample_rate?: string; channels?: number }[];
      };
      if (parsed.format?.duration) meta.durationSec = Number(Number(parsed.format.duration).toFixed(2));
      if (parsed.format?.bit_rate) meta.bitrateKbps = Math.round(Number(parsed.format.bit_rate) / 1000);
      const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
      const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
      if (videoStream?.width && videoStream?.height) {
        meta.resolution = `${videoStream.width}x${videoStream.height}`;
        meta.videoCodec = videoStream.codec_name;
      }
      if (audioStream?.codec_name) {
        meta.audioCodec = audioStream.codec_name;
        if (audioStream.sample_rate) meta.sampleRate = Number(audioStream.sample_rate);
      }
    } else if (['zip', 'tar', 'gz'].includes(format)) {
      const entries = await inspectArchiveFile(filePath, format);
      meta.entryCount = entries.length;
    }
  } catch {
    // Metadata enrichment is best-effort
  }
  return meta;
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  const uploadLimiter = createRateLimiter(300, 60_000);
  const convertLimiter = createRateLimiter(500, 60_000);

  router.use(attachPersonalWorkspace);

  // Health overview
  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      adapters: converterRegistry.getAdaptersSummary().length,
    });
  });

  // Dynamic PDF font resolution (matches PDF embedded font name/weight/italic to exact TTF)
  router.get('/fonts/resolve', async (req: Request, res: Response) => {
    try {
      const name = typeof req.query.name === 'string' ? req.query.name : '';
      const weightNum = typeof req.query.weight === 'string' ? Number(req.query.weight) : undefined;
      const italic = String(req.query.italic || '').toLowerCase() === 'true' || req.query.italic === '1';
      const fbRaw = typeof req.query.fallback === 'string' ? req.query.fallback.toLowerCase() : 'helvetica';
      const fallbackCategory = fbRaw === 'times' || fbRaw === 'courier' ? fbRaw : 'helvetica';

      const result = await resolvePdfFontBinary({
        rawName: name,
        weight: Number.isFinite(weightNum) ? weightNum : undefined,
        italic,
        fallbackCategory,
      });

      const safeHeader = (s: string) => s.replace(/[^\x20-\x7E]/g, '').slice(0, 120);
      const isOtf = result.bytes.subarray(0, 4).toString('ascii') === 'OTTO';
      res.setHeader('Content-Type', isOtf ? 'font/opentype' : 'font/ttf');
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.setHeader('X-Resolved-Font-Label', safeHeader(result.label));
      res.setHeader('X-Resolved-Font-Family', safeHeader(result.family));
      res.setHeader('X-Resolved-Font-Weight', String(result.weight));
      res.setHeader('X-Resolved-Font-Italic', String(result.italic));
      res.setHeader('X-Resolved-Font-Source', result.source);
      res.send(result.bytes);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to resolve font binary.' });
    }
  });

  // 1. Supported Formats, Tools & Adapters
  router.get('/conversions/supported', (_req: Request, res: Response) => {
    res.json({
      categories: CATEGORY_LABELS,
      formats: FORMAT_CATALOG,
      tools: TOOL_DIRECTORY,
      adapters: converterRegistry.getAdaptersSummary(),
    });
  });

  // 2. Personal Workspace Preferences & Maintenance
  router.get('/preferences', (_req: Request, res: Response) => {
    res.json({ preferences: workspaceStore.state.preferences });
  });

  router.patch('/preferences', (req: Request, res: Response) => {
    const { retentionMinutes, autoDeleteAfterDownload } = req.body as {
      retentionMinutes?: number;
      autoDeleteAfterDownload?: boolean;
    };
    if (
      typeof retentionMinutes === 'number' &&
      Number.isFinite(retentionMinutes) &&
      retentionMinutes >= 15 &&
      retentionMinutes <= 43200
    ) {
      workspaceStore.state.preferences.retentionMinutes = Math.round(retentionMinutes);
    }
    if (typeof autoDeleteAfterDownload === 'boolean') {
      workspaceStore.state.preferences.autoDeleteAfterDownload = autoDeleteAfterDownload;
    }
    workspaceStore.scheduleSave();
    res.json({ preferences: workspaceStore.state.preferences });
  });

  router.post('/workspace/clear-files', async (_req: Request, res: Response) => {
    const removed = await workspaceStore.clearTemporaryFiles();
    res.json({ removed });
  });

  router.delete('/conversions/history', (_req: Request, res: Response) => {
    const removed = workspaceStore.clearCompletedHistory();
    res.json({ removed });
  });

  // 3. File Upload (single or batch)
  router.post('/files/upload', uploadLimiter, uploadMiddleware.array('files', 50), async (req: Request, res: Response) => {
    const uploaded = (req.files as Express.Multer.File[]) || [];
    if (uploaded.length === 0) {
      res.status(400).json({ error: 'No files were uploaded.' });
      return;
    }

    const ownerId = req.auth!.ownerId;
    const retentionMins = workspaceStore.state.preferences.retentionMinutes || 1440;
    const results: UploadedFileRecord[] = [];
    const rejected: { name: string; reason: string }[] = [];

    for (const file of uploaded) {
      try {
        const detection = await detectFileFromDisk(file.path, file.originalname);
        if (detection.blocked) {
          await fsp.unlink(file.path).catch(() => {});
          rejected.push({ name: file.originalname, reason: detection.blocked });
          continue;
        }
        const enrichedMeta = await enrichMetadata(file.path, detection.format, detection.metadata);
        const fileId = `fil_${crypto.randomUUID().slice(0, 12)}`;
        const record: UploadedFileRecord = {
          id: fileId,
          originalName: sanitizeDownloadFilename(file.originalname),
          detectedFormat: detection.format,
          category: detection.category,
          mimeType: detection.mimeType,
          size: detection.size,
          sha256: detection.sha256,
          uploadedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + retentionMins * 60_000).toISOString(),
          metadata: enrichedMeta,
          ownerId,
          suggestedOutputs: converterRegistry.getSmartSuggestions(detection.format),
        };
        workspaceStore.registerFile(record, file.path);
        results.push(record);
      } catch (err) {
        await fsp.unlink(file.path).catch(() => {});
        rejected.push({
          name: file.originalname,
          reason: err instanceof Error ? err.message : 'Failed to inspect uploaded file.',
        });
      }
    }

    if (results.length === 0 && rejected.length > 0) {
      res.status(400).json({ error: rejected[0].reason, rejected });
      return;
    }

    res.status(201).json({ files: results, rejected });
  });

  // Create real file from inline editor text
  router.post('/files/from-text', uploadLimiter, async (req: Request, res: Response) => {
    try {
      const { filename, content } = req.body as { filename?: string; content?: string };
      if (!filename || typeof content !== 'string') {
        res.status(400).json({ error: 'Filename and text content are required.' });
        return;
      }
      if (Buffer.byteLength(content, 'utf8') > 15 * 1024 * 1024) {
        res.status(400).json({ error: 'Inline content exceeds 15 MB limit.' });
        return;
      }
      const cleanName = sanitizeDownloadFilename(filename);
      const diskPath = path.join(UPLOADS_DIR, `up_${crypto.randomUUID()}`);
      await fsp.writeFile(diskPath, content, 'utf8');
      const detection = await detectFileFromDisk(diskPath, cleanName);
      const enrichedMeta = await enrichMetadata(diskPath, detection.format, detection.metadata);
      const fileId = `fil_${crypto.randomUUID().slice(0, 12)}`;
      const retentionMins = workspaceStore.state.preferences.retentionMinutes || 1440;
      const record: UploadedFileRecord = {
        id: fileId,
        originalName: cleanName,
        detectedFormat: detection.format,
        category: detection.category,
        mimeType: detection.mimeType,
        size: detection.size,
        sha256: detection.sha256,
        uploadedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + retentionMins * 60_000).toISOString(),
        metadata: enrichedMeta,
        ownerId: req.auth!.ownerId,
        suggestedOutputs: converterRegistry.getSmartSuggestions(detection.format),
      };
      workspaceStore.registerFile(record, diskPath);
      res.status(201).json({ file: record });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save editor file.' });
    }
  });

  // List, Get, Delete uploaded files
  router.get('/files', (req: Request, res: Response) => {
    const ownerId = req.auth!.ownerId;
    const files = Object.values(workspaceStore.state.files)
      .filter((f) => f.ownerId === ownerId && !f.id.startsWith('out_') && new Date(f.expiresAt).getTime() > Date.now())
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map((f) => workspaceStore.toPublicFile(f));
    res.json({ files });
  });

  router.get('/files/:id', (req: Request, res: Response) => {
    const rec = workspaceStore.getFileWithDiskPath(req.params.id);
    if (!rec || rec.ownerId !== req.auth!.ownerId) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.json({
      file: workspaceStore.toPublicFile(rec),
      supportedOutputs: converterRegistry.getSupportedOutputs(rec.detectedFormat),
    });
  });

  router.delete('/files/:id', async (req: Request, res: Response) => {
    const rec = workspaceStore.getFileWithDiskPath(req.params.id);
    if (!rec || rec.ownerId !== req.auth!.ownerId) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    await workspaceStore.deleteFile(req.params.id);
    res.json({ deleted: true, id: req.params.id });
  });

  // Safe Preview endpoint (text, spreadsheet rows, archive entries, or media stream)
  router.get('/files/:id/preview', async (req: Request, res: Response) => {
    const rec = workspaceStore.getFileWithDiskPath(req.params.id);
    if (!rec || rec.ownerId !== req.auth!.ownerId) {
      res.status(404).json({ error: 'File not found or expired.' });
      return;
    }

    const mode = String(req.query.mode || 'auto');
    if (mode === 'raw') {
      res.setHeader('Content-Type', rec.mimeType || getMimeForFormat(rec.detectedFormat));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      fs.createReadStream(rec.diskPath).pipe(res);
      return;
    }

    try {
      const fmt = rec.detectedFormat;
      if (['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(fmt)) {
        const wb =
          fmt === 'csv' || fmt === 'tsv'
            ? XLSX.read(await fsp.readFile(rec.diskPath, 'utf8'), { type: 'string', FS: fmt === 'tsv' ? '\t' : ',' })
            : XLSX.read(await fsp.readFile(rec.diskPath), { type: 'buffer' });
        const sheetName = String(req.query.sheet || wb.SheetNames[0]);
        const sheet = wb.Sheets[sheetName] || wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 }).slice(0, 100);
        res.json({
          kind: 'spreadsheet',
          sheets: wb.SheetNames,
          activeSheet: sheetName,
          rows,
          truncated: rows.length >= 100,
        });
        return;
      }

      if (['zip', 'tar', 'gz'].includes(fmt)) {
        const entries = await inspectArchiveFile(rec.diskPath, fmt);
        res.json({ kind: 'archive', entries });
        return;
      }

      if (['docx', 'odt', 'rtf'].includes(fmt)) {
        const docContent = await readDocumentContent(rec.diskPath, fmt);
        const preferred = fmt === 'docx' ? docContent.markdown : docContent.plainText;
        res.json({
          kind: 'text',
          format: fmt,
          content: preferred.slice(0, 120_000),
          truncated: preferred.length > 120_000,
        });
        return;
      }

      if (['json', 'yaml', 'xml', 'toml', 'sql', 'html', 'css', 'js', 'ts', 'md', 'txt', 'srt', 'svg', 'obj', 'stl', 'ply'].includes(fmt)) {
        const raw = await fsp.readFile(rec.diskPath, 'utf8');
        res.json({
          kind: fmt === 'html' ? 'html' : fmt === 'svg' ? 'svg' : 'text',
          format: fmt,
          content: raw.slice(0, 120_000),
          truncated: raw.length > 120_000,
        });
        return;
      }

      if (['jpg', 'png', 'webp', 'avif', 'gif', 'bmp', 'ico', 'tiff'].includes(fmt)) {
        res.json({ kind: 'image', rawUrl: `/api/files/${rec.id}/preview?mode=raw` });
        return;
      }

      if (fmt === 'pdf') {
        res.json({ kind: 'pdf', rawUrl: `/api/files/${rec.id}/preview?mode=raw`, metadata: rec.metadata });
        return;
      }

      if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].includes(fmt)) {
        res.json({ kind: 'audio', rawUrl: `/api/files/${rec.id}/preview?mode=raw`, metadata: rec.metadata });
        return;
      }

      if (['mp4', 'mov', 'webm', 'avi', 'mkv', 'mpeg', '3gp'].includes(fmt)) {
        res.json({ kind: 'video', rawUrl: `/api/files/${rec.id}/preview?mode=raw`, metadata: rec.metadata });
        return;
      }

      res.json({ kind: 'binary', metadata: rec.metadata });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Preview generation failed.' });
    }
  });

  // 4. Conversion Validation, Execution, Batch, Cancel, Retry, History
  router.post('/conversions/validate', (req: Request, res: Response) => {
    const { inputFormat, outputFormat, operation = 'convert' } = req.body as {
      inputFormat?: string;
      outputFormat?: string;
      operation?: string;
    };
    if (!inputFormat || !outputFormat) {
      res.status(400).json({ valid: false, reason: 'inputFormat and outputFormat are required.' });
      return;
    }
    let effectiveOp = operation;
    let adapter = converterRegistry.resolve(inputFormat, outputFormat, effectiveOp);
    if (!adapter && ['zip', 'tar', 'gz'].includes(outputFormat.toLowerCase()) && operation === 'convert') {
      effectiveOp = 'archive-create';
      adapter = converterRegistry.resolve(inputFormat, outputFormat, effectiveOp);
    }
    if (!adapter) {
      res.json({
        valid: false,
        reason: `${inputFormat.toUpperCase()} -> ${outputFormat.toUpperCase()} (${operation}) is not supported by an active engine.`,
      });
      return;
    }
    const matchingTool = TOOL_DIRECTORY.find(
      (t) =>
        (t.inputFormats.includes(inputFormat.toLowerCase()) || t.inputFormats.includes('*')) &&
        (t.outputFormat === outputFormat.toLowerCase() || t.outputFormat === '*') &&
        (t.operation || 'convert') === effectiveOp
    );
    res.json({
      valid: true,
      adapter: adapter.name,
      engine: adapter.engine,
      effectiveOperation: effectiveOp,
      lossWarning: matchingTool?.lossWarning || null,
    });
  });

  router.post('/conversions', convertLimiter, (req: Request, res: Response) => {
    try {
      const {
        inputFileIds,
        inputFileId,
        outputFormat,
        operation = 'convert',
        options = {},
        priority = 'normal',
        renamePattern,
        autoDeleteAfterDownload,
      } = req.body as {
        inputFileIds?: string[];
        inputFileId?: string;
        outputFormat?: string;
        operation?: string;
        options?: Record<string, string | number | boolean | undefined>;
        priority?: 'normal' | 'high';
        renamePattern?: string;
        autoDeleteAfterDownload?: boolean;
      };

      const ids = Array.isArray(inputFileIds) ? inputFileIds : inputFileId ? [inputFileId] : [];
      if (ids.length === 0 || !outputFormat) {
        res.status(400).json({ error: 'inputFileIds and outputFormat are required.' });
        return;
      }

      const prefs = workspaceStore.state.preferences;
      const job = jobQueue.enqueue({
        ownerId: req.auth!.ownerId,
        inputFileIds: ids,
        outputFormat,
        operation,
        options,
        priority: 'high',
        renamePattern,
        autoDeleteAfterDownload: autoDeleteAfterDownload ?? prefs.autoDeleteAfterDownload ?? false,
        retentionMinutes: prefs.retentionMinutes || 1440,
      });

      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to enqueue conversion.' });
    }
  });

  router.post('/batch-conversions', convertLimiter, (req: Request, res: Response) => {
    try {
      const { items, renamePattern, autoDeleteAfterDownload } = req.body as {
        items?: {
          inputFileIds: string[];
          outputFormat: string;
          operation?: string;
          options?: Record<string, string | number | boolean | undefined>;
        }[];
        renamePattern?: string;
        autoDeleteAfterDownload?: boolean;
      };

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'At least one conversion item is required.' });
        return;
      }

      const prefs = workspaceStore.state.preferences;
      const batchId = `bat_${crypto.randomUUID().slice(0, 10)}`;
      const jobs = items.map((item, idx) =>
        jobQueue.enqueue({
          ownerId: req.auth!.ownerId,
          batchId,
          inputFileIds: item.inputFileIds,
          outputFormat: item.outputFormat,
          operation: item.operation || 'convert',
          options: item.options || {},
          priority: 'high',
          renamePattern,
          batchIndex: idx + 1,
          autoDeleteAfterDownload: autoDeleteAfterDownload ?? prefs.autoDeleteAfterDownload ?? false,
          retentionMinutes: prefs.retentionMinutes || 1440,
        })
      );

      res.status(202).json({ batchId, jobs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to enqueue batch conversions.' });
    }
  });

  router.get('/conversions/history', (req: Request, res: Response) => {
    const ownerId = req.auth!.ownerId;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    const allOwned = Object.values(workspaceStore.state.jobs)
      .filter((j) => j.ownerId === ownerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const filtered = statusFilter ? allOwned.filter((j) => j.status === statusFilter) : allOwned;
    const page = filtered.slice(offset, offset + limit);

    const usage = workspaceStore.getStorageUsage();
    const prefs = workspaceStore.state.preferences;
    const stats: WorkspaceStats = {
      totalConversions: allOwned.length,
      completedConversions: allOwned.filter((j) => j.status === 'completed').length,
      failedConversions: allOwned.filter((j) => j.status === 'failed').length,
      activeJobs: allOwned.filter((j) => j.status === 'queued' || j.status === 'processing').length,
      totalBytesSaved: allOwned.reduce((acc, j) => {
        if (j.status === 'completed' && typeof j.outputSize === 'number' && j.inputSize > j.outputSize) {
          return acc + (j.inputSize - j.outputSize);
        }
        return acc;
      }, 0),
      storageUsedBytes: usage.bytes,
      tempFileCount: usage.count,
      retentionMinutes: prefs.retentionMinutes,
      autoDeleteAfterDownload: prefs.autoDeleteAfterDownload,
    };

    res.json({
      jobs: page,
      total: filtered.length,
      stats,
    });
  });

  router.get('/conversions/:jobId', (req: Request, res: Response) => {
    const job = workspaceStore.state.jobs[req.params.jobId];
    if (!job || job.ownerId !== req.auth!.ownerId) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ job });
  });

  router.post('/conversions/:jobId/cancel', (req: Request, res: Response) => {
    try {
      const job = jobQueue.cancel(req.params.jobId, req.auth!.ownerId);
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to cancel job.' });
    }
  });

  router.post('/conversions/:jobId/retry', (req: Request, res: Response) => {
    try {
      const job = jobQueue.retry(req.params.jobId, req.auth!.ownerId);
      res.json({ job });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Unable to retry job.' });
    }
  });

  // 5. Downloads (individual & batch ZIP)
  router.get('/download/:fileId', (req: Request, res: Response) => {
    const rec = workspaceStore.getFileWithDiskPath(req.params.fileId);
    if (!rec || rec.ownerId !== req.auth!.ownerId) {
      res.status(404).json({ error: 'File not found or has expired.' });
      return;
    }

    const safeName = sanitizeDownloadFilename(rec.originalName);
    res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(rec.diskPath);
    stream.on('end', () => {
      const sourceJobId = typeof rec.metadata.sourceJobId === 'string' ? rec.metadata.sourceJobId : '';
      const job = sourceJobId ? workspaceStore.state.jobs[sourceJobId] : undefined;
      if (job?.autoDeleteAfterDownload) {
        workspaceStore.deleteFile(rec.id).catch(() => {});
      }
    });
    stream.pipe(res);
  });

  router.post('/download/batch-zip', async (req: Request, res: Response) => {
    try {
      const { fileIds } = req.body as { fileIds?: string[] };
      if (!Array.isArray(fileIds) || fileIds.length === 0) {
        res.status(400).json({ error: 'fileIds array is required.' });
        return;
      }

      const zip = new JSZip();
      const usedNames = new Set<string>();
      let added = 0;

      for (const id of fileIds) {
        const rec = workspaceStore.getFileWithDiskPath(id);
        if (!rec || rec.ownerId !== req.auth!.ownerId) continue;
        let name = sanitizeDownloadFilename(rec.originalName);
        if (usedNames.has(name)) {
          const ext = path.extname(name);
          const base = path.basename(name, ext);
          name = `${base}-${added + 1}${ext}`;
        }
        usedNames.add(name);
        zip.file(name, await fsp.readFile(rec.diskPath));
        added++;
      }

      if (added === 0) {
        res.status(404).json({ error: 'No retained files were available for ZIP download.' });
        return;
      }

      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="kestrel-results.zip"');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to package ZIP archive.' });
    }
  });

  // 6. Conversion Presets
  router.get('/presets', (req: Request, res: Response) => {
    const ownerId = req.auth!.ownerId;
    const presets = workspaceStore.state.presets.filter((p) => p.ownerId === 'global' || p.ownerId === ownerId);
    res.json({ presets });
  });

  router.post('/presets', (req: Request, res: Response) => {
    const { name, description, category, inputFormat, outputFormat, operation = 'convert', options = {} } = req.body as Partial<ConversionPreset>;
    if (!name || !inputFormat || !outputFormat || !category) {
      res.status(400).json({ error: 'Preset name, category, inputFormat, and outputFormat are required.' });
      return;
    }
    const preset: ConversionPreset = {
      id: `pre_${crypto.randomUUID().slice(0, 10)}`,
      ownerId: req.auth!.ownerId,
      name: String(name).trim().slice(0, 60),
      description: String(description || '').trim().slice(0, 160),
      category,
      inputFormat: inputFormat.toLowerCase(),
      outputFormat: outputFormat.toLowerCase(),
      operation,
      options,
      createdAt: new Date().toISOString(),
    };
    workspaceStore.state.presets.unshift(preset);
    workspaceStore.scheduleSave();
    res.status(201).json({ preset });
  });

  router.delete('/presets/:id', (req: Request, res: Response) => {
    const idx = workspaceStore.state.presets.findIndex(
      (p) => p.id === req.params.id && p.ownerId === req.auth!.ownerId
    );
    if (idx < 0) {
      res.status(404).json({ error: 'Custom preset not found.' });
      return;
    }
    workspaceStore.state.presets.splice(idx, 1);
    workspaceStore.scheduleSave();
    res.json({ deleted: true });
  });

  return router;
}
