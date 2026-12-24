import { useState } from 'react';
import { ArrowRight, FolderOpen, Upload } from 'lucide-react';
import { formatBytes } from '../../../shared/catalog.ts';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import {
  EDITOR_FAMILIES,
  type EditorFamilyId,
} from '../../utils/quickEditorUtils.ts';
import { CATEGORY_LORDICON, LordIcon } from '../LordIcon.tsx';
import { CATEGORY_SURFACE } from '../ToolIcon.tsx';

interface QuickEditorTypeSelectorProps {
  files: UploadedFileRecord[];
  uploading: boolean;
  onSelectBlank: (family: EditorFamilyId, extension?: string) => void;
  onUploadForFamily: (files: File[], preferredFamily?: EditorFamilyId) => Promise<void>;
  onSelectExistingFile: (fileId: string) => void;
}

export function QuickEditorTypeSelector({
  files,
  uploading,
  onSelectBlank,
  onUploadForFamily,
  onSelectExistingFile,
}: QuickEditorTypeSelectorProps) {
  const [dragActive, setDragActive] = useState(false);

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
        if (dropped.length > 0) void onUploadForFamily(dropped);
      }}
      className="space-y-8"
    >
      <input
        id="qe-generic-upload-input"
        type="file"
        disabled={uploading}
        className="sr-only"
        aria-label="Upload any file to edit"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          e.target.value = '';
          if (picked.length > 0) void onUploadForFamily(picked);
        }}
      />

      {/* Top Hero Dropzone & Workspace File Picker */}
      <div
        className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 transition-colors ${
          dragActive
            ? 'border-[#4338CA] bg-[#EEF2FF]/70 dark:border-[#6366F1] dark:bg-[#1E1B4B]/40'
            : 'border-[#CBD5E1] bg-white dark:border-[#1E293B] dark:bg-[#111622]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-6">
          <label
            htmlFor="qe-generic-upload-input"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-4"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#0D111A]">
              <LordIcon icon="upload" size={30} trigger="hover" tone="accent" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Upload a file to auto-open its editor, or choose a file type below
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Click or drop any PDF, image, spreadsheet, code/Markdown file, audio, video, archive, or 3D mesh from your device.
              </p>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            {files.length > 0 && (
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" />
                <select
                  aria-label="Open an existing workspace file in Quick Editor"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) onSelectExistingFile(e.target.value);
                  }}
                  className="h-10 max-w-[240px] rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-medium text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
                >
                  <option value="" disabled>
                    Open staged file ({files.length})...
                  </option>
                  {files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.originalName} ({f.detectedFormat.toUpperCase()} · {formatBytes(f.size)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label
              htmlFor="qe-generic-upload-input"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  document.getElementById('qe-generic-upload-input')?.click();
                }
              }}
              className={`inline-flex h-10 items-center gap-2 rounded-xl bg-[#3730A3] px-5 text-xs font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer whitespace-nowrap shrink-0 dark:bg-[#4F46E5] dark:hover:bg-[#4338CA] ${
                uploading ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploading ? 'Opening...' : 'Browse File'}</span>
            </label>
          </div>
        </div>
      </div>

      {/* Step 1: Choose File Type Grid */}
      <div>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              What file type would you like to work with?
            </h2>
            <p className="mt-0.5 text-sm text-[#64748B] dark:text-[#94A3B8]">
              Pick any file category to open its dedicated in-browser studio.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {EDITOR_FAMILIES.map((spec) => {
            const surface = CATEGORY_SURFACE[spec.category] || CATEGORY_SURFACE.document;
            const inputId = `qe-family-upload-${spec.id}`;
            return (
              <div
                key={spec.id}
                className="group flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-5 transition-colors hover:border-[#4338CA]/45 dark:border-[#1E293B] dark:bg-[#111622] dark:hover:border-[#6366F1]/50"
              >
                <input
                  id={inputId}
                  type="file"
                  accept={spec.acceptAttr}
                  disabled={uploading}
                  className="sr-only"
                  aria-label={`Upload ${spec.label} to edit`}
                  onChange={(e) => {
                    const picked = Array.from(e.target.files || []);
                    e.target.value = '';
                    if (picked.length > 0) {
                      void onUploadForFamily(picked, spec.id);
                    }
                  }}
                />
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${surface}`}
                      aria-hidden="true"
                    >
                      <LordIcon
                        icon={CATEGORY_LORDICON[spec.category]}
                        category={spec.category}
                        size={26}
                        trigger="hover"
                      />
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B] uppercase dark:text-[#94A3B8]">
                      {spec.extensions.slice(0, 4).join(' · ')}
                      {spec.extensions.length > 4 ? ' +' : ''}
                    </span>
                  </div>

                  <h3 className="mt-4 font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                    {spec.label}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                    {spec.tagline}
                  </p>

                  <ul className="mt-3 space-y-1 border-t border-[#F1F5F9] pt-3 text-[11px] text-[#475569] dark:border-[#1E293B] dark:text-[#CBD5E1]">
                    {spec.capabilities.map((cap) => (
                      <li key={cap} className="truncate">
                        · {cap}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 pt-2">
                  {spec.canStartBlank ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectBlank(spec.id, spec.defaultBlankExt)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#3730A3] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer whitespace-nowrap dark:bg-[#4F46E5] dark:hover:bg-[#4338CA]"
                      >
                        <span>New Blank</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <label
                        htmlFor={inputId}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            document.getElementById(inputId)?.click();
                          }
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#334155] transition-colors hover:border-[#4338CA] hover:text-[#3730A3] cursor-pointer whitespace-nowrap dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#CBD5E1] ${
                          uploading ? 'pointer-events-none opacity-50' : ''
                        }`}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Open</span>
                      </label>
                    </>
                  ) : (
                    <label
                      htmlFor={inputId}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          document.getElementById(inputId)?.click();
                        }
                      }}
                      className={`inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#312E81] cursor-pointer whitespace-nowrap dark:bg-[#4F46E5] dark:hover:bg-[#4338CA] ${
                        uploading ? 'pointer-events-none opacity-50' : ''
                      }`}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Open {spec.label}</span>
                    </label>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
