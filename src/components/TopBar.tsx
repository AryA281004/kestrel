import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../shared/catalog.ts';
import { getGroupedToolsByCategory } from '../../shared/toolSearch.ts';
import type { FormatCategory, ToolDefinition } from '../../shared/types.ts';
import { useAppStore, type AppPage } from '../store/useAppStore.tsx';
import { ToolIcon } from './ToolIcon.tsx';
import { UniversalMegaMenu } from './UniversalMegaMenu.tsx';

export function TopBar() {
  const { page, navigate, selectToolIntent, showToast } = useAppStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [megaOpen, setMegaOpen] = useState(false);
  const [expandedMobileCat, setExpandedMobileCat] = useState<FormatCategory | null>('pdf');
  const closeTimerRef = useRef<number | null>(null);
  const openedByHoverAtRef = useRef<number>(0);
  const headerRef = useRef<HTMLElement | null>(null);

  const openMegaMenu = (fromHover = false) => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (fromHover && !megaOpen) {
      openedByHoverAtRef.current = Date.now();
    }
    setMegaOpen(true);
  };

  const handleToolsClick = () => {
    if (megaOpen && Date.now() - openedByHoverAtRef.current < 450) {
      setMegaOpen(true);
      return;
    }
    setMegaOpen((prev) => !prev);
  };

  const scheduleCloseMenu = () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setMegaOpen(false), 180);
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (megaOpen && headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMegaOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMegaOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [megaOpen]);

  const handleNav = (target: AppPage) => {
    navigate(target);
    setMobileOpen(false);
    setMegaOpen(false);
  };

  const launchTool = (tool: ToolDefinition) => {
    if (tool.supportLevel === 'unsupported') {
      showToast(tool.lossWarning || `${tool.name} requires ${tool.engine}.`, 'error');
      return;
    }
    selectToolIntent(tool);
    setMegaOpen(false);
    setMobileOpen(false);
  };

  return (
    <header
      ref={headerRef}
      onMouseLeave={scheduleCloseMenu}
      className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm dark:border-[#1E293B] dark:bg-[#0D111A]/95"
    >
      <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Clean single-element wordmark */}
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            handleNav('home');
          }}
          className="font-display text-xl font-extrabold tracking-tight text-[#0F172A] transition-colors hover:text-[#4338CA] dark:text-[#F8FAFC] dark:hover:text-[#818CF8] whitespace-nowrap shrink-0"
        >
          Kestrel
        </a>

        {/* Zone 2: 4 clean single-line text links */}
        <nav aria-label="Primary" className="hidden md:flex items-center gap-7">
          <button
            type="button"
            onMouseEnter={() => setMegaOpen(false)}
            onClick={() => handleNav('home')}
            className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              page === 'home'
                ? 'text-[#3730A3] dark:text-[#A5B4FC]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
            }`}
          >
            Converter
            {page === 'home' && (
              <span className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#4338CA] dark:bg-[#818CF8]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            aria-expanded={megaOpen}
            aria-haspopup="true"
            onMouseEnter={() => openMegaMenu(true)}
            onClick={handleToolsClick}
            className={`relative inline-flex items-center gap-1 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              megaOpen || page === 'tools' || page === 'tool'
                ? 'text-[#3730A3] dark:text-[#A5B4FC]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
            }`}
          >
            Tools
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${megaOpen ? 'rotate-180' : ''}`} />
            {(page === 'tools' || page === 'tool') && !megaOpen && (
              <span className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#4338CA] dark:bg-[#818CF8]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onMouseEnter={() => setMegaOpen(false)}
            onClick={() => handleNav('workspace')}
            className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              page === 'workspace'
                ? 'text-[#3730A3] dark:text-[#A5B4FC]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
            }`}
          >
            Batch Queue
            {page === 'workspace' && (
              <span className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#4338CA] dark:bg-[#818CF8]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onMouseEnter={() => setMegaOpen(false)}
            onClick={() => handleNav('editor')}
            className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              page === 'editor'
                ? 'text-[#3730A3] dark:text-[#A5B4FC]'
                : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
            }`}
          >
            Quick Editor
            {page === 'editor' && (
              <span className="absolute inset-x-0 -bottom-[21px] h-0.5 bg-[#4338CA] dark:bg-[#818CF8]" aria-hidden="true" />
            )}
          </button>
        </nav>

        {/* Zone 3: Single primary action + mobile drawer button */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => handleNav(page === 'dashboard' ? 'home' : 'dashboard')}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-[#3730A3] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#312E81] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4338CA] whitespace-nowrap shrink-0 cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
          >
            {page === 'dashboard' ? 'Converter' : 'History'}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] text-[#0F172A] md:hidden dark:border-[#1E293B] dark:text-[#F8FAFC]"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Desktop Universal Mega-Menu */}
      {megaOpen && (
        <div onMouseEnter={() => openMegaMenu(false)}>
          <UniversalMegaMenu onClose={() => setMegaOpen(false)} />
        </div>
      )}

      {/* Mobile & Tablet Responsive Drawer */}
      {mobileOpen && (
        <div className="max-h-[82vh] overflow-y-auto border-t border-[#E2E8F0] bg-white px-4 py-3 md:hidden dark:border-[#1E293B] dark:bg-[#0D111A]">
          <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
            <button
              type="button"
              onClick={() => handleNav('home')}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-left text-sm font-semibold text-[#0F172A] hover:bg-[#F1F5F9] dark:text-[#F8FAFC] dark:hover:bg-[#1E293B]"
            >
              Converter Studio
            </button>
            <button
              type="button"
              onClick={() => handleNav('tools')}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-left text-sm font-medium text-[#475569] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              All Tools Directory
            </button>
            <button
              type="button"
              onClick={() => handleNav('workspace')}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-left text-sm font-medium text-[#475569] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              Batch Queue
            </button>
            <button
              type="button"
              onClick={() => handleNav('editor')}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-left text-sm font-medium text-[#475569] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              Quick Editor
            </button>
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className="flex min-h-[44px] items-center rounded-lg px-3 text-left text-sm font-medium text-[#475569] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              History
            </button>

            <div className="mt-3 border-t border-[#E2E8F0] pt-3 dark:border-[#1E293B]">
              <p className="px-3 pb-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                Tools by category
              </p>
              <div className="space-y-1">
                {CATEGORY_ORDER.map((cat) => {
                  const meta = CATEGORY_LABELS[cat];
                  const expanded = expandedMobileCat === cat;
                  const groups = expanded ? getGroupedToolsByCategory(cat) : [];
                  return (
                    <div key={cat} className="rounded-lg border border-[#E2E8F0] dark:border-[#1E293B]">
                      <button
                        type="button"
                        onClick={() => setExpandedMobileCat(expanded ? null : cat)}
                        className="flex min-h-[44px] w-full items-center justify-between px-3 text-left text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]"
                      >
                        <span className="flex items-center gap-2.5">
                          <ToolIcon name={meta.icon} category={cat} size={20} />
                          {meta.label}
                        </span>
                        <ChevronDown className={`h-4 w-4 text-[#64748B] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                      </button>
                      {expanded && (
                        <div className="space-y-3 border-t border-[#E2E8F0] px-3 py-2.5 dark:border-[#1E293B]">
                          {groups.map((g) => (
                            <div key={g.group}>
                              <p className="mb-1 text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                                {g.group}
                              </p>
                              <div className="grid grid-cols-1 gap-0.5">
                                {g.tools
                                  .filter((t) => t.supportLevel === 'production')
                                  .map((t) => (
                                    <button
                                      key={t.id}
                                      type="button"
                                      onClick={() => launchTool(t)}
                                      className="flex min-h-[40px] items-center gap-2 rounded-md px-2 text-left text-xs text-[#334155] hover:bg-[#F1F5F9] dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
                                    >
                                      <ToolIcon name={t.icon} category={t.category} size={18} />
                                      <span className="truncate">{t.name}</span>
                                    </button>
                                  ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
