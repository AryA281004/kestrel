import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FilePenLine,
  FolderArchive,
  Keyboard,
  Layers,
  Moon,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AUDIO_OPTIONS,
  CATEGORY_LABELS,
  IMAGE_OPTIONS,
  TOOL_DIRECTORY,
  VIDEO_OPTIONS,
  formatBytes,
} from '../../shared/catalog.ts';
import { getContextualToolsForFormat } from '../../shared/toolSearch.ts';
import type { OptionDefinition, ToolDefinition, UploadedFileRecord } from '../../shared/types.ts';
import { api } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import { ToolIcon } from './ToolIcon.tsx';

interface FileConfig {
  outputFormat: string;
  operation: string;
  options: Record<string, string | number | boolean | undefined>;
  showSettings: boolean;
}

function getOperationsForFormat(fmt: string): { value: string; label: string; defaultOut?: string; tool?: ToolDefinition }[] {
  const f = fmt.toLowerCase();
  const seen = new Map<string, { value: string; label: string; defaultOut?: string; tool?: ToolDefinition }>();
  seen.set('convert', { value: 'convert', label: 'Convert Format' });

  for (const t of TOOL_DIRECTORY) {
    if (t.supportLevel !== 'production') continue;
    if (!t.inputFormats.includes(f)) continue;
    if (t.multiFile) continue; // multi-file ops appear in multi-file bar / dedicated tool banner
    const op = t.operation || 'convert';
    if (op === 'convert') continue;
    if (!seen.has(op)) {
      seen.set(op, { value: op, label: t.name, defaultOut: t.outputFormat, tool: t });
    }
  }
  return Array.from(seen.values());
}

function getOptionsForConfig(fmt: string, outFmt: string, operation: string, activeTool?: ToolDefinition | null): OptionDefinition[] {
  const f = fmt.toLowerCase();
  if (
    activeTool &&
    activeTool.options &&
    activeTool.options.length > 0 &&
    (activeTool.operation || 'convert') === operation &&
    (activeTool.inputFormats.includes(f) || activeTool.inputFormats.includes('*'))
  ) {
    return activeTool.options;
  }

  const matchedTool = TOOL_DIRECTORY.find(
    (t) =>
      t.supportLevel === 'production' &&
      (t.operation || 'convert') === operation &&
      t.inputFormats.includes(f) &&
      t.options &&
      t.options.length > 0
  );
  if (matchedTool?.options) return matchedTool.options;

  if (f === 'pdf') {
    if (outFmt === 'png' || outFmt === 'jpg' || outFmt === 'webp') {
      return [{ key: 'dpi', label: 'Render DPI', type: 'number', defaultValue: 150, min: 72, max: 300 }];
    }
    return [];
  }
  if (['jpg', 'png', 'webp', 'avif', 'gif', 'svg', 'bmp', 'tiff', 'ico'].includes(f) && operation === 'convert' && outFmt !== 'pdf' && outFmt !== 'pptx') {
    return IMAGE_OPTIONS;
  }
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].includes(f) && ['convert', 'compress'].includes(operation)) {
    return AUDIO_OPTIONS;
  }
  if (operation === 'extract-audio') return AUDIO_OPTIONS;
  if (['mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'].includes(f) && ['convert', 'compress'].includes(operation)) {
    return VIDEO_OPTIONS;
  }
  if (['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(f) && operation === 'convert') {
    return [
      { key: 'sheetIndex', label: 'Sheet Index (0 = first)', type: 'number', defaultValue: 0, min: 0, max: 50 },
      { key: 'delimiter', label: 'CSV Delimiter', type: 'select', defaultValue: ',', options: [{ value: ',', label: 'Comma (,)' }, { value: ';', label: 'Semicolon (;)' }] },
    ];
  }
  if (['json', 'yaml', 'xml', 'toml', 'sql', 'html', 'css', 'js', 'ts'].includes(f) && ['convert', 'format'].includes(operation)) {
    return [{ key: 'indent', label: 'Indentation Spaces', type: 'number', defaultValue: 2, min: 0, max: 8 }];
  }
  return [];
}

function getOutputChoicesForFile(fmt: string, operation: string, suggested: string[]): string[] {
  const f = fmt.toLowerCase();
  if (operation.startsWith('ai-')) {
    const tool = TOOL_DIRECTORY.find((t) => t.operation === operation && t.inputFormats.includes(f));
    if (operation === 'ai-extract-tables') return ['csv', 'md'];
    if (operation === 'ai-structured-data') return ['json', 'md'];
    if (operation === 'ai-subtitles') return ['srt', 'txt'];
    if (operation === 'ai-ocr' || operation === 'ai-transcribe') return ['txt', 'md'];
    return tool ? [tool.outputFormat, 'md', 'txt'].filter((v, i, a) => a.indexOf(v) === i) : ['md', 'txt'];
  }
  if (f === 'pdf' && ['compress', 'split', 'remove-pages', 'duplicate-pages', 'rotate', 'crop', 'watermark', 'metadata', 'remove-metadata', 'protect', 'unlock', 'repair', 'linearize', 'pdfa'].includes(operation)) {
    return ['pdf'];
  }
  if (['extract-frames', 'split-sheets', 'extract-images', 'extract-chapters'].includes(operation)) return ['zip'];
  if (['color-palette', 'validate', 'regex-test'].includes(operation)) return ['json'];
  if (operation === 'extract-audio') return ['mp3', 'wav', 'aac', 'flac', 'ogg'];
  if (operation === 'thumbnail') return ['png', 'jpg'];
  if (['format', 'minify', 'remove-duplicate-lines', 'sort-lines', 'find-replace'].includes(operation)) return [f];
  if (['remove-duplicates', 'clean-data', 'sort-data', 'remove-formulas'].includes(operation)) return ['csv', 'xlsx', 'ods', 'json'];
  if (operation === 'find-replace-doc') return ['docx', 'pdf', 'md', 'html', 'txt'];
  if (operation === 'strip-doc-metadata') return ['docx'];
  if (operation === 'edit-ebook-meta') return ['epub'];
  if (['volume', 'speed', 'fade', 'remove-silence', 'reduce-noise'].includes(operation) && ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].includes(f)) {
    return ['mp3', 'wav', 'flac', 'aac', 'm4a'];
  }
  if (['rotate', 'mute', 'speed'].includes(operation) && ['mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'].includes(f)) {
    return ['mp4', 'webm', 'mov', 'mkv'];
  }
  if (['watermark', 'adjust'].includes(operation) && ['jpg', 'png', 'webp', 'avif', 'tiff', 'bmp'].includes(f)) {
    return ['png', 'jpg', 'webp'];
  }
  if (operation === 'compress' && ['jpg', 'png', 'webp', 'avif', 'tiff'].includes(f)) {
    return [f, 'jpg', 'png', 'webp', 'avif', 'tiff'].filter((v, i, a) => a.indexOf(v) === i);
  }

  const base = new Set<string>(suggested);
  if (f === 'pdf') ['docx', 'png', 'jpg', 'webp', 'txt', 'html', 'md', 'epub', 'zip'].forEach((x) => base.add(x));
  if (['jpg', 'png', 'webp', 'avif', 'gif', 'svg', 'bmp', 'tiff', 'ico'].includes(f)) {
    ['webp', 'png', 'jpg', 'avif', 'ico', 'bmp', 'tiff', 'pdf', 'pptx', 'zip'].forEach((x) => base.add(x));
    if (f === 'gif') base.add('mp4');
  }
  if (['docx', 'md', 'html', 'txt', 'rtf', 'odt', 'epub'].includes(f)) {
    ['pdf', 'docx', 'html', 'md', 'txt', 'rtf', 'epub', 'pptx', 'zip'].forEach((x) => base.add(x));
  }
  if (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(f)) {
    ['xlsx', 'csv', 'tsv', 'ods', 'json', 'xml', 'html', 'pdf', 'zip'].forEach((x) => base.add(x));
  }
  if (f === 'pptx') ['pdf', 'html', 'txt', 'json', 'zip'].forEach((x) => base.add(x));
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].includes(f)) {
    ['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a', 'aiff'].forEach((x) => base.add(x));
  }
  if (['mp4', 'mov', 'avi', 'mkv', 'webm', 'mpeg', '3gp'].includes(f)) {
    ['mp4', 'webm', 'mov', 'mkv', 'avi', 'gif', 'mp3', 'png'].forEach((x) => base.add(x));
  }
  if (['json', 'yaml', 'xml', 'toml'].includes(f)) {
    ['json', 'yaml', 'xml', 'toml', 'csv', 'xlsx', 'zip'].forEach((x) => base.add(x));
  }
  if (['obj', 'stl', 'ply'].includes(f)) {
    ['obj', 'stl', 'ply', 'zip'].forEach((x) => base.add(x));
  }
  if (['zip', 'tar', 'gz'].includes(f)) {
    ['zip', 'tar', 'gz', 'json'].forEach((x) => base.add(x));
  }
  if (operation === 'convert' && !['sql', 'css', 'js', 'ts'].includes(f)) {
    base.delete(f);
  }
  return Array.from(base);
}

export function WorkspacePage() {
  const {
    files,
    jobs,
    presets,
    preferences,
    recentToolIds,
    activeToolIntent,
    selectToolIntent,
    uploadAndAddFiles,
    removeFile,
    openPreview,
    openInEditor,
    refreshWorkspace,
    showToast,
    theme,
    toggleTheme,
    setShortcutsOpen,
    setSearchOpen,
    uploadTriggerCount,
    navigate,
  } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [configs, setConfigs] = useState<Record<string, FileConfig>>({});
  const [renamePattern, setRenamePattern] = useState('');
  const [autoDelete, setAutoDelete] = useState(preferences.autoDeleteAfterDownload);
  const [submitting, setSubmitting] = useState(false);
  const [savingPresetFor, setSavingPresetFor] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [discoveryFormat, setDiscoveryFormat] = useState<string>('');
  const [discoveryOpen, setDiscoveryOpen] = useState(true);

  useEffect(() => {
    setAutoDelete(preferences.autoDeleteAfterDownload);
  }, [preferences.autoDeleteAfterDownload]);

  useEffect(() => {
    if (uploadTriggerCount > 0) {
      fileInputRef.current?.click();
    }
  }, [uploadTriggerCount]);

  // Clipboard paste handler inside workspace
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        await uploadAndAddFiles(pastedFiles, false);
        return;
      }
      const text = e.clipboardData?.getData('text/plain');
      if (text && text.trim().length > 0) {
        e.preventDefault();
        const trimmed = text.trim();
        const ext = trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : trimmed.startsWith('<') ? 'html' : 'txt';
        const file = new File([text], `clipboard-${Date.now().toString().slice(-4)}.${ext}`, { type: 'text/plain' });
        await uploadAndAddFiles([file], false);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [uploadAndAddFiles]);

  // Initialize & sync file configs whenever files or activeToolIntent change
  useEffect(() => {
    setConfigs((prev) => {
      const next = { ...prev };
      for (const f of files) {
        const matchesIntent =
          activeToolIntent &&
          (activeToolIntent.inputFormats.includes(f.detectedFormat) || activeToolIntent.inputFormats.includes('*'));
        if (matchesIntent && activeToolIntent) {
          const defaultOp = activeToolIntent.operation || 'convert';
          const defaultOpts: Record<string, string | number | boolean | undefined> = {
            ...(activeToolIntent.defaultOptions || {}),
          };
          for (const opt of activeToolIntent.options || []) {
            if (defaultOpts[opt.key] === undefined) defaultOpts[opt.key] = opt.defaultValue;
          }
          next[f.id] = {
            outputFormat:
              activeToolIntent.outputFormat === '*' ? f.detectedFormat : activeToolIntent.outputFormat,
            operation: defaultOp,
            options: defaultOpts,
            showSettings: Boolean(activeToolIntent.options && activeToolIntent.options.length > 0),
          };
        } else if (!next[f.id]) {
          const choices = getOutputChoicesForFile(f.detectedFormat, 'convert', f.suggestedOutputs);
          next[f.id] = {
            outputFormat: choices[0] || 'zip',
            operation: 'convert',
            options: {},
            showSettings: false,
          };
        }
      }
      return next;
    });
  }, [files, activeToolIntent]);

  // Keep smart contextual discovery format synced to staged files
  const stagedFormats = useMemo(
    () => Array.from(new Set(files.map((f) => f.detectedFormat))),
    [files]
  );

  useEffect(() => {
    if (stagedFormats.length === 0) {
      setDiscoveryFormat('');
    } else if (!discoveryFormat || !stagedFormats.includes(discoveryFormat)) {
      setDiscoveryFormat(stagedFormats[0]);
    }
  }, [stagedFormats, discoveryFormat]);

  const contextualGroups = useMemo(
    () => (discoveryFormat ? getContextualToolsForFormat(discoveryFormat) : []),
    [discoveryFormat]
  );

  const matchingIntentFiles = useMemo(() => {
    if (!activeToolIntent) return [];
    return files.filter(
      (f) => activeToolIntent.inputFormats.includes(f.detectedFormat) || activeToolIntent.inputFormats.includes('*')
    );
  }, [files, activeToolIntent]);

  const pdfFiles = useMemo(() => files.filter((f) => f.detectedFormat === 'pdf'), [files]);
  const imageFiles = useMemo(() => files.filter((f) => ['jpg', 'png', 'webp'].includes(f.detectedFormat)), [files]);
  const completedJobs = useMemo(() => jobs.filter((j) => j.status === 'completed' && j.outputFileId), [jobs]);
  const recentJobs = useMemo(() => jobs.slice(0, 15), [jobs]);
  const quickTools = useMemo(() => {
    const recents = recentToolIds
      .map((id) => TOOL_DIRECTORY.find((t) => t.id === id && t.supportLevel === 'production'))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
    const popular = TOOL_DIRECTORY.filter(
      (t) => t.popular && t.supportLevel === 'production' && !recents.some((r) => r.id === t.id)
    );
    return [...recents, ...popular].slice(0, 6);
  }, [recentToolIds]);

  const updateConfig = (fileId: string, patch: Partial<FileConfig>) => {
    setConfigs((prev) => ({
      ...prev,
      [fileId]: {
        ...(prev[fileId] || { outputFormat: 'zip', operation: 'convert', options: {}, showSettings: false }),
        ...patch,
      },
    }));
  };

  const updateOption = (fileId: string, key: string, value: string | number | boolean) => {
    setConfigs((prev) => {
      const cur = prev[fileId] || { outputFormat: 'zip', operation: 'convert', options: {}, showSettings: true };
      return {
        ...prev,
        [fileId]: {
          ...cur,
          options: { ...cur.options, [key]: value },
        },
      };
    });
  };

  const handleUploadList = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setUploading(true);
    try {
      await uploadAndAddFiles(Array.from(list), false);
    } finally {
      setUploading(false);
    }
  };

  const handleConvertSingle = async (file: UploadedFileRecord) => {
    const cfg = configs[file.id];
    if (!cfg) return;
    setSubmitting(true);
    try {
      await api.createConversion({
        inputFileIds: [file.id],
        outputFormat: cfg.outputFormat,
        operation: cfg.operation,
        options: cfg.options,
        renamePattern: renamePattern.trim() || undefined,
        autoDeleteAfterDownload: autoDelete,
      });
      await refreshWorkspace();
      showToast(`Started converting ${file.originalName} → ${cfg.outputFormat.toUpperCase()}`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Conversion could not start.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConvertAll = async () => {
    if (files.length === 0) return;
    setSubmitting(true);
    try {
      const items = files.map((f) => {
        const cfg = configs[f.id] || { outputFormat: f.suggestedOutputs[0] || 'zip', operation: 'convert', options: {} };
        return {
          inputFileIds: [f.id],
          outputFormat: cfg.outputFormat,
          operation: cfg.operation,
          options: cfg.options,
        };
      });
      await api.createBatchConversions({
        items,
        renamePattern: renamePattern.trim() || undefined,
        autoDeleteAfterDownload: autoDelete,
      });
      await refreshWorkspace();
      showToast(`Queued ${items.length} file conversion${items.length > 1 ? 's' : ''}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Batch conversion failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMultiFileOp = async (
    fileIds: string[],
    outputFormat: string,
    operation: string,
    label: string
  ) => {
    setSubmitting(true);
    try {
      await api.createConversion({
        inputFileIds: fileIds,
        outputFormat,
        operation,
        renamePattern: renamePattern.trim() || undefined,
        autoDeleteAfterDownload: autoDelete,
      });
      await refreshWorkspace();
      showToast(`Started: ${label}`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Operation failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;
    setConfigs((prev) => {
      const next = { ...prev };
      for (const f of files) {
        if (f.category === preset.category || f.detectedFormat === preset.inputFormat) {
          next[f.id] = {
            outputFormat: preset.outputFormat,
            operation: preset.operation,
            options: { ...preset.options },
            showSettings: true,
          };
        }
      }
      return next;
    });
    showToast(`Applied preset "${preset.name}" to matching files.`, 'success');
  };

  const handleSavePreset = async (file: UploadedFileRecord) => {
    const cfg = configs[file.id];
    if (!cfg || !presetName.trim()) return;
    try {
      await api.createPreset({
        name: presetName.trim(),
        description: `${file.detectedFormat.toUpperCase()} → ${cfg.outputFormat.toUpperCase()} (${cfg.operation})`,
        category: file.category === 'unknown' ? 'data' : file.category,
        inputFormat: file.detectedFormat,
        outputFormat: cfg.outputFormat,
        operation: cfg.operation,
        options: cfg.options,
      });
      setSavingPresetFor(null);
      setPresetName('');
      await refreshWorkspace();
      showToast('Saved custom conversion preset.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save preset.', 'error');
    }
  };

  const handleDownloadAllZip = async () => {
    const ids = completedJobs.slice(0, 25).map((j) => j.outputFileId!).filter(Boolean);
    if (ids.length === 0) return;
    try {
      await api.downloadBatchZip(ids);
      showToast(`Downloaded ${ids.length} files in kestrel-results.zip`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Batch ZIP download failed.', 'error');
    }
  };

  const handleClearStaged = async () => {
    if (files.length === 0) return;
    await Promise.all(files.map((f) => api.deleteFile(f.id).catch(() => {})));
    await refreshWorkspace();
    showToast('Cleared staged files.', 'info');
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E6EB] pb-5 dark:border-[#232836]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#111318] dark:text-[#F3F4F6]">
            {activeToolIntent ? activeToolIntent.name : 'Conversion Workspace'}
          </h1>
          <p className="mt-1 text-sm text-[#5A6270] dark:text-[#9CA3AF]">
            {activeToolIntent
              ? activeToolIntent.description
              : 'Upload files, discover contextual tools automatically, tune settings, and monitor live processing.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs font-medium text-[#374151] hover:border-[#1D4ED8] hover:text-[#1D4ED8] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:border-[#3B82F6]"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Search Tools</span>
            <kbd className="hidden md:inline-block rounded border border-[#E4E6EB] bg-[#FAFAFB] px-1 py-0.5 font-mono text-[10px] text-[#6B7280] dark:border-[#2A3142] dark:bg-[#0B0D11]">
              ⌘K
            </kbd>
          </button>

          <select
            aria-label="Apply saved preset"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) handleApplyPreset(e.target.value);
              e.target.value = '';
            }}
            className="h-9 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs font-medium text-[#111318] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
          >
            <option value="">Apply Preset...</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:bg-[#1B202C]"
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Shortcuts</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#D1D5DB] dark:hover:bg-[#1B202C]"
          >
            {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{theme === 'light' ? 'Dark' : 'Light'}</span>
          </button>

          <label
            htmlFor="workspace-file-upload-input"
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#2563EB] whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            Add Files
          </label>
        </div>
      </div>

      {/* Dedicated Tool Workspace Card (when launched from Mega-Menu / Directory / Search) */}
      {activeToolIntent && (
        <div className="mt-5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/70 p-4 dark:border-[#1E3A8A] dark:bg-[#172554]/30">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#BFDBFE] bg-white dark:border-[#1E3A8A] dark:bg-[#0B0D11]">
                <ToolIcon name={activeToolIntent.icon} category={activeToolIntent.category} className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-display text-sm font-semibold text-[#1E3A8A] dark:text-[#DBEAFE]">
                    {activeToolIntent.name}
                  </span>
                  <span className="font-mono text-[11px] text-[#1D4ED8] dark:text-[#93C5FD]">
                    {CATEGORY_LABELS[activeToolIntent.category].label} · {activeToolIntent.group}
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-xs text-[#1E40AF] dark:text-[#BFDBFE]">
                  Engine: {activeToolIntent.engine} · Accepts{' '}
                  {activeToolIntent.inputFormats.includes('*')
                    ? 'ANY FILE'
                    : activeToolIntent.inputFormats.slice(0, 8).join(', ').toUpperCase()}
                  {activeToolIntent.inputFormats.length > 8 ? ` +${activeToolIntent.inputFormats.length - 8} more` : ''} →{' '}
                  {activeToolIntent.outputFormat === '*'
                    ? 'SAME FORMAT'
                    : activeToolIntent.outputFormat.toUpperCase()}
                </p>
                {activeToolIntent.lossWarning && (
                  <p className="mt-1 text-xs text-[#9A3412] dark:text-[#FDBA74]">{activeToolIntent.lossWarning}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {activeToolIntent.multiFile && matchingIntentFiles.length >= 2 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    handleMultiFileOp(
                      matchingIntentFiles.map((f) => f.id),
                      activeToolIntent.outputFormat,
                      activeToolIntent.operation || 'convert',
                      `${activeToolIntent.name} (${matchingIntentFiles.length} files)`
                    )
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#2563EB]"
                >
                  <Play className="h-3 w-3" />
                  Run {activeToolIntent.name} ({matchingIntentFiles.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => selectToolIntent(null)}
                className="inline-flex h-8 items-center rounded-lg border border-[#BFDBFE] bg-white px-2.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] dark:border-[#1E3A8A] dark:bg-[#0B0D11] dark:text-[#93C5FD]"
              >
                Exit tool mode
              </button>
            </div>
          </div>
          {activeToolIntent.multiFile && matchingIntentFiles.length < 2 && (
            <p className="mt-2.5 border-t border-[#BFDBFE]/70 pt-2 text-xs text-[#1E40AF] dark:border-[#1E3A8A]/70 dark:text-[#BFDBFE]">
              Upload at least 2 compatible files below to run {activeToolIntent.name}.
            </p>
          )}
        </div>
      )}

      {/* Dropzone */}
      <label
        htmlFor="workspace-file-upload-input"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleUploadList(e.dataTransfer.files);
        }}
        className={`mt-6 block cursor-pointer rounded-xl border-2 border-dashed p-6 transition-colors ${
          dragging
            ? 'border-[#1D4ED8] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#172554]/30'
            : 'border-[#D1D5DB] bg-white hover:border-[#1D4ED8]/50 dark:border-[#232836] dark:bg-[#12151C]'
        }`}
      >
        <input
          id="workspace-file-upload-input"
          ref={fileInputRef}
          type="file"
          multiple
          onChange={(e) => {
            handleUploadList(e.target.files);
            e.target.value = '';
          }}
          className="sr-only"
          aria-label="Upload files into workspace"
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] text-[#1D4ED8] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#60A5FA]">
              <Upload className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                {uploading ? 'Scanning magic bytes & uploading...' : 'Drop files anywhere here, click to browse, or paste with Ctrl+V'}
              </p>
              <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                Supports PDF, DOCX, MD, HTML, PNG/JPG/WEBP/AVIF/SVG, XLSX/CSV, PPTX, MP3/WAV/FLAC, MP4/WEBM/GIF, ZIP/TAR, JSON/YAML/XML/SQL, OBJ/STL/PLY
              </p>
            </div>
          </div>
        </div>
      </label>

      {/* Smart Contextual Tool Discovery (auto-surfaces tools for uploaded file types) */}
      {files.length > 0 && contextualGroups.length > 0 && (
        <section
          aria-label="Smart contextual tool discovery"
          className="mt-5 rounded-xl border border-[#E4E6EB] bg-white p-4 dark:border-[#232836] dark:bg-[#12151C]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                Recommended Tools for
              </h2>
              <div className="flex flex-wrap items-center gap-1">
                {stagedFormats.map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => {
                      setDiscoveryFormat(fmt);
                      setDiscoveryOpen(true);
                    }}
                    className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold uppercase transition-colors ${
                      discoveryFormat === fmt
                        ? 'bg-[#1D4ED8] text-white dark:bg-[#2563EB]'
                        : 'border border-[#E4E6EB] bg-[#FAFAFB] text-[#374151] hover:border-[#1D4ED8] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#D1D5DB]'
                    }`}
                  >
                    .{fmt}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDiscoveryOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#5A6270] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:text-white"
            >
              {discoveryOpen ? 'Hide' : 'Show'}
              {discoveryOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {discoveryOpen && (
            <div className="mt-3.5 grid gap-4 border-t border-[#F1F3F5] pt-3.5 sm:grid-cols-2 lg:grid-cols-4 dark:border-[#1B202C]">
              {contextualGroups.slice(0, 4).map((col) => (
                <div key={col.group}>
                  <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-[#8B93A1]">
                    {col.group}
                  </h3>
                  <div className="space-y-0.5">
                    {col.tools.slice(0, 5).map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        title={tool.description}
                        onClick={() => selectToolIntent(tool)}
                        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                          activeToolIntent?.id === tool.id
                            ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8] dark:bg-[#172554]/50 dark:text-[#93C5FD]'
                            : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#1D4ED8] dark:text-[#D1D5DB] dark:hover:bg-[#161B26] dark:hover:text-[#60A5FA]'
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
          )}
        </section>
      )}

      {/* Main Split: Uploaded Files Queue vs Batch Controls & Processing Output */}
      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        {/* Left 7 Columns: Uploaded Files & Per-File Conversion Settings */}
        <div className="space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
              Staged Files ({files.length})
            </h2>

            {files.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {pdfFiles.length >= 2 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleMultiFileOp(pdfFiles.map((f) => f.id), 'pdf', 'merge', `Merge ${pdfFiles.length} PDFs`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Merge {pdfFiles.length} PDFs
                  </button>
                )}
                {imageFiles.length >= 2 && (
                  <>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleMultiFileOp(imageFiles.map((f) => f.id), 'pdf', 'convert', `Combine ${imageFiles.length} Images to PDF`)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
                    >
                      Images → PDF
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleMultiFileOp(imageFiles.map((f) => f.id), 'pptx', 'convert', `Build PPTX from ${imageFiles.length} Images`)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
                    >
                      Images → PPTX
                    </button>
                  </>
                )}
                {files.length >= 2 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleMultiFileOp(files.map((f) => f.id), 'zip', 'archive-create', `Bundle ${files.length} files into ZIP`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Bundle ZIP
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClearStaged}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E4E6EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#5A6270] hover:text-[#B91C1C] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#9CA3AF] dark:hover:text-[#F87171]"
                >
                  Clear All
                </button>
              </div>
            )}
          </div>

          {files.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E4E6EB] bg-white p-8 text-center dark:border-[#232836] dark:bg-[#12151C]">
                <p className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
                  Ready for your files
                </p>
                <p className="mt-1.5 text-sm text-[#5A6270] dark:text-[#9CA3AF]">
                  Drop files above, paste from your clipboard, or pick a quick workflow below. Up to 500 MB per file, no daily limits.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#5A6270] dark:text-[#9CA3AF]">
                    {recentToolIds.length > 0 ? 'Recent & Quick Workflows' : 'Quick Workflows'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => navigate('tools')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                  >
                    All tools <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
                <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                  {quickTools.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => selectToolIntent(tool)}
                      className="group flex flex-col items-start rounded-xl border border-[#E4E6EB] bg-white p-3.5 text-left transition-colors hover:border-[#1D4ED8] dark:border-[#232836] dark:bg-[#12151C] dark:hover:border-[#3B82F6]"
                    >
                      <span className="font-display text-sm font-semibold text-[#111318] group-hover:text-[#1D4ED8] dark:text-[#F3F4F6] dark:group-hover:text-[#60A5FA]">
                        {tool.name}
                      </span>
                      <span className="mt-0.5 font-mono text-[11px] text-[#5A6270] dark:text-[#9CA3AF]">
                        {tool.engine} · Output: {tool.outputFormat === '*' ? 'Same Format' : tool.outputFormat.toUpperCase()}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {files.map((file) => {
                const cfg = configs[file.id] || {
                  outputFormat: file.suggestedOutputs[0] || 'zip',
                  operation: 'convert',
                  options: {},
                  showSettings: false,
                };
                const operations = getOperationsForFormat(file.detectedFormat);
                const outputChoices = getOutputChoicesForFile(file.detectedFormat, cfg.operation, file.suggestedOutputs);
                const optDefs = getOptionsForConfig(file.detectedFormat, cfg.outputFormat, cfg.operation, activeToolIntent);

                return (
                  <div
                    key={file.id}
                    className="rounded-xl border border-[#E4E6EB] bg-white p-4 dark:border-[#232836] dark:bg-[#12151C]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-display text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                          {file.originalName}
                        </h3>
                        <p className="mt-0.5 font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
                          {file.detectedFormat.toUpperCase()} · {formatBytes(file.size)}
                          {file.metadata.width && file.metadata.height ? ` · ${file.metadata.width}×${file.metadata.height}` : ''}
                          {file.metadata.pageCount ? ` · ${file.metadata.pageCount} pages` : ''}
                          {file.metadata.sheetCount ? ` · ${file.metadata.sheetCount} sheets` : ''}
                          {file.metadata.durationSec ? ` · ${file.metadata.durationSec}s` : ''}
                          {file.metadata.entryCount !== undefined ? ` · ${file.metadata.entryCount} entries` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openPreview(file.id)}
                          aria-label={`Preview ${file.originalName}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#5A6270] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C] dark:hover:text-white"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openInEditor(file.id)}
                          aria-label={`Edit ${file.originalName}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#5A6270] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C] dark:hover:text-white"
                        >
                          <FilePenLine className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFile(file.id)}
                          aria-label={`Remove ${file.originalName}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#5A6270] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-[#9CA3AF] dark:hover:bg-[#2A1215] dark:hover:text-[#F87171]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Per-File Operation + Output Format Selector + Actions */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-2.5 border-t border-[#F1F3F5] pt-3.5 dark:border-[#1B202C]">
                      {operations.length > 1 && (
                        <select
                          aria-label={`Operation for ${file.originalName}`}
                          value={cfg.operation}
                          onChange={(e) => {
                            const nextOp = e.target.value;
                            const opMeta = operations.find((o) => o.value === nextOp);
                            const nextChoices = getOutputChoicesForFile(file.detectedFormat, nextOp, file.suggestedOutputs);
                            const resolvedDefaultOut =
                              opMeta?.defaultOut === '*' ? file.detectedFormat : opMeta?.defaultOut;
                            updateConfig(file.id, {
                              operation: nextOp,
                              outputFormat: resolvedDefaultOut || nextChoices[0] || cfg.outputFormat,
                              showSettings: true,
                            });
                          }}
                          className="h-9 rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] px-2.5 text-xs font-medium text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                        >
                          {operations.map((op) => (
                            <option key={op.value} value={op.value}>
                              {op.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">to</span>
                        <select
                          aria-label={`Output format for ${file.originalName}`}
                          value={cfg.outputFormat}
                          onChange={(e) => updateConfig(file.id, { outputFormat: e.target.value })}
                          className="h-9 rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] px-3 font-mono text-xs font-semibold uppercase text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                        >
                          {outputChoices.map((fmt) => (
                            <option key={fmt} value={fmt}>
                              {fmt.toUpperCase()}
                            </option>
                          ))}
                        </select>
                      </div>

                      {optDefs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => updateConfig(file.id, { showSettings: !cfg.showSettings })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E6EB] px-3 text-xs font-medium text-[#374151] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-[#D1D5DB] dark:hover:bg-[#1B202C]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          Settings
                          {cfg.showSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setSavingPresetFor(savingPresetFor === file.id ? null : file.id)}
                        aria-label={`Save preset for ${file.originalName}`}
                        className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E4E6EB] px-2.5 text-xs text-[#5A6270] hover:bg-[#F3F4F6] hover:text-[#111318] dark:border-[#2A3142] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C]"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleConvertSingle(file)}
                        className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#2563EB] whitespace-nowrap"
                      >
                        <Play className="h-3 w-3" />
                        Convert
                      </button>
                    </div>

                    {/* Save Preset Inline Bar */}
                    {savingPresetFor === file.id && (
                      <div className="mt-3 flex items-center gap-2 border-t border-[#F1F3F5] pt-3 dark:border-[#1B202C]">
                        <input
                          type="text"
                          value={presetName}
                          onChange={(e) => setPresetName(e.target.value)}
                          placeholder="Preset name (e.g. Blog WEBP 80%)"
                          className="h-8 flex-1 rounded-md border border-[#E4E6EB] bg-[#FAFAFB] px-2.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                        />
                        <button
                          type="button"
                          onClick={() => handleSavePreset(file)}
                          className="h-8 rounded-md bg-[#111318] px-3 text-xs font-medium text-white dark:bg-[#F3F4F6] dark:text-[#111318]"
                        >
                          Save Preset
                        </button>
                      </div>
                    )}

                    {/* Dynamic Advanced Settings */}
                    {cfg.showSettings && optDefs.length > 0 && (
                      <div className="mt-3.5 grid gap-3 border-t border-[#F1F3F5] pt-3.5 sm:grid-cols-2 dark:border-[#1B202C]">
                        {optDefs.map((opt) => {
                          const currentVal = cfg.options[opt.key] ?? opt.defaultValue;
                          return (
                            <div key={opt.key} className="space-y-1">
                              <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                                {opt.label}
                                {opt.type === 'range' && (
                                  <span className="ml-1.5 font-mono text-[#1D4ED8] tabular-nums dark:text-[#60A5FA]">
                                    {String(currentVal)}
                                  </span>
                                )}
                              </label>
                              {opt.type === 'select' && opt.options && (
                                <select
                                  value={String(currentVal)}
                                  onChange={(e) => updateOption(file.id, opt.key, e.target.value)}
                                  className="h-8 w-full rounded-md border border-[#E4E6EB] bg-[#FAFAFB] px-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                                >
                                  {opt.options.map((o) => (
                                    <option key={o.value} value={o.value}>
                                      {o.label}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {opt.type === 'number' && (
                                <input
                                  type="number"
                                  min={opt.min}
                                  max={opt.max}
                                  value={Number(currentVal)}
                                  placeholder={opt.placeholder}
                                  onChange={(e) => updateOption(file.id, opt.key, Number(e.target.value))}
                                  className="h-8 w-full rounded-md border border-[#E4E6EB] bg-[#FAFAFB] px-2.5 font-mono text-xs tabular-nums text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                                />
                              )}
                              {opt.type === 'text' && (
                                <input
                                  type={opt.key === 'password' ? 'password' : 'text'}
                                  value={String(currentVal)}
                                  placeholder={opt.placeholder}
                                  onChange={(e) => updateOption(file.id, opt.key, e.target.value)}
                                  className="h-8 w-full rounded-md border border-[#E4E6EB] bg-[#FAFAFB] px-2.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
                                />
                              )}
                              {opt.type === 'range' && (
                                <input
                                  type="range"
                                  min={opt.min}
                                  max={opt.max}
                                  step={opt.step || 1}
                                  value={Number(currentVal)}
                                  onChange={(e) => updateOption(file.id, opt.key, Number(e.target.value))}
                                  className="w-full accent-[#1D4ED8]"
                                />
                              )}
                              {opt.type === 'boolean' && (
                                <label className="inline-flex items-center gap-2 text-xs text-[#4B5563] dark:text-[#9CA3AF]">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(currentVal)}
                                    onChange={(e) => updateOption(file.id, opt.key, e.target.checked)}
                                    className="h-4 w-4 rounded border-[#D1D5DB] accent-[#1D4ED8]"
                                  />
                                  Enabled
                                </label>
                              )}
                              {opt.description && (
                                <p className="text-[11px] text-[#5A6270] dark:text-[#8B93A1]">{opt.description}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Batch Execution & Rename Footer Bar */}
              <div className="rounded-xl border border-[#E4E6EB] bg-[#FAFAFB] p-4 dark:border-[#232836] dark:bg-[#0E1117]">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="batch-rename" className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                      Batch Rename Pattern (optional)
                    </label>
                    <input
                      id="batch-rename"
                      type="text"
                      value={renamePattern}
                      onChange={(e) => setRenamePattern(e.target.value)}
                      placeholder="{name}_{index}"
                      className="mt-1 h-9 w-full rounded-lg border border-[#E4E6EB] bg-white px-3 font-mono text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#12151C] dark:text-[#F3F4F6]"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-[#374151] dark:text-[#D1D5DB]">
                      <input
                        type="checkbox"
                        checked={autoDelete}
                        onChange={(e) => setAutoDelete(e.target.checked)}
                        className="h-4 w-4 rounded accent-[#1D4ED8]"
                      />
                      Auto-delete converted files immediately after download
                    </label>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E6EB] pt-3.5 dark:border-[#232836]">
                  <span className="font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
                    {files.length} file{files.length > 1 ? 's' : ''} staged · Total{' '}
                    {formatBytes(files.reduce((sum, f) => sum + f.size, 0))}
                  </span>
                  <button
                    type="button"
                    disabled={submitting || files.length === 0}
                    onClick={handleConvertAll}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#2563EB] whitespace-nowrap"
                  >
                    <Play className="h-4 w-4" />
                    Convert All ({files.length})
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right 5 Columns: Real-Time Processing Queue & Results */}
        <div className="space-y-4 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
              Processing Queue & Results
            </h2>
            {completedJobs.length >= 2 && (
              <button
                type="button"
                onClick={handleDownloadAllZip}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6] whitespace-nowrap"
              >
                <FolderArchive className="h-3.5 w-3.5" />
                Download All (ZIP)
              </button>
            )}
          </div>

          {recentJobs.length === 0 ? (
            <div className="rounded-xl border border-[#E4E6EB] bg-white p-8 text-center dark:border-[#232836] dark:bg-[#12151C]">
              <p className="text-sm font-medium text-[#111318] dark:text-[#F3F4F6]">
                Queue is idle
              </p>
              <p className="mt-1 text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                Live progress, compression metrics, previews, and downloads appear here as jobs execute.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {recentJobs.map((job) => {
                const isRunning = job.status === 'queued' || job.status === 'processing';
                return (
                  <div
                    key={job.id}
                    className="rounded-xl border border-[#E4E6EB] bg-white p-4 dark:border-[#232836] dark:bg-[#12151C]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                          {job.outputFileName || job.inputFileNames[0]}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
                          {job.inputFormat.toUpperCase()} → {job.outputFormat.toUpperCase()} · {job.engine}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold capitalize whitespace-nowrap ${
                          job.status === 'completed'
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : job.status === 'failed'
                              ? 'text-[#B91C1C] dark:text-[#F87171]'
                              : job.status === 'cancelled'
                                ? 'text-[#5A6270] dark:text-[#9CA3AF]'
                                : 'text-[#1D4ED8] dark:text-[#60A5FA]'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>

                    {/* Progress bar when active */}
                    {isRunning && (
                      <div className="mt-3">
                        <div className="flex justify-between text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                          <span>{job.stage}</span>
                          <span className="font-mono tabular-nums">{job.progress}%</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E6EB] dark:bg-[#232836]">
                          <div
                            className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#3B82F6]"
                            style={{ width: `${job.progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Before & After Comparison on completion */}
                    {job.status === 'completed' && typeof job.outputSize === 'number' && (
                      <p className="mt-2 font-mono text-xs text-[#4B5563] tabular-nums dark:text-[#9CA3AF]">
                        {formatBytes(job.inputSize)} → {formatBytes(job.outputSize)}
                        {job.compressionRatio && job.compressionRatio > 0 ? (
                          <span className="ml-1.5 text-[#15803D] dark:text-[#4ADE80]">
                            (-{job.compressionRatio}%)
                          </span>
                        ) : null}
                        {job.durationMs !== undefined ? ` · ${job.durationMs} ms` : ''}
                      </p>
                    )}

                    {job.warnings.length > 0 && (
                      <p className="mt-2 text-xs text-[#B45309] dark:text-[#FBBF24]">
                        {job.warnings[0]}
                      </p>
                    )}

                    {job.error && (
                      <p className="mt-2 text-xs text-[#B91C1C] dark:text-[#F87171]">
                        {job.error}
                      </p>
                    )}

                    {/* Action buttons */}
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#F1F3F5] pt-3 dark:border-[#1B202C]">
                      {isRunning && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.cancelJob(job.id);
                            await refreshWorkspace();
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E4E6EB] px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] dark:border-[#2A3142] dark:text-[#F87171]"
                        >
                          <X className="h-3.5 w-3.5" /> Cancel
                        </button>
                      )}

                      {(job.status === 'failed' || job.status === 'cancelled') && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.retryJob(job.id);
                            await refreshWorkspace();
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E4E6EB] px-2.5 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-[#F3F4F6]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Retry
                        </button>
                      )}

                      {job.status === 'completed' && job.outputFileId && (
                        <>
                          <button
                            type="button"
                            onClick={() => openPreview(job.outputFileId!, job)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E4E6EB] px-2.5 py-1.5 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-[#F3F4F6] dark:hover:bg-[#1B202C]"
                          >
                            <Eye className="h-3.5 w-3.5" /> Preview
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.downloadFile(job.outputFileId!, job.outputFileName || 'output');
                                await refreshWorkspace();
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
                              }
                            }}
                            className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] dark:bg-[#2563EB]"
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
