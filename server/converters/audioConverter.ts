import path from 'node:path';
import {
  replaceExt,
  safeExecFile,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

const ALLOWED_BITRATES = new Set(['64k', '96k', '128k', '160k', '192k', '256k', '320k']);
const ALLOWED_SAMPLE_RATES = new Set(['22050', '44100', '48000']);

const CODEC_BY_FORMAT: Record<string, string[]> = {
  mp3: ['-c:a', 'libmp3lame'],
  wav: ['-c:a', 'pcm_s16le'],
  flac: ['-c:a', 'flac'],
  aac: ['-c:a', 'aac'],
  m4a: ['-c:a', 'aac', '-f', 'ipod'],
  ogg: ['-c:a', 'libvorbis'],
  opus: ['-c:a', 'libopus'],
  aiff: ['-c:a', 'pcm_s16be'],
};

const AUDIO_OPS = new Set(['convert', 'compress', 'merge', 'volume', 'speed', 'fade', 'remove-silence', 'reduce-noise']);

export class AudioConverter implements ConverterAdapter {
  name = 'AudioConverter';
  engine = 'FFmpeg';
  inputFormats = ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'];
  outputFormats = ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'];
  operations = Array.from(AUDIO_OPS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!AUDIO_OPS.has(operation)) return false;
    return this.inputFormats.includes(inputFormat) && this.outputFormats.includes(outputFormat);
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'An audio file is required.';
    if (ctx.operation === 'merge' && ctx.inputs.length < 2) {
      return 'Merging audio requires uploading at least 2 audio files.';
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];
    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    const codecArgs = CODEC_BY_FORMAT[ctx.outputFormat] || ['-c:a', 'aac'];

    // 1. Merge multiple audio clips via FFmpeg concat filter
    if (ctx.operation === 'merge') {
      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
      for (const inp of ctx.inputs) {
        args.push('-i', inp.diskPath);
      }
      const filterInputs = ctx.inputs.map((_, idx) => `[${idx}:a]`).join('');
      args.push(
        '-filter_complex',
        `${filterInputs}concat=n=${ctx.inputs.length}:v=0:a=1[outa]`,
        '-map',
        '[outa]',
        ...codecArgs,
        '-b:a',
        '192k',
        outPath
      );
      ctx.onProgress(40, `Merging ${ctx.inputs.length} audio tracks via FFmpeg`);
      await safeExecFile('ffmpeg', args, { signal: ctx.signal, timeoutMs: 120_000 });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-merged'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];

    const trimStart = Number(ctx.options.trimStart || 0);
    if (trimStart > 0 && Number.isFinite(trimStart)) {
      args.push('-ss', String(trimStart));
    }

    args.push('-i', primary.diskPath);

    const trimDuration = Number(ctx.options.trimDuration || 0);
    if (trimDuration > 0 && Number.isFinite(trimDuration)) {
      args.push('-t', String(trimDuration));
    }

    args.push('-vn');

    // Audio filter chain
    const af: string[] = [];
    if (ctx.options.normalize) af.push('loudnorm');
    if (ctx.operation === 'volume') {
      const db = Math.max(-20, Math.min(20, Number(ctx.options.volumeDb ?? 6)));
      af.push(`volume=${db}dB`);
    } else if (ctx.operation === 'speed') {
      const speed = Math.max(0.5, Math.min(2.0, Number(ctx.options.speed || 1.25)));
      af.push(`atempo=${speed}`);
    } else if (ctx.operation === 'fade') {
      const fadeIn = Math.max(0, Math.min(30, Number(ctx.options.fadeInSec ?? 2)));
      const fadeOut = Math.max(0, Math.min(30, Number(ctx.options.fadeOutSec ?? 2)));
      if (fadeIn > 0) af.push(`afade=t=in:st=0:d=${fadeIn}`);
      if (fadeOut > 0) {
        let durSec = 0;
        try {
          const probe = await safeExecFile(
            'ffprobe',
            ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', primary.diskPath],
            { timeoutMs: 10_000 }
          );
          durSec = parseFloat(probe.stdout.trim()) || 0;
        } catch {
          durSec = 0;
        }
        if (durSec > fadeOut) {
          af.push(`afade=t=out:st=${Math.max(0, durSec - fadeOut).toFixed(2)}:d=${fadeOut}`);
        }
      }
    } else if (ctx.operation === 'remove-silence') {
      af.push('silenceremove=stop_periods=-1:stop_duration=0.6:stop_threshold=-40dB');
    } else if (ctx.operation === 'reduce-noise') {
      af.push('afftdn=nf=-25');
    }

    if (af.length > 0) {
      args.push('-af', af.join(','));
    }

    args.push(...codecArgs);

    const bitrateRaw = String(ctx.options.bitrate || (ctx.operation === 'compress' ? '128k' : '192k'));
    if (ALLOWED_BITRATES.has(bitrateRaw) && !['wav', 'flac', 'aiff'].includes(ctx.outputFormat)) {
      args.push('-b:a', bitrateRaw);
    }

    const srRaw = String(ctx.options.sampleRate || '44100');
    if (ALLOWED_SAMPLE_RATES.has(srRaw)) {
      args.push('-ar', ctx.outputFormat === 'opus' ? '48000' : srRaw);
    }

    const channels = String(ctx.options.channels || '2');
    if (channels === '1' || channels === '2') {
      args.push('-ac', channels);
    }

    args.push(outPath);

    ctx.onProgress(35, `Processing audio (${ctx.operation}) to ${ctx.outputFormat.toUpperCase()} via FFmpeg`);
    await safeExecFile('ffmpeg', args, { signal: ctx.signal, timeoutMs: 90_000 });
    await verifyNonEmptyFile(outPath);

    const suffix = ctx.operation === 'convert' ? '' : `-${ctx.operation}`;
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat, suffix),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
    };
  }
}
