import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  ConversionJobRecord,
  ConversionPreset,
  UploadedFileRecord,
  WorkspacePreferences,
} from '../../shared/types.ts';

export const PERSONAL_OWNER_ID = 'personal_local';
export const WORKSPACE_ROOT = path.resolve('/tmp/kestrel-workspace');
export const UPLOADS_DIR = path.join(WORKSPACE_ROOT, 'uploads');
export const OUTPUTS_DIR = path.join(WORKSPACE_ROOT, 'outputs');
export const TEMP_DIR = path.join(WORKSPACE_ROOT, 'temp');
const STATE_FILE = path.join(WORKSPACE_ROOT, 'state.json');

export interface PersistedState {
  preferences: WorkspacePreferences;
  files: Record<string, UploadedFileRecord & { diskPath: string }>;
  jobs: Record<string, ConversionJobRecord>;
  presets: ConversionPreset[];
}

const DEFAULT_PREFERENCES: WorkspacePreferences = {
  retentionMinutes: 1440, // 24 hours default for personal use
  autoDeleteAfterDownload: false,
};

const DEFAULT_PRESETS: ConversionPreset[] = [
  {
    id: 'preset-web-webp',
    ownerId: 'global',
    name: 'Web Optimized WEBP',
    description: 'Convert images to 82% quality WEBP and strip EXIF GPS data.',
    category: 'image',
    inputFormat: 'png',
    outputFormat: 'webp',
    operation: 'convert',
    options: { quality: 82, stripMetadata: true, width: 1920 },
    createdAt: new Date().toISOString(),
  },
  {
    id: 'preset-pdf-ebook',
    ownerId: 'global',
    name: 'Compact eBook PDF',
    description: 'Ghostscript 150 DPI optimization for lightweight sharing.',
    category: 'pdf',
    inputFormat: 'pdf',
    outputFormat: 'pdf',
    operation: 'compress',
    options: { preset: 'ebook' },
    createdAt: new Date().toISOString(),
  },
  {
    id: 'preset-audio-podcast',
    ownerId: 'global',
    name: 'Podcast MP3 (Normalized)',
    description: '128 kbps mono MP3 with EBU R128 loudness normalization.',
    category: 'audio',
    inputFormat: 'wav',
    outputFormat: 'mp3',
    operation: 'convert',
    options: { bitrate: '128k', sampleRate: '44100', channels: '1', normalize: true },
    createdAt: new Date().toISOString(),
  },
  {
    id: 'preset-json-yaml',
    ownerId: 'global',
    name: 'Clean Config YAML',
    description: 'Convert JSON payloads to 2-space indented YAML configs.',
    category: 'data',
    inputFormat: 'json',
    outputFormat: 'yaml',
    operation: 'convert',
    options: { indent: 2 },
    createdAt: new Date().toISOString(),
  },
];

export function ensureWorkspaceDirs(): void {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

export function safeResolvePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolved = path.resolve(resolvedBase, ...segments);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked.');
  }
  return resolved;
}

export function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(name).replace(/[\r\n\0"\\/:*?<>|]/g, '_').trim();
  return base.length > 0 ? base.slice(0, 180) : 'kestrel-output';
}

class WorkspaceStore {
  public state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;
  private janitorTimer: NodeJS.Timeout | null = null;

  constructor() {
    ensureWorkspaceDirs();
    this.state = this.loadState();
  }

  private loadState(): PersistedState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        const files: PersistedState['files'] = {};
        if (parsed.files) {
          for (const [id, rec] of Object.entries(parsed.files)) {
            files[id] = { ...rec, ownerId: PERSONAL_OWNER_ID };
          }
        }
        const jobs: PersistedState['jobs'] = {};
        if (parsed.jobs) {
          for (const [id, job] of Object.entries(parsed.jobs)) {
            jobs[id] = { ...job, ownerId: PERSONAL_OWNER_ID };
          }
        }
        const presets =
          Array.isArray(parsed.presets) && parsed.presets.length > 0
            ? parsed.presets.map((p) => (p.ownerId === 'global' ? p : { ...p, ownerId: PERSONAL_OWNER_ID }))
            : [...DEFAULT_PRESETS];
        return {
          preferences: {
            retentionMinutes:
              typeof parsed.preferences?.retentionMinutes === 'number'
                ? parsed.preferences.retentionMinutes
                : DEFAULT_PREFERENCES.retentionMinutes,
            autoDeleteAfterDownload:
              typeof parsed.preferences?.autoDeleteAfterDownload === 'boolean'
                ? parsed.preferences.autoDeleteAfterDownload
                : DEFAULT_PREFERENCES.autoDeleteAfterDownload,
          },
          files,
          jobs,
          presets,
        };
      }
    } catch {
      // Fall back to clean state
    }
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      files: {},
      jobs: {},
      presets: [...DEFAULT_PRESETS],
    };
  }

  public scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistNow().catch(() => {});
    }, 150);
  }

  public async persistNow(): Promise<void> {
    ensureWorkspaceDirs();
    const tmpFile = `${STATE_FILE}.${process.pid}.tmp`;
    await fsp.writeFile(tmpFile, JSON.stringify(this.state, null, 2), 'utf8');
    await fsp.rename(tmpFile, STATE_FILE);
  }

  public registerFile(record: UploadedFileRecord, diskPath: string): UploadedFileRecord {
    this.state.files[record.id] = { ...record, diskPath };
    this.scheduleSave();
    return record;
  }

  public getFileWithDiskPath(fileId: string): (UploadedFileRecord & { diskPath: string }) | undefined {
    const rec = this.state.files[fileId];
    if (!rec) return undefined;
    if (new Date(rec.expiresAt).getTime() <= Date.now()) {
      this.deleteFile(fileId).catch(() => {});
      return undefined;
    }
    return rec;
  }

  public toPublicFile(rec: UploadedFileRecord & { diskPath?: string }): UploadedFileRecord {
    const { diskPath: _ignored, ...pub } = rec;
    return pub;
  }

  public async deleteFile(fileId: string): Promise<boolean> {
    const rec = this.state.files[fileId];
    if (!rec) return false;
    delete this.state.files[fileId];
    try {
      const safePath = safeResolvePath(WORKSPACE_ROOT, path.relative(WORKSPACE_ROOT, rec.diskPath));
      await fsp.unlink(safePath).catch(() => {});
    } catch {
      // ignore invalid path
    }
    this.scheduleSave();
    return true;
  }

  public async clearTemporaryFiles(): Promise<number> {
    const ids = Object.keys(this.state.files);
    let removed = 0;
    for (const id of ids) {
      if (await this.deleteFile(id)) removed++;
    }
    return removed;
  }

  public clearCompletedHistory(): number {
    let removed = 0;
    for (const [id, job] of Object.entries(this.state.jobs)) {
      if (job.status !== 'queued' && job.status !== 'processing') {
        delete this.state.jobs[id];
        removed++;
      }
    }
    if (removed > 0) this.scheduleSave();
    return removed;
  }

  public startJanitor(): void {
    if (this.janitorTimer) return;
    this.janitorTimer = setInterval(() => {
      this.runCleanup().catch(() => {});
    }, 60_000);
    this.janitorTimer.unref();
  }

  public async runCleanup(): Promise<number> {
    const now = Date.now();
    let purged = 0;
    for (const [id, rec] of Object.entries(this.state.files)) {
      if (new Date(rec.expiresAt).getTime() <= now) {
        await this.deleteFile(id);
        purged++;
      }
    }
    if (purged > 0) this.scheduleSave();
    return purged;
  }

  public getStorageUsage(): { bytes: number; count: number } {
    let bytes = 0;
    let count = 0;
    const now = Date.now();
    for (const rec of Object.values(this.state.files)) {
      if (new Date(rec.expiresAt).getTime() > now) {
        bytes += rec.size;
        count++;
      }
    }
    return { bytes, count };
  }
}

export const workspaceStore = new WorkspaceStore();
