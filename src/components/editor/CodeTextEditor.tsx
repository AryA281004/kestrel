import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Code,
  Columns2,
  Heading1,
  Heading2,
  Italic,
  List,
  Play,
  Replace,
  Save,
  Search,
  Undo2,
  Wand2,
} from 'lucide-react';
import { marked } from 'marked';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import { api } from '../../api/client.ts';
import { useAppStore } from '../../store/useAppStore.tsx';
import { validateTextBufferSyntax } from '../../utils/quickEditorUtils.ts';

interface CodeTextEditorProps {
  activeFile: UploadedFileRecord | null;
  initialFilename: string;
  initialContent: string;
  onFileCreatedOrUpdated: (fileId: string) => void;
}

const CODE_EXTENSIONS = ['md', 'txt', 'html', 'json', 'yaml', 'xml', 'toml', 'sql', 'css', 'js', 'ts', 'srt'];
const EXPORT_FORMATS = ['pdf', 'docx', 'html', 'epub', 'pptx', 'txt', 'md', 'rtf', 'yaml', 'json', 'xml', 'toml', 'sql', 'css', 'js'];

export function CodeTextEditor({
  activeFile,
  initialFilename,
  initialContent,
  onFileCreatedOrUpdated,
}: CodeTextEditorProps) {
  const { refreshWorkspace, openPreview, showToast } = useAppStore();

  const [docName, setDocName] = useState(initialFilename || 'untitled.md');
  const [docText, setDocText] = useState(initialContent || '');
  const [history, setHistory] = useState<string[]>([]);
  const [targetFormat, setTargetFormat] = useState('pdf');
  const [splitPreview, setSplitPreview] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [processing, setProcessing] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDocName(initialFilename || 'untitled.md');
    setDocText(initialContent || '');
    setHistory([]);
    const ext = (initialFilename || 'untitled.md').split('.').pop()?.toLowerCase() || 'md';
    if (ext === 'json') setTargetFormat('yaml');
    else if (ext === 'yaml' || ext === 'yml') setTargetFormat('json');
    else if (ext === 'md' || ext === 'txt' || ext === 'html') setTargetFormat('pdf');
    else setTargetFormat(ext);
  }, [initialFilename, initialContent, activeFile?.id]);

  const currentExt = useMemo(() => {
    const parts = docName.trim().split('.');
    return parts.length > 1 ? parts.pop()!.toLowerCase() : 'txt';
  }, [docName]);

  const syntaxStatus = useMemo(
    () => validateTextBufferSyntax(currentExt, docText),
    [currentExt, docText]
  );

  const previewHtml = useMemo(() => {
    if (!splitPreview) return '';
    if (currentExt === 'html' || currentExt === 'htm') {
      return docText || '<p style="color:#64748b;font-family:sans-serif;padding:16px">Empty HTML buffer.</p>';
    }
    if (currentExt === 'md') {
      const rendered = marked.parse(docText || '*Empty Markdown buffer.*', { async: false }) as string;
      return `<!doctype html><html><head><meta charset="utf-8"/><style>body{font-family:system-ui,-apple-system,sans-serif;line-height:1.65;color:#0f172a;padding:20px;margin:0}h1,h2,h3{margin-top:1.1em;margin-bottom:0.4em}pre{background:#f1f5f9;padding:12px;border-radius:8px;overflow:auto}code{font-family:monospace;background:#f1f5f9;padding:2px 5px;border-radius:4px}a{color:#3730a3}</style></head><body>${rendered}</body></html>`;
    }
    return '';
  }, [splitPreview, currentExt, docText]);

  const supportsLivePreview = currentExt === 'md' || currentExt === 'html' || currentExt === 'htm';

  const commitTextEdit = (next: string) => {
    setHistory((prev) => [...prev.slice(-24), docText]);
    setDocText(next);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setDocText(prev);
  };

  const handleSwitchExtension = (nextExt: string) => {
    const base = docName.includes('.') ? docName.slice(0, docName.lastIndexOf('.')) : docName || 'untitled';
    setDocName(`${base}.${nextExt}`);
    if (nextExt === 'json') setTargetFormat('yaml');
    else if (nextExt === 'yaml' || nextExt === 'yml') setTargetFormat('json');
    else if (nextExt === 'md' || nextExt === 'txt' || nextExt === 'html') setTargetFormat('pdf');
    else setTargetFormat(nextExt);
  };

  const insertSnippet = (before: string, after = '') => {
    const el = textareaRef.current;
    if (!el) {
      commitTextEdit(`${docText}${before}${after}`);
      return;
    }
    const start = el.selectionStart ?? docText.length;
    const end = el.selectionEnd ?? docText.length;
    const selected = docText.slice(start, end);
    const updated = docText.slice(0, start) + before + selected + after + docText.slice(end);
    commitTextEdit(updated);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const handleFormatClientBuffer = () => {
    if (currentExt === 'json') {
      try {
        const parsed = JSON.parse(docText);
        commitTextEdit(JSON.stringify(parsed, null, 2));
        showToast('Formatted JSON cleanly.', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Invalid JSON syntax.', 'error');
      }
      return;
    }
    showToast(`Use "Compile & Export" to format ${currentExt.toUpperCase()} via backend engine.`, 'info');
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    const next = docText.split(findQuery).join(replaceText);
    if (next === docText) {
      showToast(`No occurrences of "${findQuery}" found.`, 'info');
      return;
    }
    commitTextEdit(next);
    showToast(`Replaced all matches of "${findQuery}".`, 'success');
  };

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

  const handleSaveToWorkspace = async () => {
    if (!docName.trim()) {
      showToast('Please enter a filename before saving.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const { file } = await api.createTextFile(docName.trim(), docText);
      await refreshWorkspace();
      onFileCreatedOrUpdated(file.id);
      showToast(`Saved ${file.originalName} to your workspace.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save file.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleCompileAndExport = async () => {
    if (!docName.trim() || !docText.trim()) {
      showToast('Enter content in the editor before compiling.', 'error');
      return;
    }
    setProcessing(true);
    try {
      const { file } = await api.createTextFile(docName.trim(), docText);
      const sameCodeFmt =
        file.detectedFormat === targetFormat &&
        ['sql', 'html', 'css', 'js', 'ts', 'json'].includes(targetFormat);
      const { job } = await api.createConversion({
        inputFileIds: [file.id],
        outputFormat: targetFormat,
        operation: sameCodeFmt ? 'format' : 'convert',
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      onFileCreatedOrUpdated(file.id);
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Compiled ${done.outputFileName} successfully.`, 'success');
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Export failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const wordCount = useMemo(() => {
    const trimmed = docText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [docText]);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Main Editor Column */}
      <div className="space-y-3 lg:col-span-8">
        {/* Filename & Extension Toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3 dark:border-[#1E293B] dark:bg-[#111622]">
          <input
            type="text"
            aria-label="Document filename"
            value={docName}
            onChange={(e) => setDocName(e.target.value)}
            placeholder="untitled.md"
            className="h-9 min-w-[180px] flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs text-[#0F172A] focus:border-[#4338CA] focus:bg-white focus:outline-none dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          />

          <select
            aria-label="Language or document extension"
            value={CODE_EXTENSIONS.includes(currentExt) ? currentExt : 'txt'}
            onChange={(e) => handleSwitchExtension(e.target.value)}
            className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 font-mono text-xs font-semibold uppercase text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          >
            {CODE_EXTENSIONS.map((ext) => (
              <option key={ext} value={ext}>
                .{ext.toUpperCase()}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={history.length === 0}
            onClick={handleUndo}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40 cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>

          <button
            type="button"
            onClick={() => setFindOpen((v) => !v)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium cursor-pointer ${
              findOpen
                ? 'border-[#4338CA] bg-[#EEF2FF] text-[#3730A3] dark:border-[#6366F1] dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#1E293B] dark:text-[#CBD5E1]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Find
          </button>

          {currentExt === 'json' && (
            <button
              type="button"
              onClick={handleFormatClientBuffer}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-3 text-xs font-medium text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
            >
              <Wand2 className="h-3.5 w-3.5" />
              Prettify JSON
            </button>
          )}

          {supportsLivePreview && (
            <button
              type="button"
              onClick={() => setSplitPreview((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium cursor-pointer ${
                splitPreview
                  ? 'border-[#4338CA] bg-[#EEF2FF] text-[#3730A3] dark:border-[#6366F1] dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                  : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#1E293B] dark:text-[#CBD5E1]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Preview
            </button>
          )}
        </div>

        {/* Formatting Bar for Markdown / HTML */}
        {supportsLivePreview && (
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 dark:border-[#1E293B] dark:bg-[#111622]">
            <button
              type="button"
              onClick={() => insertSnippet('# ', '')}
              aria-label="Insert heading 1"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <Heading1 className="h-3.5 w-3.5" /> H1
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('## ', '')}
              aria-label="Insert heading 2"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <Heading2 className="h-3.5 w-3.5" /> H2
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('**', '**')}
              aria-label="Bold text"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <Bold className="h-3.5 w-3.5" /> Bold
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('*', '*')}
              aria-label="Italic text"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <Italic className="h-3.5 w-3.5" /> Italic
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('- ', '')}
              aria-label="Bullet list"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <List className="h-3.5 w-3.5" /> List
            </button>
            <button
              type="button"
              onClick={() => insertSnippet('```\n', '\n```')}
              aria-label="Code block"
              className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#CBD5E1] dark:hover:bg-[#1E293B]"
            >
              <Code className="h-3.5 w-3.5" /> Code
            </button>
          </div>
        )}

        {/* Find & Replace Drawer */}
        {findOpen && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white p-3 dark:border-[#1E293B] dark:bg-[#111622]">
            <input
              type="text"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find text..."
              aria-label="Find text"
              className="h-8 flex-1 min-w-[140px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
            <input
              type="text"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="Replace with..."
              aria-label="Replace with text"
              className="h-8 flex-1 min-w-[140px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
            <button
              type="button"
              onClick={handleReplaceAll}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#3730A3] px-3 text-xs font-semibold text-white hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5]"
            >
              <Replace className="h-3.5 w-3.5" />
              Replace All
            </button>
          </div>
        )}

        {/* Editor + Live Split Preview */}
        <div className={`grid gap-4 ${supportsLivePreview && splitPreview ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
          <textarea
            ref={textareaRef}
            aria-label="Document source editor"
            value={docText}
            onChange={(e) => commitTextEdit(e.target.value)}
            placeholder={`Type or paste your ${currentExt.toUpperCase()} content here...`}
            rows={20}
            className="w-full rounded-xl border border-[#E2E8F0] bg-white p-4 font-mono text-xs leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#4338CA] focus:outline-none dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#F8FAFC]"
          />

          {supportsLivePreview && splitPreview && (
            <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#1E293B]">
              <iframe
                title="Live document preview"
                sandbox=""
                srcDoc={previewHtml}
                className="h-full min-h-[380px] w-full bg-white"
              />
            </div>
          )}
        </div>
      </div>

      {/* Right Save & Export Panel */}
      <aside className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-5 lg:col-span-4 dark:border-[#1E293B] dark:bg-[#111622]">
        <h2 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Save &amp; Compile
        </h2>

        <p
          className={`rounded-lg border px-3 py-2 text-xs ${
            syntaxStatus.valid
              ? 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#94A3B8]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]'
          }`}
        >
          {syntaxStatus.message}
        </p>

        <div>
          <label
            htmlFor="code-export-format"
            className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]"
          >
            Export / Convert Target Format
          </label>
          <select
            id="code-export-format"
            value={targetFormat}
            onChange={(e) => setTargetFormat(e.target.value)}
            className="mt-1.5 h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs font-semibold uppercase text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
          >
            {EXPORT_FORMATS.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={processing}
            onClick={() => void handleCompileAndExport()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
          >
            <Play className="h-4 w-4" />
            <span>{processing ? 'Compiling...' : `Compile to ${targetFormat.toUpperCase()}`}</span>
          </button>

          <button
            type="button"
            disabled={processing}
            onClick={() => void handleSaveToWorkspace()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs font-semibold text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] disabled:opacity-50 cursor-pointer dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#CBD5E1]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save .{currentExt.toUpperCase()} to Workspace</span>
          </button>
        </div>

        <div className="border-t border-[#F1F5F9] pt-4 font-mono text-xs text-[#64748B] tabular-nums dark:border-[#1E293B] dark:text-[#94A3B8]">
          {docText.length.toLocaleString()} chars · {wordCount.toLocaleString()} words · {docText.split('\n').length} lines
        </div>
      </aside>
    </div>
  );
}
