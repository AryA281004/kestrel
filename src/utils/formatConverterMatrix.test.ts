import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canSwapFormatPair,
  getSelectableSourceFormats,
  getSpecializedToolsForSource,
  getTargetFormatsForSource,
  resolveToolForFormatPair,
} from './formatConverterMatrix.ts';

test('getSelectableSourceFormats returns only production input formats', () => {
  const all = getSelectableSourceFormats('all');
  assert.ok(all.length >= 30, 'Expected at least 30 selectable primary formats');
  for (const fmt of all) {
    assert.equal(fmt.supportLevel, 'production');
    assert.equal(fmt.canInput, true);
  }
  const popular = getSelectableSourceFormats('popular');
  assert.ok(popular.some((f) => f.ext === 'pdf'));
  assert.ok(popular.some((f) => f.ext === 'png'));
  assert.ok(popular.some((f) => f.ext === 'xlsx'));
});

test('getTargetFormatsForSource returns valid compatible targets and never includes self', () => {
  const pngTargets = getTargetFormatsForSource('png');
  const pngExts = pngTargets.all.map((f) => f.ext);
  assert.ok(pngExts.includes('webp'));
  assert.ok(pngExts.includes('jpg'));
  assert.ok(pngExts.includes('avif'));
  assert.ok(pngExts.includes('pdf'));
  assert.ok(!pngExts.includes('png'), 'Target list should not include the same source format');
  assert.ok(!pngExts.includes('mp3'), 'PNG should not offer MP3 audio output');

  const csvTargets = getTargetFormatsForSource('csv');
  const csvExts = csvTargets.all.map((f) => f.ext);
  assert.ok(csvExts.includes('xlsx'));
  assert.ok(csvExts.includes('json'));
  assert.ok(csvExts.includes('xml'));
});

test('canSwapFormatPair accurately identifies reversible and one-way pairs', () => {
  assert.equal(canSwapFormatPair('png', 'webp'), true);
  assert.equal(canSwapFormatPair('csv', 'json'), true);
  assert.equal(canSwapFormatPair('pdf', 'docx'), true);
  assert.equal(canSwapFormatPair('svg', 'png'), false, 'SVG is raster-input only, cannot swap PNG -> SVG');
});

test('resolveToolForFormatPair resolves catalog tools and synthesizes missing pairs cleanly', () => {
  const pdfToDocx = resolveToolForFormatPair('pdf', 'docx');
  assert.equal(pdfToDocx.outputFormat, 'docx');
  assert.ok(pdfToDocx.inputFormats.includes('pdf'));

  const pngToWebp = resolveToolForFormatPair('png', 'webp');
  assert.equal(pngToWebp.outputFormat, 'webp');
  assert.ok(pngToWebp.inputFormats.includes('png'));

  const objToPly = resolveToolForFormatPair('obj', 'ply');
  assert.equal(objToPly.outputFormat, 'ply');
  assert.deepEqual(objToPly.inputFormats, ['obj']);
  assert.equal(objToPly.operation, 'convert');
});

test('getSpecializedToolsForSource surfaces non-conversion operations for primary format', () => {
  const pdfTools = getSpecializedToolsForSource('pdf');
  const ids = pdfTools.map((t) => t.id);
  assert.ok(ids.includes('pdf-merge'));
  assert.ok(ids.includes('pdf-split'));
  assert.ok(ids.includes('pdf-compress'));
  assert.ok(!pdfTools.some((t) => t.operation === 'convert'));
});
