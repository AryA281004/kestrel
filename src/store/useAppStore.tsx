import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  ConversionJobRecord,
  ConversionPreset,
  ToolDefinition,
  UploadedFileRecord,
  WorkspacePreferences,
  WorkspaceStats,
} from '../../shared/types.ts';
import { api, type SupportedCatalogResponse } from '../api/client.ts';

export type AppPage = 'home' | 'tool' | 'workspace' | 'tools' | 'editor' | 'dashboard';

interface AppContextValue {
  page: AppPage;
  navigate: (next: AppPage) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  catalog: SupportedCatalogResponse | null;
  preferences: WorkspacePreferences;
  files: UploadedFileRecord[];
  jobs: ConversionJobRecord[];
  presets: ConversionPreset[];
  stats: WorkspaceStats | null;
  recentToolIds: string[];
  activeToolIntent: ToolDefinition | null;
  toolStagedIds: string[];
  setToolStagedIds: React.Dispatch<React.SetStateAction<string[]>>;
  editorFileId: string | null;
  previewFileId: string | null;
  previewComparisonJob: ConversionJobRecord | null;
  shortcutsOpen: boolean;
  searchOpen: boolean;
  toast: { type: 'info' | 'success' | 'error'; message: string } | null;
  setShortcutsOpen: (v: boolean) => void;
  setSearchOpen: (v: boolean) => void;
  openPreview: (fileId: string, comparisonJob?: ConversionJobRecord | null) => void;
  closePreview: () => void;
  openInEditor: (fileId: string) => void;
  selectToolIntent: (tool: ToolDefinition | null) => void;
  chainFileToTool: (fileId: string, tool: ToolDefinition) => Promise<void>;
  recordRecentTool: (toolId: string) => void;
  showToast: (message: string, type?: 'info' | 'success' | 'error') => void;
  uploadTriggerCount: number;
  triggerUpload: () => void;
  uploadAndAddFiles: (rawFiles: File[], goToWorkspace?: boolean) => Promise<UploadedFileRecord[]>;
  removeFile: (id: string) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  savePreferences: (patch: Partial<WorkspacePreferences>) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const RECENT_TOOLS_KEY = 'kestrel_recent_tools';
const THEME_KEY = 'kestrel_theme';

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [page, setPage] = useState<AppPage>(() => {
    const hash = window.location.hash.replace('#', '') as AppPage;
    if (['home', 'tool', 'workspace', 'tools', 'editor', 'dashboard'].includes(hash)) return hash;
    return 'home';
  });

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  const [catalog, setCatalog] = useState<SupportedCatalogResponse | null>(null);
  const [preferences, setPreferences] = useState<WorkspacePreferences>({
    retentionMinutes: 1440,
    autoDeleteAfterDownload: false,
  });
  const [files, setFiles] = useState<UploadedFileRecord[]>([]);
  const [jobs, setJobs] = useState<ConversionJobRecord[]>([]);
  const [presets, setPresets] = useState<ConversionPreset[]>([]);
  const [stats, setStats] = useState<WorkspaceStats | null>(null);
  const [activeToolIntent, setActiveToolIntent] = useState<ToolDefinition | null>(null);
  const [toolStagedIds, setToolStagedIds] = useState<string[]>([]);
  const [editorFileId, setEditorFileId] = useState<string | null>(null);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [previewComparisonJob, setPreviewComparisonJob] = useState<ConversionJobRecord | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [uploadTriggerCount, setUploadTriggerCount] = useState(0);
  const [toast, setToast] = useState<{ type: 'info' | 'success' | 'error'; message: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [recentToolIds, setRecentToolIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_TOOLS_KEY);
      const parsed = raw ? (JSON.parse(raw) as string[]) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const triggerUpload = useCallback(() => {
    setUploadTriggerCount((c) => c + 1);
  }, []);

  const navigate = useCallback((next: AppPage) => {
    setPage(next);
    window.history.replaceState(null, '', `#${next}`);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace('#', '') as AppPage;
      if (['home', 'tool', 'workspace', 'tools', 'editor', 'dashboard'].includes(hash)) {
        setPage(hash);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const recordRecentTool = useCallback((toolId: string) => {
    setRecentToolIds((prev) => {
      const updated = [toolId, ...prev.filter((id) => id !== toolId)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_TOOLS_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      const [prefRes, filesRes, histRes, presetsRes] = await Promise.all([
        api.getPreferences(),
        api.listFiles(),
        api.getHistory(),
        api.listPresets(),
      ]);
      setPreferences(prefRes.preferences);
      setFiles(filesRes.files);
      setJobs(histRes.jobs);
      setStats(histRes.stats);
      setPresets(presetsRes.presets);
    } catch {
      // ignore background poll errors
    }
  }, []);

  useEffect(() => {
    api.getSupported().then(setCatalog).catch(() => {});
    refreshWorkspace();
  }, [refreshWorkspace]);

  // Real-time WebSocket connection for live job progress
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as { type?: string; job?: ConversionJobRecord };
            if (msg.type === 'job:update' && msg.job) {
              const updatedJob = msg.job;
              setJobs((prev) => {
                const exists = prev.some((j) => j.id === updatedJob.id);
                if (exists) {
                  return prev.map((j) => (j.id === updatedJob.id ? updatedJob : j));
                }
                return [updatedJob, ...prev];
              });
              if (updatedJob.status === 'completed' || updatedJob.status === 'failed') {
                api.getHistory().then((h) => setStats(h.stats)).catch(() => {});
              }
            }
          } catch {
            // ignore malformed frames
          }
        };
      } catch {
        // ignore ws connect issues
      }
    };

    connect();
    return () => {
      closed = true;
      ws?.close();
    };
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleTheme();
        return;
      }
      if (!isInput && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setSearchOpen(false);
        setPreviewFileId(null);
        return;
      }
      if (!isInput && e.altKey) {
        if (e.key === '1') { e.preventDefault(); navigate('workspace'); }
        if (e.key === '2') { e.preventDefault(); navigate('tools'); }
        if (e.key === '3') { e.preventDefault(); navigate('editor'); }
        if (e.key === '4') { e.preventDefault(); navigate('dashboard'); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, toggleTheme]);

  const uploadAndAddFiles = useCallback(
    async (rawFiles: File[], goToWorkspace = true): Promise<UploadedFileRecord[]> => {
      if (rawFiles.length === 0) return [];
      try {
        const res = await api.uploadFiles(rawFiles);
        if (res.rejected && res.rejected.length > 0) {
          showToast(res.rejected[0].reason, 'error');
        }
        if (res.files.length > 0) {
          setFiles((prev) => [...res.files, ...prev]);
          showToast(
            `Uploaded ${res.files.length} file${res.files.length > 1 ? 's' : ''} (${res.files
              .map((f) => f.detectedFormat.toUpperCase())
              .join(', ')})`,
            'success'
          );
          if (goToWorkspace) navigate('workspace');
        }
        return res.files;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'File upload failed.', 'error');
        return [];
      }
    },
    [navigate, showToast]
  );

  const removeFile = useCallback(
    async (id: string) => {
      try {
        await api.deleteFile(id);
        setFiles((prev) => prev.filter((f) => f.id !== id));
        showToast('File removed from workspace.', 'info');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete file.', 'error');
      }
    },
    [showToast]
  );

  const savePreferences = useCallback(
    async (patch: Partial<WorkspacePreferences>) => {
      const res = await api.updatePreferences(patch);
      setPreferences(res.preferences);
      await refreshWorkspace();
    },
    [refreshWorkspace]
  );

  const openPreview = useCallback((fileId: string, comparisonJob: ConversionJobRecord | null = null) => {
    setPreviewFileId(fileId);
    setPreviewComparisonJob(comparisonJob);
  }, []);

  const closePreview = useCallback(() => {
    setPreviewFileId(null);
    setPreviewComparisonJob(null);
  }, []);

  const openInEditor = useCallback(
    (fileId: string) => {
      setEditorFileId(fileId);
      navigate('editor');
    },
    [navigate]
  );

  const selectToolIntent = useCallback(
    (tool: ToolDefinition | null) => {
      setActiveToolIntent(tool);
      setToolStagedIds([]);
      if (tool) {
        recordRecentTool(tool.id);
        navigate('tool');
      } else {
        navigate('home');
      }
    },
    [navigate, recordRecentTool]
  );

  const chainFileToTool = useCallback(
    async (fileId: string, tool: ToolDefinition) => {
      try {
        const res = await api.getFileDetails(fileId);
        setFiles((prev) => (prev.some((f) => f.id === res.file.id) ? prev : [res.file, ...prev]));
        setActiveToolIntent(tool);
        setToolStagedIds([res.file.id]);
        recordRecentTool(tool.id);
        navigate('tool');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to open file in next tool.', 'error');
      }
    },
    [navigate, recordRecentTool, showToast]
  );

  return (
    <AppContext.Provider
      value={{
        page,
        navigate,
        theme,
        toggleTheme,
        catalog,
        preferences,
        files,
        jobs,
        presets,
        stats,
        recentToolIds,
        activeToolIntent,
        toolStagedIds,
        setToolStagedIds,
        editorFileId,
        previewFileId,
        previewComparisonJob,
        shortcutsOpen,
        searchOpen,
        toast,
        setShortcutsOpen,
        setSearchOpen,
        openPreview,
        closePreview,
        openInEditor,
        selectToolIntent,
        chainFileToTool,
        recordRecentTool,
        showToast,
        uploadTriggerCount,
        triggerUpload,
        uploadAndAddFiles,
        removeFile,
        refreshWorkspace,
        savePreferences,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppStore() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppProvider');
  return ctx;
}
