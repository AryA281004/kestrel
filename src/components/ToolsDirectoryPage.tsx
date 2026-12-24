import { useMemo, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER, FORMAT_CATALOG, TOOL_DIRECTORY } from '../../shared/catalog.ts';
import { getGroupedToolsByCategory, searchTools } from '../../shared/toolSearch.ts';
import type { FormatCategory, ToolDefinition } from '../../shared/types.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import { ToolIcon } from './ToolIcon.tsx';

const SAMPLE_QUERIES = [
  'Convert everything to PDF',
  'Compress my video',
  'Make this image transparent',
  'Extract tables from Excel',
  'Convert PDF into editable Word',
  'Remove duplicate rows',
  'Extract audio from video',
];

type FilterTab = FormatCategory | 'all' | 'popular' | 'recommended' | 'recent';

export function ToolsDirectoryPage() {
  const { selectToolIntent, recentToolIds, catalog, showToast } = useAppStore();
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('pdf');
  const [selectedInputFormat, setSelectedInputFormat] = useState('');

  const supportedOutputsForSelected = useMemo(() => {
    if (!selectedInputFormat || !catalog) return [];
    const fromTools = new Set<string>();
    for (const t of TOOL_DIRECTORY) {
      if (t.supportLevel === 'production' && (t.inputFormats.includes(selectedInputFormat) || t.inputFormats.includes('*'))) {
        fromTools.add(t.outputFormat === '*' ? selectedInputFormat : t.outputFormat);
      }
    }
    return Array.from(fromTools);
  }, [selectedInputFormat, catalog]);

  const searchOutput = useMemo(() => (query.trim() ? searchTools(query) : null), [query]);

  const filteredFlatTools = useMemo(() => {
    if (searchOutput) return searchOutput.results.map((r) => r.tool);
    return TOOL_DIRECTORY.filter((tool) => {
      if (activeTab === 'popular' && !tool.popular) return false;
      if (activeTab === 'recommended' && !tool.recommended) return false;
      if (activeTab === 'recent' && !recentToolIds.includes(tool.id)) return false;
      if (selectedInputFormat && !tool.inputFormats.includes(selectedInputFormat) && !tool.inputFormats.includes('*')) {
        return false;
      }
      return true;
    });
  }, [searchOutput, activeTab, recentToolIds, selectedInputFormat]);

  const isCategoryTab = (tab: FilterTab): tab is FormatCategory =>
    CATEGORY_ORDER.includes(tab as FormatCategory);

  const groupedForActiveCategory = useMemo(() => {
    if (!isCategoryTab(activeTab)) return [];
    const base = getGroupedToolsByCategory(activeTab);
    if (!selectedInputFormat) return base;
    return base
      .map((col) => ({
        group: col.group,
        tools: col.tools.filter((t) => t.inputFormats.includes(selectedInputFormat) || t.inputFormats.includes('*')),
      }))
      .filter((col) => col.tools.length > 0);
  }, [activeTab, selectedInputFormat]);

  const handleLaunch = (tool: ToolDefinition) => {
    if (tool.supportLevel === 'unsupported') {
      showToast(tool.lossWarning || `${tool.name} requires ${tool.engine}.`, 'error');
      return;
    }
    selectToolIntent(tool);
  };

  const productionCount = useMemo(() => TOOL_DIRECTORY.filter((t) => t.supportLevel === 'production').length, []);

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Header & Natural-Language Universal Search */}
      <div className="border-b border-[#E4E6EB] pb-6 dark:border-[#232836]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#111318] dark:text-[#F3F4F6]">
              Universal File Tools Directory
            </h1>
            <p className="mt-1 text-sm text-[#5A6270] dark:text-[#9CA3AF]">
              {productionCount} active tools across all {CATEGORY_ORDER.length} file categories — organized by workflow and powered by real local & Gemini engines.
            </p>
          </div>
          <div className="font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
            {TOOL_DIRECTORY.length} cataloged · {FORMAT_CATALOG.filter((f) => f.supportLevel === 'production').length} active formats
          </div>
        </div>

        {/* Universal Search Bar + Format Compatibility Filter */}
        <div className="mt-5 grid gap-3 lg:grid-cols-12">
          <div className="relative lg:col-span-8">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='Search by format, action, or goal — e.g. "Convert PDF into editable Word", "Remove duplicate rows"...'
              aria-label="Search universal file tools"
              className="h-11 w-full rounded-xl border border-[#E4E6EB] bg-white pl-10 pr-9 text-sm text-[#111318] placeholder:text-[#6B7280] focus:border-[#1D4ED8] focus:outline-none dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6] dark:focus:border-[#3B82F6]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111318] dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="lg:col-span-4">
            <select
              aria-label="Filter compatible tools by input format"
              value={selectedInputFormat}
              onChange={(e) => setSelectedInputFormat(e.target.value)}
              className="h-11 w-full rounded-xl border border-[#E4E6EB] bg-white px-3 text-sm text-[#111318] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
            >
              <option value="">Filter by input format (all)</option>
              {FORMAT_CATALOG.filter((f) => f.canInput).map((f) => (
                <option key={f.ext} value={f.ext}>
                  Input: {f.label} (.{f.ext})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Clickable Natural-Language Intent Suggestions */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-[#6B7280] dark:text-[#8B93A1]">Try:</span>
          {SAMPLE_QUERIES.map((sq) => (
            <button
              key={sq}
              type="button"
              onClick={() => setQuery(sq)}
              className="rounded-md border border-[#E4E6EB] bg-white px-2.5 py-1 text-xs text-[#374151] transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:border-[#3B82F6]"
            >
              {sq}
            </button>
          ))}
        </div>

        {/* Compatibility Summary Strip */}
        {selectedInputFormat && (
          <div className="mt-4 rounded-xl border border-[#E4E6EB] bg-[#FAFAFB] px-4 py-3 text-xs dark:border-[#232836] dark:bg-[#0E1117]">
            <span className="font-semibold text-[#111318] dark:text-[#F3F4F6]">
              Compatible targets for .{selectedInputFormat.toUpperCase()}:
            </span>{' '}
            <span className="font-mono text-[#1D4ED8] dark:text-[#60A5FA]">
              {supportedOutputsForSelected.map((o) => o.toUpperCase()).join(' · ') || 'ZIP'}
            </span>
          </div>
        )}
      </div>

      {/* Category & Quick-Filter Navigation Tabs */}
      {!searchOutput && (
        <div className="mt-6 flex flex-wrap gap-1.5 border-b border-[#E4E6EB] pb-4 dark:border-[#232836]">
          {(
            [
              { id: 'popular' as const, label: 'Popular' },
              { id: 'recommended' as const, label: 'Recommended' },
              ...(recentToolIds.length > 0 ? [{ id: 'recent' as const, label: `Recent (${recentToolIds.length})` }] : []),
              { id: 'all' as const, label: `All (${TOOL_DIRECTORY.length})` },
            ] as { id: FilterTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === t.id
                  ? 'bg-[#111318] text-white dark:bg-[#F3F4F6] dark:text-[#111318]'
                  : 'border border-[#E4E6EB] bg-white text-[#374151] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:bg-[#1B202C]'
              }`}
            >
              {t.label}
            </button>
          ))}

          <span className="mx-1 self-center text-[#D1D5DB] dark:text-[#2A3142]">|</span>

          {CATEGORY_ORDER.map((cat) => {
            const meta = CATEGORY_LABELS[cat];
            const active = activeTab === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveTab(cat)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#1D4ED8] text-white dark:bg-[#2563EB]'
                    : 'border border-[#E4E6EB] bg-white text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:border-[#3B82F6]'
                }`}
              >
                <ToolIcon
                  name={meta.icon}
                  category={active ? undefined : cat}
                  className={`h-3.5 w-3.5 ${active ? 'text-white' : ''}`}
                />
                {meta.shortLabel}
              </button>
            );
          })}
        </div>
      )}

      {/* Content View: Natural-Language Search Results */}
      {searchOutput ? (
        <div className="mt-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
                Search Results ({searchOutput.results.length})
              </h2>
              {searchOutput.detectedIntent && (
                <p className="mt-0.5 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                  Matched intent: {searchOutput.detectedIntent}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs font-medium text-[#5A6270] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
            >
              Reset search
            </button>
          </div>

          {searchOutput.results.length === 0 ? (
            <div className="rounded-xl border border-[#E4E6EB] bg-white p-10 text-center text-sm text-[#5A6270] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#9CA3AF]">
              No tools matched “{query}”. Try searching for a format like PDF, PNG, XLSX, MP4, or an action like compress, merge, or summarize.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {searchOutput.results.map(({ tool, matchReason }) => (
                <ToolCard key={tool.id} tool={tool} subtitle={matchReason} onLaunch={handleLaunch} />
              ))}
            </div>
          )}
        </div>
      ) : isCategoryTab(activeTab) ? (
        /* Category Multi-Column Purpose View (iLovePDF style across every file category) */
        <div className="mt-6">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <ToolIcon name={CATEGORY_LABELS[activeTab].icon} category={activeTab} className="h-5 w-5" />
              <div>
                <h2 className="font-display text-lg font-semibold text-[#111318] dark:text-[#F3F4F6]">
                  {CATEGORY_LABELS[activeTab].label}
                </h2>
                <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                  {CATEGORY_LABELS[activeTab].description}
                </p>
              </div>
            </div>
          </div>

          {groupedForActiveCategory.length === 0 ? (
            <div className="rounded-xl border border-[#E4E6EB] bg-white p-8 text-center text-sm text-[#5A6270] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#9CA3AF]">
              No tools in {CATEGORY_LABELS[activeTab].label} match the selected input format filter.
            </div>
          ) : (
            <div
              className={`grid gap-6 ${
                groupedForActiveCategory.length >= 4
                  ? 'md:grid-cols-2 xl:grid-cols-4'
                  : groupedForActiveCategory.length === 3
                    ? 'md:grid-cols-3'
                    : 'md:grid-cols-2'
              }`}
            >
              {groupedForActiveCategory.map((col) => (
                <div
                  key={col.group}
                  className="rounded-xl border border-[#E4E6EB] bg-white p-4 dark:border-[#232836] dark:bg-[#12151C]"
                >
                  <h3 className="border-b border-[#F1F3F5] pb-2.5 text-xs font-semibold uppercase tracking-wider text-[#5A6270] dark:border-[#1B202C] dark:text-[#9CA3AF]">
                    {col.group}
                  </h3>
                  <ul className="mt-2.5 space-y-1">
                    {col.tools.map((tool) => (
                      <li key={tool.id}>
                        <button
                          type="button"
                          onClick={() => handleLaunch(tool)}
                          className={`group flex w-full items-start gap-2.5 rounded-lg p-2 text-left transition-colors ${
                            tool.supportLevel === 'unsupported'
                              ? 'opacity-60 hover:bg-[#FAFAFB] dark:hover:bg-[#161B26]'
                              : 'hover:bg-[#F3F4F6] dark:hover:bg-[#161B26]'
                          }`}
                        >
                          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#FAFAFB] border border-[#E4E6EB] dark:border-[#232836] dark:bg-[#0B0D11]">
                            <ToolIcon name={tool.icon} category={tool.category} className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-semibold text-[#111318] group-hover:text-[#1D4ED8] dark:text-[#F3F4F6] dark:group-hover:text-[#60A5FA]">
                                {tool.name}
                              </span>
                              {tool.supportLevel === 'unsupported' && (
                                <span className="font-mono text-[10px] text-[#9A3412] dark:text-[#FB923C]">
                                  External
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5A6270] dark:text-[#9CA3AF]">
                              {tool.description}
                            </p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'all' && !selectedInputFormat ? (
        /* All Categories Stacked Directory View */
        <div className="mt-6 space-y-8">
          {CATEGORY_ORDER.map((cat) => {
            const groups = getGroupedToolsByCategory(cat);
            return (
              <section key={cat}>
                <div className="mb-3 flex items-center justify-between border-b border-[#E4E6EB] pb-2 dark:border-[#232836]">
                  <div className="flex items-center gap-2">
                    <ToolIcon name={CATEGORY_LABELS[cat].icon} category={cat} className="h-4 w-4" />
                    <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
                      {CATEGORY_LABELS[cat].label}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab(cat)}
                    className="text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                  >
                    Focus category
                  </button>
                </div>
                <div
                  className={`grid gap-4 ${
                    groups.length >= 4 ? 'md:grid-cols-2 xl:grid-cols-4' : groups.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                  }`}
                >
                  {groups.map((col) => (
                    <div key={col.group} className="rounded-xl border border-[#E4E6EB] bg-white p-3.5 dark:border-[#232836] dark:bg-[#12151C]">
                      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#5A6270] dark:text-[#9CA3AF]">
                        {col.group}
                      </h3>
                      <div className="space-y-0.5">
                        {col.tools.map((tool) => (
                          <button
                            key={tool.id}
                            type="button"
                            title={tool.description}
                            onClick={() => handleLaunch(tool)}
                            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                              tool.supportLevel === 'unsupported'
                                ? 'text-[#6B7280] opacity-65'
                                : 'text-[#1F2937] hover:bg-[#F3F4F6] hover:text-[#1D4ED8] dark:text-[#E5E7EB] dark:hover:bg-[#161B26] dark:hover:text-[#60A5FA]'
                            }`}
                          >
                            <ToolIcon name={tool.icon} category={tool.category} className="h-3.5 w-3.5" />
                            <span className="truncate font-medium">{tool.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* Popular / Recommended / Recent Flat Card Grid */
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredFlatTools.map((tool) => (
            <ToolCard
              key={tool.id}
              tool={tool}
              subtitle={`${CATEGORY_LABELS[tool.category].shortLabel} · ${tool.group}`}
              onLaunch={handleLaunch}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolCard({
  tool,
  subtitle,
  onLaunch,
}: {
  tool: ToolDefinition;
  subtitle: string;
  onLaunch: (tool: ToolDefinition) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onLaunch(tool)}
      className={`group flex flex-col justify-between rounded-xl border border-[#E4E6EB] bg-white p-4 text-left transition-colors dark:border-[#232836] dark:bg-[#12151C] ${
        tool.supportLevel === 'unsupported'
          ? 'opacity-70 hover:border-[#D1D5DB]'
          : 'hover:border-[#1D4ED8] dark:hover:border-[#3B82F6]'
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] dark:border-[#232836] dark:bg-[#0B0D11]">
              <ToolIcon name={tool.icon} category={tool.category} className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-semibold text-[#111318] group-hover:text-[#1D4ED8] dark:text-[#F3F4F6] dark:group-hover:text-[#60A5FA]">
                {tool.name}
              </h3>
              <p className="font-mono text-[11px] text-[#5A6270] dark:text-[#9CA3AF]">
                {subtitle}
              </p>
            </div>
          </div>
          <span
            className={`font-mono text-[11px] font-medium ${
              tool.supportLevel === 'production'
                ? 'text-[#15803D] dark:text-[#4ADE80]'
                : 'text-[#9A3412] dark:text-[#FB923C]'
            }`}
          >
            {tool.supportLevel === 'production' ? 'Ready' : 'External'}
          </span>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-[#5A6270] dark:text-[#9CA3AF]">
          {tool.description}
        </p>

        {tool.lossWarning && (
          <p className="mt-2 text-[11px] text-[#9A3412] dark:text-[#FDBA74]">{tool.lossWarning}</p>
        )}
      </div>

      <div className="mt-3.5 flex items-center justify-between border-t border-[#F1F3F5] pt-2.5 dark:border-[#1B202C]">
        <span className="truncate font-mono text-[11px] text-[#6B7280] dark:text-[#8B93A1]">
          {tool.engine} → {tool.outputFormat === '*' ? 'Same format' : tool.outputFormat.toUpperCase()}
        </span>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
          Open <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </button>
  );
}
