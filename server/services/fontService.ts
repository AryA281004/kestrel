import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  buildFontResolveCacheKey,
  parsePdfFontSpec,
  type ParsedPdfFontSpec,
  type PdfBaseCategory,
} from '../../shared/fontResolver.ts';
import { WORKSPACE_ROOT } from '../security/storage.ts';

const FONTS_CACHE_DIR = path.join(WORKSPACE_ROOT, 'fonts');
const ANDROID_TTF_UA =
  'Mozilla/5.0 (Linux; U; Android 2.2) AppleWebKit/533.1 (KHTML, like Gecko) Version/4.0 Mobile Safari/533.1';

const missingGoogleFamilies = new Map<string, number>(); // cacheKey -> timestamp

const GUST_TEXGYRE_MAP: Record<string, { zipUrl: string; prefix: string }> = {
  'TeX Gyre Heros': {
    zipUrl: 'https://www.gust.org.pl/projects/e-foundry/tex-gyre/heros/qhv2.004otf.zip',
    prefix: 'texgyreheros',
  },
  'TeX Gyre Termes': {
    zipUrl: 'https://www.gust.org.pl/projects/e-foundry/tex-gyre/termes/qtm2.004otf.zip',
    prefix: 'texgyretermes',
  },
  'TeX Gyre Cursor': {
    zipUrl: 'https://www.gust.org.pl/projects/e-foundry/tex-gyre/cursor/qcr2.004otf.zip',
    prefix: 'texgyrecursor',
  },
};

export interface ResolvedFontResult {
  bytes: Buffer;
  label: string;
  family: string;
  weight: number;
  italic: boolean;
  source: 'local' | 'google' | 'ctan' | 'fallback';
}

function getLocalFontPath(spec: ParsedPdfFontSpec): string {
  const isBold = spec.weight >= 600;
  const isItalic = spec.italic;
  const styleSuffix =
    isBold && isItalic
      ? 'BoldItalic'
      : isBold
      ? 'Bold'
      : isItalic
      ? 'Italic'
      : 'Regular';

  if (spec.localMatch === 'liberation-sans-narrow') {
    return `/usr/share/fonts/truetype/liberation/LiberationSansNarrow-${styleSuffix}.ttf`;
  }
  if (spec.localMatch === 'jetbrains-mono') {
    const jbName =
      spec.weight >= 800
        ? isItalic ? 'ExtraBoldItalic' : 'ExtraBold'
        : spec.weight >= 700
        ? isItalic ? 'BoldItalic' : 'Bold'
        : spec.weight >= 600
        ? isItalic ? 'SemiBoldItalic' : 'SemiBold'
        : spec.weight >= 500
        ? isItalic ? 'MediumItalic' : 'Medium'
        : spec.weight <= 200
        ? isItalic ? 'ExtraLightItalic' : 'ExtraLight'
        : spec.weight <= 300
        ? isItalic ? 'LightItalic' : 'Light'
        : isItalic ? 'Italic' : 'Regular';
    return `/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-${jbName}.ttf`;
  }
  if (spec.localMatch === 'dejavu-mono') {
    return isBold
      ? '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf'
      : '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
  }
  if (spec.localMatch === 'dejavu-sans') {
    return isBold
      ? '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
      : '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  }
  if (spec.localMatch === 'dejavu-serif') {
    return isBold
      ? '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf'
      : '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf';
  }

  if (spec.category === 'times') {
    return `/usr/share/fonts/truetype/liberation/LiberationSerif-${styleSuffix}.ttf`;
  }
  if (spec.category === 'courier') {
    return `/usr/share/fonts/truetype/liberation/LiberationMono-${styleSuffix}.ttf`;
  }
  return `/usr/share/fonts/truetype/liberation/LiberationSans-${styleSuffix}.ttf`;
}

function isValidFontBytes(buf: Buffer): boolean {
  if (!buf || buf.length < 256) return false;
  const tag = buf.subarray(0, 4).toString('ascii');
  if (tag === 'OTTO' || tag === 'true' || tag === 'typ1') return true;
  // sfnt TTF magic 00 01 00 00
  return buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00;
}

interface ParsedCssFace {
  weight: number;
  italic: boolean;
  url: string;
}

function parseGoogleFontsCss(css: string): ParsedCssFace[] {
  const faces: ParsedCssFace[] = [];
  const blockRegex = /@font-face\s*\{([^}]+)\}/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(css)) !== null) {
    const body = match[1];
    const urlMatch = /url\((https?:\/\/[^)]+\.(?:ttf|otf))\)/i.exec(body);
    if (!urlMatch) continue;
    const styleMatch = /font-style:\s*(italic|normal|oblique)/i.exec(body);
    const weightMatch = /font-weight:\s*(\d{3})/i.exec(body);
    faces.push({
      url: urlMatch[1],
      italic: styleMatch ? styleMatch[1].toLowerCase() !== 'normal' : false,
      weight: weightMatch ? Number(weightMatch[1]) : 400,
    });
  }
  return faces;
}

function pickBestFace(faces: ParsedCssFace[], targetWeight: number, targetItalic: boolean): ParsedCssFace | null {
  if (faces.length === 0) return null;
  const sorted = [...faces].sort((a, b) => {
    const aItalicPenalty = a.italic === targetItalic ? 0 : 10000;
    const bItalicPenalty = b.italic === targetItalic ? 0 : 10000;
    const aDist = aItalicPenalty + Math.abs(a.weight - targetWeight);
    const bDist = bItalicPenalty + Math.abs(b.weight - targetWeight);
    return aDist - bDist;
  });
  return sorted[0];
}

async function fetchGoogleFontTtf(
  queryFamily: string,
  targetWeight: number,
  targetItalic: boolean
): Promise<{ bytes: Buffer; matchedWeight: number; matchedItalic: boolean } | null> {
  const cacheKey = buildFontResolveCacheKey(queryFamily, targetWeight, targetItalic);
  const missTs = missingGoogleFamilies.get(cacheKey);
  if (missTs && Date.now() - missTs < 10 * 60_000) {
    return null;
  }

  fs.mkdirSync(FONTS_CACHE_DIR, { recursive: true });
  const cachePath = path.join(FONTS_CACHE_DIR, `${cacheKey}.ttf`);
  if (fs.existsSync(cachePath)) {
    try {
      const cached = await fsp.readFile(cachePath);
      if (isValidFontBytes(cached)) {
        return { bytes: cached, matchedWeight: targetWeight, matchedItalic: targetItalic };
      }
    } catch {
      // ignore corrupted cache
    }
  }

  const encoded = encodeURIComponent(queryFamily).replace(/%20/g, '+');
  const clampedW = Math.max(100, Math.min(900, Math.round(targetWeight / 100) * 100));
  const candidateCssUrls = [
    `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@${targetItalic ? 1 : 0},${clampedW}&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,700;1,400;1,700&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encoded}:wght@300;400;500;600;700;800&display=swap`,
    `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`,
  ];

  let chosen: ParsedCssFace | null = null;
  for (const cssUrl of candidateCssUrls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(cssUrl, {
        headers: { 'User-Agent': ANDROID_TTF_UA },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const css = await res.text();
      const faces = parseGoogleFontsCss(css);
      const best = pickBestFace(faces, clampedW, targetItalic);
      if (best) {
        chosen = best;
        break;
      }
    } catch {
      // try next URL shape
    }
  }

  if (!chosen) {
    missingGoogleFamilies.set(cacheKey, Date.now());
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const ttfRes = await fetch(chosen.url, { signal: controller.signal });
    clearTimeout(timer);
    if (!ttfRes.ok) {
      missingGoogleFamilies.set(cacheKey, Date.now());
      return null;
    }
    const buf = Buffer.from(await ttfRes.arrayBuffer());
    if (!isValidFontBytes(buf)) {
      missingGoogleFamilies.set(cacheKey, Date.now());
      return null;
    }
    const tmp = `${cachePath}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, cachePath);
    return { bytes: buf, matchedWeight: chosen.weight, matchedItalic: chosen.italic };
  } catch {
    missingGoogleFamilies.set(cacheKey, Date.now());
    return null;
  }
}

async function fetchGustTeXGyreFont(
  queryFamily: string,
  targetWeight: number,
  targetItalic: boolean
): Promise<{ bytes: Buffer; matchedWeight: number; matchedItalic: boolean } | null> {
  const cfg = GUST_TEXGYRE_MAP[queryFamily];
  if (!cfg) return null;

  const isBold = targetWeight >= 600;
  const matchedWeight = isBold ? 700 : 400;
  const cacheKey = buildFontResolveCacheKey(queryFamily, matchedWeight, targetItalic);
  const missTs = missingGoogleFamilies.get(cacheKey);
  if (missTs && Date.now() - missTs < 10 * 60_000) {
    return null;
  }

  fs.mkdirSync(FONTS_CACHE_DIR, { recursive: true });
  const cachePath = path.join(FONTS_CACHE_DIR, `${cacheKey}.otf`);
  if (fs.existsSync(cachePath)) {
    try {
      const cached = await fsp.readFile(cachePath);
      if (isValidFontBytes(cached)) {
        return { bytes: cached, matchedWeight, matchedItalic: targetItalic };
      }
    } catch {
      // ignore corrupted cache
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const res = await fetch(cfg.zipUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      missingGoogleFamilies.set(cacheKey, Date.now());
      return null;
    }
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const variants: { suffix: string; w: number; it: boolean }[] = [
      { suffix: `${cfg.prefix}-regular.otf`, w: 400, it: false },
      { suffix: `${cfg.prefix}-bold.otf`, w: 700, it: false },
      { suffix: `${cfg.prefix}-italic.otf`, w: 400, it: true },
      { suffix: `${cfg.prefix}-bolditalic.otf`, w: 700, it: true },
    ];
    let targetBytes: Buffer | null = null;
    for (const v of variants) {
      const entryName = Object.keys(zip.files).find((n) => n.toLowerCase().endsWith(v.suffix));
      if (!entryName) continue;
      const bytes = Buffer.from(await zip.file(entryName)!.async('nodebuffer'));
      if (!isValidFontBytes(bytes)) continue;
      const vPath = path.join(FONTS_CACHE_DIR, `${buildFontResolveCacheKey(queryFamily, v.w, v.it)}.otf`);
      const tmp = `${vPath}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, bytes);
      await fsp.rename(tmp, vPath);
      if (v.w === matchedWeight && v.it === targetItalic) {
        targetBytes = bytes;
      }
    }
    if (targetBytes) {
      return { bytes: targetBytes, matchedWeight, matchedItalic: targetItalic };
    }
  } catch {
    missingGoogleFamilies.set(cacheKey, Date.now());
  }
  return null;
}

export async function resolvePdfFontBinary(params: {
  rawName?: string;
  weight?: number;
  italic?: boolean;
  fallbackCategory?: PdfBaseCategory;
}): Promise<ResolvedFontResult> {
  const spec = parsePdfFontSpec(params.rawName || '', {
    fallbackCategory: params.fallbackCategory || 'helvetica',
    weightHint: params.weight,
    italicHint: params.italic,
  });

  if (spec.localMatch) {
    const localPath = getLocalFontPath(spec);
    if (fs.existsSync(localPath)) {
      const bytes = await fsp.readFile(localPath);
      return {
        bytes,
        label: spec.displayLabel,
        family: spec.queryFamily,
        weight: spec.weight,
        italic: spec.italic,
        source: 'local',
      };
    }
  }

  const gust = await fetchGustTeXGyreFont(spec.queryFamily, spec.weight, spec.italic);
  if (gust) {
    return {
      bytes: gust.bytes,
      label: spec.displayLabel,
      family: spec.queryFamily,
      weight: gust.matchedWeight,
      italic: gust.matchedItalic,
      source: 'ctan',
    };
  }

  const google = await fetchGoogleFontTtf(spec.queryFamily, spec.weight, spec.italic);
  if (google) {
    return {
      bytes: google.bytes,
      label: spec.displayLabel,
      family: spec.queryFamily,
      weight: google.matchedWeight,
      italic: google.matchedItalic,
      source: 'google',
    };
  }

  const fallbackPath = getLocalFontPath({ ...spec, localMatch: undefined });
  const bytes = await fsp.readFile(fallbackPath);
  return {
    bytes,
    label: spec.displayLabel,
    family: spec.category === 'times' ? 'Liberation Serif' : spec.category === 'courier' ? 'Liberation Mono' : 'Liberation Sans',
    weight: spec.weight >= 600 ? 700 : 400,
    italic: spec.italic,
    source: 'fallback',
  };
}
