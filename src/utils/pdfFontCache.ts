import {
  buildFontResolveCacheKey,
  parsePdfFontSpec,
  type PdfBaseCategory,
} from '../../shared/fontResolver.ts';

export interface ResolvedBrowserPdfFont {
  cacheKey: string;
  cssFamily: string;
  label: string;
  queryFamily: string;
  weight: number;
  italic: boolean;
  source: 'local' | 'google' | 'ctan' | 'fallback';
  ttfBytes: Uint8Array;
}

const fontResultCache = new Map<string, ResolvedBrowserPdfFont>();
const inflightFetches = new Map<string, Promise<ResolvedBrowserPdfFont>>();
const registeredCssFaces = new Set<string>();

export async function fetchResolvedPdfFont(params: {
  rawFontName?: string;
  fallbackFamily: PdfBaseCategory;
  weight?: number;
  italic?: boolean;
}): Promise<ResolvedBrowserPdfFont> {
  const spec = parsePdfFontSpec(params.rawFontName || '', {
    fallbackCategory: params.fallbackFamily,
    weightHint: params.weight,
    italicHint: params.italic,
  });

  const cacheKey = buildFontResolveCacheKey(spec.queryFamily, spec.weight, spec.italic);
  const existing = fontResultCache.get(cacheKey);
  if (existing) return existing;

  const inflight = inflightFetches.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async () => {
    const qs = new URLSearchParams({
      name: spec.rawName || spec.queryFamily,
      weight: String(spec.weight),
      italic: spec.italic ? 'true' : 'false',
      fallback: params.fallbackFamily,
      v: '3',
    });
    const res = await fetch(`/api/fonts/resolve?${qs.toString()}`);
    if (!res.ok) {
      throw new Error(`Failed to resolve PDF font (${res.status})`);
    }

    const label = res.headers.get('X-Resolved-Font-Label') || spec.displayLabel;
    const queryFamily = res.headers.get('X-Resolved-Font-Family') || spec.queryFamily;
    const resolvedWeight = Number(res.headers.get('X-Resolved-Font-Weight') || spec.weight) || spec.weight;
    const resolvedItalic = res.headers.get('X-Resolved-Font-Italic') === 'true';
    const sourceRaw = res.headers.get('X-Resolved-Font-Source');
    const source: ResolvedBrowserPdfFont['source'] =
      sourceRaw === 'local' || sourceRaw === 'google' || sourceRaw === 'ctan' ? sourceRaw : 'fallback';

    const buf = await res.arrayBuffer();
    const ttfBytes = new Uint8Array(buf);
    const cssFamily = `kestrel_pdf_${cacheKey.replace(/[^a-z0-9_]/gi, '_')}`;

    if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && !registeredCssFaces.has(cacheKey)) {
      try {
        const face = new FontFace(cssFamily, buf, {
          weight: String(resolvedWeight),
          style: resolvedItalic ? 'italic' : 'normal',
        });
        await face.load();
        document.fonts.add(face);
        registeredCssFaces.add(cacheKey);
      } catch {
        // Browser font-face registration is best-effort; embedded pdf-lib bytes still succeed
      }
    }

    const resolved: ResolvedBrowserPdfFont = {
      cacheKey,
      cssFamily,
      label,
      queryFamily,
      weight: resolvedWeight,
      italic: resolvedItalic,
      source,
      ttfBytes,
    };
    fontResultCache.set(cacheKey, resolved);
    return resolved;
  })();

  inflightFetches.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflightFetches.delete(cacheKey);
  }
}

export function getCachedResolvedPdfFont(params: {
  rawFontName?: string;
  fallbackFamily: PdfBaseCategory;
  weight?: number;
  italic?: boolean;
}): ResolvedBrowserPdfFont | null {
  const spec = parsePdfFontSpec(params.rawFontName || '', {
    fallbackCategory: params.fallbackFamily,
    weightHint: params.weight,
    italicHint: params.italic,
  });
  const cacheKey = buildFontResolveCacheKey(spec.queryFamily, spec.weight, spec.italic);
  return fontResultCache.get(cacheKey) || null;
}
