import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  RotateCcw,
  X,
} from 'lucide-react';
import { FORMAT_CATALOG, TOOL_DIRECTORY, formatBytes } from '../../shared/catalog.ts';
import { getContextualToolsForFormat } from '../../shared/toolSearch.ts';
import type { ConversionJobRecord, ToolDefinition, UploadedFileRecord } from '../../shared/types.ts';
import { api } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import { getTargetFormatsForSource } from '../utils/formatConverterMatrix.ts';
import { CATEGORY_LORDICON, LordIcon } from './LordIcon.tsx';
import { ToolTileBadge } from './ToolIcon.tsx';

function getSelectButtonLabel(tool: ToolDefinition): string {
  if (tool.inputFormats.length === 1 && tool.inputFormats[0] !== '*') {
    const ext = tool.inputFormats[0].toUpperCase();
    return tool.multiFile ? `Select ${ext} files` : `Select ${ext} file`;
  }
  if (tool.category === 'image') return 'Select images';
  if (tool.category === 'spreadsheet') return 'Select spreadsheets';
  if (tool.category === 'audio') return 'Select audio files';
  if (tool.category === 'video') return 'Select video files';
  if (tool.category === 'archive') return 'Select archives';
  return tool.multiFile ? 'Select files' : 'Select file';
}

function getCompletedHeadline(tool: ToolDefinition, count: number, outFormat: string): string {
  if (tool.id === 'pdf-merge') return 'PDFs merged cleanly';
  if (tool.id === 'pdf-split') return 'PDF split complete';
  if (tool.id === 'pdf-compress') return 'PDF compressed';
  if (tool.id === 'pdf-rotate') return 'Pages rotated';
  if (tool.id === 'pdf-watermark') return 'Watermark applied';
  if (tool.id === 'pdf-protect') return 'PDF password protected';
  if (tool.id === 'pdf-unlock') return 'PDF unlocked';
  if (count > 1) return `${count} files processed`;
  return `Ready as ${outFormat.toUpperCase()}`;
}

function getAcceptAttr(tool: ToolDefinition): string | undefined {
  if (tool.inputFormats.includes('*')) return undefined;
  return tool.inputFormats.map((ext) => `.${ext}`).join(',');
}

const COMPRESS_PRESETS = [
  {
    value: 'screen',
    title: 'Extreme Compression',
    desc: 'Compact output, 72 DPI optimization',
  },
  {
    value: 'ebook',
    title: 'Balanced Compression',
    desc: 'Recommended clarity & size (150 DPI)',
  },
  {
    value: 'printer',
    title: 'Print Quality',
    desc: 'High fidelity, light compression (300 DPI)',
  },
];

export function ToolWorkspacePage() {
  const {
    catalog,
    activeToolIntent,
    files,
    jobs,
    toolStagedIds,
    setToolStagedIds,
    uploadAndAddFiles,
    openPreview,
    chainFileToTool,
    navigate,
    refreshWorkspace,
    showToast,
  } = useAppStore();

  const tool = useMemo<ToolDefinition>(
    () => activeToolIntent || TOOL_DIRECTORY.find((t) => t.id === 'pdf-merge') || TOOL_DIRECTORY[0],
    [activeToolIntent]
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [options, setOptions] = useState<Record<string, string | number | boolean | undefined>>({});
  const [selectedOutputFormat, setSelectedOutputFormat] = useState<string>(tool.outputFormat);
  const [activeJobIds, setActiveJobIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const initial: Record<string, string | number | boolean | undefined> = { ...(tool.defaultOptions || {}) };
    if (tool.options) {
      for (const opt of tool.options) {
        if (initial[opt.key] === undefined && opt.defaultValue !== undefined) {
          initial[opt.key] = opt.defaultValue;
        }
      }
    }
    if (tool.id === 'pdf-compress' && !initial.preset) {
      initial.preset = 'ebook';
    }
    if (tool.id === 'pdf-rotate' && !initial.angle) {
      initial.angle = 90;
    }
    setOptions(initial);
    setSelectedOutputFormat(tool.outputFormat);
    setActiveJobIds([]);
  }, [tool]);

  const stagedFiles = useMemo(() => {
    const map = new Map(files.map((f) => [f.id, f]));
    return toolStagedIds.map((id) => map.get(id)).filter((f): f is UploadedFileRecord => Boolean(f));
  }, [files, toolStagedIds]);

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
  const showResultStage = activeJobIds.length > 0;

  useEffect(() => {
    if (!showResultStage || !isRunning) return;
    const timer = window.setInterval(() => {
      void refreshWorkspace();
    }, 450);
    return () => window.clearInterval(timer);
  }, [showResultStage, isRunning, refreshWorkspace]);

  const acceptList = useMemo(() => getAcceptAttr(tool), [tool]);

  // Allow switching target format directly in sidebar when running a conversion workflow
  const isConvertOperation = !tool.operation || tool.operation === 'convert';
  const availableSwitchTargets = useMemo(() => {
    if (!isConvertOperation) return [];
    const primaryExt = stagedFiles[0]?.detectedFormat || (tool.inputFormats.length === 1 ? tool.inputFormats[0] : '');
    if (!primaryExt || primaryExt === '*') return [];
    return getTargetFormatsForSource(primaryExt, catalog?.adapters).all;
  }, [isConvertOperation, stagedFiles, tool.inputFormats, catalog?.adapters]);

  const preserveFormatChoices = useMemo(() => {
    if (tool.outputFormat !== '*') return [];
    return tool.inputFormats.filter((fmt) => fmt !== '*');
  }, [tool.outputFormat, tool.inputFormats]);

  const handleUploadFiles = async (rawList: File[]) => {
    if (rawList.length === 0) return;
    setUploading(true);
    try {
      const uploaded = await uploadAndAddFiles(rawList, false);
      if (uploaded.length > 0) {
        const compatible = uploaded.filter(
          (f) => tool.inputFormats.includes('*') || tool.inputFormats.includes(f.detectedFormat.toLowerCase())
        );
        const incompatibleCount = uploaded.length - compatible.length;
        if (incompatibleCount > 0) {
          showToast(
            `${incompatibleCount} file(s) don't match ${tool.name} (${tool.inputFormats.map((x) => x.toUpperCase()).join(', ')}).`,
            'error'
          );
        }
        if (compatible.length > 0) {
          setToolStagedIds((prev) => [...prev, ...compatible.map((f) => f.id)]);
          setActiveJobIds([]);
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const moveFile = (index: number, delta: -1 | 1) => {
    setToolStagedIds((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeStaged = (id: string) => {
    setToolStagedIds((prev) => prev.filter((x) => x !== id));
  };

  const effectiveOutFormat =
    selectedOutputFormat === '*'
      ? stagedFiles[0]?.detectedFormat || (tool.category === 'image' ? 'jpg' : 'pdf')
      : selectedOutputFormat;

  const handleProcess = async () => {
    if (stagedFiles.length === 0) return;
    if (tool.multiFile && stagedFiles.length < 2) {
      showToast(`Please add at least 2 files to run ${tool.name}.`, 'error');
      return;
    }

    setSubmitting(true);
    try {
      const op = tool.operation || 'convert';
      const outFmt = selectedOutputFormat === '*' ? stagedFiles[0].detectedFormat : selectedOutputFormat;

      if (tool.multiFile) {
        const res = await api.createConversion({
          inputFileIds: stagedFiles.map((f) => f.id),
          outputFormat: outFmt,
          operation: op,
          options,
        });
        setActiveJobIds([res.job.id]);
      } else if (stagedFiles.length === 1) {
        const res = await api.createConversion({
          inputFileIds: [stagedFiles[0].id],
          outputFormat: outFmt,
          operation: op,
          options,
        });
        setActiveJobIds([res.job.id]);
      } else {
        const res = await api.createBatchConversions({
          items: stagedFiles.map((f) => ({
            inputFileIds: [f.id],
            outputFormat: selectedOutputFormat === '*' ? f.detectedFormat : selectedOutputFormat,
            operation: op,
            options,
          })),
        });
        setActiveJobIds(res.jobs.map((j) => j.id));
      }
      await refreshWorkspace();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to start processing.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadResults = async () => {
    if (completedJobs.length === 0) return;
    try {
      if (completedJobs.length === 1 && completedJobs[0].outputFileId) {
        await api.downloadFile(
          completedJobs[0].outputFileId,
          completedJobs[0].outputFileName || `output.${completedJobs[0].outputFormat}`
        );
      } else {
        const ids = completedJobs.map((j) => j.outputFileId).filter((id): id is string => Boolean(id));
        if (ids.length > 0) await api.downloadBatchZip(ids);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const continueTools = useMemo(() => {
    const primaryDone = completedJobs[0];
    if (!primaryDone) return [];
    const groups = getContextualToolsForFormat(primaryDone.outputFormat);
    const flat = groups.flatMap((g) => g.tools).filter((t) => t.id !== tool.id && !t.multiFile);
    return flat.slice(0, 6);
  }, [completedJobs, tool.id]);

  const primaryCompleted = completedJobs[0];
  const savingsPct =
    primaryCompleted && primaryCompleted.inputSize > 0 && primaryCompleted.outputSize
      ? Math.round(((primaryCompleted.inputSize - primaryCompleted.outputSize) / primaryCompleted.inputSize) * 100)
      : 0;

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
      className="relative min-h-[calc(100vh-4rem)] bg-[#F8FAFC] dark:bg-[#090C12]"
    >
      <input
        id="tool-file-upload-input"
        ref={fileInputRef}
        type="file"
        multiple
        disabled={uploading}
        accept={acceptList}
        className="sr-only"
        aria-label="Upload files for selected tool"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          e.target.value = '';
          if (picked.length > 0) void handleUploadFiles(picked);
        }}
      />

      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#3730A3]/12 backdrop-blur-[2px]">
          <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-[#4338CA] bg-white px-12 py-10 text-center shadow-xl dark:bg-[#111622]">
            <LordIcon icon="upload" size={56} trigger="loop" tone="accent" />
            <p className="mt-3 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              Drop files here
            </p>
          </div>
        </div>
      )}

      {/* STAGE 1: EMPTY SELECT SCREEN */}
      {stagedFiles.length === 0 && !showResultStage && (
        <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-2xl flex-col items-center justify-center px-4 py-12 text-center">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="mb-8 inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#3730A3] cursor-pointer dark:text-[#94A3B8] dark:hover:text-[#A5B4FC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Converter Studio
          </button>

          <ToolTileBadge tool={tool} size="lg" />

          <h1 className="mt-5 font-display text-3xl font-extrabold tracking-tight text-[#0F172A] text-balance sm:text-[40px] sm:leading-[1.12] dark:text-[#F8FAFC]">
            {tool.name}
          </h1>
          <p className="mt-3 max-w-xl text-base text-[#475569] dark:text-[#94A3B8]">
            {tool.description}
          </p>

          <label
            htmlFor="tool-file-upload-input"
            className="mt-8 block w-full cursor-pointer rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-8 sm:p-10 transition-colors hover:border-[#4338CA]/50 dark:border-[#334155] dark:bg-[#111622]"
          >
            <div className="flex flex-col items-center">
              <LordIcon icon="upload" size={54} trigger="hover" tone="accent" />

              <span
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`mt-4 inline-flex min-h-[52px] min-w-[240px] items-center justify-center gap-2.5 rounded-xl bg-[#3730A3] px-7 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA] ${
                  uploading ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                {uploading ? 'Uploading...' : getSelectButtonLabel(tool)}
              </span>

              <p className="mt-3 text-xs text-[#64748B] dark:text-[#94A3B8]">
                or drag and drop files anywhere on this screen
              </p>
            </div>
          </label>

          {tool.lossWarning && (
            <p className="mt-6 max-w-lg text-xs text-[#64748B] dark:text-[#94A3B8]">
              Note: {tool.lossWarning}
            </p>
          )}
        </div>
      )}

      {/* STAGE 2: STAGED SPLIT WORKSPACE */}
      {stagedFiles.length > 0 && !showResultStage && (
        <div className="flex min-h-[calc(100vh-4rem)] flex-col lg:flex-row">
          {/* Left File Canvas */}
          <div className="flex-1 p-6 sm:p-10">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => navigate('home')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer dark:text-[#94A3B8] dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Converter Studio
              </button>

              <div className="flex items-center gap-2.5">
                <label
                  htmlFor="tool-file-upload-input"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA] ${
                    uploading ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <LordIcon icon="plus" size={18} trigger="hover" tone="inverse" target="button" />
                  <span>Add files ({stagedFiles.length})</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-start gap-4">
              {stagedFiles.map((file, idx) => {
                const isImage = file.category === 'image';
                const fmtLabel =
                  FORMAT_CATALOG.find((f) => f.ext === file.detectedFormat)?.label || file.detectedFormat.toUpperCase();
                const catKey = file.category === 'unknown' ? 'document' : file.category;
                return (
                  <div
                    key={file.id}
                    className="group flex w-[192px] flex-col rounded-xl border border-[#E2E8F0] bg-white p-3 transition-colors hover:border-[#CBD5E1] dark:border-[#1E293B] dark:bg-[#111622]"
                  >
                    <div className="mb-2 flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] font-semibold text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                        #{idx + 1} · {file.detectedFormat.toUpperCase()}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => openPreview(file.id)}
                          aria-label={`Preview ${file.originalName}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer dark:hover:bg-[#1E293B] dark:hover:text-white"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeStaged(file.id)}
                          aria-label={`Remove ${file.originalName}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626] cursor-pointer dark:hover:bg-[#2A1215]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex h-[168px] w-full items-center justify-center overflow-hidden rounded-lg border border-[#F1F5F9] bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#0D111A]">
                      {isImage ? (
                        <img
                          src={`/api/files/${encodeURIComponent(file.id)}/preview?mode=raw`}
                          alt={file.originalName}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain p-1.5"
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center px-3 text-center">
                          <LordIcon icon={CATEGORY_LORDICON[catKey]} category={catKey} size={46} trigger="hover" />
                          <span className="mt-2 font-mono text-xs font-bold uppercase text-[#0F172A] dark:text-[#F8FAFC]">
                            .{file.detectedFormat}
                          </span>
                          <span className="mt-0.5 text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                            {file.metadata?.pageCount
                              ? `${file.metadata.pageCount} page${file.metadata.pageCount === 1 ? '' : 's'}`
                              : fmtLabel}
                          </span>
                        </div>
                      )}
                    </div>

                    <p
                      title={file.originalName}
                      className="mt-2.5 truncate text-center text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]"
                    >
                      {file.originalName}
                    </p>
                    <p className="mt-0.5 text-center font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                      {formatBytes(file.size)}
                      {file.metadata?.width && file.metadata?.height
                        ? ` · ${file.metadata.width}×${file.metadata.height}`
                        : ''}
                    </p>

                    {stagedFiles.length > 1 && (
                      <div className="mt-2 flex items-center justify-center gap-2 border-t border-[#F1F5F9] pt-2 dark:border-[#1E293B]">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveFile(idx, -1)}
                          aria-label={`Move ${file.originalName} earlier`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#E2E8F0] text-[#475569] hover:border-[#4338CA] hover:text-[#3730A3] disabled:opacity-30 cursor-pointer dark:border-[#334155] dark:text-[#94A3B8]"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === stagedFiles.length - 1}
                          onClick={() => moveFile(idx, 1)}
                          aria-label={`Move ${file.originalName} later`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#E2E8F0] text-[#475569] hover:border-[#4338CA] hover:text-[#3730A3] disabled:opacity-30 cursor-pointer dark:border-[#334155] dark:text-[#94A3B8]"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Configuration Sidebar */}
          <aside className="flex w-full shrink-0 flex-col border-t border-[#E2E8F0] bg-white lg:w-[370px] lg:border-l lg:border-t-0 xl:w-[400px] dark:border-[#1E293B] dark:bg-[#0D111A]">
            <div className="flex items-center gap-3 border-b border-[#E2E8F0] px-6 py-5 dark:border-[#1E293B]">
              <ToolTileBadge tool={tool} size="sm" />
              <div className="min-w-0">
                <h2 className="truncate font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  {tool.name}
                </h2>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">{tool.group}</p>
              </div>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {/* Target Format Switcher when in conversion mode */}
              {availableSwitchTargets.length > 0 && (
                <div className="space-y-2">
                  <label
                    htmlFor="workspace-target-format"
                    className="block text-xs font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                  >
                    Desired output format
                  </label>
                  <select
                    id="workspace-target-format"
                    value={effectiveOutFormat}
                    onChange={(e) => setSelectedOutputFormat(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 font-mono text-sm font-semibold uppercase text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#334155] dark:bg-[#111622] dark:text-[#F8FAFC]"
                  >
                    {availableSwitchTargets.map((fmt) => (
                      <option key={fmt.ext} value={fmt.ext}>
                        .{fmt.ext.toUpperCase()} — {fmt.description}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {tool.outputFormat === '*' && preserveFormatChoices.length > 0 && (
                <div className="space-y-2">
                  <label
                    htmlFor="workspace-preserve-output-format"
                    className="block text-xs font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                  >
                    Output format
                  </label>
                  <select
                    id="workspace-preserve-output-format"
                    value={selectedOutputFormat}
                    onChange={(e) => setSelectedOutputFormat(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm font-semibold text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#334155] dark:bg-[#111622] dark:text-[#F8FAFC]"
                  >
                    <option value="*">
                      {stagedFiles.length === 1
                        ? `Same as original (.${stagedFiles[0].detectedFormat.toUpperCase()})`
                        : stagedFiles.length > 1
                          ? 'Same as original (Keep each file format)'
                          : 'Same as original (Keep input format)'}
                    </option>
                    {preserveFormatChoices.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        Convert to .{fmt.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {tool.multiFile ? (
                <div className="rounded-xl border border-[#E0E7FF] bg-[#EEF2FF]/60 p-3.5 text-xs leading-relaxed text-[#3730A3] dark:border-[#312E81] dark:bg-[#1E1B4B]/40 dark:text-[#C7D2FE]">
                  Use the arrows below each card to reorder files.{' '}
                  {stagedFiles.length < 2
                    ? 'Add at least one more file to combine.'
                    : `${stagedFiles.length} files staged in sequence.`}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                  {tool.description}
                </p>
              )}

              {tool.id === 'pdf-compress' && (
                <div className="space-y-2.5" role="radiogroup" aria-label="Compression level">
                  <p className="text-xs font-semibold text-[#0F172A] dark:text-[#E2E8F0]">
                    Compression level
                  </p>
                  {COMPRESS_PRESETS.map((p) => {
                    const selected = String(options.preset || 'ebook') === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setOptions((prev) => ({ ...prev, preset: p.value }))}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border p-4 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#4338CA] bg-[#EEF2FF]/60 dark:border-[#6366F1] dark:bg-[#1E1B4B]/50'
                            : 'border-[#E2E8F0] bg-white hover:border-[#94A3B8] dark:border-[#1E293B] dark:bg-[#111622]'
                        }`}
                      >
                        <div>
                          <p
                            className={`text-sm font-bold ${
                              selected ? 'text-[#3730A3] dark:text-[#C7D2FE]' : 'text-[#0F172A] dark:text-[#F8FAFC]'
                            }`}
                          >
                            {p.title}
                          </p>
                          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">{p.desc}</p>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-[#4338CA] bg-[#4338CA] text-white'
                              : 'border-[#CBD5E1] dark:border-[#334155]'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {tool.id === 'pdf-rotate' && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-[#0F172A] dark:text-[#E2E8F0]">
                    Rotation angle
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { angle: 90, label: '90° Right' },
                      { angle: 180, label: '180° Flip' },
                      { angle: 270, label: '270° Left' },
                    ].map((item) => {
                      const active = Number(options.angle || 90) === item.angle;
                      return (
                        <button
                          key={item.angle}
                          type="button"
                          onClick={() => setOptions((prev) => ({ ...prev, angle: item.angle }))}
                          className={`rounded-lg border px-3 py-3 text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'border-[#4338CA] bg-[#EEF2FF] text-[#3730A3] dark:border-[#6366F1] dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                              : 'border-[#E2E8F0] text-[#334155] hover:border-[#94A3B8] dark:border-[#1E293B] dark:text-[#CBD5E1]'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {tool.options && tool.options.length > 0 && (
                <div className="space-y-4">
                  {tool.options
                    .filter((opt) => {
                      if (tool.id === 'pdf-compress' && opt.key === 'preset') return false;
                      if (tool.id === 'pdf-rotate' && opt.key === 'angle') return false;
                      return true;
                    })
                    .map((opt) => (
                      <div key={opt.key} className="space-y-1.5">
                        {opt.type !== 'boolean' && (
                          <label
                            htmlFor={`tool-opt-${opt.key}`}
                            className="block text-xs font-semibold text-[#0F172A] dark:text-[#E2E8F0]"
                          >
                            {opt.label}
                          </label>
                        )}

                        {opt.type === 'select' && opt.options && (
                          <select
                            id={`tool-opt-${opt.key}`}
                            value={String(options[opt.key] ?? opt.defaultValue ?? '')}
                            onChange={(e) => setOptions((prev) => ({ ...prev, [opt.key]: e.target.value }))}
                            className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#334155] dark:bg-[#111622] dark:text-[#F8FAFC]"
                          >
                            {opt.options.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        )}

                        {opt.type === 'range' && (
                          <div className="flex items-center gap-3">
                            <input
                              id={`tool-opt-${opt.key}`}
                              type="range"
                              min={opt.min ?? 0}
                              max={opt.max ?? 100}
                              step={opt.step ?? 1}
                              value={Number(options[opt.key] ?? opt.defaultValue ?? 50)}
                              onChange={(e) => setOptions((prev) => ({ ...prev, [opt.key]: Number(e.target.value) }))}
                              className="flex-1 accent-[#4338CA]"
                            />
                            <span className="w-10 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                              {String(options[opt.key] ?? opt.defaultValue ?? 50)}
                            </span>
                          </div>
                        )}

                        {opt.type === 'number' && (
                          <input
                            id={`tool-opt-${opt.key}`}
                            type="number"
                            min={opt.min}
                            max={opt.max}
                            step={opt.step}
                            value={options[opt.key] !== undefined ? String(options[opt.key]) : ''}
                            placeholder={opt.placeholder}
                            onChange={(e) =>
                              setOptions((prev) => ({
                                ...prev,
                                [opt.key]: e.target.value === '' ? undefined : Number(e.target.value),
                              }))
                            }
                            className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#334155] dark:bg-[#111622] dark:text-[#F8FAFC]"
                          />
                        )}

                        {opt.type === 'text' && (
                          <input
                            id={`tool-opt-${opt.key}`}
                            type={opt.key.toLowerCase().includes('password') ? 'password' : 'text'}
                            value={String(options[opt.key] ?? '')}
                            placeholder={opt.placeholder}
                            onChange={(e) => setOptions((prev) => ({ ...prev, [opt.key]: e.target.value }))}
                            className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#334155] dark:bg-[#111622] dark:text-[#F8FAFC]"
                          />
                        )}

                        {opt.type === 'boolean' && (
                          <label className="flex items-center gap-2.5 text-sm font-medium text-[#0F172A] cursor-pointer dark:text-[#E2E8F0]">
                            <input
                              type="checkbox"
                              checked={Boolean(options[opt.key] ?? opt.defaultValue)}
                              onChange={(e) => setOptions((prev) => ({ ...prev, [opt.key]: e.target.checked }))}
                              className="h-4 w-4 rounded border-[#CBD5E1] accent-[#4338CA]"
                            />
                            {opt.label}
                          </label>
                        )}
                      </div>
                    ))}
                </div>
              )}

              {tool.lossWarning && (
                <p className="rounded-lg bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:bg-[#451A03]/40 dark:text-[#FCD34D]">
                  {tool.lossWarning}
                </p>
              )}
            </div>

            <div className="border-t border-[#E2E8F0] p-6 dark:border-[#1E293B]">
              <button
                type="button"
                disabled={submitting || (tool.multiFile && stagedFiles.length < 2)}
                onClick={() => void handleProcess()}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl bg-[#3730A3] px-6 py-3.5 text-base font-semibold text-white shadow-xs transition-colors hover:bg-[#312E81] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
              >
                {submitting ? (
                  <LordIcon icon="loader" size={22} trigger="loop" tone="inverse" />
                ) : (
                  <>
                    <span>
                      {isConvertOperation && selectedOutputFormat !== tool.outputFormat
                        ? `Convert to ${effectiveOutFormat.toUpperCase()}`
                        : tool.outputFormat === '*' && selectedOutputFormat !== '*'
                          ? `${tool.name} → ${effectiveOutFormat.toUpperCase()}`
                          : tool.name}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* STAGE 3: PROCESSING & RESULT */}
      {showResultStage && (
        <div className="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center px-4 py-12 text-center">
          <div className="w-full max-w-2xl">
            {isRunning && (
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 dark:border-[#1E293B] dark:bg-[#111622]">
                <div className="flex justify-center">
                  <LordIcon icon="loader" size={56} trigger="loop" tone="accent" />
                </div>
                <h1 className="mt-5 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Processing your {stagedFiles.length > 1 ? 'files' : 'file'}...
                </h1>
                <p className="mt-2 text-sm text-[#64748B] dark:text-[#94A3B8]">
                  {trackedJobs[0]?.stage || `Running ${tool.name}...`}
                </p>
                <div className="mx-auto mt-6 h-2 max-w-md overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                  <div
                    className="h-full rounded-full bg-[#4338CA] transition-all duration-300 dark:bg-[#6366F1]"
                    style={{ width: `${Math.max(12, trackedJobs[0]?.progress || 25)}%` }}
                  />
                </div>
                <p className="mt-2 font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {trackedJobs[0]?.progress || 25}%
                </p>
              </div>
            )}

            {!isRunning && failedJobs.length > 0 && completedJobs.length === 0 && (
              <div className="rounded-2xl border border-[#FECACA] bg-white p-10 dark:border-[#7F1D1D] dark:bg-[#111622]">
                <div className="flex justify-center">
                  <LordIcon icon="error" size={54} trigger="in" tone="danger" />
                </div>
                <h1 className="mt-4 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                  Unable to complete {tool.name}
                </h1>
                <p className="mt-2 text-sm text-[#991B1B] dark:text-[#FCA5A5]">
                  {failedJobs[0]?.error || 'An error occurred while processing the file.'}
                </p>
                <div className="mt-7 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveJobIds([])}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-6 py-3 text-sm font-semibold text-white hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Back to options
                  </button>
                </div>
              </div>
            )}

            {!isRunning && completedJobs.length > 0 && (
              <div>
                <div className="flex justify-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] dark:border-[#065F46] dark:bg-[#064E3B]/40">
                    <LordIcon icon="confetti" size={44} trigger="in" tone="success" />
                  </span>
                </div>

                <h1 className="mt-5 font-display text-3xl font-extrabold tracking-tight text-[#0F172A] sm:text-[36px] dark:text-[#F8FAFC]">
                  {getCompletedHeadline(tool, completedJobs.length, primaryCompleted?.outputFormat || effectiveOutFormat)}
                </h1>

                {primaryCompleted && (
                  <p className="mt-2.5 text-sm text-[#475569] tabular-nums dark:text-[#94A3B8]">
                    {primaryCompleted.outputFileName}
                    {primaryCompleted.outputSize ? ` · ${formatBytes(primaryCompleted.outputSize)}` : ''}
                    {savingsPct > 0 && (
                      <span className="ml-2 font-semibold text-[#059669] dark:text-[#34D399]">
                        ({savingsPct}% smaller than {formatBytes(primaryCompleted.inputSize)})
                      </span>
                    )}
                  </p>
                )}

                <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveJobIds([])}
                    aria-label="Back to tool options"
                    title="Back to options"
                    className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#CBD5E1]"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDownloadResults()}
                    className="inline-flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl bg-[#3730A3] px-8 py-3 text-base font-semibold text-white shadow-xs transition-colors hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
                  >
                    <LordIcon icon="download" size={22} trigger="hover" tone="inverse" target="button" />
                    <span>
                      {completedJobs.length > 1
                        ? `Download ${completedJobs.length} files (ZIP)`
                        : `Download ${primaryCompleted?.outputFormat.toUpperCase() || 'File'}`}
                    </span>
                  </button>

                  {primaryCompleted?.outputFileId && (
                    <button
                      type="button"
                      onClick={() => openPreview(primaryCompleted.outputFileId!, primaryCompleted)}
                      aria-label="Preview output file"
                      title="Preview result"
                      className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#CBD5E1]"
                    >
                      <Eye className="h-5 w-5" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setToolStagedIds([]);
                      setActiveJobIds([]);
                    }}
                    aria-label="Clear and start over"
                    title="Start over"
                    className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#64748B] transition-colors hover:border-[#DC2626] hover:text-[#DC2626] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#94A3B8]"
                  >
                    <LordIcon icon="trash" size={20} trigger="hover" tone="muted" target="button" />
                  </button>
                </div>

                {primaryCompleted?.outputFileId && continueTools.length > 0 && (
                  <div className="mt-10 rounded-2xl border border-[#E2E8F0] bg-white p-6 text-left dark:border-[#1E293B] dark:bg-[#111622]">
                    <p className="mb-4 text-center text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                      Continue working with this {primaryCompleted.outputFormat.toUpperCase()}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                      {continueTools.map((nextTool) => (
                        <button
                          key={nextTool.id}
                          type="button"
                          onClick={() => chainFileToTool(primaryCompleted.outputFileId!, nextTool)}
                          className="group flex items-center gap-3 rounded-xl border border-[#F1F5F9] p-3 text-left transition-colors hover:border-[#4338CA]/40 hover:bg-[#F8FAFC] cursor-pointer dark:border-[#1E293B] dark:hover:bg-[#161D2B]"
                        >
                          <ToolTileBadge tool={nextTool} size="sm" target="button" />
                          <span className="truncate text-xs font-semibold text-[#0F172A] group-hover:text-[#3730A3] dark:text-[#E2E8F0] dark:group-hover:text-[#A5B4FC]">
                            {nextTool.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
