import type {
  ConversionJobRecord,
  ConversionPreset,
  FormatCategory,
  FormatMetadata,
  ToolDefinition,
  UploadedFileRecord,
  WorkspacePreferences,
  WorkspaceStats,
} from '../../shared/types.ts';

export interface SupportedCatalogResponse {
  categories: Record<FormatCategory, { label: string; description: string }>;
  formats: FormatMetadata[];
  tools: ToolDefinition[];
  adapters: {
    name: string;
    engine: string;
    inputFormats: string[];
    outputFormats: string[];
    operations: string[];
  }[];
}

export interface PreviewResponse {
  kind: 'spreadsheet' | 'archive' | 'text' | 'html' | 'svg' | 'image' | 'pdf' | 'audio' | 'video' | 'binary';
  sheets?: string[];
  activeSheet?: string;
  rows?: string[][];
  truncated?: boolean;
  entries?: { name: string; isDirectory: boolean; uncompressedSize: number; compressedSize: number }[];
  format?: string;
  content?: string;
  rawUrl?: string;
  metadata?: Record<string, string | number | boolean | undefined>;
}

function buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra };
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const isFormData = init.body instanceof FormData;
  const headers = buildHeaders(
    isFormData ? {} : { 'Content-Type': 'application/json' }
  );
  const res = await fetch(url, {
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData.error) msg = errData.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  getSupported: () => apiFetch<SupportedCatalogResponse>('/api/conversions/supported'),

  getPreferences: () => apiFetch<{ preferences: WorkspacePreferences }>('/api/preferences'),

  updatePreferences: (payload: Partial<WorkspacePreferences>) =>
    apiFetch<{ preferences: WorkspacePreferences }>('/api/preferences', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  clearTempFiles: () =>
    apiFetch<{ removed: number }>('/api/workspace/clear-files', { method: 'POST' }),

  clearHistory: () =>
    apiFetch<{ removed: number }>('/api/conversions/history', { method: 'DELETE' }),

  uploadFiles: (files: File[]) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    return apiFetch<{ files: UploadedFileRecord[]; rejected: { name: string; reason: string }[] }>('/api/files/upload', {
      method: 'POST',
      body: fd,
    });
  },

  createTextFile: (filename: string, content: string) =>
    apiFetch<{ file: UploadedFileRecord }>('/api/files/from-text', {
      method: 'POST',
      body: JSON.stringify({ filename, content }),
    }),

  listFiles: () => apiFetch<{ files: UploadedFileRecord[] }>('/api/files'),

  getFileDetails: (id: string) =>
    apiFetch<{ file: UploadedFileRecord; supportedOutputs: string[] }>(`/api/files/${encodeURIComponent(id)}`),

  deleteFile: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/files/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getPreview: (id: string, sheet?: string) => {
    const q = sheet ? `?sheet=${encodeURIComponent(sheet)}` : '';
    return apiFetch<PreviewResponse>(`/api/files/${encodeURIComponent(id)}/preview${q}`);
  },

  fetchRawBlob: async (id: string): Promise<Blob> => {
    const res = await fetch(`/api/files/${encodeURIComponent(id)}/preview?mode=raw`, {
      headers: buildHeaders(),
    });
    if (!res.ok) throw new Error('Unable to load file preview stream.');
    return res.blob();
  },

  validateConversion: (inputFormat: string, outputFormat: string, operation = 'convert') =>
    apiFetch<{
      valid: boolean;
      reason?: string;
      adapter?: string;
      engine?: string;
      effectiveOperation?: string;
      lossWarning?: string | null;
    }>('/api/conversions/validate', {
      method: 'POST',
      body: JSON.stringify({ inputFormat, outputFormat, operation }),
    }),

  createConversion: (payload: {
    inputFileIds: string[];
    outputFormat: string;
    operation?: string;
    options?: Record<string, string | number | boolean | undefined>;
    renamePattern?: string;
    autoDeleteAfterDownload?: boolean;
  }) =>
    apiFetch<{ job: ConversionJobRecord }>('/api/conversions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createBatchConversions: (payload: {
    items: {
      inputFileIds: string[];
      outputFormat: string;
      operation?: string;
      options?: Record<string, string | number | boolean | undefined>;
    }[];
    renamePattern?: string;
    autoDeleteAfterDownload?: boolean;
  }) =>
    apiFetch<{ batchId: string; jobs: ConversionJobRecord[] }>('/api/batch-conversions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getHistory: (status?: string) => {
    const q = status ? `?status=${encodeURIComponent(status)}&limit=100` : '?limit=100';
    return apiFetch<{ jobs: ConversionJobRecord[]; total: number; stats: WorkspaceStats }>(`/api/conversions/history${q}`);
  },

  cancelJob: (jobId: string) =>
    apiFetch<{ job: ConversionJobRecord }>(`/api/conversions/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    }),

  retryJob: (jobId: string) =>
    apiFetch<{ job: ConversionJobRecord }>(`/api/conversions/${encodeURIComponent(jobId)}/retry`, {
      method: 'POST',
    }),

  downloadFile: async (fileId: string, fallbackName: string): Promise<void> => {
    const res = await fetch(`/api/download/${encodeURIComponent(fileId)}`, {
      headers: buildHeaders(),
    });
    if (!res.ok) {
      let msg = 'File download failed or expired.';
      try {
        const j = (await res.json()) as { error?: string };
        if (j.error) msg = j.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },

  downloadBatchZip: async (fileIds: string[]): Promise<void> => {
    const res = await fetch('/api/download/batch-zip', {
      method: 'POST',
      headers: buildHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ fileIds }),
    });
    if (!res.ok) throw new Error('Unable to package ZIP archive.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kestrel-results.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },

  listPresets: () => apiFetch<{ presets: ConversionPreset[] }>('/api/presets'),

  createPreset: (payload: Omit<ConversionPreset, 'id' | 'ownerId' | 'createdAt'>) =>
    apiFetch<{ preset: ConversionPreset }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deletePreset: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};


