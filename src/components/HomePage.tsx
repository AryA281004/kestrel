import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Moon, Sun, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER, TOOL_DIRECTORY, formatBytes } from '../../shared/catalog.ts';
import type { ConversionJobRecord, FormatCategory, ToolDefinition, UploadedFileRecord } from '../../shared/types.ts';
import { api } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import {
  canSwapFormatPair,
  getFormatMetadata,
  getSelectableSourceFormats,
  getSpecializedToolsForSource,
  getTargetFormatsForSource,
  resolveToolForFormatPair,
} from '../utils/formatConverterMatrix.ts';
import { CATEGORY_LORDICON, LordIcon } from './LordIcon.tsx';
import { ToolTileBadge } from './ToolIcon.tsx';

type SourceCategoryFilter = 'popular' | FormatCategory | 'all';

const SOURCE_CATEGORY_TABS: { id: SourceCategoryFilter; label: string }[] = [
  { id: 'popular', label: 'Popular' },
  { id: 'pdf', label: 'PDF' },
  { id: 'image', label: 'Images' },
  { id: 'document', label: 'Docs' },
  { id: 'spreadsheet', label: 'Sheets' },
  { id: 'audio', label: 'Audio' },
  { id: 'video', label: 'Video' },
  { id: 'all', label: 'All' },
];

export function HomePage() {
  const {
    catalog,
    files,
    jobs,
    selectToolIntent,
    chainFileToTool,
    uploadAndAddFiles,
    openPreview,
    refreshWorkspace,
    navigate,
    setSearchOpen,
    theme,
    toggleTheme,
    setShortcutsOpen,
    showToast,
  } = useAppStore();

  const [sourceCategory, setSourceCategory] = useState<SourceCategoryFilter>('popular');
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceExt, setSourceExt] = useState<string>('pdf');
  const [targetExt, setTargetExt] = useState<string>('docx');

  // Inline Step 3 quick-conversion state right inside the Studio
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [stagedFileIds, setStagedFileIds] = useState<string[]>([]);
  const [inlineQuality, setInlineQuality] = useState<number>(85);
  const [activeJobIds, setActiveJobIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const adapters = catalog?.adapters;

  const sourceFormats = useMemo(() => {
    const query = sourceQuery.trim().toLowerCase();
    const pool = query ? getSelectableSourceFormats('all') : getSelectableSourceFormats(sourceCategory);
    if (!query) return pool;
    return pool.filter(
      (f) =>
        f.ext.toLowerCase().includes(query) ||
        f.label.toLowerCase().includes(query) ||
        f.description.toLowerCase().includes(query)
    );
  }, [sourceCategory, sourceQuery]);

  const targetGroups = useMemo(
    () => getTargetFormatsForSource(sourceExt, adapters),
    [sourceExt, adapters]
  );

  // Keep targetExt valid whenever sourceExt changes
  useEffect(() => {
    if (targetGroups.all.length > 0 && !targetGroups.all.some((m) => m.ext === targetExt)) {
      setTargetExt(targetGroups.all[0].ext);
    }
  }, [targetGroups, targetExt]);

  const sourceMeta = useMemo(() => getFormatMetadata(sourceExt), [sourceExt]);
  const targetMeta = useMemo(() => getFormatMetadata(targetExt), [targetExt]);
  const swappable = useMemo(() => canSwapFormatPair(sourceExt, targetExt, adapters), [sourceExt, targetExt, adapters]);
  const activePairTool = useMemo(() => resolveToolForFormatPair(sourceExt, targetExt), [sourceExt, targetExt]);
  const specializedTools = useMemo(() => getSpecializedToolsForSource(sourceExt).slice(0, 8), [sourceExt]);

  const stagedFiles = useMemo(() => {
    const byId = new Map(files.map((f) => [f.id, f]));
    return stagedFileIds.map((id) => byId.get(id)).filter((f): f is UploadedFileRecord => Boolean(f));
  }, [files, stagedFileIds]);

  const trackedJobs = useMemo<ConversionJobRecord[]>(() => {
    if (activeJobIds.length === 0) return [];
    const byId = new Map(jobs.map((j) => [j.id, j]));
    return activeJobIds.map((id) => byId.get(id)).filter((j): j is ConversionJobRecord => Boolean(j));
  }, [jobs, activeJobIds]);

  const isRunning =
    submitting ||
    (activeJobIds.length > 0 && trackedJobs.length < activeJobIds.length) ||
    trackedJobs.some((j) => j.status === 'queued' || j.status === 'processing');
  const completedJobs = trackedJobs.filter((j) => j.status === 'completed');
  const failedJobs = trackedJobs.filter((j) => j.status === 'failed');
  const primaryCompleted = completedJobs[0];

  useEffect(() => {
    if (activeJobIds.length === 0 || !isRunning) return;
    const timer = window.setInterval(() => {
      void refreshWorkspace();
    }, 450);
    return () => window.clearInterval(timer);
  }, [activeJobIds.length, isRunning, refreshWorkspace]);

  const handleSelectSource = (ext: string) => {
    setSourceExt(ext);
    setStagedFileIds([]);
    setActiveJobIds([]);
    const nextTargets = getTargetFormatsForSource(ext, adapters);
    if (nextTargets.all.length > 0 && !nextTargets.all.some((m) => m.ext === targetExt)) {
      setTargetExt(nextTargets.all[0].ext);
    }
  };

  const handleSelectTarget = (ext: string) => {
    setTargetExt(ext);
    setActiveJobIds([]);
  };

  const handleSwapPair = () => {
    if (!swappable) return;
    const prevSource = sourceExt;
    const prevTarget = targetExt;
    setSourceExt(prevTarget);
    setTargetExt(prevSource);
    setStagedFileIds([]);
    setActiveJobIds([]);
  };

  const handleUploadFiles = async (rawList: File[]) => {
    if (rawList.length === 0) return;
    setUploading(true);
    try {
      const uploaded = await uploadAndAddFiles(rawList, false);
      if (uploaded.length > 0) {
        // If the user drops a different valid primary format, automatically adopt its format!
        const firstFmt = uploaded[0].detectedFormat.toLowerCase();
        if (firstFmt !== sourceExt) {
          const meta = getFormatMetadata(firstFmt);
          if (meta && meta.canInput && meta.supportLevel === 'production') {
            setSourceExt(firstFmt);
            const nextTargets = getTargetFormatsForSource(firstFmt, adapters);
            if (nextTargets.all.length > 0 && !nextTargets.all.some((m) => m.ext === targetExt)) {
              setTargetExt(nextTargets.all[0].ext);
            }
          }
        }
        setStagedFileIds((prev) => [...prev, ...uploaded.map((f) => f.id)]);
        setActiveJobIds([]);
      }
    } finally {
      setUploading(false);
    }
  };

  const handleConvertNow = async () => {
    if (stagedFiles.length === 0) return;
    setSubmitting(true);
    try {
      const opts: Record<string, string | number | boolean | undefined> = {};
      if (targetMeta?.category === 'image') {
        opts.quality = inlineQuality;
      }
      const op = activePairTool.operation || 'convert';

      if (stagedFiles.length === 1) {
        const res = await api.createConversion({
          inputFileIds: [stagedFiles[0].id],
          outputFormat: targetExt,
          operation: op,
          options: opts,
        });
        setActiveJobIds([res.job.id]);
      } else {
        const res = await api.createBatchConversions({
          items: stagedFiles.map((f) => ({
            inputFileIds: [f.id],
            outputFormat: targetExt,
            operation: op,
            options: opts,
          })),
        });
        setActiveJobIds(res.jobs.map((j) => j.id));
      }
      await refreshWorkspace();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start conversion.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadOutput = async () => {
    if (completedJobs.length === 0) return;
    try {
      if (completedJobs.length === 1 && completedJobs[0].outputFileId) {
        await api.downloadFile(
          completedJobs[0].outputFileId,
          completedJobs[0].outputFileName || `converted.${completedJobs[0].outputFormat}`
        );
      } else {
        const ids = completedJobs.map((j) => j.outputFileId).filter((id): id is string => Boolean(id));
        if (ids.length > 0) await api.downloadBatchZip(ids);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const handleOpenAdvancedWorkspace = () => {
    if (stagedFiles.length > 0) {
      void chainFileToTool(stagedFiles[0].id, activePairTool);
    } else {
      selectToolIntent(activePairTool);
    }
  };

  const handleChainOutput = async () => {
    if (!primaryCompleted?.outputFileId) return;
    const outFmt = primaryCompleted.outputFormat.toLowerCase();
    const nextTargets = getTargetFormatsForSource(outFmt, adapters);
    const nextTarget = nextTargets.all[0]?.ext;
    if (!nextTarget) return;
    const nextTool = resolveToolForFormatPair(outFmt, nextTarget);
    await chainFileToTool(primaryCompleted.outputFileId, nextTool);
  };

  const savingsPct =
    primaryCompleted && primaryCompleted.inputSize > 0 && primaryCompleted.outputSize
      ? Math.round(((primaryCompleted.inputSize - primaryCompleted.outputSize) / primaryCompleted.inputSize) * 100)
      : 0;

  const productionToolCount = useMemo(
    () => TOOL_DIRECTORY.filter((t) => t.supportLevel === 'production').length,
    []
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) void handleUploadFiles(dropped);
      }}
      className="min-h-[calc(100vh-4rem)] bg-[#F8FAFC] dark:bg-[#090C12]"
    >
      <input
        id="home-file-upload-input"
        ref={fileInputRef}
        type="file"
        multiple
        disabled={uploading}
        className="sr-only"
        aria-label="Upload files to convert"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          e.target.value = '';
          if (picked.length > 0) void handleUploadFiles(picked);
        }}
      />

      {/* Full-viewport Drop Overlay */}
      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#3730A3]/12 backdrop-blur-[2px]">
          <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-[#4338CA] bg-white px-12 py-10 text-center shadow-xl dark:bg-[#111622]">
            <LordIcon icon="upload" size={56} trigger="loop" tone="accent" />
            <p className="mt-3 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Drop files to convert to {targetExt.toUpperCase()}
            </p>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* HERO + GUIDED PRIMARY-TO-TARGET FORMAT STUDIO                       */}
      {/* =================================================================== */}
      <section className="mx-auto max-w-[1280px] px-4 pt-8 pb-10 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-7">
          <div className="max-w-2xl">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0F172A] text-balance sm:text-[40px] sm:leading-[1.12] dark:text-[#F8FAFC]">
              Pick your source format. Choose what it becomes.
            </h1>
            <p className="mt-2.5 text-base leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Select your primary file type first, then choose any compatible output format to convert locally with real precision engines.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="inline-flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer whitespace-nowrap shrink-0 dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#CBD5E1] dark:hover:border-[#6366F1] dark:hover:text-[#A5B4FC]"
          >
            <LordIcon icon="search" size={20} trigger="hover" tone="muted" target="button" />
            <span>Search {productionToolCount} tools</span>
            <kbd className="font-mono text-xs text-[#64748B] dark:text-[#94A3B8]">⌘K</kbd>
          </button>
        </div>

        {/* SINGLE-ELEVATION ARCHITECTURAL CONVERTER STUDIO */}
        <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-[#1E293B] dark:bg-[#111622]">
          {/* Active Format Pair Readout Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC]/80 px-5 py-4 sm:px-7 dark:border-[#1E293B] dark:bg-[#0D111A]">
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              {/* Primary Source Summary */}
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1E293B] dark:bg-[#161D2B]">
                  <LordIcon
                    icon={sourceMeta ? CATEGORY_LORDICON[sourceMeta.category] : 'document'}
                    category={sourceMeta?.category}
                    size={26}
                    trigger="hover"
                  />
                </span>
                <div>
                  <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">Primary file</p>
                  <p className="flex items-baseline gap-2">
                    <span className="font-mono text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      .{sourceExt.toUpperCase()}
                    </span>
                    <span className="hidden sm:inline text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {sourceMeta?.description}
                    </span>
                  </p>
                </div>
              </div>

              {/* Swap Button */}
              <button
                type="button"
                onClick={handleSwapPair}
                disabled={!swappable}
                aria-label={swappable ? `Swap ${sourceExt.toUpperCase()} and ${targetExt.toUpperCase()}` : 'Swap unavailable for this pair'}
                title={swappable ? 'Reverse conversion direction' : 'One-way conversion'}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white transition-colors hover:border-[#4338CA] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer dark:border-[#1E293B] dark:bg-[#161D2B] dark:hover:border-[#6366F1]"
              >
                <LordIcon icon="convert" size={20} trigger="click" tone="accent" />
              </button>

              {/* Desired Target Summary */}
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] dark:border-[#312E81] dark:bg-[#1E1B4B]/60">
                  <LordIcon
                    icon={targetMeta ? CATEGORY_LORDICON[targetMeta.category] : 'download'}
                    category={targetMeta?.category}
                    size={26}
                    trigger="hover"
                  />
                </span>
                <div>
                  <p className="text-[11px] font-medium text-[#4338CA] dark:text-[#A5B4FC]">Convert into</p>
                  <p className="flex items-baseline gap-2">
                    <span className="font-mono text-base font-bold text-[#3730A3] dark:text-[#C7D2FE]">
                      .{targetExt.toUpperCase()}
                    </span>
                    <span className="hidden sm:inline text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {targetMeta?.description}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenAdvancedWorkspace}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer whitespace-nowrap shrink-0 dark:border-[#1E293B] dark:bg-[#161D2B] dark:text-[#CBD5E1] dark:hover:border-[#6366F1] dark:hover:text-[#A5B4FC]"
            >
              <span>Full options workspace</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 2-Column Primary -> Desired Target Selector */}
          <div className="grid divide-y divide-[#E2E8F0] lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-[#1E293B]">
            {/* STEP 1: CHOOSE PRIMARY FILE TYPE */}
            <div className="p-5 sm:p-7 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    01. Choose primary file type
                  </h2>
                  <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Select the format of the file you are starting with
                  </p>
                </div>

                {/* Live Format Filter Input */}
                <div className="relative w-full sm:w-48">
                  <input
                    type="search"
                    value={sourceQuery}
                    onChange={(e) => setSourceQuery(e.target.value)}
                    placeholder="Filter format (e.g. png)"
                    aria-label="Filter primary file formats"
                    className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#4338CA] focus:bg-white focus:outline-none dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC] dark:focus:border-[#6366F1]"
                  />
                </div>
              </div>

              {/* Category Segmented Tabs */}
              <div className="mt-4 flex flex-wrap items-center gap-1 rounded-xl bg-[#F1F5F9] p-1 dark:bg-[#0D111A]" role="tablist" aria-label="Primary format categories">
                {SOURCE_CATEGORY_TABS.map((tab) => {
                  const active = sourceCategory === tab.id && !sourceQuery.trim();
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setSourceCategory(tab.id);
                        setSourceQuery('');
                      }}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#1E293B] dark:text-[#F8FAFC]'
                          : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Primary Format Selection Grid */}
              <div className="mt-4 grid max-h-[348px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
                {sourceFormats.length === 0 ? (
                  <p className="col-span-full py-8 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
                    No supported input formats match “{sourceQuery}”.
                  </p>
                ) : (
                  sourceFormats.map((fmt) => {
                    const selected = fmt.ext === sourceExt;
                    return (
                      <button
                        key={fmt.ext}
                        type="button"
                        aria-pressed={selected}
                        aria-label={`Primary format ${fmt.ext.toUpperCase()} (${fmt.description})`}
                        onClick={() => handleSelectSource(fmt.ext)}
                        className={`group flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-[#4338CA] bg-[#EEF2FF]/70 text-[#312E81] dark:border-[#6366F1] dark:bg-[#1E1B4B]/50 dark:text-[#E0E7FF]'
                            : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#94A3B8] hover:bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#E2E8F0] dark:hover:border-[#334155]'
                        }`}
                      >
                        <LordIcon
                          icon={CATEGORY_LORDICON[fmt.category]}
                          category={fmt.category}
                          size={22}
                          trigger="hover"
                          target="button"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-xs font-bold leading-tight uppercase">
                            {fmt.ext}
                          </p>
                          <p className="truncate text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            {CATEGORY_LABELS[fmt.category].shortLabel}
                          </p>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#4338CA] dark:text-[#818CF8]" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* STEP 2: CHOOSE DESIRED TARGET FORMAT */}
            <div className="p-5 sm:p-7 lg:col-span-6">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    02. Choose desired output format
                  </h2>
                  <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Compatible formats that <span className="font-mono font-semibold text-[#0F172A] dark:text-[#F1F5F9]">.{sourceExt.toUpperCase()}</span> can convert into
                  </p>
                </div>
                <span className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {targetGroups.all.length} available
                </span>
              </div>

              {/* Recommended Target Grid */}
              <div className="mt-4">
                <p className="mb-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                  Recommended outputs
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {targetGroups.recommended.map((fmt) => {
                    const selected = fmt.ext === targetExt;
                    return (
                      <button
                        key={fmt.ext}
                        type="button"
                        aria-pressed={selected}
                        aria-label={`Convert into ${fmt.ext.toUpperCase()} (${fmt.description})`}
                        onClick={() => handleSelectTarget(fmt.ext)}
                        className={`group flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-[#4338CA] bg-[#3730A3] text-white shadow-xs dark:border-[#6366F1] dark:bg-[#4F46E5]'
                            : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#4338CA]/50 hover:bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#E2E8F0] dark:hover:border-[#6366F1]/60'
                        }`}
                      >
                        <LordIcon
                          icon={CATEGORY_LORDICON[fmt.category]}
                          category={selected ? undefined : fmt.category}
                          tone={selected ? 'inverse' : 'default'}
                          size={22}
                          trigger="hover"
                          target="button"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-xs font-bold leading-tight uppercase">
                            {fmt.ext}
                          </p>
                          <p
                            className={`truncate text-[11px] ${
                              selected ? 'text-[#E0E7FF]' : 'text-[#64748B] dark:text-[#94A3B8]'
                            }`}
                          >
                            {fmt.description}
                          </p>
                        </div>
                        {selected && <Check className="h-3.5 w-3.5 shrink-0 text-white" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Secondary / Archive Formats */}
              {targetGroups.other.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                    More formats &amp; archives
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {targetGroups.other.map((fmt) => {
                      const selected = fmt.ext === targetExt;
                      return (
                        <button
                          key={fmt.ext}
                          type="button"
                          aria-pressed={selected}
                          aria-label={`Convert into ${fmt.ext.toUpperCase()} (${fmt.description})`}
                          onClick={() => handleSelectTarget(fmt.ext)}
                          className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold uppercase transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#4338CA] bg-[#3730A3] text-white dark:border-[#6366F1] dark:bg-[#4F46E5]'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:border-[#4338CA]/50 hover:text-[#3730A3] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#CBD5E1] dark:hover:border-[#6366F1]'
                          }`}
                        >
                          {fmt.ext}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* STEP 3: INSTANT UPLOAD, CONFIGURE & CONVERT BAR */}
          <div className="border-t border-[#E2E8F0] bg-[#F8FAFC]/60 px-5 py-6 sm:px-7 dark:border-[#1E293B] dark:bg-[#0D111A]/80">
            {/* State A: Running conversion */}
            {activeJobIds.length > 0 && isRunning && (
              <div className="flex flex-col items-center justify-center py-4 text-center">
                <LordIcon icon="loader" size={48} trigger="loop" tone="accent" />
                <p className="mt-3 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Converting {sourceExt.toUpperCase()} to {targetExt.toUpperCase()}...
                </p>
                <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {trackedJobs[0]?.stage || 'Processing locally'}
                </p>
                <div className="mt-4 h-2 w-full max-w-md overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                  <div
                    className="h-full rounded-full bg-[#4338CA] transition-all duration-300 dark:bg-[#6366F1]"
                    style={{ width: `${Math.max(15, trackedJobs[0]?.progress || 30)}%` }}
                  />
                </div>
              </div>
            )}

            {/* State B: Failed conversion */}
            {activeJobIds.length > 0 && !isRunning && failedJobs.length > 0 && completedJobs.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <LordIcon icon="error" size={38} trigger="in" tone="danger" />
                  <div>
                    <p className="font-display text-base font-bold text-[#991B1B] dark:text-[#FCA5A5]">
                      Conversion could not be completed
                    </p>
                    <p className="text-xs text-[#7F1D1D] dark:text-[#F87171]">
                      {failedJobs[0]?.error || 'Please check the file format and try again.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveJobIds([])}
                  className="rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E293B] cursor-pointer dark:bg-[#334155]"
                >
                  Try again
                </button>
              </div>
            )}

            {/* State C: Completed conversion */}
            {activeJobIds.length > 0 && !isRunning && completedJobs.length > 0 && primaryCompleted && (
              <div className="flex flex-wrap items-center justify-between gap-5">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] dark:bg-[#064E3B]/40 dark:border-[#065F46]">
                    <LordIcon icon="confetti" size={34} trigger="in" tone="success" />
                  </span>
                  <div>
                    <p className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      Converted to {primaryCompleted.outputFormat.toUpperCase()}
                    </p>
                    <p className="mt-0.5 text-xs text-[#475569] tabular-nums dark:text-[#94A3B8]">
                      <span>{primaryCompleted.outputFileName}</span>
                      {primaryCompleted.outputSize ? (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span>{formatBytes(primaryCompleted.outputSize)}</span>
                        </>
                      ) : null}
                      {savingsPct > 0 && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-semibold text-[#059669] dark:text-[#34D399]">
                            {savingsPct}% smaller
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleDownloadOutput()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer whitespace-nowrap shrink-0 dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
                  >
                    <LordIcon icon="download" size={20} trigger="hover" tone="inverse" target="button" />
                    <span>
                      {completedJobs.length > 1
                        ? `Download ${completedJobs.length} files (ZIP)`
                        : `Download ${primaryCompleted.outputFormat.toUpperCase()}`}
                    </span>
                  </button>

                  {primaryCompleted.outputFileId && (
                    <button
                      type="button"
                      onClick={() => openPreview(primaryCompleted.outputFileId!, primaryCompleted)}
                      className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer whitespace-nowrap shrink-0 dark:border-[#1E293B] dark:bg-[#161D2B] dark:text-[#CBD5E1]"
                    >
                      Preview
                    </button>
                  )}

                  {primaryCompleted.outputFileId && (
                    <button
                      type="button"
                      onClick={() => void handleChainOutput()}
                      className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-medium text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer whitespace-nowrap shrink-0 dark:border-[#1E293B] dark:bg-[#161D2B] dark:text-[#CBD5E1]"
                    >
                      Continue with output
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setStagedFileIds([]);
                      setActiveJobIds([]);
                    }}
                    className="rounded-xl px-3 py-2.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer dark:text-[#94A3B8] dark:hover:text-white"
                  >
                    Start new
                  </button>
                </div>
              </div>
            )}

            {/* State D: Staged files ready to convert */}
            {activeJobIds.length === 0 && stagedFiles.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  {stagedFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 dark:border-[#1E293B] dark:bg-[#161D2B]"
                    >
                      <LordIcon
                        icon={CATEGORY_LORDICON[file.category === 'unknown' ? 'document' : file.category]}
                        category={file.category === 'unknown' ? undefined : file.category}
                        size={22}
                        trigger="hover"
                      />
                      <div className="min-w-0 max-w-[200px]">
                        <p className="truncate text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          {file.originalName}
                        </p>
                        <p className="font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                          {file.detectedFormat.toUpperCase()} · {formatBytes(file.size)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStagedFileIds((prev) => prev.filter((id) => id !== file.id))}
                        aria-label={`Remove ${file.originalName}`}
                        className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer dark:hover:bg-[#1E293B] dark:hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#CBD5E1] px-3 py-2 text-xs font-medium text-[#475569] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#334155] dark:text-[#94A3B8]"
                  >
                    <LordIcon icon="plus" size={18} trigger="hover" tone="muted" target="button" />
                    Add file
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  {targetMeta?.category === 'image' && (
                    <label className="flex items-center gap-2.5 text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
                      <span>Quality</span>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={inlineQuality}
                        onChange={(e) => setInlineQuality(Number(e.target.value))}
                        className="w-24 accent-[#4338CA]"
                      />
                      <span className="w-8 font-mono text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                        {inlineQuality}%
                      </span>
                    </label>
                  )}

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConvertNow()}
                    className="inline-flex items-center gap-2.5 rounded-xl bg-[#3730A3] px-6 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#312E81] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
                  >
                    <LordIcon icon="convert" size={20} trigger="hover" tone="inverse" target="button" />
                    <span>
                      Convert {sourceExt.toUpperCase()} to {targetExt.toUpperCase()}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* State E: Empty drop / upload prompt for selected FROM -> TO pair */}
            {activeJobIds.length === 0 && stagedFiles.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-5">
                <label
                  htmlFor="home-file-upload-input"
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-4"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1E293B] dark:bg-[#161D2B]">
                    <LordIcon icon="upload" size={30} trigger="hover" tone="accent" />
                  </span>
                  <div>
                    <p className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                      03. Drop your .{sourceExt.toUpperCase()} file here
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      Click or drop to convert <span className="font-mono font-semibold">{sourceExt.toUpperCase()}</span> into{' '}
                      <span className="font-mono font-semibold">{targetExt.toUpperCase()}</span> — or pick any file to auto-detect its type
                    </p>
                  </div>
                </label>

                <div className="flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="home-file-upload-input"
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    className={`inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer whitespace-nowrap shrink-0 dark:bg-[#4F46E5] dark:hover:bg-[#4338CA] ${
                      uploading ? 'pointer-events-none opacity-50' : ''
                    }`}
                  >
                    <LordIcon icon="upload" size={20} trigger="hover" tone="inverse" target="button" />
                    <span>{uploading ? 'Uploading...' : `Select ${sourceExt.toUpperCase()} file`}</span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* CONTEXTUAL SPECIALIZED WORKFLOWS FOR THE SELECTED PRIMARY FORMAT    */}
      {/* =================================================================== */}
      {specializedTools.length > 0 && (
        <section className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#1E293B]">
            <div>
              <h2 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Edit, optimize &amp; organize .{sourceExt.toUpperCase()} files
              </h2>
              <p className="mt-0.5 text-sm text-[#64748B] dark:text-[#94A3B8]">
                Specialized workflows beyond format conversion for {sourceMeta?.label || sourceExt.toUpperCase()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('tools')}
              className="text-sm font-semibold text-[#3730A3] hover:underline cursor-pointer dark:text-[#A5B4FC]"
            >
              View all {productionToolCount} tools →
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {specializedTools.map((tool: ToolDefinition) => (
              <button
                key={tool.id}
                type="button"
                onClick={() => selectToolIntent(tool)}
                className="group flex items-start gap-3.5 rounded-xl border border-[#E2E8F0] bg-white p-4 text-left transition-all duration-150 hover:border-[#4338CA]/45 hover:bg-[#FAFBFD] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4338CA] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:hover:border-[#6366F1]/50"
              >
                <ToolTileBadge tool={tool} size="md" target="button" />
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-sm font-bold text-[#0F172A] group-hover:text-[#3730A3] dark:text-[#F8FAFC] dark:group-hover:text-[#A5B4FC]">
                    {tool.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                    {tool.description}
                  </p>
                  <p className="mt-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    <span>{tool.group}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono">{tool.engine}</span>
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* ALL 12 FILE CATEGORIES OVERVIEW (WITH ANIMATED LORDICONS)           */}
      {/* =================================================================== */}
      <section className="mx-auto max-w-[1280px] px-4 pt-4 pb-14 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#1E293B]">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Explore by file family
            </h2>
            <p className="mt-0.5 text-sm text-[#64748B] dark:text-[#94A3B8]">
              Jump directly to any primary format group or open the full directory
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('workspace')}
            className="text-sm font-semibold text-[#3730A3] hover:underline cursor-pointer dark:text-[#A5B4FC]"
          >
            Open batch queue →
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {CATEGORY_ORDER.map((cat) => {
            const meta = CATEGORY_LABELS[cat];
            const firstFmt = getSelectableSourceFormats(cat)[0];
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  if (firstFmt) {
                    setSourceCategory(cat);
                    handleSelectSource(firstFmt.ext);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  } else {
                    navigate('tools');
                  }
                }}
                className="group flex flex-col items-start rounded-xl border border-[#E2E8F0] bg-white p-4 text-left transition-colors hover:border-[#4338CA]/50 cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:hover:border-[#6366F1]/50"
              >
                <LordIcon icon={CATEGORY_LORDICON[cat]} category={cat} size={30} trigger="hover" target="button" />
                <span className="mt-3 font-display text-sm font-bold text-[#0F172A] group-hover:text-[#3730A3] dark:text-[#F8FAFC] dark:group-hover:text-[#A5B4FC]">
                  {meta.shortLabel}
                </span>
                <span className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  {(() => {
                    const count = getSelectableSourceFormats(cat).length;
                    return `${count} ${count === 1 ? 'format' : 'formats'}`;
                  })()}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Quiet Minimal Footer */}
      <footer className="border-t border-[#E2E8F0] bg-white px-4 py-6 sm:px-6 lg:px-8 dark:border-[#1E293B] dark:bg-[#0D111A]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
          <div className="flex items-center gap-2.5">
            <span className="font-display font-bold text-[#0F172A] dark:text-[#F8FAFC]">Kestrel</span>
            <span aria-hidden="true">·</span>
            <span>Local personal file studio</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button type="button" onClick={() => navigate('tools')} className="hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]">
              All Tools
            </button>
            <button type="button" onClick={() => navigate('workspace')} className="hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]">
              Batch Queue
            </button>
            <button type="button" onClick={() => navigate('editor')} className="hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]">
              Quick Editor
            </button>
            <button type="button" onClick={() => navigate('dashboard')} className="hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]">
              History
            </button>
            <button type="button" onClick={() => setShortcutsOpen(true)} className="hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]">
              Shortcuts
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 hover:text-[#3730A3] cursor-pointer dark:hover:text-[#A5B4FC]"
            >
              {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              {theme === 'light' ? 'Dark' : 'Light'}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
