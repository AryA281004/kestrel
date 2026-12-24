import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Upload } from 'lucide-react';
import type { UploadedFileRecord } from '../../shared/types.ts';
import { api } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';
import {
  classifyExtensionToFamily,
  EDITOR_FAMILIES,
  type EditorFamilyId,
} from '../utils/quickEditorUtils.ts';
import { CodeTextEditor } from './editor/CodeTextEditor.tsx';
import { ImageCanvasEditor } from './editor/ImageCanvasEditor.tsx';
import { MediaArchiveEditor } from './editor/MediaArchiveEditor.tsx';
import { PdfVisualEditor } from './editor/PdfVisualEditor.tsx';
import { QuickEditorTypeSelector } from './editor/QuickEditorTypeSelector.tsx';
import { SpreadsheetGridEditor } from './editor/SpreadsheetGridEditor.tsx';

export function FileEditorPage() {
  const { files, editorFileId, uploadAndAddFiles, showToast } = useAppStore();

  const [editorStep, setEditorStep] = useState<'select-type' | 'active-editor'>(() =>
    editorFileId ? 'active-editor' : 'select-type'
  );
  const [activeFamily, setActiveFamily] = useState<EditorFamilyId>('code');
  const [blankExt, setBlankExt] = useState<string>('md');
  const [selectedFileId, setSelectedFileId] = useState<string>(editorFileId || '');
  const [activeFile, setActiveFile] = useState<UploadedFileRecord | null>(null);
  const [initialCodeContent, setInitialCodeContent] = useState('');
  const [uploading, setUploading] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editorFileId) {
      setSelectedFileId(editorFileId);
      setEditorStep('active-editor');
    }
  }, [editorFileId]);

  useEffect(() => {
    if (!selectedFileId) {
      setActiveFile(null);
      setInitialCodeContent('');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const [details, prev] = await Promise.all([
          api.getFileDetails(selectedFileId),
          api.getPreview(selectedFileId),
        ]);
        if (cancelled) return;
        setActiveFile(details.file);
        const detectedFamily = classifyExtensionToFamily(details.file.detectedFormat);
        setActiveFamily(detectedFamily);
        setEditorStep('active-editor');
        if (detectedFamily === 'code') {
          setInitialCodeContent(prev.content ?? '');
        }
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : 'Unable to open file in Quick Editor.', 'error');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedFileId, showToast]);

  const handleSelectBlank = useCallback((family: EditorFamilyId, ext = 'md') => {
    setSelectedFileId('');
    setActiveFile(null);
    setInitialCodeContent('');
    setBlankExt(ext);
    setActiveFamily(family);
    setEditorStep('active-editor');
  }, []);

  const handleUploadForFamily = useCallback(
    async (rawFiles: File[], preferredFamily?: EditorFamilyId) => {
      if (rawFiles.length === 0) return;
      setUploading(true);
      try {
        const uploaded = await uploadAndAddFiles(rawFiles, false);
        const first = uploaded[0];
        if (first) {
          const detectedFamily = classifyExtensionToFamily(first.detectedFormat);
          setSelectedFileId(first.id);
          setActiveFamily(detectedFamily);
          setEditorStep('active-editor');
          if (preferredFamily && preferredFamily !== detectedFamily) {
            showToast(
              `Opened ${first.originalName} in its matching ${detectedFamily.toUpperCase()} editor.`,
              'info'
            );
          }
        }
      } finally {
        setUploading(false);
      }
    },
    [uploadAndAddFiles, showToast]
  );

  const handleSelectExistingFile = useCallback((fileId: string) => {
    setSelectedFileId(fileId);
    setEditorStep('active-editor');
  }, []);

  const activeSpec = useMemo(
    () => EDITOR_FAMILIES.find((f) => f.id === activeFamily) || EDITOR_FAMILIES[0],
    [activeFamily]
  );

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-5 dark:border-[#1E293B]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            {editorStep === 'active-editor' && (
              <button
                type="button"
                onClick={() => {
                  setEditorStep('select-type');
                  setSelectedFileId('');
                  setActiveFile(null);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#CBD5E1]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Change File Type</span>
              </button>
            )}
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {editorStep === 'select-type' ? 'Quick Editor Studio' : activeSpec.label}
            </h1>
          </div>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#94A3B8]">
            {editorStep === 'select-type'
              ? 'Choose your file type first or upload any file to open its dedicated in-browser editor.'
              : activeFile
              ? `Editing ${activeFile.originalName} (${activeFile.detectedFormat.toUpperCase()})`
              : activeSpec.tagline}
          </p>
        </div>

        {editorStep === 'active-editor' && (
          <div className="flex flex-wrap items-center gap-2.5">
            {files.length > 0 && (
              <select
                aria-label="Switch active file in Quick Editor"
                value={selectedFileId}
                onChange={(e) => {
                  if (e.target.value) setSelectedFileId(e.target.value);
                  else handleSelectBlank(activeFamily, activeSpec.defaultBlankExt);
                }}
                className="h-9 max-w-[260px] rounded-lg border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#0F172A] dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#F8FAFC]"
              >
                <option value="">
                  {activeSpec.canStartBlank ? `Blank ${activeSpec.label}` : 'Choose staged file...'}
                </option>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.originalName} ({f.detectedFormat.toUpperCase()})
                  </option>
                ))}
              </select>
            )}

            <input
              id="active-editor-file-upload"
              ref={uploadInputRef}
              type="file"
              disabled={uploading}
              className="sr-only"
              aria-label="Upload file into active editor"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                e.target.value = '';
                if (picked.length > 0) void handleUploadForFamily(picked);
              }}
            />
            <label
              htmlFor="active-editor-file-upload"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  uploadInputRef.current?.click();
                }
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 text-xs font-semibold text-[#334155] hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer dark:border-[#1E293B] dark:bg-[#111622] dark:text-[#CBD5E1] ${
                uploading ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Opening...' : 'Upload File'}</span>
            </label>
          </div>
        )}
      </div>

      {/* Step 1: File-Type-First Selector */}
      {editorStep === 'select-type' && (
        <QuickEditorTypeSelector
          files={files}
          uploading={uploading}
          onSelectBlank={handleSelectBlank}
          onUploadForFamily={handleUploadForFamily}
          onSelectExistingFile={handleSelectExistingFile}
        />
      )}

      {/* Step 2: Dedicated Specialized In-Browser Editor */}
      {editorStep === 'active-editor' && (
        <>
          {activeFamily === 'pdf' && (
            <PdfVisualEditor
              activeFile={activeFile}
              onUploadPdf={() => uploadInputRef.current?.click()}
              onFileUpdated={(fileId) => setSelectedFileId(fileId)}
            />
          )}

          {activeFamily === 'image' && (
            <ImageCanvasEditor
              activeFile={activeFile}
              onUploadImage={() => uploadInputRef.current?.click()}
              onFileSaved={(fileId) => setSelectedFileId(fileId)}
            />
          )}

          {activeFamily === 'spreadsheet' && (
            <SpreadsheetGridEditor
              activeFile={activeFile}
              onUploadFile={() => uploadInputRef.current?.click()}
              onFileSaved={(fileId) => setSelectedFileId(fileId)}
            />
          )}

          {activeFamily === 'code' && (
            <CodeTextEditor
              activeFile={activeFile}
              initialFilename={activeFile ? activeFile.originalName : `untitled.${blankExt || 'md'}`}
              initialContent={activeFile ? initialCodeContent : ''}
              onFileCreatedOrUpdated={(fileId) => setSelectedFileId(fileId)}
            />
          )}

          {(activeFamily === 'audio' ||
            activeFamily === 'video' ||
            activeFamily === 'archive' ||
            activeFamily === 'other') && (
            <MediaArchiveEditor
              family={activeFamily}
              activeFile={activeFile}
              onUploadFile={() => uploadInputRef.current?.click()}
              onFileCreatedOrUpdated={(fileId) => setSelectedFileId(fileId)}
            />
          )}
        </>
      )}
    </div>
  );
}
