import type { FormatCategory } from '../../shared/types.ts';
import { CATEGORY_LORDICON, LordIcon, type LordIconKey } from './LordIcon.tsx';

const SEMANTIC_TO_LORDICON: Record<string, LordIconKey> = {
  'align-left': 'assignment',
  'app-window': 'presentation',
  archive: 'folder',
  'arrow-up-down': 'convert',
  'audio-waveform': 'play',
  blend: 'photo',
  'book-open': 'book',
  box: 'globe',
  braces: 'code',
  calculator: 'assessment',
  camera: 'camera',
  captions: 'ai',
  'check-circle': 'check',
  clapperboard: 'multimedia',
  code: 'code',
  copy: 'document',
  crop: 'edit',
  database: 'terminal',
  disc: 'play',
  eraser: 'trash',
  'file-code': 'code',
  'file-minus': 'trash',
  'file-output': 'download',
  'file-pen': 'editDocument',
  'file-text': 'document',
  film: 'multimedia',
  filter: 'settings',
  gauge: 'trending',
  'git-compare': 'convert',
  globe: 'globe',
  hash: 'assignment',
  image: 'photo',
  images: 'photo',
  languages: 'globe',
  layers: 'addCard',
  'layout-grid': 'assessment',
  'list-tree': 'assignment',
  lock: 'tool',
  maximize: 'photo',
  'message-square': 'ai',
  mic: 'play',
  minimize: 'settings',
  music: 'play',
  palette: 'photo',
  'pen-tool': 'edit',
  presentation: 'presentation',
  repeat: 'convert',
  replace: 'convert',
  'rotate-cw': 'convert',
  'scan-text': 'search',
  scissors: 'edit',
  search: 'search',
  shapes: 'globe',
  'shield-check': 'check',
  sliders: 'settings',
  sparkles: 'ai',
  stamp: 'editDocument',
  table: 'spreadsheet',
  tag: 'assignment',
  'trending-up': 'trending',
  unlock: 'settings',
  'volume-2': 'play',
  'volume-x': 'play',
  wand: 'ai',
  wrench: 'tool',
  zap: 'convert',
};

export function resolveLordIconKey(name?: string, category?: FormatCategory): LordIconKey {
  if (name && SEMANTIC_TO_LORDICON[name]) {
    return SEMANTIC_TO_LORDICON[name];
  }
  if (category && CATEGORY_LORDICON[category]) {
    return CATEGORY_LORDICON[category];
  }
  return 'document';
}

export const CATEGORY_SURFACE: Record<FormatCategory, string> = {
  pdf: 'bg-[#FFF1F2] border-[#FFE4E6] dark:bg-[#2A1219] dark:border-[#4C1D2A]',
  document: 'bg-[#EFF6FF] border-[#DBEAFE] dark:bg-[#131F38] dark:border-[#1E3A5F]',
  image: 'bg-[#F0FDFA] border-[#CCFBF1] dark:bg-[#0E2626] dark:border-[#164E4D]',
  spreadsheet: 'bg-[#F0FDF4] border-[#DCFCE7] dark:bg-[#0D2618] dark:border-[#14532D]',
  presentation: 'bg-[#FFF7ED] border-[#FFEDD5] dark:bg-[#2B180D] dark:border-[#5C2D16]',
  audio: 'bg-[#F5F3FF] border-[#EDE9FE] dark:bg-[#1E1436] dark:border-[#3B2667]',
  video: 'bg-[#EEF2FF] border-[#E0E7FF] dark:bg-[#151836] dark:border-[#2B3166]',
  archive: 'bg-[#F8FAFC] border-[#E2E8F0] dark:bg-[#161D2B] dark:border-[#293548]',
  ebook: 'bg-[#FFF1F2] border-[#FFE4E6] dark:bg-[#2A121B] dark:border-[#4C1D2E]',
  text: 'bg-[#F0F9FF] border-[#E0F2FE] dark:bg-[#0E2233] dark:border-[#164160]',
  data: 'bg-[#ECFEFF] border-[#CFFAFE] dark:bg-[#0D252B] dark:border-[#164E5B]',
  model3d: 'bg-[#F5F5F4] border-[#E7E5E4] dark:bg-[#1E1C1A] dark:border-[#36322E]',
};

export const CATEGORY_ICON_COLOR: Record<FormatCategory, string> = {
  pdf: 'text-[#BE123C] dark:text-[#FDA4AF]',
  document: 'text-[#1D4ED8] dark:text-[#93C5FD]',
  image: 'text-[#0F766E] dark:text-[#5EEAD4]',
  spreadsheet: 'text-[#15803D] dark:text-[#86EFAC]',
  presentation: 'text-[#C2410C] dark:text-[#FDBA74]',
  audio: 'text-[#6D28D9] dark:text-[#C4B5FD]',
  video: 'text-[#4338CA] dark:text-[#A5B4FC]',
  archive: 'text-[#334155] dark:text-[#CBD5E1]',
  ebook: 'text-[#9F1239] dark:text-[#FDA4AF]',
  text: 'text-[#0369A1] dark:text-[#7DD3FC]',
  data: 'text-[#0E7490] dark:text-[#67E8F9]',
  model3d: 'text-[#44403C] dark:text-[#D6D3D1]',
};

function parsePixelSize(className?: string): number {
  if (!className) return 20;
  if (className.includes('h-8') || className.includes('w-8')) return 32;
  if (className.includes('h-7') || className.includes('w-7')) return 28;
  if (className.includes('h-6') || className.includes('w-6')) return 24;
  if (className.includes('h-5') || className.includes('w-5')) return 22;
  if (className.includes('h-3.5') || className.includes('w-3.5')) return 18;
  if (className.includes('h-3') || className.includes('w-3')) return 16;
  return 20;
}

export function ToolIcon({
  name,
  category,
  className = 'h-5 w-5',
  size,
  target,
}: {
  name: string;
  category?: FormatCategory;
  className?: string;
  size?: number;
  target?: string;
}) {
  const iconKey = resolveLordIconKey(name, category);
  const px = size ?? parsePixelSize(className);
  return <LordIcon icon={iconKey} category={category} size={px} target={target} trigger="hover" />;
}

export function ToolTileBadge({
  tool,
  size = 'md',
  target,
}: {
  tool: { id: string; icon: string; group: string; category: FormatCategory; outputFormat?: string };
  size?: 'sm' | 'md' | 'lg';
  target?: string;
}) {
  const iconKey = resolveLordIconKey(tool.icon, tool.category);
  const surface = CATEGORY_SURFACE[tool.category] || CATEGORY_SURFACE.pdf;
  const dims =
    size === 'sm' ? 'h-9 w-9 rounded-lg' : size === 'lg' ? 'h-14 w-14 rounded-2xl' : 'h-11 w-11 rounded-xl';
  const iconSize = size === 'sm' ? 22 : size === 'lg' ? 34 : 26;

  return (
    <span
      className={`inline-flex ${dims} ${surface} shrink-0 items-center justify-center border transition-transform duration-150 group-hover:scale-[1.04]`}
      aria-hidden="true"
    >
      <LordIcon icon={iconKey} category={tool.category} size={iconSize} trigger="hover" target={target} />
    </span>
  );
}
