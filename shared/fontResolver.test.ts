import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFontResolveCacheKey,
  cleanPdfFontBaseName,
  detectNumericFontWeight,
  parsePdfFontSpec,
} from './fontResolver.ts';

test('parsePdfFontSpec maps subset-prefixed, office, and Google Fonts accurately', () => {
  const calibri = parsePdfFontSpec('AAAAAA+Calibri-BoldItalic');
  assert.equal(calibri.cleanName, 'Calibri');
  assert.equal(calibri.queryFamily, 'Carlito');
  assert.equal(calibri.displayLabel, 'Calibri (Carlito)');
  assert.equal(calibri.weight, 700);
  assert.equal(calibri.italic, true);
  assert.equal(calibri.category, 'helvetica');

  const latoSemi = parsePdfFontSpec('BCDEFG+Lato-SemiBold');
  assert.equal(latoSemi.cleanName, 'Lato');
  assert.equal(latoSemi.queryFamily, 'Lato');
  assert.equal(latoSemi.weight, 600);
  assert.equal(latoSemi.italic, false);

  const times = parsePdfFontSpec('TimesNewRomanPS-BoldMT');
  assert.equal(times.cleanName, 'Times New Roman');
  assert.equal(times.queryFamily, 'Liberation Serif');
  assert.equal(times.weight, 700);
  assert.equal(times.localMatch, 'liberation-serif');

  const jb = parsePdfFontSpec('JetBrainsMono-MediumItalic');
  assert.equal(jb.queryFamily, 'JetBrains Mono');
  assert.equal(jb.weight, 500);
  assert.equal(jb.italic, true);
  assert.equal(jb.localMatch, 'jetbrains-mono');

  const merri = parsePdfFontSpec('Merriweather-Light');
  assert.equal(merri.queryFamily, 'Merriweather');
  assert.equal(merri.weight, 300);
  assert.equal(merri.category, 'times');

  assert.equal(cleanPdfFontBaseName('g_d0_f4 OpenSans-Bold'), 'Open Sans');
  assert.equal(detectNumericFontWeight('Roboto-Black'), 900);
  assert.equal(buildFontResolveCacheKey('Lato', 700, false), 'lato-700-normal');

  const latoSubset = parsePdfFontSpec('Lato-Bold-7572');
  assert.equal(latoSubset.cleanName, 'Lato');
  assert.equal(latoSubset.queryFamily, 'Lato');
  assert.equal(latoSubset.weight, 700);
  assert.equal(latoSubset.italic, false);

  const mwSubset = parsePdfFontSpec('Merriweather-Italic-8659');
  assert.equal(mwSubset.cleanName, 'Merriweather');
  assert.equal(mwSubset.queryFamily, 'Merriweather');
  assert.equal(mwSubset.weight, 400);
  assert.equal(mwSubset.italic, true);

  const ss3Subset = parsePdfFontSpec('SourceSans3-SemiBold-1024');
  assert.equal(ss3Subset.cleanName, 'Source Sans 3');
  assert.equal(ss3Subset.queryFamily, 'Source Sans 3');
  assert.equal(ss3Subset.weight, 600);

  const herosReg = parsePdfFontSpec('TBDXBW+TeXGyreHeros-Regular');
  assert.equal(herosReg.cleanName, 'TeX Gyre Heros');
  assert.equal(herosReg.queryFamily, 'TeX Gyre Heros');
  assert.equal(herosReg.weight, 400);
  assert.equal(herosReg.italic, false);

  const herosBold = parsePdfFontSpec('PRFLZA+TeXGyreHeros-Bold');
  assert.equal(herosBold.queryFamily, 'TeX Gyre Heros');
  assert.equal(herosBold.weight, 700);

  const termesIt = parsePdfFontSpec('LDVFMM+TeXGyreTermes-Italic');
  assert.equal(termesIt.queryFamily, 'TeX Gyre Termes');
  assert.equal(termesIt.weight, 400);
  assert.equal(termesIt.italic, true);
});
