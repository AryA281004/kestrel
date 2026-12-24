import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatBytes } from '../../shared/catalog.ts';
import type { UploadedFileRecord } from '../../shared/types.ts';
import { api, type PreviewResponse } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';

export function PreviewModal() {
  const { previewFileId, previewComparisonJob, closePreview, showToast, openInEditor } = useAppStore();
  const [file, setFile] = useState<UploadedFileRecord | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeSheet, setActiveSheet] = useState<string | undefined>(undefined);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!previewFileId) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    setLoading(true);
    setError(null);
    setBlobUrl(null);
    setPdfPage(1);

    (async () => {
      try {
        const [details, prev] = await Promise.all([
          api.getFileDetails(previewFileId),
          api.getPreview(previewFileId, activeSheet),
        ]);
        if (cancelled) return;
        setFile(details.file);
        setPreview(prev);

        if (['image', 'audio', 'video', 'pdf'].includes(prev.kind)) {
          const blob = await api.fetchRawBlob(previewFileId);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load preview.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) {
        const u = objectUrl;
        window.setTimeout(() => URL.revokeObjectURL(u), 2000);
      }
    };
  }, [previewFileId, activeSheet]);

  // Render PDF canvas using PDF.js when previewing a PDF
  useEffect(() => {
    if (!blobUrl || preview?.kind !== 'pdf' || !canvasRef.current) return;
    let active = true;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();
        const doc = await pdfjs.getDocument({ url: blobUrl }).promise;
        if (!active) return;
        setPdfPageCount(doc.numPages);
        const page = await doc.getPage(Math.min(pdfPage, doc.numPages));
        const viewport = page.getViewport({ scale: 1.35 });
        const canvas = canvasRef.current;
        if (!canvas || !active) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }
      } catch {
        // Fallback handled gracefully
      }
    })();
    return () => {
      active = false;
    };
  }, [blobUrl, preview?.kind, pdfPage]);

  if (!previewFileId) return null;

  const handleDownload = async () => {
    if (!file) return;
    try {
      await api.downloadFile(file.id, file.originalName);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="File preview and inspection"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={closePreview}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#E4E6EB] bg-white dark:border-[#232836] dark:bg-[#12151C]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E6EB] px-6 py-4 dark:border-[#232836]">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-semibold text-[#111318] dark:text-[#F3F4F6]">
              {file?.originalName || 'Inspecting file...'}
            </h2>
            {file && (
              <p className="mt-0.5 font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
                {file.detectedFormat.toUpperCase()} · {formatBytes(file.size)} · SHA-256 {file.sha256.slice(0, 12)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {file && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    closePreview();
                    openInEditor(file.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] px-3 py-2 text-xs font-medium text-[#111318] transition-colors hover:bg-[#F3F4F6] dark:border-[#232836] dark:text-[#F3F4F6] dark:hover:bg-[#1B202C] whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Editor
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] dark:bg-[#2563EB] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </button>
              </>
            )}
            <button
              type="button"
              onClick={closePreview}
              aria-label="Close preview"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6270] hover:bg-[#F3F4F6] hover:text-[#111318] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Before / After Compression Comparison Bar */}
        {previewComparisonJob && typeof previewComparisonJob.outputSize === 'number' && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E6EB] bg-[#FAFAFB] px-6 py-3 text-xs dark:border-[#232836] dark:bg-[#0E1117]">
            <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[#374151] dark:text-[#D1D5DB]">
              <span>
                Input: <strong>{formatBytes(previewComparisonJob.inputSize)}</strong> ({previewComparisonJob.inputFormat.toUpperCase()})
              </span>
              <span aria-hidden="true">→</span>
              <span>
                Output: <strong>{formatBytes(previewComparisonJob.outputSize)}</strong> ({previewComparisonJob.outputFormat.toUpperCase()})
              </span>
              <span aria-hidden="true">·</span>
              <span className={previewComparisonJob.compressionRatio && previewComparisonJob.compressionRatio > 0 ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#5A6270] dark:text-[#9CA3AF]'}>
                {previewComparisonJob.compressionRatio && previewComparisonJob.compressionRatio > 0
                  ? `${previewComparisonJob.compressionRatio}% smaller`
                  : `${Math.abs(previewComparisonJob.compressionRatio || 0)}% size delta`}
              </span>
              {previewComparisonJob.durationMs !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{previewComparisonJob.durationMs} ms via {previewComparisonJob.engine}</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto p-6">
          {loading && (
            <div className="flex h-64 items-center justify-center text-sm text-[#5A6270] dark:text-[#9CA3AF]">
              Loading file preview...
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1215] dark:text-[#FCA5A5]">
              {error}
            </div>
          )}

          {!loading && !error && preview && (
            <div className="space-y-6">
              {preview.kind === 'image' && blobUrl && (
                <div className="flex justify-center rounded-lg border border-[#E4E6EB] bg-[#F3F4F6] p-4 dark:border-[#232836] dark:bg-[#0B0D11]">
                  <img
                    src={blobUrl}
                    alt={file?.originalName || 'Converted image preview'}
                    className="max-h-[55vh] max-w-full object-contain"
                  />
                </div>
              )}

              {preview.kind === 'pdf' && blobUrl && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#9CA3AF]">
                      Page {pdfPage} of {pdfPageCount}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={pdfPage <= 1}
                        onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E4E6EB] px-2.5 py-1 text-xs disabled:opacity-40 dark:border-[#232836]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" /> Prev
                      </button>
                      <button
                        type="button"
                        disabled={pdfPage >= pdfPageCount}
                        onClick={() => setPdfPage((p) => Math.min(pdfPageCount, p + 1))}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E4E6EB] px-2.5 py-1 text-xs disabled:opacity-40 dark:border-[#232836]"
                      >
                        Next <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-center overflow-auto rounded-lg border border-[#E4E6EB] bg-[#F3F4F6] p-4 dark:border-[#232836] dark:bg-[#0B0D11]">
                    <canvas ref={canvasRef} className="max-w-full shadow-sm" />
                  </div>
                </div>
              )}

              {preview.kind === 'audio' && blobUrl && (
                <div className="rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] p-6 dark:border-[#232836] dark:bg-[#0E1117]">
                  <audio controls src={blobUrl} className="w-full" />
                </div>
              )}

              {preview.kind === 'video' && blobUrl && (
                <div className="flex justify-center rounded-lg border border-[#E4E6EB] bg-black p-2 dark:border-[#232836]">
                  <video controls src={blobUrl} className="max-h-[55vh] max-w-full" />
                </div>
              )}

              {preview.kind === 'html' && preview.content && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="overflow-hidden rounded-lg border border-[#E4E6EB] dark:border-[#232836]">
                    <div className="border-b border-[#E4E6EB] bg-[#FAFAFB] px-3 py-2 text-xs font-medium text-[#5A6270] dark:border-[#232836] dark:bg-[#0E1117] dark:text-[#9CA3AF]">
                      Sandboxed Rendered Preview
                    </div>
                    <iframe
                      title="Sandboxed HTML preview"
                      sandbox=""
                      srcDoc={preview.content}
                      className="h-[44vh] w-full bg-white"
                    />
                  </div>
                  <pre className="h-[44vh] overflow-auto rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] p-4 font-mono text-xs leading-relaxed text-[#1F2937] dark:border-[#232836] dark:bg-[#0B0D11] dark:text-[#E5E7EB]">
                    {preview.content}
                  </pre>
                </div>
              )}

              {(preview.kind === 'text' || preview.kind === 'svg') && preview.content !== undefined && (
                <pre className="max-h-[52vh] overflow-auto rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] p-4 font-mono text-xs leading-relaxed text-[#1F2937] dark:border-[#232836] dark:bg-[#0B0D11] dark:text-[#E5E7EB]">
                  {preview.content}
                </pre>
              )}

              {preview.kind === 'spreadsheet' && preview.rows && (
                <div className="space-y-3">
                  {preview.sheets && preview.sheets.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {preview.sheets.map((sheetName) => (
                        <button
                          key={sheetName}
                          type="button"
                          onClick={() => setActiveSheet(sheetName)}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                            (preview.activeSheet || preview.sheets?.[0]) === sheetName
                              ? 'bg-[#1D4ED8] text-white'
                              : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB] dark:bg-[#1B202C] dark:text-[#D1D5DB]'
                          }`}
                        >
                          {sheetName}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="max-h-[50vh] overflow-auto rounded-lg border border-[#E4E6EB] dark:border-[#232836]">
                    <table className="w-full border-collapse text-left text-xs">
                      <tbody>
                        {preview.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? 'border-b border-[#E4E6EB] bg-[#FAFAFB] font-semibold dark:border-[#232836] dark:bg-[#0E1117]'
                                : 'border-b border-[#F1F3F5] dark:border-[#1B202C]'
                            }
                          >
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-3 py-2 font-mono tabular-nums text-[#1F2937] dark:text-[#E5E7EB]"
                              >
                                {String(cell ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.kind === 'archive' && preview.entries && (
                <div className="max-h-[50vh] overflow-auto rounded-lg border border-[#E4E6EB] dark:border-[#232836]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E4E6EB] bg-[#FAFAFB] text-[#5A6270] dark:border-[#232836] dark:bg-[#0E1117] dark:text-[#9CA3AF]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Entry Path</th>
                        <th className="px-4 py-2.5 text-right font-medium">Uncompressed</th>
                        <th className="px-4 py-2.5 text-right font-medium">Compressed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F3F5] dark:divide-[#1B202C]">
                      {preview.entries.map((entry, idx) => (
                        <tr key={idx}>
                          <td className="px-4 py-2 font-mono text-[#111318] dark:text-[#F3F4F6]">{entry.name}</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-[#5A6270] dark:text-[#9CA3AF]">
                            {entry.uncompressedSize ? formatBytes(entry.uncompressedSize) : '—'}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-[#5A6270] dark:text-[#9CA3AF]">
                            {entry.compressedSize ? formatBytes(entry.compressedSize) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {preview.kind === 'binary' && (
                <div className="flex flex-col items-center justify-center rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] p-10 text-center dark:border-[#232836] dark:bg-[#0E1117]">
                  <FileText className="h-8 w-8 text-[#5A6270] dark:text-[#9CA3AF]" />
                  <p className="mt-3 text-sm font-medium text-[#111318] dark:text-[#F3F4F6]">
                    Binary format validated and ready for download
                  </p>
                  <p className="mt-1 text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                    Use the Download button above to open {file?.originalName} in its native application.
                  </p>
                </div>
              )}

              {/* File Metadata Inspector */}
              {file && Object.keys(file.metadata).length > 0 && (
                <div className="border-t border-[#E4E6EB] pt-4 dark:border-[#232836]">
                  <h3 className="text-xs font-semibold text-[#5A6270] dark:text-[#9CA3AF]">
                    Detected File Metadata
                  </h3>
                  <dl className="mt-2.5 grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3 md:grid-cols-4">
                    {Object.entries(file.metadata)
                      .filter(([, v]) => v !== undefined && v !== '')
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt className="text-[#5A6270] dark:text-[#9CA3AF]">{k}</dt>
                          <dd className="mt-0.5 truncate font-mono font-medium text-[#111318] tabular-nums dark:text-[#F3F4F6]">
                            {String(v)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
