import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ConversionJobRecord, UploadedFileRecord } from '../../shared/types.ts';
import { converterRegistry } from '../converters/registry.ts';
import { detectFileFromDisk } from '../security/fileDetector.ts';
import { OUTPUTS_DIR, TEMP_DIR, ensureWorkspaceDirs, workspaceStore } from '../security/storage.ts';

export interface EnqueueJobInput {
  ownerId: string;
  batchId?: string;
  inputFileIds: string[];
  outputFormat: string;
  operation?: string;
  options?: Record<string, string | number | boolean | undefined>;
  priority?: 'normal' | 'high';
  renamePattern?: string;
  batchIndex?: number;
  autoDeleteAfterDownload?: boolean;
  retentionMinutes?: number;
}

class ConversionJobQueue extends EventEmitter {
  private pendingIds: string[] = [];
  private activeControllers = new Map<string, AbortController>();
  private maxConcurrency = 3;

  constructor() {
    super();
    ensureWorkspaceDirs();
  }

  public enqueue(input: EnqueueJobInput): ConversionJobRecord {
    const resolvedInputs = input.inputFileIds.map((id) => {
      const rec = workspaceStore.getFileWithDiskPath(id);
      if (!rec) throw new Error(`Input file "${id}" was not found or has expired.`);
      if (rec.ownerId !== input.ownerId) {
        throw new Error('Unauthorized access to input file.');
      }
      return rec;
    });

    if (resolvedInputs.length === 0) {
      throw new Error('At least one uploaded file is required.');
    }

    const primary = resolvedInputs[0];
    const requestedOp = input.operation || 'convert';
    const targetFormat = input.outputFormat.toLowerCase().replace(/^\./, '');

    // If user wants to bundle any file into zip/gz/tar, automatically route to archive-create if needed
    let effectiveOp = requestedOp;
    let adapter = converterRegistry.resolve(primary.detectedFormat, targetFormat, effectiveOp);
    if (!adapter && ['zip', 'tar', 'gz'].includes(targetFormat) && requestedOp === 'convert') {
      effectiveOp = 'archive-create';
      adapter = converterRegistry.resolve(primary.detectedFormat, targetFormat, effectiveOp);
    }

    if (!adapter) {
      throw new Error(
        `Conversion from ${primary.detectedFormat.toUpperCase()} to ${targetFormat.toUpperCase()} (${requestedOp}) is not supported by an active engine.`
      );
    }

    const jobId = `job_${crypto.randomUUID().slice(0, 12)}`;
    const inputSize = resolvedInputs.reduce((sum, f) => sum + f.size, 0);

    const job: ConversionJobRecord = {
      id: jobId,
      batchId: input.batchId,
      ownerId: input.ownerId,
      inputFileIds: resolvedInputs.map((f) => f.id),
      inputFileNames: resolvedInputs.map((f) => f.originalName),
      inputFormat: primary.detectedFormat,
      outputFormat: targetFormat,
      operation: effectiveOp,
      engine: adapter.engine,
      options: {
        ...(input.options || {}),
        ...(input.renamePattern ? { __renamePattern: input.renamePattern, __batchIndex: input.batchIndex ?? 1 } : {}),
      },
      status: 'queued',
      progress: 5,
      stage: 'Queued for worker execution',
      priority: input.priority || 'normal',
      createdAt: new Date().toISOString(),
      inputSize,
      warnings: [],
      autoDeleteAfterDownload: Boolean(input.autoDeleteAfterDownload),
      retentionMinutes: input.retentionMinutes || 120,
      retries: 0,
    };

    workspaceStore.state.jobs[job.id] = job;
    workspaceStore.scheduleSave();

    if (job.priority === 'high') {
      this.pendingIds.unshift(job.id);
    } else {
      this.pendingIds.push(job.id);
    }

    this.broadcast(job);
    setImmediate(() => this.pump());
    return job;
  }

  public cancel(jobId: string, ownerId: string): ConversionJobRecord {
    const job = workspaceStore.state.jobs[jobId];
    if (!job || job.ownerId !== ownerId) {
      throw new Error('Job not found.');
    }
    if (job.status === 'completed' || job.status === 'cancelled') {
      return job;
    }

    this.pendingIds = this.pendingIds.filter((id) => id !== jobId);
    const controller = this.activeControllers.get(jobId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(jobId);
    }

    job.status = 'cancelled';
    job.stage = 'Cancelled by user';
    job.completedAt = new Date().toISOString();
    workspaceStore.scheduleSave();
    this.broadcast(job);
    return job;
  }

  public retry(jobId: string, ownerId: string): ConversionJobRecord {
    const job = workspaceStore.state.jobs[jobId];
    if (!job || job.ownerId !== ownerId) {
      throw new Error('Job not found.');
    }
    if (job.status === 'processing' || job.status === 'queued') {
      return job;
    }

    job.status = 'queued';
    job.progress = 5;
    job.stage = 'Re-queued for retry';
    job.error = undefined;
    job.warnings = [];
    job.retries += 1;
    workspaceStore.scheduleSave();
    this.pendingIds.push(job.id);
    this.broadcast(job);
    setImmediate(() => this.pump());
    return job;
  }

  private pump(): void {
    while (this.activeControllers.size < this.maxConcurrency && this.pendingIds.length > 0) {
      const nextId = this.pendingIds.shift();
      if (!nextId) break;
      const job = workspaceStore.state.jobs[nextId];
      if (!job || job.status !== 'queued') continue;
      this.executeJob(job).catch(() => {});
    }
  }

  private async executeJob(job: ConversionJobRecord): Promise<void> {
    const controller = new AbortController();
    this.activeControllers.set(job.id, controller);

    const startedMs = Date.now();
    job.status = 'processing';
    job.startedAt = new Date().toISOString();
    job.progress = 12;
    job.stage = 'Validating inputs and planning pipeline';
    workspaceStore.scheduleSave();
    this.broadcast(job);

    try {
      const inputs = job.inputFileIds.map((id) => {
        const rec = workspaceStore.getFileWithDiskPath(id);
        if (!rec) throw new Error('Input file expired before processing could begin.');
        return {
          id: rec.id,
          originalName: rec.originalName,
          diskPath: rec.diskPath,
          format: rec.detectedFormat,
          size: rec.size,
        };
      });

      const adapter = converterRegistry.resolve(job.inputFormat, job.outputFormat, job.operation);
      if (!adapter) {
        throw new Error(`No conversion adapter available for ${job.inputFormat} -> ${job.outputFormat}`);
      }

      const validationError = await adapter.validate({
        jobId: job.id,
        inputs,
        inputFormat: job.inputFormat,
        outputFormat: job.outputFormat,
        operation: job.operation,
        options: job.options,
        outputDir: OUTPUTS_DIR,
        tempDir: TEMP_DIR,
        onProgress: () => {},
        signal: controller.signal,
      });

      if (validationError) {
        throw new Error(validationError);
      }

      const result = await adapter.convert({
        jobId: job.id,
        inputs,
        inputFormat: job.inputFormat,
        outputFormat: job.outputFormat,
        operation: job.operation,
        options: job.options,
        outputDir: OUTPUTS_DIR,
        tempDir: TEMP_DIR,
        onProgress: (percent, stage) => {
          if (job.status !== 'processing') return;
          job.progress = Math.max(15, Math.min(95, percent));
          job.stage = stage;
          this.broadcast(job);
        },
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        await fsp.unlink(result.outputPath).catch(() => {});
        return;
      }

      // Apply optional batch rename pattern (e.g. "{name}_converted" or "asset_{index}")
      let finalOutputName = result.outputFileName;
      const renamePattern = typeof job.options.__renamePattern === 'string' ? job.options.__renamePattern.trim() : '';
      if (renamePattern) {
        const baseName = path.basename(inputs[0].originalName, path.extname(inputs[0].originalName));
        const idx = String(job.options.__batchIndex || 1).padStart(2, '0');
        const ext = path.extname(result.outputFileName);
        const applied = renamePattern
          .replace(/\{name\}/gi, baseName)
          .replace(/\{index\}/gi, idx)
          .replace(/\{format\}/gi, result.outputFormat)
          .replace(/[^\w.\- ()]/g, '_');
        if (applied) {
          finalOutputName = applied.endsWith(ext) ? applied : `${applied}${ext}`;
        }
      }

      // Output validation & registration
      job.progress = 96;
      job.stage = 'Validating generated output';
      this.broadcast(job);

      const detectedOut = await detectFileFromDisk(result.outputPath, finalOutputName);
      const outputFileId = `out_${crypto.randomUUID().slice(0, 12)}`;
      const expiresAt = new Date(Date.now() + (job.retentionMinutes || 120) * 60_000).toISOString();

      const outFileRecord: UploadedFileRecord = {
        id: outputFileId,
        originalName: finalOutputName,
        detectedFormat: result.outputFormat,
        category: detectedOut.category,
        mimeType: result.mimeType || detectedOut.mimeType,
        size: detectedOut.size,
        sha256: detectedOut.sha256,
        uploadedAt: new Date().toISOString(),
        expiresAt,
        metadata: {
          ...detectedOut.metadata,
          ...(result.metadata || {}),
          sourceJobId: job.id,
        },
        ownerId: job.ownerId,
        suggestedOutputs: converterRegistry.getSmartSuggestions(result.outputFormat),
      };

      workspaceStore.registerFile(outFileRecord, result.outputPath);

      job.status = 'completed';
      job.progress = 100;
      job.stage = 'Completed & verified';
      job.completedAt = new Date().toISOString();
      job.durationMs = Date.now() - startedMs;
      job.outputSize = detectedOut.size;
      job.compressionRatio =
        job.inputSize > 0 ? Number((((job.inputSize - detectedOut.size) / job.inputSize) * 100).toFixed(1)) : 0;
      job.outputFileId = outputFileId;
      job.outputFileName = finalOutputName;
      job.outputMimeType = outFileRecord.mimeType;
      job.warnings = result.warnings;
      workspaceStore.scheduleSave();
      this.broadcast(job);
    } catch (err) {
      if (controller.signal.aborted) {
        job.status = 'cancelled';
        job.stage = 'Cancelled by user';
      } else {
        job.status = 'failed';
        job.stage = 'Conversion failed';
        const rawMsg = err instanceof Error ? err.message : 'Unexpected conversion error.';
        // Never leak internal server paths in job errors
        job.error = rawMsg.replace(/\/tmp\/[^\s'"]+/g, '[workspace]').slice(0, 320);
      }
      job.completedAt = new Date().toISOString();
      job.durationMs = Date.now() - startedMs;
      workspaceStore.scheduleSave();
      this.broadcast(job);
    } finally {
      this.activeControllers.delete(job.id);
      setImmediate(() => this.pump());
    }
  }

  private broadcast(job: ConversionJobRecord): void {
    this.emit('job:update', job);
  }
}

export const jobQueue = new ConversionJobQueue();
