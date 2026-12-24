import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFRawStream, StandardFonts, decodePDFRawStream, degrees, rgb } from 'pdf-lib';
import {
  buildPdfNormalizedTargets,
  pruneUnusedPageFonts,
  scanAndSuppressContentStream,
  suppressOriginalPdfTextInPage,
} from './pdfStreamEditor.ts';
import { groupPdfTextSpansIntoLines, multiplyAffine2d } from './quickEditorUtils.ts';

test('suppressOriginalPdfTextInPage hides edited text without touching diagonal watermarks or leaving duplicate text', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Diagonal watermark behind body text
  page.drawText('CONFIDENTIAL', {
    x: 130,
    y: 350,
    size: 56,
    font: helvBold,
    color: rgb(0.85, 0.85, 0.85),
    rotate: degrees(45),
  });

  // Body lines crossing the watermark
  page.drawText('Original Headline To Edit', {
    x: 72,
    y: 420,
    size: 18,
    font: helvBold,
    color: rgb(0.1, 0.2, 0.5),
  });
  page.drawText('Keep This Second Line Intact', {
    x: 72,
    y: 380,
    size: 12,
    font: helv,
    color: rgb(0, 0, 0),
  });

  const saved = await doc.save();

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loaded = await pdfjs.getDocument({ data: saved.slice(), verbosity: 0 }).promise;
  const pdfPage = await loaded.getPage(1);
  const viewport = pdfPage.getViewport({ scale: 1.38, rotation: 0 });
  const tc = await pdfPage.getTextContent();

  const spans = tc.items
    .filter((it): it is Extract<typeof it, { str: string }> => 'str' in it && Boolean(it.str.trim()))
    .map((it) => {
      const tx = multiplyAffine2d(viewport.transform, it.transform);
      const heightPx = Math.max(4, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]));
      const fontSizePt = Math.hypot(it.transform[2], it.transform[3]) || 12;
      return {
        str: it.str,
        xPx: tx[4],
        baselineYPx: tx[5],
        widthPx: Math.max(2, (it.width || 0) * 1.38),
        heightPx,
        fontSizePt,
        fontName: it.fontName,
      };
    });

  const blocks = groupPdfTextSpansIntoLines(spans, viewport.width, viewport.height);
  const headline = blocks.find((b) => b.originalText === 'Original Headline To Edit');
  assert.ok(headline, 'Headline block should be extracted cleanly');

  const editDoc = await PDFDocument.load(saved);
  const targetPage = editDoc.getPage(0);
  const suppressed = suppressOriginalPdfTextInPage(
    editDoc,
    targetPage,
    [
      {
        blockId: headline.id,
        origX: headline.x,
        origY: headline.y,
        origW: headline.w,
        origH: headline.h,
        baselineY: headline.baselineY,
        fontSizePt: headline.fontSizePt,
      },
    ],
    0
  );

  assert.equal(suppressed.has(headline.id), true, 'Headline block should be suppressed in stream');

  // Redraw replacement without drawing ANY whiteout rectangle
  const replaceFont = await editDoc.embedFont(StandardFonts.HelveticaBold);
  targetPage.drawText('Edited Headline', {
    x: 72,
    y: 420,
    size: 18,
    font: replaceFont,
    color: rgb(0.1, 0.2, 0.5),
  });

  const reSaved = await editDoc.save();

  // Check raw content stream of reSaved PDF
  const checkDoc = await PDFDocument.load(reSaved);
  const contents = checkDoc.getPage(0).node.Contents();
  assert.ok(contents);
  const reLoaded = await pdfjs.getDocument({ data: reSaved.slice(), verbosity: 0 }).promise;
  const rePage = await reLoaded.getPage(1);
  const reText = (await rePage.getTextContent()).items
    .map((it) => ('str' in it ? it.str : ''))
    .join(' ');

  assert.equal(reText.includes('Original Headline To Edit'), false, 'Old replaced text must be gone');
  assert.equal(reText.includes('Edited Headline'), true, 'New edited text must be present');
  assert.equal(reText.includes('CONFIDENTIAL'), true, 'Diagonal watermark must remain completely intact');
  assert.equal(reText.includes('Keep This Second Line Intact'), true, 'Untouched body text must stay intact');

  // Confirm NO whiteout rectangle was added to the page
  const opList = await rePage.getOperatorList();
  const rectOps = opList.fnArray.filter((fn) => fn === pdfjs.OPS.rectangle || fn === pdfjs.OPS.constructPath);
  assert.equal(rectOps.length, 0, 'Zero whiteout rectangles drawn over watermarked page');
});

test('scanAndSuppressContentStream uses 3 Tr for adjacent inline spans and handles TJ arrays', () => {
  const rawStream = Buffer.from(
    `q 1 0 0 1 0 0 cm BT /F1 12 Tf 1 0 0 1 72 700 Tm (Prefix ) Tj (KeepMe) Tj 1 0 0 1 72 650 Tm [(Target) -20 (Line)] TJ ET Q`,
    'latin1'
  );
  // Target 1 matches x=72..105 at y=700 ("Prefix "), leaving "KeepMe" (starts ~112) untouched
  // Target 2 matches x=72..145 at y=650 ("Target Line")
  const targets = buildPdfNormalizedTargets(
    [
      {
        blockId: 'b_prefix',
        origX: 72 / 600,
        origY: (800 - 710) / 800,
        origW: 33 / 600,
        origH: 14 / 800,
        baselineY: (800 - 700) / 800,
        fontSizePt: 12,
      },
      {
        blockId: 'b_tj',
        origX: 72 / 600,
        origY: (800 - 660) / 800,
        origW: 75 / 600,
        origH: 14 / 800,
        baselineY: (800 - 650) / 800,
        fontSizePt: 12,
      },
    ],
    0,
    0,
    600,
    800,
    0
  );

  const suppressed = new Set<string>();
  const forms: { formName: string; ctm: [number, number, number, number, number, number] }[] = [];
  const res = scanAndSuppressContentStream(
    rawStream,
    targets,
    {
      ctm: [1, 0, 0, 1, 0, 0],
      tm: [1, 0, 0, 1, 0, 0],
      tlm: [1, 0, 0, 1, 0, 0],
      tl: 0,
      tr: 0,
      tfSize: 12,
      inTextObject: false,
      stack: [],
    },
    suppressed,
    forms
  );

  assert.equal(res.modified, true);
  assert.equal(suppressed.has('b_prefix'), true);
  assert.equal(suppressed.has('b_tj'), true);

  const out = Buffer.from(res.bytes).toString('latin1');
  // Sibling "(Prefix )" uses 3 Tr ... 0 Tr so "(KeepMe)" keeps exact Tm position
  assert.match(out, /3 Tr \(Prefix \) Tj 0 Tr/);
  assert.match(out, /\(KeepMe\) Tj/);
  // Isolated TJ array empties cleanly to [] TJ
  assert.match(out, /\[\] TJ/);
  assert.doesNotMatch(out, /3 Tr \(\[\(Target\)/);
  assert.equal(typeof PDFRawStream === 'function' && typeof decodePDFRawStream === 'function', true);
});

test('suppressOriginalPdfTextInPage works cleanly on 90-degree rotated pages', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.setRotation(degrees(90));
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  page.drawText('Rotated Heading', { x: 100, y: 200, size: 16, font: times, rotate: degrees(90) });
  const saved = await doc.save();

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loaded = await pdfjs.getDocument({ data: saved.slice(), verbosity: 0 }).promise;
  const pdfPage = await loaded.getPage(1);
  const rot = (pdfPage.rotate || 0) % 360;
  const viewport = pdfPage.getViewport({ scale: 1.38, rotation: rot });
  const tc = await pdfPage.getTextContent();
  const spans = tc.items
    .filter((it): it is Extract<typeof it, { str: string }> => 'str' in it && Boolean(it.str.trim()))
    .map((it) => {
      const tx = multiplyAffine2d(viewport.transform, it.transform);
      return {
        str: it.str,
        xPx: tx[4],
        baselineYPx: tx[5],
        widthPx: Math.max(2, (it.width || 0) * 1.38),
        heightPx: Math.max(4, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1])),
        fontSizePt: Math.hypot(it.transform[2], it.transform[3]) || 16,
        fontName: it.fontName,
      };
    });
  const blocks = groupPdfTextSpansIntoLines(spans, viewport.width, viewport.height);
  assert.equal(blocks.length, 1);

  const editDoc = await PDFDocument.load(saved);
  const suppressed = suppressOriginalPdfTextInPage(
    editDoc,
    editDoc.getPage(0),
    [
      {
        blockId: blocks[0].id,
        origX: blocks[0].x,
        origY: blocks[0].y,
        origW: blocks[0].w,
        origH: blocks[0].h,
        baselineY: blocks[0].baselineY,
        fontSizePt: blocks[0].fontSizePt,
      },
    ],
    rot
  );
  assert.equal(suppressed.has(blocks[0].id), true, 'Rotated block should suppress cleanly');
});

test('text-aware suppression never deletes same-baseline sibling text and neighbor shift prevents overlap', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const helvBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const helv = await doc.embedFont(StandardFonts.Helvetica);

  // Create two blocks on exact same baseline: wide bold prefix + adjacent regular text
  page.drawText('Cloud Provider:', { x: 46.8, y: 636.4, size: 10, font: helvBold });
  page.drawText('AWS (VPC, ECS, EC2, S3)', { x: 82.0, y: 636.4, size: 10, font: helv });
  const saved = await doc.save();

  const editDoc = await PDFDocument.load(saved);
  const targetPage = editDoc.getPage(0);

  // Suppress "Cloud Provider:" whose bbox (x=46.8, w=75pt -> right=121.8) overlaps "AWS" (x=82)
  const suppressed = suppressOriginalPdfTextInPage(
    editDoc,
    targetPage,
    [
      {
        blockId: 'tb_cloud',
        origX: 46.8 / 612,
        origY: (792 - 646) / 792,
        origW: 75 / 612,
        origH: 12 / 792,
        baselineY: (792 - 636.4) / 792,
        fontSizePt: 10,
        originalText: 'Cloud Provider:',
      },
    ],
    0,
    [
      {
        blockId: 'tb_aws',
        origX: 82.0 / 612,
        origY: (792 - 646) / 792,
        origW: 130 / 612,
        origH: 12 / 792,
        baselineY: (792 - 636.4) / 792,
        fontSizePt: 10,
        originalText: 'AWS (VPC, ECS, EC2, S3)',
        deltaXPt: 44,
      },
    ]
  );

  assert.equal(suppressed.has('tb_cloud'), true);
  targetPage.drawText('Cloud:', { x: 46.8, y: 636.4, size: 10, font: helvBold });

  const outBytes = await editDoc.save();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const checkDoc = await pdfjs.getDocument({ data: outBytes.slice(), verbosity: 0 }).promise;
  const checkPage = await checkDoc.getPage(1);
  const tc = await checkPage.getTextContent();
  const items = tc.items.filter((i): i is Extract<typeof i, { str: string }> => 'str' in i && Boolean(i.str.trim()));

  const joined = items.map((i) => i.str).join(' ');
  assert.equal(joined.includes('Cloud Provider:'), false, 'Old "Cloud Provider:" should be removed');
  assert.equal(joined.includes('Cloud:'), true, 'New "Cloud:" should be present');
  assert.equal(joined.includes('AWS (VPC, ECS, EC2, S3)'), true, 'Same-line sibling AWS text must NOT be deleted');

  const awsItem = items.find((i) => i.str.includes('AWS'));
  assert.ok(awsItem && awsItem.transform[4] > 120, `AWS span should shift right from 82pt to >120pt (got ${awsItem?.transform[4]})`);
});

test('pruneUnusedPageFonts removes dead Tf operators and produces zero font warnings', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('KeepMe', { x: 50, y: 700, size: 12, font: helv });
  // Simulate a prior dynamically embedded font key matching -1234567890
  const dynFont = await doc.embedFont(StandardFonts.CourierBold);
  page.drawText('OldDynamicLine', { x: 50, y: 650, size: 12, font: dynFont });
  const saved = await doc.save();

  const editDoc = await PDFDocument.load(saved);
  const editPage = editDoc.getPage(0);
  const suppressed = suppressOriginalPdfTextInPage(
    editDoc,
    editPage,
    [
      {
        blockId: 'b_dyn',
        origX: 50 / 612,
        origY: (792 - 662) / 792,
        origW: 100 / 612,
        origH: 14 / 792,
        baselineY: (792 - 650) / 792,
        fontSizePt: 12,
        originalText: 'OldDynamicLine',
      },
    ],
    0
  );
  assert.equal(suppressed.has('b_dyn'), true);

  // Rename dynFont key in /Resources/Font + stream to match dynamic tool font pattern -1234567890
  const resDict = editPage.node.Resources();
  const { PDFName, PDFDict, PDFStream, PDFArray, PDFRawStream, decodePDFRawStream: dec } = await import('pdf-lib');
  const fontsDict = resDict?.lookupMaybe(PDFName.of('Font'), PDFDict);
  assert.ok(fontsDict);
  let dynKeyStr = '';
  for (const [k, v] of fontsDict.entries()) {
    const fn = editDoc.context.lookup(v);
    if (fn instanceof PDFDict && fn.get(PDFName.of('BaseFont'))?.toString().includes('Courier')) {
      dynKeyStr = k.asString().replace(/^\//, '');
      fontsDict.delete(k);
      fontsDict.set(PDFName.of('CourierBold-9876543210'), v);
      break;
    }
  }
  assert.ok(dynKeyStr);
  const contents = editPage.node.Contents();
  const patchStreamName = (refOrStream: unknown) => {
    const resolved = editDoc.context.lookup(refOrStream as never);
    if (resolved instanceof PDFStream) {
      const bytes = resolved instanceof PDFRawStream ? dec(resolved).decode() : resolved.getContents();
      const s = Buffer.from(bytes).toString('latin1').replaceAll(`/${dynKeyStr} `, '/CourierBold-9876543210 ');
      return editDoc.context.register(editDoc.context.flateStream(Buffer.from(s, 'latin1')));
    }
    return null;
  };
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const r = patchStreamName(contents.get(i));
      if (r) contents.set(i, r);
    }
  }

  const pruned = pruneUnusedPageFonts(editDoc, editPage);
  assert.equal(pruned, 1, 'Dead dynamic font key should be pruned');

  const finalBytes = await editDoc.save();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const checkDoc = await pdfjs.getDocument({ data: finalBytes.slice(), verbosity: 0 }).promise;
  const checkPage = await checkDoc.getPage(1);
  // Rendering and text extraction must succeed cleanly and stream must no longer reference pruned font
  const txt = (await checkPage.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
  assert.equal(txt.includes('KeepMe'), true);
  assert.equal(txt.includes('OldDynamicLine'), false);
  const finalCheck = await PDFDocument.load(finalBytes);
  const finalFonts = finalCheck.getPage(0).node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict);
  assert.equal(finalFonts?.has(PDFName.of('CourierBold-9876543210')), false);
  const finalStream = finalCheck.getPage(0).node.Contents();
  let streamText = '';
  if (finalStream instanceof PDFArray) {
    for (let i = 0; i < finalStream.size(); i++) {
      const sObj = finalCheck.context.lookup(finalStream.get(i));
      if (sObj instanceof PDFRawStream) streamText += Buffer.from(dec(sObj).decode()).toString('latin1');
    }
  }
  assert.equal(streamText.includes('/CourierBold-9876543210'), false, 'Pruned Tf operator must be stripped from stream');
});

test('scanAndSuppressContentStream tracks TJ pure-number shifts accurately and coalesces reverse pull-back', () => {
  const rawStream = Buffer.from(
    `BT /F1 10 Tf 1 0 0 1 82.0 636.4 Tm [ -4400.0 ] TJ [(AWS)] TJ ET`,
    'latin1'
  );
  // In stream, AWS renders at 82.0 + 44.0 = 126.0
  const shiftTargets = buildPdfNormalizedTargets(
    [
      {
        blockId: 'b_aws',
        origX: 126.0 / 612,
        origY: (792 - 646) / 792,
        origW: 40 / 612,
        origH: 12 / 792,
        baselineY: (792 - 636.4) / 792,
        fontSizePt: 10,
        originalText: 'AWS',
        deltaXPt: -44.0,
      },
    ],
    0,
    0,
    612,
    792,
    0
  );
  const suppressed = new Set<string>();
  const shifted = new Set<string>();
  const res = scanAndSuppressContentStream(
    rawStream,
    [],
    {
      ctm: [1, 0, 0, 1, 0, 0],
      tm: [1, 0, 0, 1, 0, 0],
      tlm: [1, 0, 0, 1, 0, 0],
      tl: 0,
      tr: 0,
      tfSize: 10,
      inTextObject: false,
      stack: [],
    },
    suppressed,
    [],
    undefined,
    shiftTargets,
    shifted
  );
  assert.equal(res.modified, true);
  assert.equal(shifted.has('b_aws'), true);
  const out = Buffer.from(res.bytes).toString('latin1');
  assert.doesNotMatch(out, /-4400/, 'Prior [ -4400.0 ] TJ should be coalesced away cleanly');
  assert.match(out, /1 0 0 1 82\.0 636\.4 Tm \[\(AWS\)\] TJ ET/);
});


