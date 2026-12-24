import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownZA,
  ArrowUpAZ,
  Download,
  Plus,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import { api } from '../../api/client.ts';
import { useAppStore } from '../../store/useAppStore.tsx';
import {
  addSpreadsheetColumn,
  addSpreadsheetRow,
  createBlankSpreadsheetRows,
  deduplicateSpreadsheetRows,
  deleteSpreadsheetColumn,
  deleteSpreadsheetRow,
  normalizeGridWidth,
  serializeRowsToCsv,
  sortSpreadsheetRows,
} from '../../utils/quickEditorUtils.ts';

interface SheetModel {
  name: string;
  rows: string[][];
}

interface SpreadsheetGridEditorProps {
  activeFile: UploadedFileRecord | null;
  onUploadFile: () => void;
  onFileSaved: (fileId: string) => void;
}

export function SpreadsheetGridEditor({
  activeFile,
  onUploadFile,
  onFileSaved,
}: SpreadsheetGridEditorProps) {
  const { refreshWorkspace, openPreview, showToast } = useAppStore();

  const [workbookName, setWorkbookName] = useState('workbook');
  const [sheets, setSheets] = useState<SheetModel[]>([
    { name: 'Sheet1', rows: createBlankSpreadsheetRows(4, 6) },
  ]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [undoStack, setUndoStack] = useState<SheetModel[][]>([]);
  const [filterQuery, setFilterQuery] = useState('');
  const [sortCol, setSortCol] = useState(0);
  const [exportFmt, setExportFmt] = useState('xlsx');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const cellUndoCapturedRef = useRef(false);

  // Load real workbook from uploaded file when present
  useEffect(() => {
    if (!activeFile || activeFile.category !== 'spreadsheet') {
      setWorkbookName('workbook');
      setSheets([{ name: 'Sheet1', rows: createBlankSpreadsheetRows(4, 6) }]);
      setActiveSheetIdx(0);
      setUndoStack([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const blob = await api.fetchRawBlob(activeFile.id);
        const fmt = activeFile.detectedFormat.toLowerCase();
        let wb: XLSX.WorkBook;
        if (fmt === 'csv' || fmt === 'tsv') {
          const text = await blob.text();
          wb = XLSX.read(text, { type: 'string', FS: fmt === 'tsv' ? '\t' : ',' });
        } else {
          const buf = await blob.arrayBuffer();
          wb = XLSX.read(buf, { type: 'array' });
        }
        if (cancelled) return;
        const parsedSheets: SheetModel[] = wb.SheetNames.map((name) => {
          const aoa = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' });
          const clean = normalizeGridWidth(
            aoa.length > 0 ? aoa.map((r) => r.map((c) => String(c ?? ''))) : createBlankSpreadsheetRows(4, 4)
          );
          return { name, rows: clean };
        });
        setWorkbookName(activeFile.originalName.replace(/\.[^.]+$/, '') || 'workbook');
        setSheets(parsedSheets.length > 0 ? parsedSheets : [{ name: 'Sheet1', rows: createBlankSpreadsheetRows(4, 6) }]);
        setActiveSheetIdx(0);
        setUndoStack([]);
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : 'Unable to parse spreadsheet.', 'error');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFile, showToast]);

  const currentSheet = sheets[activeSheetIdx] || sheets[0];
  const headerRow = currentSheet.rows[0] || ['Column 1'];

  const updateCurrentSheetRows = (updater: (rows: string[][]) => string[][], recordUndo = true) => {
    setSheets((prev) => {
      if (recordUndo) {
        setUndoStack((u) => [...u.slice(-19), prev.map((s) => ({ ...s, rows: s.rows.map((r) => [...r]) }))]);
      }
      return prev.map((s, idx) => (idx === activeSheetIdx ? { ...s, rows: updater(s.rows) } : s));
    });
  };

  const handleCellFocus = () => {
    cellUndoCapturedRef.current = false;
  };

  const handleCellChange = (rowIdx: number, colIdx: number, value: string) => {
    setSheets((prev) => {
      if (!cellUndoCapturedRef.current) {
        cellUndoCapturedRef.current = true;
        setUndoStack((u) => [...u.slice(-19), prev.map((s) => ({ ...s, rows: s.rows.map((r) => [...r]) }))]);
      }
      return prev.map((s, idx) => {
        if (idx !== activeSheetIdx) return s;
        const nextRows = s.rows.map((r, rI) =>
          rI === rowIdx ? r.map((c, cI) => (cI === colIdx ? value : c)) : r
        );
        return { ...s, rows: nextRows };
      });
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setSheets(prev);
  };

  const handleAddSheet = () => {
    const nextNum = sheets.length + 1;
    setSheets((prev) => [...prev, { name: `Sheet${nextNum}`, rows: createBlankSpreadsheetRows(4, 5) }]);
    setActiveSheetIdx(sheets.length);
  };

  const handleDedupe = () => {
    const res = deduplicateSpreadsheetRows(currentSheet.rows);
    if (res.removed === 0) {
      showToast('No duplicate rows found in this sheet.', 'info');
      return;
    }
    updateCurrentSheetRows(() => res.rows);
    showToast(`Removed ${res.removed} duplicate row${res.removed === 1 ? '' : 's'}.`, 'success');
  };

  const visibleRowIndices = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return currentSheet.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row, idx }) => idx === 0 || !q || row.some((c) => c.toLowerCase().includes(q)))
      .map((x) => x.idx);
  }, [currentSheet.rows, filterQuery]);

  const pollJobUntilDone = async (jobId: string) => {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const { jobs } = await api.getHistory();
      const job = jobs.find((j) => j.id === jobId);
      if (job && (job.status === 'completed' || job.status === 'failed')) {
        return job;
      }
    }
    return null;
  };

  const handleExportWorkbook = async () => {
    setSaving(true);
    try {
      const baseName = (workbookName.trim() || 'workbook').replace(/\.[^.]+$/, '');
      if (exportFmt === 'csv' || exportFmt === 'tsv') {
        const delim = exportFmt === 'tsv' ? '\t' : ',';
        const text = serializeRowsToCsv(currentSheet.rows, delim);
        const { file } = await api.createTextFile(`${baseName}.${exportFmt}`, text);
        await refreshWorkspace();
        onFileSaved(file.id);
        showToast(`Saved ${file.originalName}.`, 'success');
        openPreview(file.id);
        return;
      }

      const wb = XLSX.utils.book_new();
      sheets.forEach((s, i) => {
        const ws = XLSX.utils.aoa_to_sheet(s.rows);
        XLSX.utils.book_append_sheet(wb, ws, s.name.trim() || `Sheet${i + 1}`);
      });
      const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
      const xlsxFile = new File([xlsxBytes], `${baseName}.xlsx`, {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const uploadedRes = await api.uploadFiles([xlsxFile]);
      const staged = uploadedRes.files[0];
      if (!staged) throw new Error('Failed to save workbook.');
      await refreshWorkspace();
      onFileSaved(staged.id);

      if (exportFmt === 'xlsx') {
        showToast(`Saved edited workbook (${staged.originalName}).`, 'success');
        openPreview(staged.id);
        return;
      }

      const { job } = await api.createConversion({
        inputFileIds: [staged.id],
        outputFormat: exportFmt,
        operation: 'convert',
        options: { sheetIndex: activeSheetIdx },
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Exported ${done.outputFileName}.`, 'success');
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Export failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to export spreadsheet.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 dark:border-[#1E293B] dark:bg-[#111622]">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Workbook filename"
            value={workbookName}
            onChange={(e) => setWorkbookName(e.target.value)}
            className="h-9 w-44 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs font-semibold text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          />

          <input
            type="search"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter rows..."
            aria-label="Filter spreadsheet rows"
            className="h-9 w-48 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          />

          <button
            type="button"
            onClick={() => updateCurrentSheetRows((r) => addSpreadsheetRow(r))}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Plus className="h-3.5 w-3.5" /> Row
          </button>

          <button
            type="button"
            onClick={() => updateCurrentSheetRows((r) => addSpreadsheetColumn(r))}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Plus className="h-3.5 w-3.5" /> Col
          </button>

          <div className="flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 dark:border-[#1E293B] dark:bg-[#0D111A]">
            <select
              aria-label="Column to sort"
              value={sortCol}
              onChange={(e) => setSortCol(Number(e.target.value))}
              className="bg-transparent text-xs font-medium text-[#334155] focus:outline-none dark:text-[#CBD5E1]"
            >
              {headerRow.map((h, i) => (
                <option key={i} value={i}>
                  {h || `Col ${i + 1}`}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => updateCurrentSheetRows((r) => sortSpreadsheetRows(r, sortCol, 'asc'))}
              aria-label="Sort ascending"
              title="Sort A-Z"
              className="rounded p-1 text-[#475569] hover:bg-white cursor-pointer dark:text-[#CBD5E1]"
            >
              <ArrowUpAZ className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updateCurrentSheetRows((r) => sortSpreadsheetRows(r, sortCol, 'desc'))}
              aria-label="Sort descending"
              title="Sort Z-A"
              className="rounded p-1 text-[#475569] hover:bg-white cursor-pointer dark:text-[#CBD5E1]"
            >
              <ArrowDownZA className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleDedupe}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Sparkles className="h-3.5 w-3.5" /> Dedupe
          </button>

          <button
            type="button"
            aria-label="Undo last spreadsheet change"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] disabled:opacity-40 cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onUploadFile}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 text-xs font-medium text-[#334155] hover:border-[#4338CA] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Upload className="h-3.5 w-3.5" /> Open File
          </button>

          <select
            aria-label="Spreadsheet export format"
            value={exportFmt}
            onChange={(e) => setExportFmt(e.target.value)}
            className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 font-mono text-xs font-semibold uppercase text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          >
            {['xlsx', 'csv', 'tsv', 'ods', 'json', 'xml', 'html', 'pdf'].map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleExportWorkbook()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#3730A3] px-4 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{saving ? 'Saving...' : `Save ${exportFmt.toUpperCase()}`}</span>
          </button>
        </div>
      </div>

      {/* Sheet Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {sheets.map((s, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setActiveSheetIdx(idx)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              idx === activeSheetIdx
                ? 'bg-[#3730A3] text-white dark:bg-[#4F46E5]'
                : 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#94A3B8]'
            }`}
          >
            {s.name}
          </button>
        ))}
        <button
          type="button"
          onClick={handleAddSheet}
          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#CBD5E1] px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#334155] dark:text-[#94A3B8]"
        >
          <Plus className="h-3.5 w-3.5" /> Sheet
        </button>

        <div className="ml-2 flex items-center gap-1.5">
          <input
            type="text"
            aria-label="Active sheet name"
            value={currentSheet.name}
            onChange={(e) => {
              const name = e.target.value;
              setSheets((prev) => prev.map((s, idx) => (idx === activeSheetIdx ? { ...s, name } : s)));
            }}
            className="h-7 w-28 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs font-medium text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          />
          {sheets.length > 1 && (
            <button
              type="button"
              aria-label="Delete active sheet"
              onClick={() => {
                setSheets((prev) => prev.filter((_, idx) => idx !== activeSheetIdx));
                setActiveSheetIdx((idx) => Math.max(0, idx - 1));
              }}
              className="rounded p-1 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <span className="ml-auto font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
          {currentSheet.rows.length} rows × {headerRow.length} cols
        </span>
      </div>

      {/* Editable Grid Table */}
      <div className="max-h-[58vh] overflow-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1E293B] dark:bg-[#111622]">
        {loading ? (
          <p className="p-8 text-center text-sm text-[#64748B]">Loading workbook sheets...</p>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="sticky top-0 z-10 border-b border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#0D111A]">
                <th className="w-10 border-r border-[#E2E8F0] px-2 py-2 text-center font-mono text-[11px] text-[#64748B] dark:border-[#1E293B]">
                  #
                </th>
                {headerRow.map((cell, cIdx) => (
                  <th
                    key={cIdx}
                    className="min-w-[140px] border-r border-[#E2E8F0] p-1 dark:border-[#1E293B]"
                  >
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        aria-label={`Header column ${cIdx + 1}`}
                        value={cell}
                        onFocus={handleCellFocus}
                        onChange={(e) => handleCellChange(0, cIdx, e.target.value)}
                        className="w-full bg-transparent px-2 py-1 font-semibold text-[#0F172A] focus:bg-white focus:outline-none dark:text-[#F8FAFC] dark:focus:bg-[#161D2B]"
                      />
                      {headerRow.length > 1 && (
                        <button
                          type="button"
                          onClick={() => updateCurrentSheetRows((r) => deleteSpreadsheetColumn(r, cIdx))}
                          aria-label={`Delete column ${cIdx + 1}`}
                          className="rounded p-1 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRowIndices
                .filter((rIdx) => rIdx > 0)
                .map((rIdx) => {
                  const row = currentSheet.rows[rIdx];
                  return (
                    <tr
                      key={rIdx}
                      className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC]/70 dark:border-[#1E293B] dark:hover:bg-[#161D2B]/60"
                    >
                      <td className="border-r border-[#F1F5F9] px-2 py-1 text-center font-mono text-[11px] text-[#94A3B8] tabular-nums dark:border-[#1E293B]">
                        <div className="flex items-center justify-center gap-1">
                          <span>{rIdx}</span>
                          {currentSheet.rows.length > 2 && (
                            <button
                              type="button"
                              onClick={() => updateCurrentSheetRows((r) => deleteSpreadsheetRow(r, rIdx))}
                              aria-label={`Delete row ${rIdx}`}
                              className="text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </td>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="border-r border-[#F1F5F9] p-0.5 dark:border-[#1E293B]">
                          <input
                            type="text"
                            aria-label={`Row ${rIdx} column ${cIdx + 1}`}
                            value={cell}
                            onFocus={handleCellFocus}
                            onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                            className="w-full bg-transparent px-2.5 py-2 font-mono text-xs tabular-nums text-[#0F172A] focus:bg-[#EEF2FF]/50 focus:outline-none dark:text-[#F8FAFC] dark:focus:bg-[#1E1B4B]/40"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
