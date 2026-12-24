import {
  AUDIO_OPTIONS,
  CATEGORY_ORDER,
  FORMAT_CATALOG,
  IMAGE_OPTIONS,
  TOOL_DIRECTORY,
  VIDEO_OPTIONS,
} from '../../shared/catalog.ts';
import type { FormatCategory, FormatMetadata, OptionDefinition, ToolDefinition } from '../../shared/types.ts';

export interface AdapterSummary {
  name: string;
  engine: string;
  inputFormats: string[];
  outputFormats: string[];
  operations: string[];
}

export interface TargetFormatGroups {
  recommended: FormatMetadata[];
  other: FormatMetadata[];
  all: FormatMetadata[];
}

/**
 * Curated high-intent conversion targets per primary file format.
 * Mirrors the real converter capabilities of Kestrel's backend adapters.
 */
const RECOMMENDED_TARGETS: Record<string, string[]> = {
  pdf: ['docx', 'png', 'jpg', 'webp', 'txt', 'html', 'md', 'epub', 'pptx'],
  docx: ['pdf', 'html', 'md', 'txt', 'rtf', 'epub'],
  odt: ['docx', 'pdf', 'html', 'md', 'txt'],
  rtf: ['docx', 'pdf', 'html', 'txt', 'md'],
  epub: ['pdf', 'html', 'md', 'txt', 'docx'],
  txt: ['pdf', 'docx', 'html', 'md', 'rtf'],
  md: ['pdf', 'html', 'docx', 'pptx', 'epub', 'txt'],
  html: ['pdf', 'docx', 'md', 'txt', 'epub'],
  jpg: ['webp', 'png', 'avif', 'pdf', 'bmp', 'tiff', 'ico', 'gif'],
  png: ['webp', 'jpg', 'avif', 'ico', 'pdf', 'bmp', 'tiff', 'gif'],
  webp: ['png', 'jpg', 'avif', 'pdf', 'ico', 'bmp', 'tiff'],
  avif: ['png', 'jpg', 'webp', 'pdf', 'tiff'],
  gif: ['mp4', 'webp', 'png', 'jpg', 'avif'],
  svg: ['png', 'webp', 'jpg', 'avif', 'ico', 'pdf'],
  bmp: ['png', 'jpg', 'webp', 'avif', 'pdf'],
  tiff: ['png', 'jpg', 'webp', 'pdf', 'avif'],
  ico: ['png', 'webp', 'jpg'],
  xlsx: ['csv', 'json', 'ods', 'html', 'pdf', 'tsv', 'xml'],
  xls: ['xlsx', 'csv', 'json', 'ods', 'html', 'pdf'],
  csv: ['xlsx', 'json', 'xml', 'html', 'ods', 'tsv', 'pdf'],
  tsv: ['xlsx', 'csv', 'json', 'ods', 'html'],
  ods: ['xlsx', 'csv', 'json', 'html', 'pdf'],
  pptx: ['pdf', 'html', 'txt', 'json'],
  mp3: ['wav', 'flac', 'ogg', 'm4a', 'opus', 'aac', 'aiff'],
  wav: ['mp3', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'],
  flac: ['mp3', 'wav', 'aac', 'm4a', 'ogg', 'opus'],
  aac: ['mp3', 'wav', 'm4a', 'ogg', 'flac'],
  ogg: ['mp3', 'wav', 'flac', 'opus', 'm4a'],
  opus: ['mp3', 'wav', 'ogg', 'flac', 'm4a'],
  m4a: ['mp3', 'wav', 'flac', 'aac', 'ogg'],
  aiff: ['mp3', 'wav', 'flac', 'm4a'],
  mp4: ['webm', 'gif', 'mp3', 'mov', 'mkv', 'avi', 'wav'],
  mov: ['mp4', 'webm', 'gif', 'mp3', 'mkv'],
  avi: ['mp4', 'webm', 'mkv', 'mov', 'mp3'],
  mkv: ['mp4', 'webm', 'mov', 'mp3', 'avi'],
  webm: ['mp4', 'gif', 'mp3', 'mov', 'mkv'],
  mpeg: ['mp4', 'webm', 'mp3', 'mkv'],
  '3gp': ['mp4', 'mp3', 'webm'],
  zip: ['gz', 'tar', 'json'],
  tar: ['zip', 'gz', 'json'],
  gz: ['zip', 'tar', 'json'],
  json: ['yaml', 'xml', 'toml', 'csv', 'xlsx', 'html'],
  yaml: ['json', 'xml', 'toml'],
  xml: ['json', 'yaml', 'csv', 'xlsx'],
  toml: ['json', 'yaml', 'xml'],
  sql: ['txt', 'md'],
  css: ['txt'],
  js: ['txt'],
  ts: ['txt'],
  srt: ['txt', 'md'],
  obj: ['stl', 'ply'],
  stl: ['obj', 'ply'],
  ply: ['obj', 'stl'],
};

const POPULAR_PRIMARY_FORMATS = [
  'pdf',
  'png',
  'jpg',
  'docx',
  'xlsx',
  'csv',
  'mp4',
  'mp3',
  'webp',
  'json',
  'md',
  'pptx',
  'svg',
  'zip',
  'obj',
];

const FORMAT_BY_EXT = new Map<string, FormatMetadata>(
  FORMAT_CATALOG.map((f) => [f.ext.toLowerCase(), f])
);

export function getFormatMetadata(ext: string): FormatMetadata | undefined {
  return FORMAT_BY_EXT.get(ext.toLowerCase());
}

/**
 * Returns all production-supported source formats users can choose as their primary file type.
 */
export function getSelectableSourceFormats(category?: FormatCategory | 'popular' | 'all'): FormatMetadata[] {
  const productionInputs = FORMAT_CATALOG.filter((f) => f.supportLevel === 'production' && f.canInput);

  if (!category || category === 'all') {
    return productionInputs;
  }

  if (category === 'popular') {
    const ordered = POPULAR_PRIMARY_FORMATS.map((ext) => FORMAT_BY_EXT.get(ext)).filter(
      (f): f is FormatMetadata => Boolean(f && f.supportLevel === 'production' && f.canInput)
    );
    return ordered;
  }

  return productionInputs.filter((f) => f.category === category);
}

/**
 * Returns every valid target format that `sourceExt` can convert into.
 * Combines live adapter declarations (when fetched) with curated recommendations & tool catalog coverage.
 */
export function getTargetFormatsForSource(
  sourceExt: string,
  adapters?: AdapterSummary[]
): TargetFormatGroups {
  const src = sourceExt.toLowerCase();
  const allowedExts = new Set<string>();

  // 1. Recommended conversions known to work on the backend
  for (const rec of RECOMMENDED_TARGETS[src] || []) {
    if (rec !== src) allowedExts.add(rec);
  }

  // 2. Direct conversion tools declared in TOOL_DIRECTORY
  for (const tool of TOOL_DIRECTORY) {
    if (tool.supportLevel !== 'production') continue;
    if (tool.operation && !['convert', 'extract-audio', 'to-gif'].includes(tool.operation)) continue;
    if (tool.outputFormat === '*' || tool.outputFormat === src) continue;
    if (tool.inputFormats.includes(src)) {
      allowedExts.add(tool.outputFormat.toLowerCase());
    }
  }

  // 3. Live backend adapters (when available) — guarantees sync with server registry
  if (adapters && adapters.length > 0) {
    for (const adapter of adapters) {
      if (adapter.name === 'AiIntelligenceConverter') continue;
      const acceptsInput = adapter.inputFormats.includes('*') || adapter.inputFormats.includes(src);
      if (!acceptsInput) continue;
      for (const out of adapter.outputFormats) {
        const lowerOut = out.toLowerCase();
        if (lowerOut === '*' || lowerOut === src) continue;
        // Archive adapter supports packaging any file into zip/gz
        if (adapter.name === 'ArchiveConverter' && !['zip', 'tar', 'gz'].includes(src)) {
          if (lowerOut === 'zip' || lowerOut === 'gz') allowedExts.add(lowerOut);
          continue;
        }
        allowedExts.add(lowerOut);
      }
    }
  } else {
    // Any file can always be archived into ZIP or TAR.GZ
    if (src !== 'zip') allowedExts.add('zip');
    if (src !== 'gz') allowedExts.add('gz');
  }

  // Filter to production output formats in FORMAT_CATALOG
  const validMeta = Array.from(allowedExts)
    .map((ext) => FORMAT_BY_EXT.get(ext))
    .filter((m): m is FormatMetadata => Boolean(m && m.supportLevel === 'production' && m.canOutput));

  const recOrder = RECOMMENDED_TARGETS[src] || [];
  const recSet = new Set(recOrder);

  const recommended = recOrder
    .map((ext) => validMeta.find((m) => m.ext === ext))
    .filter((m): m is FormatMetadata => Boolean(m));

  const other = validMeta
    .filter((m) => !recSet.has(m.ext))
    .sort((a, b) => {
      const catDiff = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
      if (catDiff !== 0) return catDiff;
      return a.label.localeCompare(b.label);
    });

  return {
    recommended,
    other,
    all: [...recommended, ...other],
  };
}

/**
 * Checks whether reversing (toExt -> fromExt) is a valid conversion pair.
 */
export function canSwapFormatPair(fromExt: string, toExt: string, adapters?: AdapterSummary[]): boolean {
  const reverseSrc = getFormatMetadata(toExt);
  if (!reverseSrc || !reverseSrc.canInput || reverseSrc.supportLevel !== 'production') return false;
  const reverseTargets = getTargetFormatsForSource(toExt, adapters);
  return reverseTargets.all.some((m) => m.ext === fromExt.toLowerCase());
}

/**
 * Picks appropriate options for a synthesized conversion pair based on source/target categories.
 */
function inferOptionsForPair(fromMeta: FormatMetadata | undefined, toMeta: FormatMetadata | undefined): OptionDefinition[] {
  if (toMeta?.category === 'image') return IMAGE_OPTIONS;
  if (toMeta?.category === 'audio') return AUDIO_OPTIONS;
  if (toMeta?.category === 'video') return VIDEO_OPTIONS;
  if (fromMeta?.category === 'image' && toMeta?.ext === 'pdf') {
    return [
      {
        key: 'pageSize',
        label: 'Page Size',
        type: 'select',
        defaultValue: 'A4',
        options: [
          { value: 'A4', label: 'A4 (Standard)' },
          { value: 'Letter', label: 'US Letter' },
          { value: 'fit', label: 'Fit to image size' },
        ],
      },
    ];
  }
  return [];
}

/**
 * Finds the best existing ToolDefinition for `fromExt -> toExt`, or synthesizes a
 * complete ToolDefinition backed by the real backend conversion endpoint.
 */
export function resolveToolForFormatPair(fromExt: string, toExt: string): ToolDefinition {
  const src = fromExt.toLowerCase();
  const dst = toExt.toLowerCase();

  // 1. Prefer an exact single-source conversion tool in TOOL_DIRECTORY
  const exactMatch = TOOL_DIRECTORY.find(
    (t) =>
      t.supportLevel === 'production' &&
      (t.operation === 'convert' || !t.operation) &&
      t.outputFormat.toLowerCase() === dst &&
      t.inputFormats.includes(src) &&
      t.inputFormats.length === 1
  );
  if (exactMatch) return exactMatch;

  // 2. Next prefer a multi-input conversion tool matching both src and dst
  const broadMatch = TOOL_DIRECTORY.find(
    (t) =>
      t.supportLevel === 'production' &&
      (t.operation === 'convert' || t.operation === 'extract-audio' || t.operation === 'to-gif') &&
      t.outputFormat.toLowerCase() === dst &&
      t.inputFormats.includes(src)
  );
  if (broadMatch) {
    return {
      ...broadMatch,
      id: `pair-${src}-to-${dst}`,
      name: `${src.toUpperCase()} to ${dst.toUpperCase()}`,
      inputFormats: [src],
      outputFormat: dst,
    };
  }

  // 3. Synthesize a real, backend-valid conversion tool definition
  const fromMeta = getFormatMetadata(src);
  const toMeta = getFormatMetadata(dst);
  const category: FormatCategory = fromMeta?.category || toMeta?.category || 'document';
  const isVideoToAudio = fromMeta?.category === 'video' && toMeta?.category === 'audio';
  const isArchivePack = (dst === 'zip' || dst === 'gz') && fromMeta?.category !== 'archive';

  return {
    id: `pair-${src}-to-${dst}`,
    name: `${src.toUpperCase()} to ${dst.toUpperCase()}`,
    description: isArchivePack
      ? `Package your ${fromMeta?.label || src.toUpperCase()} files into a compressed ${toMeta?.label || dst.toUpperCase()} archive.`
      : `Convert ${fromMeta?.label || src.toUpperCase()} files directly into ${toMeta?.label || dst.toUpperCase()} format.`,
    category,
    group: `Convert ${fromMeta?.label || src.toUpperCase()}`,
    icon: isArchivePack ? 'archive' : isVideoToAudio ? 'music' : 'repeat',
    inputFormats: [src],
    outputFormat: dst,
    operation: isVideoToAudio ? 'extract-audio' : 'convert',
    engine: 'Kestrel Universal Engine',
    supportLevel: 'production',
    options: inferOptionsForPair(fromMeta, toMeta),
  };
}

/**
 * Returns non-conversion specialized actions (Merge, Split, Compress, Rotate, Resize, AI Summarize, etc.)
 * tailored for the user's chosen primary format.
 */
export function getSpecializedToolsForSource(sourceExt: string): ToolDefinition[] {
  const src = sourceExt.toLowerCase();
  const srcCat = getFormatMetadata(src)?.category;

  const specialized = TOOL_DIRECTORY.filter(
    (t) =>
      t.supportLevel === 'production' &&
      t.operation !== 'convert' &&
      (t.inputFormats.includes(src) || (t.inputFormats.includes('*') && t.category === srcCat))
  );

  specialized.sort((a, b) => {
    const aNative = a.category === srcCat ? 1 : 0;
    const bNative = b.category === srcCat ? 1 : 0;
    if (aNative !== bNative) return bNative - aNative;
    const aPop = (a.popular ? 2 : 0) + (a.recommended ? 1 : 0);
    const bPop = (b.popular ? 2 : 0) + (b.recommended ? 1 : 0);
    if (aPop !== bPop) return bPop - aPop;
    return a.name.localeCompare(b.name);
  });

  return specialized;
}
