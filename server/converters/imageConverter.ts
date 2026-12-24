import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import JSZip from 'jszip';
import {
  escapeXml,
  replaceExt,
  safeExecFile,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

const SHARP_OUTPUTS = new Set(['jpg', 'png', 'webp', 'avif', 'gif', 'tiff']);
const IMAGEMAGICK_FORMATS = new Set(['bmp', 'ico']);

export class ImageConverter implements ConverterAdapter {
  name = 'ImageConverter';
  engine = 'Sharp + ImageMagick';
  inputFormats = ['jpg', 'png', 'webp', 'avif', 'gif', 'svg', 'bmp', 'tiff', 'ico'];
  outputFormats = ['jpg', 'png', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'ico', 'zip', 'json'];
  operations = ['convert', 'compress', 'extract-frames', 'watermark', 'adjust', 'collage', 'color-palette'];

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (operation === 'upscale') return false;
    if (operation === 'extract-frames') {
      return inputFormat === 'gif' && outputFormat === 'zip';
    }
    if (operation === 'color-palette') {
      return this.inputFormats.includes(inputFormat) && outputFormat === 'json';
    }
    if (operation === 'collage') {
      return this.inputFormats.includes(inputFormat) && ['png', 'jpg', 'webp'].includes(outputFormat);
    }
    if (!this.operations.includes(operation)) return false;
    if (!this.inputFormats.includes(inputFormat)) return false;
    return this.outputFormats.includes(outputFormat) && !['zip', 'json'].includes(outputFormat);
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'An image file is required.';
    if (ctx.operation === 'collage' && ctx.inputs.length < 2) {
      return 'Creating a collage requires uploading at least 2 images.';
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 1. Extract GIF frames -> ZIP of PNGs via ImageMagick
    if (ctx.operation === 'extract-frames' && ctx.inputFormat === 'gif') {
      const workDir = path.join(ctx.tempDir, `gif_${ctx.jobId}`);
      await fsp.mkdir(workDir, { recursive: true });
      ctx.onProgress(30, 'Extracting animated GIF frames');
      await safeExecFile('convert', ['-coalesce', primary.diskPath, path.join(workDir, 'frame-%04d.png')], {
        signal: ctx.signal,
      });
      const frames = (await fsp.readdir(workDir)).filter((f) => f.endsWith('.png')).sort();
      if (frames.length === 0) throw new Error('No frames could be extracted from the GIF.');
      const zip = new JSZip();
      for (const f of frames) {
        zip.file(f, await fsp.readFile(path.join(workDir, f)));
      }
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

    // 2. Extract Color Palette -> JSON swatches
    if (ctx.operation === 'color-palette') {
      ctx.onProgress(35, 'Sampling dominant colors');
      const { data, info } = await sharp(primary.diskPath)
        .resize(64, 64, { fit: 'inside' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
      for (let i = 0; i < data.length; i += 3) {
        const r = Math.round(data[i] / 24) * 24;
        const g = Math.round(data[i + 1] / 24) * 24;
        const b = Math.round(data[i + 2] / 24) * 24;
        const key = `${r},${g},${b}`;
        const existing = buckets.get(key);
        if (existing) existing.count += 1;
        else buckets.set(key, { r: Math.min(255, r), g: Math.min(255, g), b: Math.min(255, b), count: 1 });
      }
      const totalPixels = info.width * info.height || 1;
      const swatches = Array.from(buckets.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 8)
        .map((c) => {
          const hex = `#${[c.r, c.g, c.b].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
          return {
            hex,
            rgb: `rgb(${c.r}, ${c.g}, ${c.b})`,
            coveragePercent: Number(((c.count / totalPixels) * 100).toFixed(1)),
          };
        });

      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.json`);
      await fsp.writeFile(
        outPath,
        JSON.stringify({ source: primary.originalName, dominantColors: swatches }, null, 2),
        'utf8'
      );
      return {
        outputPath: outPath,
        outputFormat: 'json',
        outputFileName: replaceExt(primary.originalName, 'json', '-palette'),
        mimeType: 'application/json',
        warnings,
      };
    }

    // 3. Merge Images / Collage
    if (ctx.operation === 'collage') {
      ctx.onProgress(30, `Composing ${ctx.inputs.length} images into collage`);
      const direction = String(ctx.options.direction || 'horizontal');
      const decoded: { buf: Buffer; width: number; height: number }[] = [];
      for (const inp of ctx.inputs) {
        const buf = await sharp(inp.diskPath).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        const meta = await sharp(buf).metadata();
        decoded.push({ buf, width: meta.width || 400, height: meta.height || 400 });
      }
      const gap = 12;
      const totalW =
        direction === 'vertical'
          ? Math.max(...decoded.map((d) => d.width))
          : decoded.reduce((sum, d) => sum + d.width, 0) + gap * (decoded.length - 1);
      const totalH =
        direction === 'vertical'
          ? decoded.reduce((sum, d) => sum + d.height, 0) + gap * (decoded.length - 1)
          : Math.max(...decoded.map((d) => d.height));

      let offset = 0;
      const composites: OverlayOptions[] = decoded.map((d) => {
        const entry =
          direction === 'vertical'
            ? { input: d.buf, left: Math.round((totalW - d.width) / 2), top: offset }
            : { input: d.buf, left: offset, top: Math.round((totalH - d.height) / 2) };
        offset += (direction === 'vertical' ? d.height : d.width) + gap;
        return entry;
      });

      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      let canvas = sharp({
        create: { width: Math.max(1, totalW), height: Math.max(1, totalH), channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
      }).composite(composites);
      if (ctx.outputFormat === 'jpg') canvas = canvas.jpeg({ quality: 88 });
      else if (ctx.outputFormat === 'webp') canvas = canvas.webp({ quality: 88 });
      else canvas = canvas.png();
      await canvas.toFile(outPath);
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(primary.originalName, ctx.outputFormat, '-collage'),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    }

    // Prepare intermediate PNG if input is ICO or BMP
    let sourcePath = primary.diskPath;
    let cleanupIntermediate: string | null = null;
    if (IMAGEMAGICK_FORMATS.has(ctx.inputFormat)) {
      ctx.onProgress(20, `Decoding ${ctx.inputFormat.toUpperCase()} via ImageMagick`);
      cleanupIntermediate = path.join(ctx.tempDir, `${ctx.jobId}-decoded.png`);
      await safeExecFile('convert', [`${primary.diskPath}[0]`, cleanupIntermediate], { signal: ctx.signal });
      sourcePath = cleanupIntermediate;
    }

    try {
      ctx.onProgress(35, 'Applying image transformations');
      const dpi = Number(ctx.options.dpi || 0);
      const sharpOpts = ctx.inputFormat === 'svg' && dpi >= 72 ? { density: Math.min(600, dpi) } : {};
      let pipeline = sharp(sourcePath, sharpOpts);

      const rotate = Number(ctx.options.rotate || 0);
      if ([90, 180, 270].includes(rotate)) pipeline = pipeline.rotate(rotate);
      if (ctx.options.flipV) pipeline = pipeline.flip();
      if (ctx.options.flipH) pipeline = pipeline.flop();

      // Crop if specified
      const cropLeft = Number(ctx.options.cropLeft || 0);
      const cropTop = Number(ctx.options.cropTop || 0);
      const cropWidth = Number(ctx.options.cropWidth || 0);
      const cropHeight = Number(ctx.options.cropHeight || 0);
      if (cropWidth > 0 && cropHeight > 0) {
        const meta = await sharp(sourcePath).metadata();
        const maxW = meta.width || cropWidth;
        const maxH = meta.height || cropHeight;
        const left = Math.max(0, Math.min(maxW - 1, Math.round(cropLeft)));
        const top = Math.max(0, Math.min(maxH - 1, Math.round(cropTop)));
        const width = Math.max(1, Math.min(maxW - left, Math.round(cropWidth)));
        const height = Math.max(1, Math.min(maxH - top, Math.round(cropHeight)));
        pipeline = pipeline.extract({ left, top, width, height });
      }

      // Resize if specified
      const targetWidth = Number(ctx.options.width || 0);
      const targetHeight = Number(ctx.options.height || 0);
      if (targetWidth > 0 || targetHeight > 0) {
        pipeline = pipeline.resize({
          width: targetWidth > 0 ? Math.min(10000, Math.round(targetWidth)) : undefined,
          height: targetHeight > 0 ? Math.min(10000, Math.round(targetHeight)) : undefined,
          fit: 'inside',
          withoutEnlargement: false,
        });
      }

      // Adjust & Filter operations
      if (ctx.operation === 'adjust') {
        const brightness = Math.max(0.2, Math.min(3, Number(ctx.options.brightness || 100) / 100));
        const saturation = Math.max(0, Math.min(3, Number(ctx.options.saturation ?? 100) / 100));
        pipeline = pipeline.modulate({ brightness, saturation });
        const filter = String(ctx.options.filter || 'none');
        if (filter === 'grayscale') pipeline = pipeline.grayscale();
        else if (filter === 'sepia') pipeline = pipeline.recomb([[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]]);
        else if (filter === 'blur') pipeline = pipeline.blur(3);
        else if (filter === 'sharpen') pipeline = pipeline.sharpen();
        else if (filter === 'negate') pipeline = pipeline.negate({ alpha: false });
      }

      // Watermark overlay via SVG composite
      if (ctx.operation === 'watermark') {
        const wmText = String(ctx.options.watermarkText || '© Kestrel').slice(0, 80);
        const opacity = Math.max(0.1, Math.min(0.95, Number(ctx.options.opacity || 40) / 100));
        const { data: tmpBuf, info } = await pipeline.png().toBuffer({ resolveWithObject: true });
        const fontSize = Math.max(18, Math.min(72, Math.round(info.width / Math.max(wmText.length * 0.9, 8))));
        const svg = Buffer.from(
          `<svg width="${info.width}" height="${info.height}" xmlns="http://www.w3.org/2000/svg">
            <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle"
              font-family="sans-serif" font-weight="700" font-size="${fontSize}"
              fill="rgba(255,255,255,${opacity})" stroke="rgba(17,19,24,${opacity * 0.75})" stroke-width="1.5"
              transform="rotate(-24 ${info.width / 2} ${info.height / 2})">${escapeXml(wmText)}</text>
          </svg>`
        );
        pipeline = sharp(tmpBuf).composite([{ input: svg, top: 0, left: 0 }]);
      }

      // Optional near-white background removal for transparent PNG
      if (ctx.options.makeTransparent && ctx.outputFormat === 'png') {
        const threshold = Math.max(160, Math.min(254, Number(ctx.options.threshold || 242)));
        const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] >= threshold && data[i + 1] >= threshold && data[i + 2] >= threshold) {
            data[i + 3] = 0;
          }
        }
        pipeline = sharp(data, {
          raw: { width: info.width, height: info.height, channels: 4 },
        });
      }

      if (dpi >= 36 && dpi <= 1200) {
        pipeline = pipeline.withMetadata({ density: Math.round(dpi) });
      } else if (ctx.options.stripMetadata === false) {
        pipeline = pipeline.withMetadata();
      }

      const quality = Math.max(10, Math.min(100, Number(ctx.options.quality || (ctx.operation === 'compress' ? 75 : 85))));
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
      ctx.onProgress(70, `Encoding ${ctx.outputFormat.toUpperCase()} output`);

      if (SHARP_OUTPUTS.has(ctx.outputFormat)) {
        if (ctx.outputFormat === 'jpg') {
          pipeline = pipeline.flatten({ background: { r: 255, g: 255, b: 255 } }).jpeg({ quality, mozjpeg: true });
        } else if (ctx.outputFormat === 'png') {
          pipeline = pipeline.png({ compressionLevel: 9, palette: ctx.operation === 'compress', quality });
        } else if (ctx.outputFormat === 'webp') {
          pipeline = pipeline.webp({ quality });
        } else if (ctx.outputFormat === 'avif') {
          pipeline = pipeline.avif({ quality: Math.min(quality, 80) });
        } else if (ctx.outputFormat === 'gif') {
          pipeline = pipeline.gif();
        } else if (ctx.outputFormat === 'tiff') {
          pipeline = pipeline.tiff({ quality });
        }
        await pipeline.toFile(outPath);
      } else if (ctx.outputFormat === 'ico') {
        const tmpPng = path.join(ctx.tempDir, `${ctx.jobId}-ico.png`);
        await pipeline.resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(tmpPng);
        await safeExecFile('convert', [tmpPng, '-define', 'icon:auto-resize=256,128,64,48,32,16', outPath], {
          signal: ctx.signal,
        });
        await fsp.unlink(tmpPng).catch(() => {});
      } else if (ctx.outputFormat === 'bmp') {
        const tmpPng = path.join(ctx.tempDir, `${ctx.jobId}-bmp.png`);
        await pipeline.png().toFile(tmpPng);
        await safeExecFile('convert', [tmpPng, `BMP3:${outPath}`], { signal: ctx.signal });
        await fsp.unlink(tmpPng).catch(() => {});
      } else {
        throw new Error(`Unsupported target image format: ${ctx.outputFormat}`);
      }

      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: ctx.outputFormat,
        outputFileName: replaceExt(
          primary.originalName,
          ctx.outputFormat,
          ctx.operation === 'compress' ? '-compressed' : ''
        ),
        mimeType: getMimeForFormat(ctx.outputFormat),
        warnings,
      };
    } finally {
      if (cleanupIntermediate) await fsp.unlink(cleanupIntermediate).catch(() => {});
    }
  }
}
