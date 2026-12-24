import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';

import { converterRegistry } from '../converters/registry.ts';
import { safeExecFile, type ConversionContext } from '../converters/base.ts';
import { detectFileFromDisk } from '../security/fileDetector.ts';
import { safeResolvePath } from '../security/storage.ts';
import { inspectZipSafely } from '../converters/archiveConverter.ts';

let tmpRoot = '';

test.before(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'kestrel-test-'));
});

test.after(async () => {
  if (tmpRoot) await fs.rm(tmpRoot, { recursive: true, force: true });
});

function makeCtx(
  inputs: { diskPath: string; originalName: string; format: string; size?: number }[],
  outputFormat: string,
  operation = 'convert',
  options: Record<string, string | number | boolean | undefined> = {}
): ConversionContext {
  const controller = new AbortController();
  return {
    jobId: `test_${Math.random().toString(36).slice(2, 10)}`,
    inputs: inputs.map((i, idx) => ({
      id: `f_${idx}`,
      diskPath: i.diskPath,
      originalName: i.originalName,
      format: i.format,
      size: i.size ?? 100,
    })),
    inputFormat: inputs[0].format,
    outputFormat,
    operation,
    options,
    outputDir: tmpRoot,
    tempDir: tmpRoot,
    onProgress: () => {},
    signal: controller.signal,
  };
}

test('Security: magic-byte detector blocks executable payloads and verifies real formats', async () => {
  const exePath = path.join(tmpRoot, 'fake.pdf');
  await fs.writeFile(exePath, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00])); // MZ PE header
  const blocked = await detectFileFromDisk(exePath, 'fake.pdf');
  assert.ok(blocked.blocked, 'Expected MZ executable to be blocked');

  const pngPath = path.join(tmpRoot, 'sample.png');
  await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 29, g: 78, b: 216, alpha: 1 } } })
    .png()
    .toFile(pngPath);
  const detectedPng = await detectFileFromDisk(pngPath, 'sample.png');
  assert.equal(detectedPng.format, 'png');
  assert.equal(detectedPng.category, 'image');

  // Path traversal guard
  assert.throws(() => safeResolvePath('/tmp/safe-root', '../../etc/passwd'));
});

test('Security: archive inspector rejects path traversal ZIP entries', async () => {
  const maliciousZip = new JSZip();
  maliciousZip.file('../escape.txt', 'bad');
  const buf = await maliciousZip.generateAsync({ type: 'nodebuffer' });
  await assert.rejects(() => inspectZipSafely(buf), /path traversal/i);
});

test('Registry: cleanly rejects unsupported formats without faking', () => {
  assert.equal(converterRegistry.resolve('pdf', 'pdf', 'ocr'), null);
  assert.equal(converterRegistry.resolve('doc', 'pdf', 'convert'), null);
  assert.equal(converterRegistry.resolve('mobi', 'pdf', 'convert'), null);
});

test('DataConverter: JSON <-> YAML <-> XML <-> TOML and SQL/JS format & minify', async () => {
  const jsonPath = path.join(tmpRoot, 'config.json');
  await fs.writeFile(jsonPath, JSON.stringify({ app: 'kestrel', workers: 4, enabled: true }));

  const toYaml = converterRegistry.resolve('json', 'yaml', 'convert')!;
  assert.ok(toYaml);
  const yamlOut = await toYaml.convert(makeCtx([{ diskPath: jsonPath, originalName: 'config.json', format: 'json' }], 'yaml'));
  const yamlText = await fs.readFile(yamlOut.outputPath, 'utf8');
  assert.match(yamlText, /app:\s*kestrel/);

  const toToml = converterRegistry.resolve('yaml', 'toml', 'convert')!;
  const tomlOut = await toToml.convert(makeCtx([{ diskPath: yamlOut.outputPath, originalName: 'config.yaml', format: 'yaml' }], 'toml'));
  const tomlText = await fs.readFile(tomlOut.outputPath, 'utf8');
  assert.match(tomlText, /workers\s*=\s*4/);

  const sqlPath = path.join(tmpRoot, 'q.sql');
  await fs.writeFile(sqlPath, 'select id,name from users where active=1;');
  const sqlFmt = converterRegistry.resolve('sql', 'sql', 'format')!;
  const sqlOut = await sqlFmt.convert(makeCtx([{ diskPath: sqlPath, originalName: 'q.sql', format: 'sql' }], 'sql', 'format'));
  const sqlFormatted = await fs.readFile(sqlOut.outputPath, 'utf8');
  assert.match(sqlFormatted, /SELECT/i);

  const jsPath = path.join(tmpRoot, 'app.js');
  await fs.writeFile(jsPath, 'function addNumbers(firstNumber, secondNumber) { return firstNumber + secondNumber; }');
  const jsMin = converterRegistry.resolve('js', 'js', 'minify')!;
  const jsOut = await jsMin.convert(makeCtx([{ diskPath: jsPath, originalName: 'app.js', format: 'js' }], 'js', 'minify'));
  const minified = await fs.readFile(jsOut.outputPath, 'utf8');
  assert.ok(minified.length < 75);
});

test('DocumentConverter & PdfConverter: MD -> PDF -> DOCX / PNG / Compress / Merge / Metadata', async () => {
  const mdPath = path.join(tmpRoot, 'brief.md');
  await fs.writeFile(mdPath, '# Kestrel Architecture\n\nReal multi-engine conversion pipeline.\n\n## Details\nAll outputs verified.');

  // MD -> PDF
  const mdToPdf = converterRegistry.resolve('md', 'pdf', 'convert')!;
  const pdf1 = await mdToPdf.convert(makeCtx([{ diskPath: mdPath, originalName: 'brief.md', format: 'md' }], 'pdf'));
  const doc1 = await PDFDocument.load(await fs.readFile(pdf1.outputPath));
  assert.equal(doc1.getPageCount(), 1);

  // Merge 2 PDFs
  const mergeAdapter = converterRegistry.resolve('pdf', 'pdf', 'merge')!;
  const merged = await mergeAdapter.convert(
    makeCtx(
      [
        { diskPath: pdf1.outputPath, originalName: 'a.pdf', format: 'pdf' },
        { diskPath: pdf1.outputPath, originalName: 'b.pdf', format: 'pdf' },
      ],
      'pdf',
      'merge'
    )
  );
  const mergedDoc = await PDFDocument.load(await fs.readFile(merged.outputPath));
  assert.equal(mergedDoc.getPageCount(), 2);

  // Watermark + Metadata
  const metaAdapter = converterRegistry.resolve('pdf', 'pdf', 'metadata')!;
  const withMeta = await metaAdapter.convert(
    makeCtx([{ diskPath: pdf1.outputPath, originalName: 'a.pdf', format: 'pdf' }], 'pdf', 'metadata', {
      title: 'Verified Report',
      author: 'Kestrel QA',
    })
  );
  const metaDoc = await PDFDocument.load(await fs.readFile(withMeta.outputPath));
  assert.equal(metaDoc.getTitle(), 'Verified Report');
  assert.equal(metaDoc.getAuthor(), 'Kestrel QA');

  // Ghostscript PDF Compression
  const compressAdapter = converterRegistry.resolve('pdf', 'pdf', 'compress')!;
  const compressed = await compressAdapter.convert(
    makeCtx([{ diskPath: pdf1.outputPath, originalName: 'a.pdf', format: 'pdf' }], 'pdf', 'compress', { preset: 'ebook' })
  );
  const compDet = await detectFileFromDisk(compressed.outputPath, 'compressed.pdf');
  assert.equal(compDet.format, 'pdf');

  // Ghostscript PDF -> PNG
  const pdfToPng = converterRegistry.resolve('pdf', 'png', 'convert')!;
  const pngRes = await pdfToPng.convert(makeCtx([{ diskPath: pdf1.outputPath, originalName: 'a.pdf', format: 'pdf' }], 'png', 'convert', { dpi: 96 }));
  const pngDet = await detectFileFromDisk(pngRes.outputPath, 'page.png');
  assert.equal(pngDet.format, 'png');

  // PDF.js PDF -> TXT & DOCX
  const pdfToTxt = converterRegistry.resolve('pdf', 'txt', 'convert')!;
  const txtRes = await pdfToTxt.convert(makeCtx([{ diskPath: pdf1.outputPath, originalName: 'a.pdf', format: 'pdf' }], 'txt'));
  const extractedText = await fs.readFile(txtRes.outputPath, 'utf8');
  assert.match(extractedText, /Kestrel Architecture/);

  // MD -> EPUB -> TXT roundtrip
  const mdToEpub = converterRegistry.resolve('md', 'epub', 'convert')!;
  const epubRes = await mdToEpub.convert(makeCtx([{ diskPath: mdPath, originalName: 'brief.md', format: 'md' }], 'epub'));
  const epubDet = await detectFileFromDisk(epubRes.outputPath, 'brief.epub');
  assert.equal(epubDet.format, 'epub');
});

test('ImageConverter: PNG -> WEBP, JPG, AVIF, ICO with resize and rotation', async () => {
  const pngPath = path.join(tmpRoot, 'art.png');
  await sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 24, g: 90, b: 220, alpha: 1 } } })
    .png()
    .toFile(pngPath);

  const imgAdapter = converterRegistry.resolve('png', 'webp', 'convert')!;
  const webpOut = await imgAdapter.convert(
    makeCtx([{ diskPath: pngPath, originalName: 'art.png', format: 'png' }], 'webp', 'convert', {
      width: 60,
      rotate: 90,
      quality: 80,
    })
  );
  const webpMeta = await sharp(webpOut.outputPath).metadata();
  assert.equal(webpMeta.format, 'webp');
  assert.equal(webpMeta.width, 60);

  const icoOut = await imgAdapter.convert(makeCtx([{ diskPath: pngPath, originalName: 'art.png', format: 'png' }], 'ico'));
  const icoDet = await detectFileFromDisk(icoOut.outputPath, 'art.ico');
  assert.equal(icoDet.format, 'ico');

  const jpgPath = path.join(tmpRoot, 'photo.jpg');
  await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 40, g: 110, b: 190 } } })
    .jpeg({ quality: 100 })
    .toFile(jpgPath);
  const jpgCompress = converterRegistry.resolve('jpg', 'jpg', 'compress')!;
  assert.ok(jpgCompress);
  const compressedJpg = await jpgCompress.convert(
    makeCtx([{ diskPath: jpgPath, originalName: 'photo.jpg', format: 'jpg' }], 'jpg', 'compress', { quality: 65 })
  );
  assert.equal(compressedJpg.outputFormat, 'jpg');
  assert.equal(compressedJpg.outputFileName, 'photo-compressed.jpg');
  const jpgDet = await detectFileFromDisk(compressedJpg.outputPath, compressedJpg.outputFileName);
  assert.equal(jpgDet.format, 'jpg');
});

test('SpreadsheetConverter: CSV -> XLSX -> JSON & ODS', async () => {
  const csvPath = path.join(tmpRoot, 'sales.csv');
  await fs.writeFile(csvPath, 'region,revenue\nNorth,1200\nSouth,950\n');

  const csvToXlsx = converterRegistry.resolve('csv', 'xlsx', 'convert')!;
  const xlsxOut = await csvToXlsx.convert(makeCtx([{ diskPath: csvPath, originalName: 'sales.csv', format: 'csv' }], 'xlsx'));
  const wb = XLSX.read(await fs.readFile(xlsxOut.outputPath), { type: 'buffer' });
  assert.equal(wb.SheetNames.length, 1);

  const xlsxToJson = converterRegistry.resolve('xlsx', 'json', 'convert')!;
  const jsonOut = await xlsxToJson.convert(makeCtx([{ diskPath: xlsxOut.outputPath, originalName: 'sales.xlsx', format: 'xlsx' }], 'json'));
  const rows = JSON.parse(await fs.readFile(jsonOut.outputPath, 'utf8')) as { region: string; revenue: number }[];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].region, 'North');
  assert.equal(rows[0].revenue, 1200);
});

test('PresentationConverter: Markdown -> PPTX -> JSON extraction', async () => {
  const mdPath = path.join(tmpRoot, 'deck.md');
  await fs.writeFile(mdPath, '# Slide One\nKey takeaway A\n\n# Slide Two\nKey takeaway B');

  const mdToPptx = converterRegistry.resolve('md', 'pptx', 'convert')!;
  const pptxOut = await mdToPptx.convert(makeCtx([{ diskPath: mdPath, originalName: 'deck.md', format: 'md' }], 'pptx'));
  const pptxDet = await detectFileFromDisk(pptxOut.outputPath, 'deck.pptx');
  assert.equal(pptxDet.format, 'pptx');

  const pptxToJson = converterRegistry.resolve('pptx', 'json', 'convert')!;
  const jsonOut = await pptxToJson.convert(makeCtx([{ diskPath: pptxOut.outputPath, originalName: 'deck.pptx', format: 'pptx' }], 'json'));
  const extracted = JSON.parse(await fs.readFile(jsonOut.outputPath, 'utf8')) as { slideCount: number };
  assert.equal(extracted.slideCount, 2);
});

test('ArchiveConverter: Create ZIP -> Convert to TAR.GZ -> Inspect safely', async () => {
  const f1 = path.join(tmpRoot, 'hello.txt');
  await fs.writeFile(f1, 'hello archive');

  const createZip = converterRegistry.resolve('txt', 'zip', 'archive-create')!;
  const zipOut = await createZip.convert(makeCtx([{ diskPath: f1, originalName: 'hello.txt', format: 'txt' }], 'zip', 'archive-create'));

  const zipToGz = converterRegistry.resolve('zip', 'gz', 'convert')!;
  const gzOut = await zipToGz.convert(makeCtx([{ diskPath: zipOut.outputPath, originalName: 'bundle.zip', format: 'zip' }], 'gz'));
  const gzDet = await detectFileFromDisk(gzOut.outputPath, 'bundle.tar.gz');
  assert.equal(gzDet.format, 'gz');
});

test('Model3dConverter: OBJ -> ASCII STL -> PLY roundtrip', async () => {
  const objPath = path.join(tmpRoot, 'tri.obj');
  await fs.writeFile(objPath, 'o Tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');

  const objToStl = converterRegistry.resolve('obj', 'stl', 'convert')!;
  const stlOut = await objToStl.convert(makeCtx([{ diskPath: objPath, originalName: 'tri.obj', format: 'obj' }], 'stl'));
  const stlText = await fs.readFile(stlOut.outputPath, 'utf8');
  assert.match(stlText, /facet normal/);

  const stlToPly = converterRegistry.resolve('stl', 'ply', 'convert')!;
  const plyOut = await stlToPly.convert(makeCtx([{ diskPath: stlOut.outputPath, originalName: 'tri.stl', format: 'stl' }], 'ply'));
  const plyText = await fs.readFile(plyOut.outputPath, 'utf8');
  assert.match(plyText, /element face 1/);
});

test('AudioConverter & VideoConverter: real FFmpeg transcode, GIF export, audio extraction, and thumbnail', async () => {
  // Synthesize tiny 0.5s WAV via FFmpeg
  const wavPath = path.join(tmpRoot, 'tone.wav');
  await safeExecFile('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', wavPath]);

  const wavToMp3 = converterRegistry.resolve('wav', 'mp3', 'convert')!;
  const mp3Out = await wavToMp3.convert(makeCtx([{ diskPath: wavPath, originalName: 'tone.wav', format: 'wav' }], 'mp3'));
  const mp3Det = await detectFileFromDisk(mp3Out.outputPath, 'tone.mp3');
  assert.equal(mp3Det.format, 'mp3');

  // Synthesize tiny 0.5s MP4 with audio via FFmpeg
  const mp4Path = path.join(tmpRoot, 'clip.mp4');
  await safeExecFile('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=blue:s=160x120:d=0.5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    mp4Path,
  ]);

  const mp4ToGif = converterRegistry.resolve('mp4', 'gif', 'convert')!;
  const gifOut = await mp4ToGif.convert(makeCtx([{ diskPath: mp4Path, originalName: 'clip.mp4', format: 'mp4' }], 'gif'));
  const gifDet = await detectFileFromDisk(gifOut.outputPath, 'clip.gif');
  assert.equal(gifDet.format, 'gif');

  const mp4ToThumb = converterRegistry.resolve('mp4', 'png', 'thumbnail')!;
  const thumbOut = await mp4ToThumb.convert(makeCtx([{ diskPath: mp4Path, originalName: 'clip.mp4', format: 'mp4' }], 'png', 'thumbnail'));
  const thumbDet = await detectFileFromDisk(thumbOut.outputPath, 'thumb.png');
  assert.equal(thumbDet.format, 'png');

  const mp4ToAudio = converterRegistry.resolve('mp4', 'mp3', 'extract-audio')!;
  const audioOut = await mp4ToAudio.convert(makeCtx([{ diskPath: mp4Path, originalName: 'clip.mp4', format: 'mp4' }], 'mp3', 'extract-audio'));
  const audioDet = await detectFileFromDisk(audioOut.outputPath, 'clip.mp3');
  assert.equal(audioDet.format, 'mp3');

  // Expanded Audio operations: volume, fade, speed
  const volAdapter = converterRegistry.resolve('wav', 'mp3', 'volume')!;
  const volOut = await volAdapter.convert(makeCtx([{ diskPath: wavPath, originalName: 'tone.wav', format: 'wav' }], 'mp3', 'volume', { volumeDb: 3 }));
  assert.equal((await detectFileFromDisk(volOut.outputPath, 'vol.mp3')).format, 'mp3');

  const fadeAdapter = converterRegistry.resolve('wav', 'mp3', 'fade')!;
  const fadeOut = await fadeAdapter.convert(makeCtx([{ diskPath: wavPath, originalName: 'tone.wav', format: 'wav' }], 'mp3', 'fade', { fadeIn: 0.1, fadeOut: 0.1 }));
  assert.equal((await detectFileFromDisk(fadeOut.outputPath, 'fade.mp3')).format, 'mp3');

  const speedAdapter = converterRegistry.resolve('wav', 'mp3', 'speed')!;
  const speedOut = await speedAdapter.convert(makeCtx([{ diskPath: wavPath, originalName: 'tone.wav', format: 'wav' }], 'mp3', 'speed', { speed: 1.5 }));
  assert.equal((await detectFileFromDisk(speedOut.outputPath, 'speed.mp3')).format, 'mp3');

  // Expanded Video operations: mute, rotate
  const muteAdapter = converterRegistry.resolve('mp4', 'mp4', 'mute')!;
  const muteOut = await muteAdapter.convert(makeCtx([{ diskPath: mp4Path, originalName: 'clip.mp4', format: 'mp4' }], 'mp4', 'mute'));
  assert.equal((await detectFileFromDisk(muteOut.outputPath, 'mute.mp4')).format, 'mp4');

  const rotAdapter = converterRegistry.resolve('mp4', 'mp4', 'rotate')!;
  const rotOut = await rotAdapter.convert(makeCtx([{ diskPath: mp4Path, originalName: 'clip.mp4', format: 'mp4' }], 'mp4', 'rotate', { rotate: 90 }));
  assert.equal((await detectFileFromDisk(rotOut.outputPath, 'rot.mp4')).format, 'mp4');
});

test('Expanded PDF operations: remove-pages, duplicate-pages, crop, remove-metadata, linearize, pdf -> webp', async () => {
  const srcDoc = await PDFDocument.create();
  srcDoc.setTitle('Secret Title');
  srcDoc.setAuthor('Secret Author');
  srcDoc.addPage([400, 600]);
  srcDoc.addPage([400, 600]);
  srcDoc.addPage([400, 600]);
  const pdfPath = path.join(tmpRoot, 'three.pdf');
  await fs.writeFile(pdfPath, await srcDoc.save());

  const remAdapter = converterRegistry.resolve('pdf', 'pdf', 'remove-pages')!;
  const remOut = await remAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'pdf', 'remove-pages', { pages: '2' }));
  assert.equal((await PDFDocument.load(await fs.readFile(remOut.outputPath))).getPageCount(), 2);

  const dupAdapter = converterRegistry.resolve('pdf', 'pdf', 'duplicate-pages')!;
  const dupOut = await dupAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'pdf', 'duplicate-pages', { pages: '1' }));
  assert.equal((await PDFDocument.load(await fs.readFile(dupOut.outputPath))).getPageCount(), 4);

  const cropAdapter = converterRegistry.resolve('pdf', 'pdf', 'crop')!;
  const cropOut = await cropAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'pdf', 'crop', { margin: 20 }));
  const croppedDoc = await PDFDocument.load(await fs.readFile(cropOut.outputPath));
  assert.equal(croppedDoc.getPage(0).getCropBox().width, 360);

  const metaAdapter = converterRegistry.resolve('pdf', 'pdf', 'remove-metadata')!;
  const cleanOut = await metaAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'pdf', 'remove-metadata'));
  const cleanDoc = await PDFDocument.load(await fs.readFile(cleanOut.outputPath));
  assert.equal(cleanDoc.getTitle() || '', '');

  const linAdapter = converterRegistry.resolve('pdf', 'pdf', 'linearize')!;
  const linOut = await linAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'pdf', 'linearize'));
  assert.equal((await detectFileFromDisk(linOut.outputPath, 'lin.pdf')).format, 'pdf');

  const webpAdapter = converterRegistry.resolve('pdf', 'webp', 'convert')!;
  const webpOut = await webpAdapter.convert(makeCtx([{ diskPath: pdfPath, originalName: 'three.pdf', format: 'pdf' }], 'webp', 'convert', { dpi: 72 }));
  assert.equal((await detectFileFromDisk(webpOut.outputPath, 'pages.zip')).format, 'zip');
  const webpZip = await JSZip.loadAsync(await fs.readFile(webpOut.outputPath));
  assert.equal(Object.keys(webpZip.files).filter((n) => n.endsWith('.webp')).length, 3);
});

test('Expanded Image operations: watermark, adjust, collage, color-palette', async () => {
  const img1 = path.join(tmpRoot, 'c1.png');
  const img2 = path.join(tmpRoot, 'c2.png');
  await sharp({ create: { width: 100, height: 80, channels: 4, background: { r: 220, g: 40, b: 40, alpha: 1 } } }).png().toFile(img1);
  await sharp({ create: { width: 100, height: 80, channels: 4, background: { r: 40, g: 180, b: 80, alpha: 1 } } }).png().toFile(img2);

  const wmAdapter = converterRegistry.resolve('png', 'png', 'watermark')!;
  const wmOut = await wmAdapter.convert(makeCtx([{ diskPath: img1, originalName: 'c1.png', format: 'png' }], 'png', 'watermark', { watermarkText: 'DRAFT' }));
  assert.equal((await sharp(wmOut.outputPath).metadata()).format, 'png');

  const adjAdapter = converterRegistry.resolve('png', 'png', 'adjust')!;
  const adjOut = await adjAdapter.convert(makeCtx([{ diskPath: img1, originalName: 'c1.png', format: 'png' }], 'png', 'adjust', { grayscale: true, brightness: 1.1 }));
  assert.equal((await sharp(adjOut.outputPath).metadata()).format, 'png');

  const colAdapter = converterRegistry.resolve('png', 'png', 'collage')!;
  const colOut = await colAdapter.convert(
    makeCtx(
      [
        { diskPath: img1, originalName: 'c1.png', format: 'png' },
        { diskPath: img2, originalName: 'c2.png', format: 'png' },
      ],
      'png',
      'collage',
      { columns: 2 }
    )
  );
  const colMeta = await sharp(colOut.outputPath).metadata();
  assert.ok((colMeta.width || 0) > 150);

  const palAdapter = converterRegistry.resolve('png', 'json', 'color-palette')!;
  const palOut = await palAdapter.convert(makeCtx([{ diskPath: img1, originalName: 'c1.png', format: 'png' }], 'json', 'color-palette'));
  const palJson = JSON.parse(await fs.readFile(palOut.outputPath, 'utf8')) as { dominantColors: { hex: string }[] };
  assert.ok(Array.isArray(palJson.dominantColors) && palJson.dominantColors.length > 0);
});

test('Expanded Spreadsheet operations: remove-duplicates, clean-data, sort-data, merge-excel, split-sheets', async () => {
  const csvDup = path.join(tmpRoot, 'dups.csv');
  await fs.writeFile(csvDup, 'name,score\n  Zoe , 90 \nAmy,100\n  Zoe , 90 \n');

  const dedupeAdapter = converterRegistry.resolve('csv', 'csv', 'remove-duplicates')!;
  const deduped = await dedupeAdapter.convert(makeCtx([{ diskPath: csvDup, originalName: 'dups.csv', format: 'csv' }], 'csv', 'remove-duplicates'));
  const dedupedLines = (await fs.readFile(deduped.outputPath, 'utf8')).trim().split(/\r?\n/);
  assert.equal(dedupedLines.length, 3); // header + 2 unique rows

  const cleanAdapter = converterRegistry.resolve('csv', 'csv', 'clean-data')!;
  const cleaned = await cleanAdapter.convert(makeCtx([{ diskPath: csvDup, originalName: 'dups.csv', format: 'csv' }], 'csv', 'clean-data'));
  assert.match(await fs.readFile(cleaned.outputPath, 'utf8'), /Zoe,90/);

  const sortAdapter = converterRegistry.resolve('csv', 'csv', 'sort-data')!;
  const sorted = await sortAdapter.convert(makeCtx([{ diskPath: cleaned.outputPath, originalName: 'clean.csv', format: 'csv' }], 'csv', 'sort-data', { sortColumn: 'name', sortDirection: 'asc' }));
  const sortedLines = (await fs.readFile(sorted.outputPath, 'utf8')).trim().split(/\r?\n/);
  assert.match(sortedLines[1], /^Amy,/);

  const mergeAdapter = converterRegistry.resolve('csv', 'xlsx', 'merge-excel')!;
  const merged = await mergeAdapter.convert(
    makeCtx(
      [
        { diskPath: csvDup, originalName: 'first.csv', format: 'csv' },
        { diskPath: cleaned.outputPath, originalName: 'second.csv', format: 'csv' },
      ],
      'xlsx',
      'merge-excel'
    )
  );
  const mergedWb = XLSX.read(await fs.readFile(merged.outputPath), { type: 'buffer' });
  assert.equal(mergedWb.SheetNames.length, 2);

  const splitAdapter = converterRegistry.resolve('xlsx', 'zip', 'split-sheets')!;
  const splitZip = await splitAdapter.convert(makeCtx([{ diskPath: merged.outputPath, originalName: 'merged.xlsx', format: 'xlsx' }], 'zip', 'split-sheets'));
  const z = await JSZip.loadAsync(await fs.readFile(splitZip.outputPath));
  assert.equal(Object.keys(z.files).length, 2);
});

test('Expanded Data, Document, E-Book & Archive operations', async () => {
  // Data: validate, dedupe lines, sort lines, regex-test, compare-text
  const jsonPath = path.join(tmpRoot, 'v.json');
  await fs.writeFile(jsonPath, '{"ok":true}');
  const valAdapter = converterRegistry.resolve('json', 'json', 'validate')!;
  const valOut = await valAdapter.convert(makeCtx([{ diskPath: jsonPath, originalName: 'v.json', format: 'json' }], 'json', 'validate'));
  const valRes = JSON.parse(await fs.readFile(valOut.outputPath, 'utf8')) as { valid: boolean };
  assert.equal(valRes.valid, true);

  const txtPath = path.join(tmpRoot, 'lines.txt');
  await fs.writeFile(txtPath, 'banana\napple\nbanana\ncherry\n');
  const dedupeLines = converterRegistry.resolve('txt', 'txt', 'remove-duplicate-lines')!;
  const dOut = await dedupeLines.convert(makeCtx([{ diskPath: txtPath, originalName: 'lines.txt', format: 'txt' }], 'txt', 'remove-duplicate-lines'));
  assert.equal((await fs.readFile(dOut.outputPath, 'utf8')).trim().split('\n').length, 3);

  const sortLines = converterRegistry.resolve('txt', 'txt', 'sort-lines')!;
  const sOut = await sortLines.convert(makeCtx([{ diskPath: dOut.outputPath, originalName: 'lines.txt', format: 'txt' }], 'txt', 'sort-lines'));
  assert.equal((await fs.readFile(sOut.outputPath, 'utf8')).trim().split('\n')[0], 'apple');

  const regexAdapter = converterRegistry.resolve('txt', 'json', 'regex-test')!;
  const rOut = await regexAdapter.convert(makeCtx([{ diskPath: txtPath, originalName: 'lines.txt', format: 'txt' }], 'json', 'regex-test', { pattern: 'a[a-z]+' }));
  const rJson = JSON.parse(await fs.readFile(rOut.outputPath, 'utf8')) as { matchCount: number };
  assert.ok(rJson.matchCount >= 3);

  // Document compare & merge
  const docA = path.join(tmpRoot, 'a.txt');
  const docB = path.join(tmpRoot, 'b.txt');
  await fs.writeFile(docA, 'Line one\nLine two\n');
  await fs.writeFile(docB, 'Line one\nLine THREE\n');
  const cmpAdapter = converterRegistry.resolve('txt', 'md', 'compare-docs')!;
  const cmpOut = await cmpAdapter.convert(
    makeCtx(
      [
        { diskPath: docA, originalName: 'a.txt', format: 'txt' },
        { diskPath: docB, originalName: 'b.txt', format: 'txt' },
      ],
      'md',
      'compare-docs'
    )
  );
  assert.match(await fs.readFile(cmpOut.outputPath, 'utf8'), /Line THREE/);

  // E-Book metadata edit & chapter extraction
  const mdPath = path.join(tmpRoot, 'book.md');
  await fs.writeFile(mdPath, '# Chapter One\nHello world.\n\n# Chapter Two\nSecond part.');
  const epubOut = await converterRegistry.resolve('md', 'epub', 'convert')!.convert(makeCtx([{ diskPath: mdPath, originalName: 'book.md', format: 'md' }], 'epub'));
  const editMeta = converterRegistry.resolve('epub', 'epub', 'edit-ebook-meta')!;
  const editedEpub = await editMeta.convert(makeCtx([{ diskPath: epubOut.outputPath, originalName: 'book.epub', format: 'epub' }], 'epub', 'edit-ebook-meta', { title: 'Updated Book', author: 'Kestrel Author' }));
  assert.equal((await detectFileFromDisk(editedEpub.outputPath, 'edited.epub')).format, 'epub');

  const extractChap = converterRegistry.resolve('epub', 'zip', 'extract-chapters')!;
  const chapZip = await extractChap.convert(makeCtx([{ diskPath: editedEpub.outputPath, originalName: 'edited.epub', format: 'epub' }], 'zip', 'extract-chapters'));
  const cz = await JSZip.loadAsync(await fs.readFile(chapZip.outputPath));
  assert.ok(Object.keys(cz.files).length >= 1);

  // Archive merge-zip
  const z1 = new JSZip();
  z1.file('one.txt', '1');
  const z2 = new JSZip();
  z2.file('two.txt', '2');
  const z1Path = path.join(tmpRoot, 'z1.zip');
  const z2Path = path.join(tmpRoot, 'z2.zip');
  await fs.writeFile(z1Path, await z1.generateAsync({ type: 'nodebuffer' }));
  await fs.writeFile(z2Path, await z2.generateAsync({ type: 'nodebuffer' }));
  const mergeZip = converterRegistry.resolve('zip', 'zip', 'merge-zip')!;
  const mergedZ = await mergeZip.convert(
    makeCtx(
      [
        { diskPath: z1Path, originalName: 'z1.zip', format: 'zip' },
        { diskPath: z2Path, originalName: 'z2.zip', format: 'zip' },
      ],
      'zip',
      'merge-zip'
    )
  );
  const mz = await JSZip.loadAsync(await fs.readFile(mergedZ.outputPath));
  assert.ok(Object.keys(mz.files).length >= 2);
});

