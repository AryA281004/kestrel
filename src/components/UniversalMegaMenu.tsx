import { useMemo, useState } from 'react';
import { ArrowRight, Clock, Search, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER, TOOL_DIRECTORY } from '../../shared/catalog.ts';
import { getGroupedToolsByCategory, searchTools } from '../../shared/toolSearch.ts';
import type { FormatCategory, ToolDefinition } from '../../shared/types.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import { LordIcon } from './LordIcon.tsx';
import { resolveLordIconKey } from './ToolIcon.tsx';

interface UniversalMegaMenuProps {
  onClose: () => void;
}

const PASTEL_CIRCLE_PALETTE = [
  {
    bg: 'bg-[#E0F2FE] dark:bg-[#0E293D]',
    hex: { light: { primary: '#0284C7', secondary: '#38BDF8' }, dark: { primary: '#7DD3FC', secondary: '#0EA5E9' } },
  },
  {
    bg: 'bg-[#DCFCE7] dark:bg-[#0D2E1B]',
    hex: { light: { primary: '#16A34A', secondary: '#4ADE80' }, dark: { primary: '#86EFAC', secondary: '#22C55E' } },
  },
  {
    bg: 'bg-[#CCFBF1] dark:bg-[#0D2B2A]',
    hex: { light: { primary: '#0D9488', secondary: '#2DD4BF' }, dark: { primary: '#5EEAD4', secondary: '#14B8A6' } },
  },
  {
    bg: 'bg-[#EDE9FE] dark:bg-[#1F173B]',
    hex: { light: { primary: '#7C3AED', secondary: '#A78BFA' }, dark: { primary: '#C4B5FD', secondary: '#8B5CF6' } },
  },
  {
    bg: 'bg-[#FFEDD5] dark:bg-[#331B0B]',
    hex: { light: { primary: '#EA580C', secondary: '#FB923C' }, dark: { primary: '#FDBA74', secondary: '#F97316' } },
  },
  {
    bg: 'bg-[#FCE7F3] dark:bg-[#361126]',
    hex: { light: { primary: '#DB2777', secondary: '#F472B6' }, dark: { primary: '#F9A8D4', secondary: '#EC4899' } },
  },
];

function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) {
    h = (h * 31 + value.charCodeAt(i)) >>> 0;
  }
  return h;
}

function PastelCircleBadge({ tool }: { tool: ToolDefinition }) {
  const paletteIdx = hashString(tool.group || tool.id) % PASTEL_CIRCLE_PALETTE.length;
  const palette = PASTEL_CIRCLE_PALETTE[paletteIdx];
  const iconKey = resolveLordIconKey(tool.icon, tool.category);

  return (
    <span
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${palette.bg} transition-transform duration-150 group-hover:scale-105`}
      aria-hidden="true"
    >
      <LordIcon icon={iconKey} customColors={palette.hex} size={17} trigger="hover" target="button" />
    </span>
  );
}

/**
 * Packs grouped tool lists into balanced vertical columns (4 to 5 columns on desktop)
 * so stacked sub-sections mirror the clean layout of the reference menu.
 */
function packGroupsIntoColumns(
  groups: { group: string; tools: ToolDefinition[] }[],
  maxColumns: number
): { group: string; tools: ToolDefinition[] }[][] {
  if (groups.length <= maxColumns) {
    return groups.map((g) => [g]);
  }
  const cols: { group: string; tools: ToolDefinition[] }[][] = Array.from(
    { length: maxColumns },
    () => []
  );
  const heights = new Array<number>(maxColumns).fill(0);

  for (const grp of groups) {
    let minIdx = 0;
    for (let i = 1; i < maxColumns; i++) {
      if (heights[i] < heights[minIdx]) minIdx = i;
    }
    cols[minIdx].push(grp);
    heights[minIdx] += grp.tools.length + 2;
  }

  return cols.filter((col) => col.length > 0);
}

export function UniversalMegaMenu({ onClose }: UniversalMegaMenuProps) {
  const { selectToolIntent, recentToolIds, navigate, showToast } = useAppStore();
  const [activeCategory, setActiveCategory] = useState<FormatCategory>('pdf');
  const [query, setQuery] = useState('');
  const [hoveredTool, setHoveredTool] = useState<ToolDefinition | null>(null);

  const grouped = useMemo(() => getGroupedToolsByCategory(activeCategory), [activeCategory]);
  const packedColumns = useMemo(() => packGroupsIntoColumns(grouped, 5), [grouped]);
  const searchOutput = useMemo(() => (query.trim() ? searchTools(query) : null), [query]);

  const recentTools = useMemo(
    () =>
      recentToolIds
        .map((id) => TOOL_DIRECTORY.find((t) => t.id === id))
        .filter((t): t is ToolDefinition => Boolean(t))
        .slice(0, 6),
    [recentToolIds]
  );

  const handleLaunch = (tool: ToolDefinition) => {
    if (tool.supportLevel === 'unsupported') {
      showToast(tool.lossWarning || `${tool.name} requires ${tool.engine}.`, 'error');
      return;
    }
    selectToolIntent(tool);
    onClose();
  };

  return (
    <div
      role="region"
      aria-label="Universal file tools directory"
      className="absolute inset-x-0 top-full z-50 border-b border-[#E2E8F0] bg-white shadow-[0_18px_42px_rgba(15,23,42,0.08)] dark:border-[#1E293B] dark:bg-[#0D111A]"
    >
      <div className="mx-auto max-w-[1380px] px-5 pt-4 pb-6 sm:px-8">
        {/* Category Tabs & Instant Search Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F1F5F9] pb-3.5 dark:border-[#1E293B]">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="File categories">
            {CATEGORY_ORDER.map((cat) => {
              const meta = CATEGORY_LABELS[cat];
              const active = activeCategory === cat && !query.trim();
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onMouseEnter={() => {
                    setActiveCategory(cat);
                    setHoveredTool(null);
                  }}
                  onClick={() => {
                    setActiveCategory(cat);
                    setQuery('');
                    setHoveredTool(null);
                  }}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#EEF2FF] text-[#3730A3] font-semibold dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                      : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#161D2B] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3">
            <div className="relative w-56 sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any tool or format..."
                aria-label="Search all file tools"
                className="h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] pl-8 pr-7 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#4338CA] focus:bg-white focus:outline-none dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#F8FAFC] dark:focus:border-[#6366F1]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear tool search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                navigate('tools');
                onClose();
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#3730A3] hover:underline whitespace-nowrap shrink-0 cursor-pointer dark:text-[#A5B4FC]"
            >
              All {TOOL_DIRECTORY.length} tools
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Search View vs Screenshot-Style Open Multi-Column Layout */}
        {searchOutput ? (
          <div className="mt-5 max-h-[60vh] overflow-y-auto pr-1">
            {searchOutput.detectedIntent && (
              <p className="mb-3 text-xs font-medium text-[#3730A3] dark:text-[#A5B4FC]">
                Matched workflow: {searchOutput.detectedIntent}
              </p>
            )}
            {searchOutput.results.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
                No tools matched “{query}”. Try searching by format (PDF, XLSX, MP4, PNG) or action (compress, merge, edit).
              </p>
            ) : (
              <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                {searchOutput.results.slice(0, 16).map(({ tool }) => (
                  <button
                    key={tool.id}
                    type="button"
                    title={tool.description}
                    onClick={() => handleLaunch(tool)}
                    className={`group flex items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors cursor-pointer ${
                      tool.supportLevel === 'unsupported'
                        ? 'opacity-55 hover:bg-[#F8FAFC] dark:hover:bg-[#161D2B]'
                        : 'hover:bg-[#F8FAFC] dark:hover:bg-[#161D2B]'
                    }`}
                  >
                    <PastelCircleBadge tool={tool} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[#0F172A] group-hover:text-[#3730A3] dark:text-[#F1F5F9] dark:group-hover:text-[#A5B4FC]">
                        {tool.name}
                      </p>
                      <p className="truncate text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {CATEGORY_LABELS[tool.category].shortLabel} · {tool.group}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5">
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left Column: RECENT (matches screenshot far-left rail) */}
              <div className="lg:col-span-2 border-b border-[#F1F5F9] pb-4 lg:border-b-0 lg:border-r lg:pr-4 lg:pb-0 dark:border-[#1E293B]">
                <h3 className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                  <span>Recent</span>
                  <Clock className="h-3.5 w-3.5 text-[#94A3B8]" />
                </h3>

                {recentTools.length === 0 ? (
                  <p className="text-xs leading-relaxed text-[#94A3B8] dark:text-[#64748B]">
                    Tools you open will appear here for quick access.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {recentTools.map((tool) => (
                      <li key={tool.id}>
                        <button
                          type="button"
                          title={tool.description}
                          onMouseEnter={() => setHoveredTool(tool)}
                          onFocus={() => setHoveredTool(tool)}
                          onClick={() => handleLaunch(tool)}
                          className="group flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-[#F8FAFC] cursor-pointer dark:hover:bg-[#161D2B]"
                        >
                          <PastelCircleBadge tool={tool} />
                          <span className="truncate text-[13px] font-medium text-[#1E293B] group-hover:text-[#3730A3] dark:text-[#E2E8F0] dark:group-hover:text-[#A5B4FC]">
                            {tool.name}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Right Columns: Airy multi-column grouped tools */}
              <div className="lg:col-span-10">
                <div
                  className={`grid max-h-[58vh] gap-x-4 gap-y-6 overflow-y-auto pr-1 ${
                    packedColumns.length >= 5
                      ? 'sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5'
                      : packedColumns.length === 4
                        ? 'sm:grid-cols-2 lg:grid-cols-4'
                        : packedColumns.length === 3
                          ? 'sm:grid-cols-3'
                          : 'sm:grid-cols-2'
                  }`}
                >
                  {packedColumns.map((colStack, colIdx) => (
                    <div key={colIdx} className="min-w-0 space-y-6">
                      {colStack.map((col) => (
                        <div key={col.group}>
                          <h4 className="mb-2.5 px-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
                            {col.group}
                          </h4>
                          <ul className="space-y-0.5">
                            {col.tools.map((tool) => (
                              <li key={tool.id}>
                                <button
                                  type="button"
                                  title={tool.description}
                                  onMouseEnter={() => setHoveredTool(tool)}
                                  onFocus={() => setHoveredTool(tool)}
                                  onClick={() => handleLaunch(tool)}
                                  className={`group flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors cursor-pointer ${
                                    tool.supportLevel === 'unsupported'
                                      ? 'opacity-55 hover:bg-[#F8FAFC] dark:hover:bg-[#161D2B]'
                                      : 'hover:bg-[#F8FAFC] dark:hover:bg-[#161D2B]'
                                  }`}
                                >
                                  <PastelCircleBadge tool={tool} />
                                  <span className="min-w-0 flex-1 text-[12.5px] leading-snug font-medium text-[#1E293B] group-hover:text-[#3730A3] dark:text-[#E2E8F0] dark:group-hover:text-[#A5B4FC]">
                                    {tool.name}
                                  </span>
                                  {(tool.recentlyAdded || tool.operation?.startsWith('ai-')) && (
                                    <span className="shrink-0 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-semibold text-[#059669] dark:bg-[#064E3B]/60 dark:text-[#34D399]">
                                      New
                                    </span>
                                  )}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>

                {/* Quiet Hover Description Bar */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3 text-xs text-[#64748B] dark:border-[#1E293B] dark:text-[#94A3B8]">
                  <p className="truncate">
                    {hoveredTool
                      ? `${hoveredTool.name} — ${hoveredTool.description}`
                      : `${CATEGORY_LABELS[activeCategory].label}: ${CATEGORY_LABELS[activeCategory].description}`}
                  </p>
                  {hoveredTool && (
                    <span className="font-mono text-[11px] shrink-0">
                      {hoveredTool.engine} ·{' '}
                      {hoveredTool.outputFormat === '*'
                        ? 'Keeps original format'
                        : `Outputs ${hoveredTool.outputFormat.toUpperCase()}`}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
