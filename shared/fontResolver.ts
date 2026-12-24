export type PdfBaseCategory = 'helvetica' | 'times' | 'courier';

export interface ParsedPdfFontSpec {
  rawName: string;
  cleanName: string;
  queryFamily: string;
  displayLabel: string;
  weight: number; // 100..900
  italic: boolean;
  category: PdfBaseCategory;
  localMatch?:
    | 'liberation-sans'
    | 'liberation-serif'
    | 'liberation-mono'
    | 'liberation-sans-narrow'
    | 'jetbrains-mono'
    | 'dejavu-sans'
    | 'dejavu-serif'
    | 'dejavu-mono';
}

interface FontAliasEntry {
  match: RegExp;
  queryFamily: string;
  label?: string;
  category: PdfBaseCategory;
  localMatch?: ParsedPdfFontSpec['localMatch'];
}

const FONT_ALIAS_TABLE: FontAliasEntry[] = [
  { match: /^liberation\s*sans\s*narrow$/i, queryFamily: 'Liberation Sans Narrow', label: 'Liberation Sans Narrow', category: 'helvetica', localMatch: 'liberation-sans-narrow' },
  { match: /^(arial|arial\s*mt|liberation\s*sans|free\s*sans)$/i, queryFamily: 'Liberation Sans', category: 'helvetica', localMatch: 'liberation-sans' },
  { match: /^(tex\s*gyre\s*heros(?:\s*cn)?|helvetica(?:\s*neue)?|nimbus\s*san(?:s)?(?:\s*l)?(?:\s*ps)?)$/i, queryFamily: 'TeX Gyre Heros', label: 'TeX Gyre Heros', category: 'helvetica' },
  { match: /^(times\s*new\s*roman|times\s*roman|times|times\s*ps|liberation\s*serif|free\s*serif)$/i, queryFamily: 'Liberation Serif', category: 'times', localMatch: 'liberation-serif' },
  { match: /^(tex\s*gyre\s*termes|nimbus\s*rom(?:an)?(?:\s*no9\s*l|\s*ps)?)$/i, queryFamily: 'TeX Gyre Termes', label: 'TeX Gyre Termes', category: 'times' },
  { match: /^(courier\s*new|courier|courier\s*std|liberation\s*mono|free\s*mono)$/i, queryFamily: 'Liberation Mono', category: 'courier', localMatch: 'liberation-mono' },
  { match: /^(tex\s*gyre\s*cursor|nimbus\s*mon(?:o)?(?:\s*l|\s*ps)?)$/i, queryFamily: 'TeX Gyre Cursor', label: 'TeX Gyre Cursor', category: 'courier' },
  { match: /^jet\s*brains\s*mono$/i, queryFamily: 'JetBrains Mono', label: 'JetBrains Mono', category: 'courier', localMatch: 'jetbrains-mono' },
  { match: /^deja\s*vu\s*sans\s*mono$/i, queryFamily: 'DejaVu Sans Mono', label: 'DejaVu Sans Mono', category: 'courier', localMatch: 'dejavu-mono' },
  { match: /^deja\s*vu\s*sans$/i, queryFamily: 'DejaVu Sans', label: 'DejaVu Sans', category: 'helvetica', localMatch: 'dejavu-sans' },
  { match: /^deja\s*vu\s*serif$/i, queryFamily: 'DejaVu Serif', label: 'DejaVu Serif', category: 'times', localMatch: 'dejavu-serif' },
  { match: /^(calibri|carlito)$/i, queryFamily: 'Carlito', label: 'Calibri (Carlito)', category: 'helvetica' },
  { match: /^(cambria|caladea)$/i, queryFamily: 'Caladea', label: 'Cambria (Caladea)', category: 'times' },
  { match: /^(georgia|gelasio)$/i, queryFamily: 'Gelasio', label: 'Georgia (Gelasio)', category: 'times' },
  { match: /^(garamond|eb\s*garamond)$/i, queryFamily: 'EB Garamond', label: 'EB Garamond', category: 'times' },
  { match: /^(palatino|palatino\s*linotype|book\s*antiqua|domine)$/i, queryFamily: 'Lora', label: 'Palatino (Lora)', category: 'times' },
  { match: /^(segoe\s*ui|sf\s*pro(?:\s*text|\s*display)?|system\s*ui|-apple-system|blinkmacsystemfont|inter)$/i, queryFamily: 'Inter', category: 'helvetica' },
  { match: /^(verdana|tahoma|trebuchet\s*ms|open\s*sans)$/i, queryFamily: 'Open Sans', category: 'helvetica' },
  { match: /^(consolas|monaco|menlo|lucida\s*console|inconsolata)$/i, queryFamily: 'Inconsolata', category: 'courier' },
  { match: /^(cmr\d*|cmbx\d*|cmti\d*|cmsl\d*|cmmi\d*|stix(?:\s*two\s*text)?)$/i, queryFamily: 'STIX Two Text', label: 'STIX Two Text', category: 'times' },
  { match: /^(cmss\d*|fira\s*sans)$/i, queryFamily: 'Fira Sans', label: 'Fira Sans', category: 'helvetica' },
  { match: /^(cmtt\d*|fira\s*code|fira\s*mono)$/i, queryFamily: 'Fira Mono', label: 'Fira Mono', category: 'courier' },
  { match: /^noto\s*sans$/i, queryFamily: 'Noto Sans', label: 'Noto Sans', category: 'helvetica' },
  { match: /^noto\s*serif$/i, queryFamily: 'Noto Serif', label: 'Noto Serif', category: 'times' },
  { match: /^noto\s*sans\s*mono$/i, queryFamily: 'Noto Sans Mono', label: 'Noto Sans Mono', category: 'courier' },
  { match: /^source\s*sans(?:\s*pro|\s*3)?$/i, queryFamily: 'Source Sans 3', label: 'Source Sans 3', category: 'helvetica' },
  { match: /^source\s*serif(?:\s*pro|\s*4)?$/i, queryFamily: 'Source Serif 4', label: 'Source Serif 4', category: 'times' },
  { match: /^source\s*code\s*pro$/i, queryFamily: 'Source Code Pro', label: 'Source Code Pro', category: 'courier' },
  { match: /^pt\s*sans$/i, queryFamily: 'PT Sans', label: 'PT Sans', category: 'helvetica' },
  { match: /^pt\s*serif$/i, queryFamily: 'PT Serif', label: 'PT Serif', category: 'times' },
  { match: /^ibm\s*plex\s*sans$/i, queryFamily: 'IBM Plex Sans', label: 'IBM Plex Sans', category: 'helvetica' },
  { match: /^ibm\s*plex\s*serif$/i, queryFamily: 'IBM Plex Serif', label: 'IBM Plex Serif', category: 'times' },
  { match: /^ibm\s*plex\s*mono$/i, queryFamily: 'IBM Plex Mono', label: 'IBM Plex Mono', category: 'courier' },
];

export function detectNumericFontWeight(raw: string, boldHint?: boolean): number {
  const lower = raw.toLowerCase();
  const tail = '(?:italic|oblique|slant|\\b)';
  if (new RegExp(`(extra[\\s_-]*black|ultra[\\s_-]*black)`).test(lower)) return 950;
  if (new RegExp(`\\bblack${tail}|[-_,]blk\\b`).test(lower)) return 900;
  if (new RegExp(`(extra[\\s_-]*bold|ultra[\\s_-]*bold|\\bheavy${tail})`).test(lower)) return 800;
  if (new RegExp(`(semi[\\s_-]*bold|demi[\\s_-]*bold|\\bsemibold${tail}|\\bdemibold${tail}|\\bdemi${tail})`).test(lower)) return 600;
  if (/(\bbold\b|[-_,]bold|bold(?:italic|oblique|mt)?|cmbx|[-_,]bd\b|[-_,]b\b)/i.test(lower) || /[-+]bol\b/i.test(lower)) {
    return 700;
  }
  if (new RegExp(`(\\bmedium${tail}|[-_,]med(?:ium)?${tail})`).test(lower)) return 500;
  if (new RegExp(`(extra[\\s_-]*light|ultra[\\s_-]*light)`).test(lower)) return 200;
  if (new RegExp(`(\\blight${tail}|[-_,]lt\\b)`).test(lower)) return 300;
  if (new RegExp(`(\\bthin${tail}|hairline)`).test(lower)) return 100;
  if (boldHint) return 700;
  return 400;
}

export function cleanPdfFontBaseName(rawFontName: string): string {
  let work = (rawFontName || '').trim();
  // Remove PDF.js internal handles & generic fallback keywords when extracting primary name
  work = work.replace(/\bg_d\d+_f\d+\b/gi, ' ');
  work = work.replace(/\b[fF]\d+\b(?=\s|$)/g, ' ');
  work = work.replace(/\b(sans-serif|serif|monospace)\b/gi, ' ');
  // Strip 6-char subset tags such as "AAAAAA+" or "BAAAAA+"
  work = work.replace(/\b[A-Z]{6}\+/g, '');

  // Take first meaningful token if PDF.js concatenated "item.fontName fontObj.name ..."
  const tokens = work.split(/\s+/).filter(Boolean);
  let primary = tokens[0] || '';
  if (!primary) return '';

  // Remove trailing numeric instance/subset IDs emitted by PDF writers (e.g. "Lato-Bold-7572", "Arial_001")
  // and trailing style/weight/vendor suffixes at separators or end of token
  primary = primary
    .replace(/[-_#]\d{2,6}$/g, '')
    .replace(/([,\-_](BoldItalic|BoldOblique|SemiBoldItalic|MediumItalic|LightItalic|BoldMT|ItalicMT|Bold|Italic|Oblique|Regular|Medium|SemiBold|DemiBold|ExtraBold|UltraBold|Black|Heavy|Light|ExtraLight|Thin|Book|Roman|Slanted|Condensed|Narrow|PSMT|MT|PS|Std|Pro|LT|W3|W6|W7|\d{2,6}))+$/gi, '')
    .replace(/(PSMT|PS|MT|Std|Pro)$/i, '')
    .replace(/(BoldItalic|BoldOblique|SemiBold|DemiBold|ExtraBold|Black|Italic|Oblique|Regular|Medium|Bold|Light|Thin)$/i, '')
    .replace(/(PSMT|PS|MT|Std|Pro)$/i, '')
    .replace(/[_-]+$/g, '');

  // Split CamelCase words cleanly (preserving TeXGyre -> TeX Gyre, FontAwesome5 -> Font Awesome 5)
  const spaced = primary
    .replace(/^TeX(?=[A-Z])/g, 'TeX ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\bTe\s+X\b/g, 'TeX')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return spaced;
}

export function parsePdfFontSpec(
  rawFontName = '',
  opts?: {
    fallbackCategory?: PdfBaseCategory;
    boldHint?: boolean;
    italicHint?: boolean;
    weightHint?: number;
  }
): ParsedPdfFontSpec {
  const stripped = rawFontName.replace(/\b[A-Z]{6}\+/g, '');
  const weight =
    typeof opts?.weightHint === 'number' && Number.isFinite(opts.weightHint)
      ? opts.weightHint
      : detectNumericFontWeight(stripped, opts?.boldHint);

  const italic =
    Boolean(opts?.italicHint) ||
    /(italic|oblique|slant|cmti|cmsl|[-_,]it\b|[-_,]i\b|italicmt\b)/i.test(stripped);

  const cleanName = cleanPdfFontBaseName(rawFontName);
  const categoryFallback: PdfBaseCategory = opts?.fallbackCategory || 'helvetica';

  if (cleanName) {
    for (const entry of FONT_ALIAS_TABLE) {
      if (entry.match.test(cleanName)) {
        return {
          rawName: rawFontName,
          cleanName,
          queryFamily: entry.queryFamily,
          displayLabel: entry.label || cleanName,
          weight,
          italic,
          category: entry.category,
          localMatch: entry.localMatch,
        };
      }
    }

    const guessedCat: PdfBaseCategory =
      /(mono|code|console|typewriter)/i.test(cleanName)
        ? 'courier'
        : /(serif|garamond|cambria|georgia|palatino|times|baskerville|merriweather|lora|playfair|stix|book)/i.test(cleanName)
        ? 'times'
        : categoryFallback;

    return {
      rawName: rawFontName,
      cleanName,
      queryFamily: cleanName,
      displayLabel: cleanName,
      weight,
      italic,
      category: guessedCat,
    };
  }

  // Fallback to base category mapped cleanly to Liberation
  if (categoryFallback === 'times') {
    return {
      rawName: rawFontName,
      cleanName: 'Times New Roman',
      queryFamily: 'Liberation Serif',
      displayLabel: 'Times',
      weight,
      italic,
      category: 'times',
      localMatch: 'liberation-serif',
    };
  }
  if (categoryFallback === 'courier') {
    return {
      rawName: rawFontName,
      cleanName: 'Courier New',
      queryFamily: 'Liberation Mono',
      displayLabel: 'Courier',
      weight,
      italic,
      category: 'courier',
      localMatch: 'liberation-mono',
    };
  }
  return {
    rawName: rawFontName,
    cleanName: 'Helvetica',
    queryFamily: 'Liberation Sans',
    displayLabel: 'Helvetica',
    weight,
    italic,
    category: 'helvetica',
    localMatch: 'liberation-sans',
  };
}

export function buildFontResolveCacheKey(queryFamily: string, weight: number, italic: boolean): string {
  const safeFamily = queryFamily
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const clampedWeight = Math.max(100, Math.min(900, Math.round(weight / 100) * 100));
  return `${safeFamily || 'liberation-sans'}-${clampedWeight}-${italic ? 'italic' : 'normal'}`;
}
