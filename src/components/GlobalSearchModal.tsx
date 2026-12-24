import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import { CATEGORY_LABELS } from '../../shared/catalog.ts';
import { searchTools } from '../../shared/toolSearch.ts';
import type { ToolDefinition } from '../../shared/types.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import { ToolIcon } from './ToolIcon.tsx';

const EXAMPLE_INTENTS = [
  'Convert everything to PDF',
  'Compress my video',
  'Make this image transparent',
  'Extract tables from Excel',
  'Convert PDF into editable Word',
  'Remove duplicate rows',
  'Extract audio from video',
];

export function GlobalSearchModal() {
  const { searchOpen, setSearchOpen, selectToolIntent, showToast } = useAppStore();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const output = useMemo(() => searchTools(query), [query]);

  useEffect(() => {
    if (searchOpen) {
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [searchOpen]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!searchOpen) return null;

  const launch = (tool: ToolDefinition) => {
    if (tool.supportLevel === 'unsupported') {
      showToast(tool.lossWarning || `${tool.name} requires ${tool.engine}.`, 'error');
      return;
    }
    selectToolIntent(tool);
    setSearchOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Universal tools search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-16 sm:pt-24"
      onClick={() => setSearchOpen(false)}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#E4E6EB] bg-white shadow-2xl dark:border-[#232836] dark:bg-[#12151C]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 border-b border-[#E4E6EB] px-4 py-3 dark:border-[#232836]">
          <Search className="h-4 w-4 text-[#6B7280]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(output.results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && output.results[selectedIdx]) {
                e.preventDefault();
                launch(output.results[selectedIdx].tool);
              }
            }}
            placeholder='Describe what you want to do (e.g. "Convert PDF into editable Word", "Compress my video")...'
            aria-label="Search tools by format or outcome"
            className="flex-1 bg-transparent text-sm text-[#111318] placeholder:text-[#6B7280] focus:outline-none dark:text-[#F3F4F6]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="rounded p-1 text-[#6B7280] hover:bg-[#F3F4F6] dark:hover:bg-[#1B202C]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-block rounded border border-[#E4E6EB] bg-[#FAFAFB] px-1.5 py-0.5 font-mono text-[10px] text-[#6B7280] dark:border-[#2A3142] dark:bg-[#0B0D11]">
            ESC
          </kbd>
        </div>

        {/* Example Natural-Language Prompts when empty */}
        {!query.trim() && (
          <div className="border-b border-[#F1F3F5] bg-[#FAFAFB] px-4 py-2.5 dark:border-[#1B202C] dark:bg-[#0E1117]">
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#8B93A1]">
              Try Natural-Language Search
            </p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLE_INTENTS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setQuery(ex)}
                  className="rounded-md border border-[#E4E6EB] bg-white px-2.5 py-1 text-xs text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:border-[#3B82F6]"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Detected Intent Banner */}
        {output.detectedIntent && (
          <div className="border-b border-[#F1F3F5] bg-[#EFF6FF]/60 px-4 py-2 text-xs font-medium text-[#1E40AF] dark:border-[#1B202C] dark:bg-[#172554]/30 dark:text-[#93C5FD]">
            Intent matched: {output.detectedIntent}
          </div>
        )}

        {/* Ranked Results */}
        <div className="max-h-[55vh] overflow-y-auto divide-y divide-[#F1F3F5] dark:divide-[#1B202C]">
          {output.results.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-[#5A6270] dark:text-[#9CA3AF]">
              No matching tools found for “{query}”.
            </div>
          ) : (
            output.results.slice(0, 12).map(({ tool, matchReason }, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => launch(tool)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                    active ? 'bg-[#EFF6FF] dark:bg-[#172554]/40' : 'hover:bg-[#FAFAFB] dark:hover:bg-[#161B26]'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#E4E6EB] bg-white dark:border-[#2A3142] dark:bg-[#0B0D11]">
                      <ToolIcon name={tool.icon} category={tool.category} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                        {tool.name}
                        {tool.supportLevel === 'unsupported' && (
                          <span className="ml-2 font-mono text-[11px] font-normal text-[#9A3412] dark:text-[#FB923C]">
                            External Engine
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                        {tool.description}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#6B7280] dark:text-[#8B93A1]">
                        {CATEGORY_LABELS[tool.category].shortLabel} · {matchReason} ·{' '}
                        {tool.outputFormat === '*' ? 'Keeps format' : `Output ${tool.outputFormat.toUpperCase()}`}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
