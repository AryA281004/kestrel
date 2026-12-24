import { CATEGORY_LABELS, FORMAT_CATALOG, TOOL_DIRECTORY } from './catalog.ts';
import type { FormatCategory, ToolDefinition } from './types.ts';

export interface ToolSearchResult {
  tool: ToolDefinition;
  score: number;
  matchReason: string;
}

export interface SearchOutput {
  query: string;
  results: ToolSearchResult[];
  detectedIntent?: string;
  suggestedFormatPair?: { from?: string; to?: string };
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'my', 'this', 'that', 'file', 'files', 'document', 'please', 'want', 'need', 'how', 'can', 'i', 'do', 'for', 'with', 'in', 'on', 'of', 'from', 'into', 'to', 'and', 'or', 'make', 'get',
]);

const FORMAT_ALIASES: Record<string, string> = {
  word: 'docx',
  doc: 'docx',
  docx: 'docx',
  excel: 'xlsx',
  spreadsheet: 'xlsx',
  xls: 'xls',
  xlsx: 'xlsx',
  csv: 'csv',
  tsv: 'tsv',
  ods: 'ods',
  powerpoint: 'pptx',
  ppt: 'pptx',
  pptx: 'pptx',
  slides: 'pptx',
  pdf: 'pdf',
  jpeg: 'jpg',
  jpg: 'jpg',
  png: 'png',
  webp: 'webp',
  avif: 'avif',
  gif: 'gif',
  svg: 'svg',
  bmp: 'bmp',
  tiff: 'tiff',
  ico: 'ico',
  favicon: 'ico',
  markdown: 'md',
  md: 'md',
  html: 'html',
  webpage: 'html',
  text: 'txt',
  txt: 'txt',
  rtf: 'rtf',
  odt: 'odt',
  epub: 'epub',
  ebook: 'epub',
  mp3: 'mp3',
  wav: 'wav',
  flac: 'flac',
  aac: 'aac',
  ogg: 'ogg',
  opus: 'opus',
  m4a: 'm4a',
  aiff: 'aiff',
  audio: 'mp3',
  mp4: 'mp4',
  mov: 'mov',
  avi: 'avi',
  mkv: 'mkv',
  webm: 'webm',
  video: 'mp4',
  zip: 'zip',
  tar: 'tar',
  tgz: 'gz',
  gzip: 'gz',
  json: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  toml: 'toml',
  sql: 'sql',
  css: 'css',
  js: 'js',
  javascript: 'js',
  ts: 'ts',
  typescript: 'ts',
  srt: 'srt',
  subtitles: 'srt',
  obj: 'obj',
  stl: 'stl',
  ply: 'ply',
};

const INTENT_RULES: {
  pattern: RegExp;
  label: string;
  boostIds?: string[];
  boostOps?: string[];
  targetOut?: string;
}[] = [
  {
    pattern: /convert\s+(everything|all|anything)\s+(to|into)\s+pdf/i,
    label: 'Convert documents, spreadsheets, presentations & images to PDF',
    targetOut: 'pdf',
    boostIds: ['word-to-pdf', 'excel-to-pdf', 'ppt-to-pdf', 'jpg-to-pdf', 'png-to-pdf', 'html-to-pdf', 'md-to-pdf', 'epub-to-pdf'],
  },
  {
    pattern: /compress\s+(my\s+)?video|shrink\s+video|reduce\s+video/i,
    label: 'Video compression & size reduction',
    boostIds: ['video-compress', 'video-to-mp4'],
    boostOps: ['compress'],
  },
  {
    pattern: /transparent|remove\s+(white\s+)?background/i,
    label: 'Create transparent PNG with alpha channel',
    boostIds: ['image-transparent'],
  },
  {
    pattern: /extract\s+tables?\s+(from\s+)?(excel|spreadsheet|pdf)/i,
    label: 'Extract structured tables into CSV or JSON',
    boostIds: ['pdf-ai-extract-tables', 'excel-split-sheets', 'xlsx-to-json', 'xlsx-to-csv'],
  },
  {
    pattern: /pdf\s+(to|into)\s+(editable\s+)?word|editable\s+word/i,
    label: 'Convert PDF into editable Word (DOCX)',
    boostIds: ['pdf-to-docx'],
  },
  {
    pattern: /duplicate\s+(rows?|lines?)|deduplicat/i,
    label: 'Remove duplicate rows or lines',
    boostIds: ['excel-remove-duplicates', 'text-dedupe-lines'],
    boostOps: ['remove-duplicates', 'remove-duplicate-lines'],
  },
  {
    pattern: /extract\s+audio|video\s+to\s+(mp3|audio|wav)/i,
    label: 'Extract audio track from video',
    boostIds: ['video-to-audio'],
    boostOps: ['extract-audio'],
  },
  {
    pattern: /summariz|tldr|key\s+takeaways|book\s+notes/i,
    label: 'AI summarization & highlights',
    boostOps: ['ai-summarize', 'ai-book-notes', 'ai-data-analysis'],
  },
  {
    pattern: /translat/i,
    label: 'AI document translation',
    boostOps: ['ai-translate'],
  },
  {
    pattern: /transcrib|speech\s+to\s+text|subtitles?|captions?/i,
    label: 'Speech transcription & subtitles',
    boostOps: ['ai-transcribe', 'ai-subtitles'],
  },
];

function extractFormatPair(query: string): { from?: string; to?: string } {
  const pairMatch = query
    .toLowerCase()
    .match(/\b([a-z0-9]+)\s+(?:to|into|->|→)\s+(?:editable\s+)?([a-z0-9]+)\b/);
  if (pairMatch) {
    const rawFrom = pairMatch[1];
    const rawTo = pairMatch[2];
    const from = FORMAT_ALIASES[rawFrom];
    const to = FORMAT_ALIASES[rawTo];
    if (from || to) return { from, to };
  }
  const toOnly = query.toLowerCase().match(/\b(?:to|into|as)\s+(?:editable\s+)?([a-z0-9]+)\b/);
  if (toOnly && FORMAT_ALIASES[toOnly[1]]) {
    return { to: FORMAT_ALIASES[toOnly[1]] };
  }
  return {};
}

export function searchTools(query: string, tools: ToolDefinition[] = TOOL_DIRECTORY): SearchOutput {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      query: '',
      results: tools
        .filter((t) => t.popular || t.recommended)
        .slice(0, 12)
        .map((tool) => ({
          tool,
          score: tool.popular ? 10 : 8,
          matchReason: tool.popular ? 'Popular tool' : 'Recommended',
        })),
    };
  }

  const lower = trimmed.toLowerCase();
  const tokens = lower
    .replace(/[^a-z0-9/+\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));

  const formatPair = extractFormatPair(lower);
  const matchedRule = INTENT_RULES.find((r) => r.pattern.test(lower));

  const scored: ToolSearchResult[] = [];

  for (const tool of tools) {
    let score = 0;
    let reason = '';

    const nameLower = tool.name.toLowerCase();
    const descLower = tool.description.toLowerCase();
    const groupLower = tool.group.toLowerCase();
    const catLabel = CATEGORY_LABELS[tool.category].label.toLowerCase();
    const keywordsLower = (tool.keywords || []).join(' ').toLowerCase();

    // Direct intent rule match
    if (matchedRule) {
      if (matchedRule.boostIds?.includes(tool.id)) {
        score += 65;
        reason = matchedRule.label;
      }
      if (matchedRule.boostOps && tool.operation && matchedRule.boostOps.includes(tool.operation)) {
        score += 45;
        if (!reason) reason = matchedRule.label;
      }
      if (matchedRule.targetOut && tool.outputFormat === matchedRule.targetOut && tool.operation === 'convert') {
        score += 40;
        if (!reason) reason = `Outputs ${matchedRule.targetOut.toUpperCase()}`;
      }
    }

    // Exact or phrase match in name / keywords
    if (nameLower === lower) {
      score += 100;
      reason = 'Exact tool match';
    } else if (nameLower.includes(lower)) {
      score += 55;
      reason = 'Matches tool name';
    } else if (keywordsLower.includes(lower)) {
      score += 50;
      reason = 'Matches requested workflow';
    }

    // Conversion pair matching (e.g. "pdf to word", "excel to csv")
    if (formatPair.from && formatPair.to) {
      const acceptsFrom = tool.inputFormats.includes(formatPair.from) || tool.inputFormats.includes('*');
      const producesTo = tool.outputFormat === formatPair.to;
      if (acceptsFrom && producesTo) {
        score += 75;
        reason = `Direct ${formatPair.from.toUpperCase()} → ${formatPair.to.toUpperCase()} pipeline`;
      } else if (acceptsFrom && tool.category === FORMAT_CATALOG.find((f) => f.ext === formatPair.from)?.category) {
        score += 15;
      }
    } else if (formatPair.to && tool.outputFormat === formatPair.to && tool.operation === 'convert') {
      score += 32;
      if (!reason) reason = `Converts to ${formatPair.to.toUpperCase()}`;
    }

    // Token-by-token scoring
    let tokenHits = 0;
    for (const tok of tokens) {
      const mappedFmt = FORMAT_ALIASES[tok];
      if (nameLower.includes(tok)) {
        score += 18;
        tokenHits++;
      } else if (keywordsLower.includes(tok)) {
        score += 14;
        tokenHits++;
      } else if (groupLower.includes(tok) || catLabel.includes(tok)) {
        score += 10;
        tokenHits++;
      } else if (descLower.includes(tok)) {
        score += 8;
        tokenHits++;
      } else if (mappedFmt && (tool.inputFormats.includes(mappedFmt) || tool.outputFormat === mappedFmt)) {
        score += 12;
        tokenHits++;
      }
    }

    // Bonus for hitting all search tokens
    if (tokens.length >= 2 && tokenHits === tokens.length) {
      score += 20;
    }

    // Prefer production-ready tools over unsupported ones when scores tie
    if (score > 0) {
      if (tool.supportLevel === 'production') score += 6;
      else if (tool.supportLevel === 'unsupported') score -= 12;
      if (tool.popular) score += 2;

      scored.push({
        tool,
        score,
        matchReason: reason || `${tool.group} · ${tool.engine}`,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));

  return {
    query: trimmed,
    results: scored.slice(0, 24),
    detectedIntent: matchedRule?.label,
    suggestedFormatPair: formatPair.from || formatPair.to ? formatPair : undefined,
  };
}

/**
 * Smart contextual tool discovery: returns production tools applicable to a given uploaded file format,
 * grouped by purpose so the workspace can immediately suggest relevant operations.
 */
export function getContextualToolsForFormat(
  format: string,
  tools: ToolDefinition[] = TOOL_DIRECTORY
): { group: string; tools: ToolDefinition[] }[] {
  const fmt = format.toLowerCase();
  const applicable = tools.filter(
    (t) =>
      t.supportLevel === 'production' &&
      (t.inputFormats.includes(fmt) || (t.inputFormats.includes('*') && t.id === 'archive-create-zip'))
  );

  // Prioritize native category tools before generic cross-category tools
  const fmtCategory = FORMAT_CATALOG.find((f) => f.ext === fmt)?.category;
  applicable.sort((a, b) => {
    const aNative = a.category === fmtCategory ? 1 : 0;
    const bNative = b.category === fmtCategory ? 1 : 0;
    if (aNative !== bNative) return bNative - aNative;
    const aPop = (a.popular ? 2 : 0) + (a.recommended ? 1 : 0);
    const bPop = (b.popular ? 2 : 0) + (b.recommended ? 1 : 0);
    if (aPop !== bPop) return bPop - aPop;
    return a.name.localeCompare(b.name);
  });

  const groupMap = new Map<string, ToolDefinition[]>();
  for (const tool of applicable) {
    const existing = groupMap.get(tool.group) || [];
    existing.push(tool);
    groupMap.set(tool.group, existing);
  }

  return Array.from(groupMap.entries()).map(([group, list]) => ({
    group,
    tools: list,
  }));
}

/**
 * Group all tools in a category by their purpose column (`group`) for the iLovePDF-style mega-menu
 * and full category directory.
 */
export function getGroupedToolsByCategory(
  category: FormatCategory,
  tools: ToolDefinition[] = TOOL_DIRECTORY
): { group: string; tools: ToolDefinition[] }[] {
  const groupMap = new Map<string, ToolDefinition[]>();
  for (const tool of tools) {
    if (tool.category !== category) continue;
    const list = groupMap.get(tool.group) || [];
    list.push(tool);
    groupMap.set(tool.group, list);
  }
  return Array.from(groupMap.entries()).map(([group, list]) => ({
    group,
    tools: list,
  }));
}
