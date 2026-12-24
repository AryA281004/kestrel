import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addSpreadsheetColumn,
  addSpreadsheetRow,
  clampNormalizedRect,
  clampTrimWindow,
  classifyExtensionToFamily,
  createBlankSpreadsheetRows,
  createInitialPdfPages,
  deduplicateSpreadsheetRows,
  deletePdfPage,
  deleteSpreadsheetColumn,
  deleteSpreadsheetRow,
  duplicatePdfPage,
  formatSecondsClock,
  groupPdfTextSpansIntoLines,
  inferPdfFontStyle,
  insertBlankPdfPage,
  movePdfPage,
  multiplyAffine2d,
  rotateNormalizedPoint90Cw,
  rotateNormalizedRect90Cw,
  rotatePdfPage,
  sanitizeWinAnsiText,
  serializeRowsToCsv,
  sortSpreadsheetRows,
  validateTextBufferSyntax,
  visualNormRectToPdfRect,
  visualNormToPdfPoint,
} from './quickEditorUtils.ts';

test('classifyExtensionToFamily maps extensions and filenames accurately', () => {
  assert.equal(classifyExtensionToFamily('report.pdf'), 'pdf');
  assert.equal(classifyExtensionToFamily('photo.webp'), 'image');
  assert.equal(classifyExtensionToFamily('xlsx'), 'spreadsheet');
  assert.equal(classifyExtensionToFamily('README.md'), 'code');
  assert.equal(classifyExtensionToFamily('config.yaml'), 'code');
  assert.equal(classifyExtensionToFamily('podcast.mp3'), 'audio');
  assert.equal(classifyExtensionToFamily('clip.mp4'), 'video');
  assert.equal(classifyExtensionToFamily('bundle.tar.gz'), 'archive');
  assert.equal(classifyExtensionToFamily('mesh.stl'), 'other');
});

test('spreadsheet grid operations maintain alignment and serialize CSV cleanly', () => {
  const initial = createBlankSpreadsheetRows(3, 2);
  assert.equal(initial.length, 2);
  assert.equal(initial[0].length, 3);

  const withRow = addSpreadsheetRow(initial);
  assert.equal(withRow.length, 3);

  const withCol = addSpreadsheetColumn(withRow);
  assert.equal(withCol[0].length, 4);
  assert.equal(withCol[0][3], 'Column 4');

  const trimmedRow = deleteSpreadsheetRow(withCol, 2);
  assert.equal(trimmedRow.length, 2);

  // Header row (index 0) cannot be deleted
  assert.equal(deleteSpreadsheetRow(trimmedRow, 0).length, 2);

  const trimmedCol = deleteSpreadsheetColumn(trimmedRow, 3);
  assert.equal(trimmedCol[0].length, 3);

  const sampleGrid = [
    ['Name', 'Amount'],
    ['Zoe', '10'],
    ['Amy', '200'],
    ['Zoe', '10'],
  ];
  const deduped = deduplicateSpreadsheetRows(sampleGrid);
  assert.equal(deduped.removed, 1);
  assert.equal(deduped.rows.length, 3);

  const sortedAsc = sortSpreadsheetRows(deduped.rows, 1, 'asc');
  assert.equal(sortedAsc[1][0], 'Zoe');
  const sortedDesc = sortSpreadsheetRows(deduped.rows, 1, 'desc');
  assert.equal(sortedDesc[1][0], 'Amy');

  const csv = serializeRowsToCsv([
    ['City', 'Note'],
    ['Austin, TX', 'Line "A"'],
  ]);
  assert.equal(csv, 'City,Note\n"Austin, TX","Line ""A"""');
});

test('PDF page state manipulations preserve bounds and minimum 1 page', () => {
  const pages = createInitialPdfPages(3);
  assert.deepEqual(
    pages.map((p) => p.sourcePageNumber),
    [1, 2, 3]
  );

  const moved = movePdfPage(pages, 2, -1);
  assert.deepEqual(
    moved.map((p) => p.sourcePageNumber),
    [1, 3, 2]
  );

  const rotated = rotatePdfPage(moved, 1, 90);
  assert.equal(rotated[1].rotationDeg, 90);
  const rotatedCcw = rotatePdfPage(moved, 1, -90);
  assert.equal(rotatedCcw[1].rotationDeg, 270);

  const duped = duplicatePdfPage(rotated, 0);
  assert.equal(duped.length, 4);

  let shrunk = deletePdfPage(duped, 0);
  shrunk = deletePdfPage(shrunk, 0);
  shrunk = deletePdfPage(shrunk, 0);
  assert.equal(shrunk.length, 1);
  // Deleting the final remaining page is blocked
  assert.equal(deletePdfPage(shrunk, 0).length, 1);
});

test('crop rectangle, trim window, clock format, and JSON validation helpers behave reliably', () => {
  const clampedRect = clampNormalizedRect({ x: 0.9, y: -0.2, w: 0.5, h: 0.01 }, 0.05);
  assert.equal(clampedRect.y, 0);
  assert.equal(clampedRect.h, 0.05);
  assert.ok(clampedRect.x + clampedRect.w <= 1.0001);

  const trim = clampTrimWindow(8.5, 5.0, 10);
  assert.equal(trim.startSec, 8.5);
  assert.equal(trim.endSec, 8.6);
  assert.equal(trim.durationSec, 0.1);
  assert.equal(formatSecondsClock(65.4), '01:05.4');

  assert.equal(validateTextBufferSyntax('json', '{"a": 1}').valid, true);
  assert.equal(validateTextBufferSyntax('json', '{bad').valid, false);
  assert.equal(validateTextBufferSyntax('md', '').valid, true);
});

test('insertBlankPdfPage and rotated PDF coordinate transforms work across 0/90/180/270 deg', () => {
  const pages = createInitialPdfPages(2);
  const withBlank = insertBlankPdfPage(pages, 0);
  assert.equal(withBlank.length, 3);
  assert.equal(withBlank[0].sourcePageNumber, 1);
  assert.equal(withBlank[1].sourcePageNumber, 0);
  assert.equal(withBlank[2].sourcePageNumber, 2);

  // Unrotated 612x792 page: visual top-left (0.1, 0.2) -> x=61.2, y=0.8*792=633.6
  const p0 = visualNormToPdfPoint(0.1, 0.2, 612, 792, 0);
  assert.ok(Math.abs(p0.x - 61.2) < 0.01);
  assert.ok(Math.abs(p0.y - 633.6) < 0.01);
  assert.equal(p0.textRotateDeg, 0);

  // 90 deg CW: visual top-left (0, 0) maps to PDF bottom-left (0, 0)
  const p90 = visualNormToPdfPoint(0.25, 0.5, 612, 792, 90);
  assert.ok(Math.abs(p90.x - 306) < 0.01);
  assert.ok(Math.abs(p90.y - 198) < 0.01);
  assert.equal(p90.textRotateDeg, 90);

  // 180 deg CW: visual top-left (0, 0) maps to PDF bottom-right (W, 0)
  const p180 = visualNormToPdfPoint(0.1, 0.2, 612, 792, 180);
  assert.ok(Math.abs(p180.x - 550.8) < 0.01);
  assert.ok(Math.abs(p180.y - 158.4) < 0.01);
  assert.equal(p180.textRotateDeg, 180);

  // 270 deg CW: visual top-left (0, 0) maps to PDF top-right (W, H)
  const p270 = visualNormToPdfPoint(0.1, 0.2, 612, 792, -90);
  assert.ok(Math.abs(p270.x - 489.6) < 0.01);
  assert.ok(Math.abs(p270.y - 712.8) < 0.01);
  assert.equal(p270.textRotateDeg, 270);

  // Visual rect on rotated 90 deg page swaps axis spans cleanly
  const r90 = visualNormRectToPdfRect(0.1, 0.2, 0.3, 0.4, 600, 800, 90);
  assert.ok(Math.abs(r90.x - 120) < 0.01); // 0.2 * 600
  assert.ok(Math.abs(r90.y - 80) < 0.01);  // 0.1 * 800
  assert.ok(Math.abs(r90.width - 240) < 0.01); // 0.4 * 600
  assert.ok(Math.abs(r90.height - 240) < 0.01); // 0.3 * 800
  assert.equal(validateTextBufferSyntax('json', '{bad').message.startsWith('Invalid JSON:'), true);

  const rp = rotateNormalizedPoint90Cw(0.2, 0.3);
  assert.ok(Math.abs(rp.x - 0.7) < 0.001);
  assert.ok(Math.abs(rp.y - 0.2) < 0.001);

  const rr = rotateNormalizedRect90Cw({ x: 0.1, y: 0.2, w: 0.3, h: 0.15 });
  assert.ok(Math.abs(rr.x - 0.65) < 0.001);
  assert.ok(Math.abs(rr.y - 0.1) < 0.001);
  assert.ok(Math.abs(rr.w - 0.15) < 0.001);
  assert.ok(Math.abs(rr.h - 0.3) < 0.001);
});

test('groupPdfTextSpansIntoLines merges same-baseline runs and preserves font metadata', () => {
  const m = multiplyAffine2d([1, 0, 0, -1, 0, 792], [12, 0, 0, 12, 72, 700]);
  assert.equal(m[4], 72);
  assert.equal(m[5], 92);

  assert.deepEqual(inferPdfFontStyle('TimesNewRoman-BoldItalic'), {
    fontFamily: 'times',
    bold: true,
    italic: true,
  });
  assert.deepEqual(inferPdfFontStyle('g_d0_f1 sans-serif'), {
    fontFamily: 'helvetica',
    bold: false,
    italic: false,
  });

  const blocks = groupPdfTextSpansIntoLines(
    [
      { str: 'Invoice', xPx: 80, baselineYPx: 120, widthPx: 50, heightPx: 16, fontSizePt: 14, fontName: 'Helvetica-Bold' },
      { str: '#2026', xPx: 136, baselineYPx: 121, widthPx: 42, heightPx: 16, fontSizePt: 14, fontName: 'Helvetica-Bold' },
      { str: 'Total:', xPx: 80, baselineYPx: 180, widthPx: 40, heightPx: 14, fontSizePt: 12, fontName: 'Courier' },
    ],
    800,
    1000
  );

  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].originalText, 'Invoice #2026');
  assert.equal(blocks[0].bold, true);
  assert.equal(blocks[0].fontFamily, 'helvetica');
  assert.equal(blocks[1].originalText, 'Total:');
  assert.equal(blocks[1].fontFamily, 'courier');

  // Embedded CIDFont names + PDF.js commonObjs hints preserve bold/italic/serif/mono accurately
  assert.deepEqual(inferPdfFontStyle('AAAAAA+LiberationSerif-Bold', { isSerifFont: true }), {
    fontFamily: 'times',
    bold: true,
    italic: false,
  });
  assert.deepEqual(inferPdfFontStyle('BAAAAA+LiberationSans-Italic', { fallbackName: 'sans-serif' }), {
    fontFamily: 'helvetica',
    bold: false,
    italic: true,
  });
  assert.deepEqual(inferPdfFontStyle('g_d0_f9 sans-serif', { bold: true, italic: true }), {
    fontFamily: 'helvetica',
    bold: true,
    italic: true,
  });
  assert.deepEqual(inferPdfFontStyle('CMBX10'), {
    fontFamily: 'times',
    bold: true,
    italic: false,
  });

  // Mixed-style or mixed-size spans on the same baseline stay split so neither loses its original style/size
  const mixed = groupPdfTextSpansIntoLines(
    [
      {
        str: 'Skills:',
        xPx: 60,
        baselineYPx: 200,
        widthPx: 42,
        heightPx: 12,
        fontSizePt: 11,
        fontName: 'Calibri-Bold',
        color: '#1E3A8A',
      },
      {
        str: 'TypeScript, React',
        xPx: 108,
        baselineYPx: 200,
        widthPx: 110,
        heightPx: 12,
        fontSizePt: 11,
        fontName: 'Calibri',
        color: '#000000',
      },
      {
        str: '2026',
        xPx: 224,
        baselineYPx: 200,
        widthPx: 26,
        heightPx: 9,
        fontSizePt: 8.5,
        fontName: 'Calibri',
        color: '#000000',
      },
    ],
    800,
    1000
  );
  assert.equal(mixed.length, 3);
  assert.equal(mixed[0].originalText, 'Skills:');
  assert.equal(mixed[0].bold, true);
  assert.equal(mixed[0].fontSizePt, 11);
  assert.equal(mixed[0].color, '#1E3A8A');
  assert.equal(mixed[1].originalText, 'TypeScript, React');
  assert.equal(mixed[1].bold, false);
  assert.equal(mixed[1].fontSizePt, 11);
  assert.equal(mixed[2].originalText, '2026');
  assert.equal(mixed[2].fontSizePt, 8.5);

  assert.equal(sanitizeWinAnsiText('Efﬁcient ﬂow → ✓'), 'Efficient flow -> v');
});


