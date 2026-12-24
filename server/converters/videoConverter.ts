import fsp from 'node:fs/promises';
import path from 'node:path';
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

const ALLOWED_RESOLUTIONS: Record<string, string> = {
  '1920x1080': '1920:-2',
  '1280x720': '1280:-2',
  '854x480': '854:-2',
  '640x360': '640:-2',
};

const VIDEO_EXTS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'];
const AUDIO_EXTRACT_EXTS = ['mp3', 'wav', 'aac', 'flac', 'ogg'];
const VIDEO_OPS = new Set(['convert', 'compress', 'extract-audio', 'thumbnail', 'extract-frames', 'merge', 'rotate', 'mute', 'speed']);

export class VideoConverter implements ConverterAdapter {
  name = 'VideoConverter';
  engine = 'FFmpeg';
  inputFormats = [...VIDEO_EXTS, 'gif'];
  outputFormats = [...VIDEO_EXTS, 'gif', ...AUDIO_EXTRACT_EXTS, 'png', 'jpg', 'zip'];
  operations = Array.from(VIDEO_OPS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!VIDEO_OPS.has(operation)) return false;
    if (inputFormat === 'gif') {
      return VIDEO_EXTS.includes(outputFormat) && operation === 'convert';
    }
    if (!VIDEO_EXTS.includes(inputFormat)) return false;
    if (operation === 'extract-audio' || AUDIO_EXTRACT_EXTS.includes(outputFormat)) {
      return AUDIO_EXTRACT_EXTS.includes(outputFormat);
    }
    if (operation === 'thumbnail' || outputFormat === 'png' || outputFormat === 'jpg') {
      return outputFormat === 'png' || outputFormat === 'jpg';
    }
    if (operation === 'extract-frames') {
      return outputFormat === 'zip';
    }
    return VIDEO_EXTS.includes(outputFormat) || outputFormat === 'gif';
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'A video or GIF file is required.';
    if (ctx.operation === 'merge' && ctx.inputs.length < 2) {
      return 'Merging videos requires uploading at least 2 video files.';
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 0. Merge multiple videos into one MP4
    if (ctx.operation === 'merge') {
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
      for (const inp of ctx.inputs) {
        args.push('-i', inp.diskPath);
      }
      const scaleParts = ctx.inputs
        .map((_, i) => `[${i}:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}]`)
        .join(';');
      const concatInputs = ctx.inputs.map((_, i) => `[v${i}]`).join('');
      args.push(
        '-filter_complex',
        `${scaleParts};${concatInputs}concat=n=${ctx.inputs.length}:v=1:a=0[outv]`,
        '-map',
        '[outv]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outPath
      );
      ctx.onProgress(40, `Merging ${ctx.inputs.length} video clips via FFmpeg`);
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

    // 1. Extract Audio from Video
    if (ctx.operation === 'extract-audio' || AUDIO_EXTRACT_EXTS.includes(ctx.outputFormat)) {
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      const codecMap: Record<string, string[]> = {
        mp3: ['-c:a', 'libmp3lame', '-b:a', String(ctx.options.bitrate || '192k')],
        wav: ['-c:a', 'pcm_s16le'],
        aac: ['-c:a', 'aac', '-b:a', String(ctx.options.bitrate || '192k')],
        flac: ['-c:a', 'flac'],
        ogg: ['-c:a', 'libvorbis', '-b:a', String(ctx.options.bitrate || '192k')],
      };
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', primary.diskPath, '-vn', ...(codecMap[ctx.outputFormat] || ['-c:a', 'libmp3lame']), outPath];
      ctx.onProgress(40, `Extracting ${ctx.outputFormat.toUpperCase()} audio track via FFmpeg`);
      await safeExecFile('ffmpeg', args, { signal: ctx.signal, timeoutMs: 90_000 });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 2. Capture Thumbnail (PNG/JPG)
    if (ctx.operation === 'thumbnail' || ctx.outputFormat === 'png' || ctx.outputFormat === 'jpg') {
      const ts = Math.max(0, Number(ctx.options.timestamp || 0));
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      ctx.onProgress(40, `Capturing video thumbnail at ${ts}s`);
      await safeExecFile(
        'ffmpeg',
        ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(ts), '-i', primary.diskPath, '-frames:v', '1', outPath],
        { signal: ctx.signal, timeoutMs: 45_000 }
      );
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-thumb'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 3. Extract Video Frames to ZIP
    if (ctx.operation === 'extract-frames') {
      const workDir = path.join(ctx.tempDir, `vframes_${ctx.jobId}`);
      await fsp.mkdir(workDir, { recursive: true });
      const fps = Math.max(0.2, Math.min(5, Number(ctx.options.fps || 1)));
      ctx.onProgress(30, `Extracting frames at ${fps} fps`);
      await safeExecFile(
        'ffmpeg',
        ['-y', '-hide_banner', '-loglevel', 'error', '-i', primary.diskPath, '-vf', `fps=${fps}`, '-frames:v', '30', path.join(workDir, 'frame-%03d.png')],
        { signal: ctx.signal, timeoutMs: 60_000 }
      );
      const frames = (await fsp.readdir(workDir)).filter((f) => f.endsWith('.png')).sort();
      if (frames.length === 0) throw new Error('No video frames were extracted.');
      const zip = new JSZip();
      for (const f of frames) zip.file(f, await fsp.readFile(path.join(workDir, f)));
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await fsp.rm(workDir, { recursive: true, force: true });
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', '-frames'),
        mimeType: 'application/zip',
        warnings,
      };
    }

    // 4. Mute Video (strip audio)
    if (ctx.operation === 'mute') {
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      ctx.onProgress(45, 'Removing audio track from video');
      await safeExecFile(
        'ffmpeg',
        ['-y', '-hide_banner', '-loglevel', 'error', '-i', primary.diskPath, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', outPath],
        { signal: ctx.signal, timeoutMs: 90_000 }
      );
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-muted'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // 5. Video -> GIF or Video/GIF -> Video (including rotate & speed)
    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];

    const trimStart = Number(ctx.options.trimStart || 0);
    if (trimStart > 0 && Number.isFinite(trimStart)) args.push('-ss', String(trimStart));
    args.push('-i', primary.diskPath);
    const trimDuration = Number(ctx.options.trimDuration || 0);
    if (trimDuration > 0 && Number.isFinite(trimDuration)) args.push('-t', String(trimDuration));

    const filters: string[] = [];
    if (ctx.operation === 'rotate') {
      const angle = Number(ctx.options.angle || 90);
      if (angle === 90) filters.push('transpose=1');
      else if (angle === 180) filters.push('transpose=2,transpose=2');
      else if (angle === 270) filters.push('transpose=2');
    }
    if (ctx.operation === 'speed') {
      const speed = Math.max(0.5, Math.min(2.0, Number(ctx.options.speed || 1.5)));
      filters.push(`setpts=${(1 / speed).toFixed(3)}*PTS`);
    }

    const resKey = String(ctx.options.resolution || 'original');
    if (ALLOWED_RESOLUTIONS[resKey]) {
      filters.push(`scale=${ALLOWED_RESOLUTIONS[resKey]}`);
    }
    const fps = Number(ctx.options.fps || 0);
    if (fps > 0 && fps <= 60) {
      filters.push(`fps=${fps}`);
    }

    if (ctx.outputFormat === 'gif') {
      const gifFps = fps > 0 ? Math.min(20, fps) : 12;
      const gifScale = ALLOWED_RESOLUTIONS[resKey] || '480:-1:flags=lanczos';
      args.push('-vf', `fps=${gifFps},scale=${gifScale},split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`);
      args.push('-loop', '0', outPath);
    } else {
      if (ctx.inputFormat === 'gif') {
        filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
      }
      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }
      const crf = Math.max(18, Math.min(35, Number(ctx.options.crf || (ctx.operation === 'compress' ? 28 : 23))));
      if (ctx.operation === 'speed') {
        const speed = Math.max(0.5, Math.min(2.0, Number(ctx.options.speed || 1.5)));
        args.push('-af', `atempo=${speed}`);
      }
      if (ctx.outputFormat === 'webm') {
        args.push('-c:v', 'libvpx', '-crf', String(crf), '-b:v', '1M', '-c:a', 'libvorbis');
      } else if (ctx.outputFormat === '3gp') {
        args.push('-c:v', 'mpeg4', '-s', '352x288', '-c:a', 'aac', '-ar', '8000', '-ac', '1');
      } else if (ctx.outputFormat === 'mpeg') {
        args.push('-c:v', 'mpeg2video', '-q:v', '4', '-c:a', 'mp2');
      } else if (ctx.outputFormat === 'avi') {
        args.push('-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame');
      } else {
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac');
        if (ctx.outputFormat === 'mp4') args.push('-movflags', '+faststart');
      }
      args.push(outPath);
    }

    ctx.onProgress(40, `Encoding ${ctx.outputFormat.toUpperCase()} video stream via FFmpeg`);
    await safeExecFile('ffmpeg', args, { signal: ctx.signal, timeoutMs: 120_000 });
    await verifyNonEmptyFile(outPath);

    const suffix = ['rotate', 'speed'].includes(ctx.operation) ? `-${ctx.operation}` : '';
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat, suffix),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
    };
  }
}
