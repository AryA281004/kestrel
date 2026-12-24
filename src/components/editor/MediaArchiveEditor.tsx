import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  FileArchive,
  FolderOpen,
  Play,
  Scissors,
  Upload,
} from 'lucide-react';
import { formatBytes } from '../../../shared/catalog.ts';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import { api, type PreviewResponse } from '../../api/client.ts';
import { useAppStore } from '../../store/useAppStore.tsx';
import {
  clampTrimWindow,
  formatSecondsClock,
  type EditorFamilyId,
} from '../../utils/quickEditorUtils.ts';

interface MediaArchiveEditorProps {
  family: Extract<EditorFamilyId, 'audio' | 'video' | 'archive' | 'other'>;
  activeFile: UploadedFileRecord | null;
  onUploadFile: () => void;
  onFileCreatedOrUpdated: (fileId: string) => void;
}

export function MediaArchiveEditor({
  family,
  activeFile,
  onUploadFile,
  onFileCreatedOrUpdated,
}: MediaArchiveEditorProps) {
  const { files, refreshWorkspace, openPreview, showToast } = useAppStore();

  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [processing, setProcessing] = useState(false);

  // Audio / Video trim & FX state
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [audioOp, setAudioOp] = useState<'convert' | 'compress' | 'fade' | 'volume' | 'speed' | 'remove-silence' | 'reduce-noise'>('convert');
  const [audioTarget, setAudioTarget] = useState('mp3');
  const [audioVolumeDb, setAudioVolumeDb] = useState(3);
  const [audioSpeed, setAudioSpeed] = useState(1.0);
  const [fadeInSec, setFadeInSec] = useState(1.5);
  const [fadeOutSec, setFadeOutSec] = useState(1.5);

  const [videoOp, setVideoOp] = useState<'convert' | 'compress' | 'mute' | 'extract-audio' | 'thumbnail' | 'rotate' | 'speed'>('convert');
  const [videoTarget, setVideoTarget] = useState('mp4');
  const [videoRes, setVideoRes] = useState('original');
  const [videoAngle, setVideoAngle] = useState('90');
  const [videoSpeed, setVideoSpeed] = useState(1.5);
  const [thumbTs, setThumbTs] = useState(1);

  // Archive builder / inspector state
  const [entryFilter, setEntryFilter] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<'zip' | 'tar' | 'gz' | 'json'>('zip');
  const [bundleFileIds, setBundleFileIds] = useState<string[]>([]);
  const [bundleFormat, setBundleFormat] = useState<'zip' | 'tar' | 'gz'>('zip');

  // Other (3D / EPUB / PPTX) export
  const [otherTarget, setOtherTarget] = useState('stl');

  useEffect(() => {
    if (!activeFile) {
      setPreview(null);
      setDurationSec(0);
      setTrimStart(0);
      setTrimEnd(0);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const prev = await api.getPreview(activeFile.id);
        if (cancelled) return;
        setPreview(prev);
        if (family === 'other') {
          const fmt = activeFile.detectedFormat.toLowerCase();
          if (fmt === 'obj') setOtherTarget('stl');
          else if (fmt === 'stl') setOtherTarget('obj');
          else if (fmt === 'ply') setOtherTarget('obj');
          else if (fmt === 'epub') setOtherTarget('pdf');
          else if (fmt === 'pptx') setOtherTarget('pdf');
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFile, family]);

  const pollJobUntilDone = async (jobId: string) => {
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 450));
      const { jobs } = await api.getHistory();
      const job = jobs.find((j) => j.id === jobId);
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        return job;
      }
    }
    return null;
  };

  const handleRunAudioVideo = async () => {
    if (!activeFile) return;
    setProcessing(true);
    try {
      const clamped = durationSec > 0 ? clampTrimWindow(trimStart, trimEnd || durationSec, durationSec) : null;
      const isTrimmed =
        clamped && (clamped.startSec > 0.05 || clamped.endSec < Math.max(0, durationSec - 0.05));

      const options: Record<string, string | number | boolean | undefined> = {};
      if (isTrimmed && clamped) {
        options.trimStart = clamped.startSec;
        options.trimDuration = clamped.durationSec;
      }

      let outFmt = audioTarget;
      let op: string = audioOp;

      if (family === 'audio') {
        if (audioOp === 'volume') options.volumeDb = audioVolumeDb;
        if (audioOp === 'speed') options.speed = audioSpeed;
        if (audioOp === 'fade') {
          options.fadeInSec = fadeInSec;
          options.fadeOutSec = fadeOutSec;
        }
      } else {
        op = videoOp;
        outFmt = videoOp === 'extract-audio' ? 'mp3' : videoOp === 'thumbnail' ? 'png' : videoTarget;
        if (videoOp === 'rotate') options.angle = videoAngle;
        if (videoOp === 'speed') options.speed = videoSpeed;
        if (videoOp === 'thumbnail') options.timestamp = thumbTs;
        if (videoRes !== 'original') options.resolution = videoRes;
      }

      const { job } = await api.createConversion({
        inputFileIds: [activeFile.id],
        outputFormat: outFmt,
        operation: op,
        options,
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Created ${done.outputFileName}.`, 'success');
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Processing failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to process media.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleRepackageArchive = async () => {
    if (!activeFile) return;
    setProcessing(true);
    try {
      const { job } = await api.createConversion({
        inputFileIds: [activeFile.id],
        outputFormat: archiveTarget,
        operation: 'convert',
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Created ${done.outputFileName}.`, 'success');
        onFileCreatedOrUpdated(done.outputFileId);
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Archive operation failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Archive operation failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleBuildNewArchive = async () => {
    if (bundleFileIds.length === 0) {
      showToast('Select at least one workspace file to package.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const { job } = await api.createConversion({
        inputFileIds: bundleFileIds,
        outputFormat: bundleFormat,
        operation: 'archive-create',
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Packaged ${done.outputFileName}.`, 'success');
        onFileCreatedOrUpdated(done.outputFileId);
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Archive creation failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Archive creation failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleConvertOther = async () => {
    if (!activeFile) return;
    setProcessing(true);
    try {
      const { job } = await api.createConversion({
        inputFileIds: [activeFile.id],
        outputFormat: otherTarget,
        operation: 'convert',
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Exported ${done.outputFileName}.`, 'success');
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Conversion failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Conversion failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const filteredEntries = useMemo(() => {
    if (!preview?.entries) return [];
    const q = entryFilter.trim().toLowerCase();
    if (!q) return preview.entries;
    return preview.entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [preview?.entries, entryFilter]);

  // ARCHIVE VIEW (supports both inspecting existing archives AND creating a fresh ZIP/TAR)
  if (family === 'archive') {
    const hasArchiveFile = activeFile && activeFile.category === 'archive';
    return (
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          {hasArchiveFile ? (
            <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1E293B] dark:bg-[#111622]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Archive Contents — {activeFile.originalName}
                  </h2>
                  <p className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    {preview?.entries?.length ?? 0} entries · {formatBytes(activeFile.size)}
                  </p>
                </div>
                <input
                  type="search"
                  value={entryFilter}
                  onChange={(e) => setEntryFilter(e.target.value)}
                  placeholder="Filter entries..."
                  aria-label="Filter archive entries"
                  className="h-9 w-56 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                />
              </div>

              <div className="max-h-[52vh] overflow-auto rounded-lg border border-[#E2E8F0] dark:border-[#1E293B]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-semibold text-[#475569] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#94A3B8]">
                      <th className="px-3.5 py-2.5">Path</th>
                      <th className="px-3.5 py-2.5 text-right">Uncompressed</th>
                      <th className="px-3.5 py-2.5 text-right">Compressed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntries.map((entry, idx) => (
                      <tr
                        key={`${entry.name}-${idx}`}
                        className="border-b border-[#F1F5F9] dark:border-[#1E293B]"
                      >
                        <td className="px-3.5 py-2 font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                          {entry.isDirectory ? `📁 ${entry.name}` : entry.name}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono tabular-nums text-[#64748B]">
                          {entry.isDirectory ? '—' : formatBytes(entry.uncompressedSize)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono tabular-nums text-[#64748B]">
                          {entry.isDirectory ? '—' : formatBytes(entry.compressedSize)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1E293B] dark:bg-[#111622]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    Create a New Archive Bundle
                  </h2>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Select uploaded files below to bundle into ZIP, TAR, or TAR.GZ, or open an existing archive to inspect it.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onUploadFile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#334155] hover:border-[#4338CA] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
                >
                  <Upload className="h-3.5 w-3.5" /> Add / Open Files
                </button>
              </div>

              {files.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD5E1] p-8 text-center dark:border-[#334155]">
                  <FolderOpen className="mx-auto h-7 w-7 text-[#94A3B8]" />
                  <p className="mt-2 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    No workspace files staged yet
                  </p>
                  <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Upload files from your computer to pack into a ZIP/TAR archive or upload an archive to inspect its entries.
                  </p>
                </div>
              ) : (
                <div className="max-h-[46vh] space-y-2 overflow-y-auto">
                  {files.map((f) => {
                    const checked = bundleFileIds.includes(f.id);
                    return (
                      <label
                        key={f.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E2E8F0] px-3 py-2.5 hover:border-[#4338CA] dark:border-[#1E293B]"
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setBundleFileIds((prev) =>
                                e.target.checked ? [...prev, f.id] : prev.filter((id) => id !== f.id)
                              );
                            }}
                            className="h-4 w-4 accent-[#3730A3]"
                          />
                          <span className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {f.originalName}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] uppercase text-[#64748B] tabular-nums">
                          {f.detectedFormat} · {formatBytes(f.size)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-4 dark:border-[#1E293B] dark:bg-[#111622]">
          {hasArchiveFile ? (
            <>
              <h3 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Repackage or Export Manifest
              </h3>
              <select
                aria-label="Archive conversion format"
                value={archiveTarget}
                onChange={(e) => setArchiveTarget(e.target.value as typeof archiveTarget)}
                className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                <option value="zip">ZIP</option>
                <option value="tar">TAR</option>
                <option value="gz">TAR.GZ</option>
                <option value="json">JSON Entry Manifest</option>
              </select>
              <button
                type="button"
                disabled={processing}
                onClick={() => void handleRepackageArchive()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5]"
              >
                <FileArchive className="h-4 w-4" />
                <span>{processing ? 'Processing...' : `Export ${archiveTarget.toUpperCase()}`}</span>
              </button>
            </>
          ) : (
            <>
              <h3 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Build Archive ({bundleFileIds.length} selected)
              </h3>
              <select
                aria-label="New archive format"
                value={bundleFormat}
                onChange={(e) => setBundleFormat(e.target.value as typeof bundleFormat)}
                className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                <option value="zip">ZIP Archive</option>
                <option value="tar">POSIX TAR</option>
                <option value="gz">TAR.GZ Compressed</option>
              </select>
              <button
                type="button"
                disabled={processing || bundleFileIds.length === 0}
                onClick={() => void handleBuildNewArchive()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5]"
              >
                <Archive className="h-4 w-4" />
                <span>{processing ? 'Packaging...' : `Create .${bundleFormat.toUpperCase()}`}</span>
              </button>
            </>
          )}
        </aside>
      </div>
    );
  }

  // Empty upload state for Audio, Video, or Other (3D / EPUB / PPTX)
  if (
    !activeFile ||
    (family === 'audio' && activeFile.category !== 'audio') ||
    (family === 'video' && activeFile.category !== 'video')
  ) {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center dark:border-[#1E293B] dark:bg-[#111622]">
        <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Upload a {family === 'audio' ? 'Audio' : family === 'video' ? 'Video' : '3D, EPUB, or PPTX'} file to edit
        </h2>
        <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#64748B] dark:text-[#94A3B8]">
          {family === 'audio'
            ? 'Play audio natively, set visual trim start & end timestamps, apply fades or volume normalization, and convert with FFmpeg.'
            : family === 'video'
            ? 'Scrub video frames in your browser, trim clips visually, capture PNG thumbnails, mute tracks, or convert to MP4/WEBM/GIF.'
            : 'Inspect mesh source geometry or document metadata and convert directly between supported formats.'}
        </p>
        <button
          type="button"
          onClick={onUploadFile}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5]"
        >
          <Upload className="h-4 w-4" />
          <span>Select File</span>
        </button>
      </div>
    );
  }

  // 3D / EPUB / PPTX universal inspector & converter
  if (family === 'other') {
    const fmt = activeFile.detectedFormat.toLowerCase();
    const outOptions =
      fmt === 'obj' || fmt === 'stl' || fmt === 'ply'
        ? ['obj', 'stl', 'ply', 'json'].filter((x) => x !== fmt)
        : fmt === 'epub'
        ? ['pdf', 'txt', 'html', 'md']
        : ['pdf', 'png', 'jpg', 'odp'];

    return (
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-8 dark:border-[#1E293B] dark:bg-[#111622]">
          <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-3 dark:border-[#1E293B]">
            <div>
              <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {activeFile.originalName}
              </h2>
              <p className="font-mono text-xs text-[#64748B] tabular-nums">
                {activeFile.detectedFormat.toUpperCase()} · {formatBytes(activeFile.size)}
              </p>
            </div>
            <button
              type="button"
              onClick={onUploadFile}
              className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium dark:border-[#1E293B]"
            >
              Open Another
            </button>
          </div>
          {preview?.content ? (
            <pre className="max-h-[54vh] overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-mono text-xs text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]">
              {preview.content}
            </pre>
          ) : (
            <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-xs text-[#64748B] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#94A3B8]">
              Binary {activeFile.detectedFormat.toUpperCase()} container verified and ready for conversion on the right.
            </div>
          )}
        </div>

        <aside className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-4 dark:border-[#1E293B] dark:bg-[#111622]">
          <h3 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Convert {activeFile.detectedFormat.toUpperCase()}
          </h3>
          <select
            aria-label="Target format"
            value={outOptions.includes(otherTarget) ? otherTarget : outOptions[0]}
            onChange={(e) => setOtherTarget(e.target.value)}
            className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
          >
            {outOptions.map((o) => (
              <option key={o} value={o}>
                {o.toUpperCase()}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={processing}
            onClick={() => void handleConvertOther()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5]"
          >
            <Download className="h-4 w-4" />
            <span>{processing ? 'Converting...' : 'Convert File'}</span>
          </button>
        </aside>
      </div>
    );
  }

  // AUDIO & VIDEO VISUAL TRIMMER & EDITOR
  const rawUrl = `/api/files/${encodeURIComponent(activeFile.id)}/preview?mode=raw`;
  const effectiveWindow =
    durationSec > 0 ? clampTrimWindow(trimStart, trimEnd || durationSec, durationSec) : null;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-8">
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 dark:border-[#1E293B] dark:bg-[#111622]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {activeFile.originalName}
              </h2>
              <p className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                {activeFile.detectedFormat.toUpperCase()} · {formatBytes(activeFile.size)}
                {durationSec > 0 ? ` · Duration ${formatSecondsClock(durationSec)}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={onUploadFile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium cursor-pointer dark:border-[#1E293B]"
            >
              <Upload className="h-3.5 w-3.5" /> Open Another
            </button>
          </div>

          {family === 'video' ? (
            <video
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={rawUrl}
              controls
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) {
                  setDurationSec(d);
                  setTrimStart(0);
                  setTrimEnd(Number(d.toFixed(2)));
                }
              }}
              className="max-h-[48vh] w-full rounded-xl bg-black"
            />
          ) : (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 dark:border-[#1E293B] dark:bg-[#0D111A]">
              <audio
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={rawUrl}
                controls
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDurationSec(d);
                    setTrimStart(0);
                    setTrimEnd(Number(d.toFixed(2)));
                  }
                }}
                className="w-full"
              />
            </div>
          )}

          {/* Visual Start / End Range Trimmer */}
          {durationSec > 0 && effectiveWindow && (
            <div className="mt-5 space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 dark:border-[#1E293B] dark:bg-[#0D111A]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <Scissors className="h-3.5 w-3.5 text-[#4338CA]" />
                  Trim Range
                </span>
                <span className="font-mono text-xs text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                  {formatSecondsClock(effectiveWindow.startSec)} → {formatSecondsClock(effectiveWindow.endSec)} (
                  {effectiveWindow.durationSec}s)
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between text-xs text-[#64748B]">
                    <span>Start ({formatSecondsClock(effectiveWindow.startSec)})</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (mediaRef.current) {
                          const t = mediaRef.current.currentTime;
                          setTrimStart(Math.min(t, effectiveWindow.endSec - 0.1));
                        }
                      }}
                      className="font-semibold text-[#3730A3] hover:underline cursor-pointer dark:text-[#A5B4FC]"
                    >
                      Use Playhead
                    </button>
                  </div>
                  <input
                    type="range"
                    aria-label="Trim start time"
                    min={0}
                    max={Math.max(0.2, durationSec - 0.1)}
                    step={0.1}
                    value={effectiveWindow.startSec}
                    onChange={(e) => setTrimStart(Number(e.target.value))}
                    className="mt-1 w-full accent-[#3730A3]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-[#64748B]">
                    <span>End ({formatSecondsClock(effectiveWindow.endSec)})</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (mediaRef.current) {
                          const t = mediaRef.current.currentTime;
                          setTrimEnd(Math.max(t, effectiveWindow.startSec + 0.1));
                        }
                      }}
                      className="font-semibold text-[#3730A3] hover:underline cursor-pointer dark:text-[#A5B4FC]"
                    >
                      Use Playhead
                    </button>
                  </div>
                  <input
                    type="range"
                    aria-label="Trim end time"
                    min={Math.min(durationSec, effectiveWindow.startSec + 0.1)}
                    max={durationSec}
                    step={0.1}
                    value={effectiveWindow.endSec}
                    onChange={(e) => setTrimEnd(Number(e.target.value))}
                    className="mt-1 w-full accent-[#3730A3]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: FFmpeg Processing Options */}
      <aside className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-4 dark:border-[#1E293B] dark:bg-[#111622]">
        <h3 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          {family === 'audio' ? 'Audio Export & Effects' : 'Video Export & Effects'}
        </h3>

        {family === 'audio' ? (
          <>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">Operation</label>
              <select
                aria-label="Audio operation"
                value={audioOp}
                onChange={(e) => setAudioOp(e.target.value as typeof audioOp)}
                className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                <option value="convert">Convert / Trim Track</option>
                <option value="compress">Compress Audio</option>
                <option value="volume">Adjust Gain (dB)</option>
                <option value="fade">Fade In &amp; Fade Out</option>
                <option value="speed">Change Playback Speed</option>
                <option value="remove-silence">Remove Silence</option>
                <option value="reduce-noise">Reduce Background Noise</option>
              </select>
            </div>

            {audioOp === 'volume' && (
              <div>
                <div className="flex justify-between text-xs">
                  <span>Gain</span>
                  <span className="font-mono">{audioVolumeDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-20}
                  max={20}
                  value={audioVolumeDb}
                  onChange={(e) => setAudioVolumeDb(Number(e.target.value))}
                  className="w-full accent-[#3730A3]"
                />
              </div>
            )}

            {audioOp === 'speed' && (
              <div>
                <div className="flex justify-between text-xs">
                  <span>Speed</span>
                  <span className="font-mono">{audioSpeed}×</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.1}
                  value={audioSpeed}
                  onChange={(e) => setAudioSpeed(Number(e.target.value))}
                  className="w-full accent-[#3730A3]"
                />
              </div>
            )}

            {audioOp === 'fade' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-[#64748B]">Fade In (s)</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={fadeInSec}
                    onChange={(e) => setFadeInSec(Number(e.target.value))}
                    className="mt-1 h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#64748B]">Fade Out (s)</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={0.5}
                    value={fadeOutSec}
                    onChange={(e) => setFadeOutSec(Number(e.target.value))}
                    className="mt-1 h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">Output Format</label>
              <select
                value={audioTarget}
                onChange={(e) => setAudioTarget(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                {['mp3', 'wav', 'flac', 'aac', 'ogg', 'opus', 'm4a'].map((f) => (
                  <option key={f} value={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">Operation</label>
              <select
                aria-label="Video operation"
                value={videoOp}
                onChange={(e) => setVideoOp(e.target.value as typeof videoOp)}
                className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                <option value="convert">Convert / Trim Clip</option>
                <option value="compress">Compress Video</option>
                <option value="mute">Mute Audio Track</option>
                <option value="extract-audio">Extract Audio (MP3)</option>
                <option value="thumbnail">Capture Frame (PNG)</option>
                <option value="rotate">Rotate Video</option>
                <option value="speed">Change Playback Speed</option>
              </select>
            </div>

            {videoOp === 'rotate' && (
              <select
                value={videoAngle}
                onChange={(e) => setVideoAngle(e.target.value)}
                className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                <option value="90">90° Clockwise</option>
                <option value="180">180°</option>
                <option value="270">270° Clockwise</option>
              </select>
            )}

            {videoOp === 'speed' && (
              <div>
                <div className="flex justify-between text-xs">
                  <span>Speed</span>
                  <span className="font-mono">{videoSpeed}×</span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.1}
                  value={videoSpeed}
                  onChange={(e) => setVideoSpeed(Number(e.target.value))}
                  className="w-full accent-[#3730A3]"
                />
              </div>
            )}

            {videoOp === 'thumbnail' && (
              <div>
                <label className="block text-xs text-[#64748B]">Capture Timestamp (sec)</label>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={thumbTs}
                  onChange={(e) => setThumbTs(Number(e.target.value))}
                  className="mt-1 h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                />
              </div>
            )}

            {!['extract-audio', 'thumbnail'].includes(videoOp) && (
              <>
                <div>
                  <label className="block text-xs text-[#64748B]">Resolution</label>
                  <select
                    value={videoRes}
                    onChange={(e) => setVideoRes(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                  >
                    <option value="original">Original Resolution</option>
                    <option value="1080p">1080p</option>
                    <option value="720p">720p</option>
                    <option value="480p">480p</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">Output Format</label>
                  <select
                    value={videoTarget}
                    onChange={(e) => setVideoTarget(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
                  >
                    {['mp4', 'webm', 'mov', 'mkv', 'gif'].map((f) => (
                      <option key={f} value={f}>
                        {f.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </>
        )}

        <button
          type="button"
          disabled={processing}
          onClick={() => void handleRunAudioVideo()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5]"
        >
          <Play className="h-4 w-4" />
          <span>{processing ? 'Processing...' : 'Render & Export'}</span>
        </button>
      </aside>
    </div>
  );
}
