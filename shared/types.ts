export type FormatCategory =
  | 'pdf'
  | 'document'
  | 'image'
  | 'spreadsheet'
  | 'presentation'
  | 'audio'
  | 'video'
  | 'archive'
  | 'ebook'
  | 'text'
  | 'data'
  | 'model3d';

export type SupportLevel = 'production' | 'experimental' | 'unsupported';

export interface FormatMetadata {
  ext: string;
  label: string;
  category: FormatCategory;
  mimeTypes: string[];
  description: string;
  canInput: boolean;
  canOutput: boolean;
  supportLevel: SupportLevel;
  engineNote?: string;
}

export interface OptionDefinition {
  key: string;
  label: string;
  type: 'select' | 'number' | 'boolean' | 'text' | 'range';
  defaultValue: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  description?: string;
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  category: FormatCategory;
  /** Purpose column heading in mega-menu & directory (e.g. 'Organize PDF', 'Convert Images', 'PDF Intelligence') */
  group: string;
  /** Semantic icon key mapped to Lucide icons */
  icon: string;
  inputFormats: string[];
  outputFormat: string;
  operation?: string;
  engine: string;
  supportLevel: SupportLevel;
  lossWarning?: string;
  popular?: boolean;
  recommended?: boolean;
  recentlyAdded?: boolean;
  multiFile?: boolean;
  /** Natural-language search intents, synonyms, and outcome phrases */
  keywords?: string[];
  /** Default options pre-applied when launching this tool directly */
  defaultOptions?: Record<string, string | number | boolean>;
  options?: OptionDefinition[];
}

export interface UploadedFileRecord {
  id: string;
  originalName: string;
  detectedFormat: string;
  category: FormatCategory | 'unknown';
  mimeType: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  expiresAt: string;
  metadata: Record<string, string | number | boolean | undefined>;
  ownerId: string;
  suggestedOutputs: string[];
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';

export interface ConversionJobRecord {
  id: string;
  batchId?: string;
  ownerId: string;
  inputFileIds: string[];
  inputFileNames: string[];
  inputFormat: string;
  outputFormat: string;
  operation: string;
  engine: string;
  options: Record<string, string | number | boolean | undefined>;
  status: JobStatus;
  progress: number;
  stage: string;
  priority: 'normal' | 'high';
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  inputSize: number;
  outputSize?: number;
  compressionRatio?: number;
  outputFileId?: string;
  outputFileName?: string;
  outputMimeType?: string;
  warnings: string[];
  error?: string;
  autoDeleteAfterDownload?: boolean;
  retentionMinutes: number;
  retries: number;
}

export interface ConversionPreset {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  category: FormatCategory;
  inputFormat: string;
  outputFormat: string;
  operation: string;
  options: Record<string, string | number | boolean | undefined>;
  createdAt: string;
}

export interface WorkspacePreferences {
  retentionMinutes: number;
  autoDeleteAfterDownload: boolean;
}

export interface WorkspaceStats {
  totalConversions: number;
  completedConversions: number;
  failedConversions: number;
  activeJobs: number;
  totalBytesSaved: number;
  storageUsedBytes: number;
  tempFileCount: number;
  retentionMinutes: number;
  autoDeleteAfterDownload: boolean;
}
