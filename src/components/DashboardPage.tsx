import React, { useEffect, useState } from 'react';
import {
  Download,
  Eye,
  Moon,
  RefreshCw,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes } from '../../shared/catalog.ts';
import { api } from '../api/client.ts';
import { useAppStore } from '../store/useAppStore.tsx';

type DashTab = 'history' | 'active' | 'presets' | 'settings';

function formatRetentionLabel(mins: number): string {
  if (mins < 60) return `${mins} min`;
  if (mins < 1440) {
    const hrs = Math.round(mins / 60);
    return `${hrs} hr${hrs === 1 ? '' : 's'}`;
  }
  const days = Math.round(mins / 1440);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function DashboardPage() {
  const {
    preferences,
    jobs,
    presets,
    stats,
    theme,
    toggleTheme,
    openPreview,
    refreshWorkspace,
    savePreferences,
    showToast,
    navigate,
  } = useAppStore();

  const [tab, setTab] = useState<DashTab>('history');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Personal workspace preferences state
  const [retentionMins, setRetentionMins] = useState<number>(preferences.retentionMinutes);
  const [autoDeletePref, setAutoDeletePref] = useState<boolean>(preferences.autoDeleteAfterDownload);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  useEffect(() => {
    setRetentionMins(preferences.retentionMinutes);
    setAutoDeletePref(preferences.autoDeleteAfterDownload);
  }, [preferences.retentionMinutes, preferences.autoDeleteAfterDownload]);

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'processing');
  const filteredJobs = jobs.filter((j) => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      j.inputFileNames.some((n) => n.toLowerCase().includes(q)) ||
      (j.outputFileName || '').toLowerCase().includes(q) ||
      j.inputFormat.includes(q) ||
      j.outputFormat.includes(q)
    );
  });

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      await savePreferences({
        retentionMinutes: retentionMins,
        autoDeleteAfterDownload: autoDeletePref,
      });
      showToast('Personal workspace preferences saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleCleanTempFiles = async () => {
    setCleaning(true);
    try {
      const res = await api.clearTempFiles();
      await refreshWorkspace();
      showToast(
        res.removed > 0
          ? `Removed ${res.removed} temporary file${res.removed === 1 ? '' : 's'} from local disk.`
          : 'No temporary files to clean.',
        'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clean temporary files.', 'error');
    } finally {
      setCleaning(false);
    }
  };

  const handleClearHistory = async () => {
    setCleaning(true);
    try {
      const res = await api.clearHistory();
      await refreshWorkspace();
      showToast(
        res.removed > 0
          ? `Cleared ${res.removed} completed history item${res.removed === 1 ? '' : 's'}.`
          : 'History is already empty.',
        'info'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear history.', 'error');
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E6EB] pb-5 dark:border-[#232836]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#111318] dark:text-[#F3F4F6]">
            History & Settings
          </h1>
          <p className="mt-1 text-sm text-[#5A6270] dark:text-[#9CA3AF]">
            Personal local workspace · Unlimited conversions · All files stay on this instance
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs font-medium text-[#111318] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6]"
          >
            {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
          </button>
          <button
            type="button"
            onClick={() => navigate('workspace')}
            className="inline-flex h-9 items-center rounded-lg bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#1E40AF]"
          >
            New Conversion
          </button>
        </div>
      </div>

      {/* Personal Workspace KPI Strip (Flat hairline-divided metrics, tabular numerals) */}
      <div className="mt-6 grid grid-cols-2 divide-y divide-[#E4E6EB] rounded-xl border border-[#E4E6EB] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-[#232836] dark:border-[#232836] dark:bg-[#12151C]">
        <div className="p-5">
          <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">Total Conversions</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#111318] dark:text-[#F3F4F6]">
            {stats?.totalConversions ?? 0}
          </p>
          <p className="mt-0.5 font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#8B93A1]">
            {stats?.completedConversions ?? 0} completed · {stats?.activeJobs ?? 0} active
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">Space Saved</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80]">
            {formatBytes(stats?.totalBytesSaved ?? 0)}
          </p>
          <p className="mt-0.5 text-xs text-[#5A6270] dark:text-[#8B93A1]">Net compression reduction</p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">Local Temp Files</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#111318] dark:text-[#F3F4F6]">
            {formatBytes(stats?.storageUsedBytes ?? 0)}
          </p>
          <p className="mt-0.5 font-mono text-xs text-[#5A6270] tabular-nums dark:text-[#8B93A1]">
            {stats?.tempFileCount ?? 0} file{(stats?.tempFileCount ?? 0) === 1 ? '' : 's'} retained
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#5A6270] dark:text-[#9CA3AF]">Auto-Cleanup</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#111318] dark:text-[#F3F4F6]">
            {formatRetentionLabel(preferences.retentionMinutes)}
          </p>
          <p className="mt-0.5 text-xs text-[#5A6270] dark:text-[#8B93A1]">
            {preferences.autoDeleteAfterDownload ? 'Auto-deletes after download' : 'Manual or timed sweep'}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-6 flex flex-wrap gap-1.5 border-b border-[#E4E6EB] pb-3 dark:border-[#232836]" role="tablist">
        {[
          { id: 'history' as const, label: `Conversion History (${jobs.length})` },
          { id: 'active' as const, label: `Active Jobs (${activeJobs.length})` },
          { id: 'presets' as const, label: `Saved Presets (${presets.length})` },
          { id: 'settings' as const, label: 'Preferences & Cleanup' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === item.id
                ? 'bg-[#1D4ED8] text-white dark:bg-[#2563EB]'
                : 'text-[#4B5563] hover:bg-[#F3F4F6] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* HISTORY TAB */}
      {tab === 'history' && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search history by filename or format..."
              className="h-9 w-72 rounded-lg border border-[#E4E6EB] bg-white px-3 text-xs text-[#111318] placeholder-[#9CA3AF] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F3F4F6] dark:placeholder-[#6B7280]"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {['all', 'completed', 'failed', 'cancelled'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium capitalize ${
                    statusFilter === st
                      ? 'bg-[#111318] text-white dark:bg-[#F3F4F6] dark:text-[#111318]'
                      : 'border border-[#E4E6EB] bg-white text-[#5A6270] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#9CA3AF]'
                  }`}
                >
                  {st}
                </button>
              ))}
              {jobs.length > 0 && (
                <button
                  type="button"
                  disabled={cleaning}
                  onClick={handleClearHistory}
                  className="ml-2 rounded-md border border-[#E4E6EB] bg-white px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 dark:border-[#232836] dark:bg-[#12151C] dark:text-[#F87171] dark:hover:bg-[#2A1215]"
                >
                  Clear History
                </button>
              )}
            </div>
          </div>

          {filteredJobs.length === 0 ? (
            <div className="rounded-xl border border-[#E4E6EB] bg-white p-10 text-center dark:border-[#232836] dark:bg-[#12151C]">
              <p className="text-sm font-medium text-[#111318] dark:text-[#F3F4F6]">No conversion jobs recorded yet</p>
              <button
                type="button"
                onClick={() => navigate('workspace')}
                className="mt-3 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white"
              >
                Convert Your First File
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E4E6EB] bg-white dark:border-[#232836] dark:bg-[#12151C]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E4E6EB] bg-[#FAFAFB] text-[#5A6270] dark:border-[#232836] dark:bg-[#0E1117] dark:text-[#9CA3AF]">
                  <tr>
                    <th className="px-4 py-3 font-medium">File</th>
                    <th className="px-4 py-3 font-medium">Conversion</th>
                    <th className="px-4 py-3 text-right font-medium">Size Delta</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F5] dark:divide-[#1B202C]">
                  {filteredJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-[#FAFAFB] dark:hover:bg-[#161B26]">
                      <td className="px-4 py-3">
                        <p className="max-w-[240px] truncate font-medium text-[#111318] dark:text-[#F3F4F6]">
                          {job.outputFileName || job.inputFileNames[0]}
                        </p>
                        <p className="font-mono text-[11px] text-[#5A6270] dark:text-[#8B93A1]">
                          {new Date(job.createdAt).toLocaleString()}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#374151] dark:text-[#D1D5DB]">
                        {job.inputFormat.toUpperCase()} → {job.outputFormat.toUpperCase()}
                        <span className="ml-1.5 text-[#5A6270] dark:text-[#8B93A1]">({job.operation})</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#374151] dark:text-[#D1D5DB]">
                        {formatBytes(job.inputSize)} → {job.outputSize !== undefined ? formatBytes(job.outputSize) : '—'}
                      </td>
                      <td className="px-4 py-3 font-medium capitalize">
                        <span
                          className={
                            job.status === 'completed'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : job.status === 'failed'
                                ? 'text-[#B91C1C] dark:text-[#F87171]'
                                : 'text-[#5A6270] dark:text-[#9CA3AF]'
                          }
                        >
                          {job.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {job.status === 'completed' && job.outputFileId && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPreview(job.outputFileId!, job)}
                                aria-label={`Preview ${job.outputFileName}`}
                                className="rounded border border-[#E4E6EB] p-1.5 hover:bg-[#F3F4F6] dark:border-[#2A3142]"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  api
                                    .downloadFile(job.outputFileId!, job.outputFileName || 'output')
                                    .catch((err) => showToast(err instanceof Error ? err.message : 'Download expired.', 'error'))
                                }
                                aria-label={`Download ${job.outputFileName}`}
                                className="rounded border border-[#E4E6EB] p-1.5 hover:bg-[#F3F4F6] dark:border-[#2A3142]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          {(job.status === 'failed' || job.status === 'cancelled') && (
                            <button
                              type="button"
                              onClick={async () => {
                                await api.retryJob(job.id);
                                await refreshWorkspace();
                              }}
                              aria-label={`Retry ${job.id}`}
                              className="rounded border border-[#E4E6EB] p-1.5 hover:bg-[#F3F4F6] dark:border-[#2A3142]"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ACTIVE JOBS TAB */}
      {tab === 'active' && (
        <div className="mt-5 space-y-3">
          {activeJobs.length === 0 ? (
            <div className="rounded-xl border border-[#E4E6EB] bg-white p-10 text-center text-sm text-[#5A6270] dark:border-[#232836] dark:bg-[#12151C] dark:text-[#9CA3AF]">
              No active jobs currently executing.
            </div>
          ) : (
            activeJobs.map((job) => (
              <div
                key={job.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-[#E4E6EB] bg-white p-4 dark:border-[#232836] dark:bg-[#12151C]"
              >
                <div className="flex-1">
                  <p className="text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                    {job.inputFileNames[0]} ({job.inputFormat.toUpperCase()} → {job.outputFormat.toUpperCase()})
                  </p>
                  <p className="mt-0.5 text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                    {job.stage} · {job.progress}%
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.cancelJob(job.id);
                    await refreshWorkspace();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E4E6EB] px-3 py-1.5 text-xs font-medium text-[#B91C1C] dark:border-[#2A3142] dark:text-[#F87171]"
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* PRESETS TAB */}
      {tab === 'presets' && (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {presets.map((preset) => (
            <div
              key={preset.id}
              className="flex flex-col justify-between rounded-xl border border-[#E4E6EB] bg-white p-5 dark:border-[#232836] dark:bg-[#12151C]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[#111318] dark:text-[#F3F4F6]">
                    {preset.name}
                  </h3>
                  {preset.ownerId !== 'global' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deletePreset(preset.id);
                        await refreshWorkspace();
                        showToast('Deleted custom preset.', 'info');
                      }}
                      aria-label={`Delete preset ${preset.name}`}
                      className="text-[#5A6270] hover:text-[#B91C1C]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#5A6270] dark:text-[#9CA3AF]">{preset.description}</p>
                <p className="mt-2 font-mono text-xs text-[#374151] dark:text-[#D1D5DB]">
                  {preset.inputFormat.toUpperCase()} → {preset.outputFormat.toUpperCase()} · {preset.operation}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('workspace')}
                className="mt-4 self-start text-xs font-semibold text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
              >
                Use in Workspace →
              </button>
            </div>
          ))}
        </div>
      )}

      {/* PREFERENCES & CLEANUP TAB */}
      {tab === 'settings' && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleSaveSettings}
            className="space-y-4 rounded-xl border border-[#E4E6EB] bg-white p-6 dark:border-[#232836] dark:bg-[#12151C]"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
                Retention & Defaults
              </h2>
              <p className="mt-1 text-xs text-[#5A6270] dark:text-[#9CA3AF]">
                Saved directly to your local workspace—no account required.
              </p>
            </div>

            <div>
              <label htmlFor="ret-select" className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Keep temporary uploads & converted files for
              </label>
              <select
                id="ret-select"
                value={retentionMins}
                onChange={(e) => setRetentionMins(Number(e.target.value))}
                className="mt-1 h-10 w-full rounded-lg border border-[#E4E6EB] bg-[#FAFAFB] px-3 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6]"
              >
                <option value={60}>1 hour</option>
                <option value={360}>6 hours</option>
                <option value={1440}>24 hours (default)</option>
                <option value={10080}>7 days</option>
                <option value={43200}>30 days</option>
              </select>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#374151] dark:text-[#D1D5DB]">
              <input
                type="checkbox"
                checked={autoDeletePref}
                onChange={(e) => setAutoDeletePref(e.target.checked)}
                className="h-4 w-4 accent-[#1D4ED8]"
              />
              Automatically delete output files immediately after download
            </label>

            <button
              type="submit"
              disabled={savingPrefs}
              className="rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
            >
              {savingPrefs ? 'Saving...' : 'Save Preferences'}
            </button>
          </form>

          <div className="flex flex-col justify-between space-y-5 rounded-xl border border-[#E4E6EB] bg-white p-6 dark:border-[#232836] dark:bg-[#12151C]">
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
                Local Storage Maintenance
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#5A6270] dark:text-[#9CA3AF]">
                Currently storing {stats?.tempFileCount ?? 0} temporary file{(stats?.tempFileCount ?? 0) === 1 ? '' : 's'} ({formatBytes(stats?.storageUsedBytes ?? 0)}) in your isolated local workspace. Uploaded files are inspected for safety and swept automatically when expired.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 border-t border-[#E4E6EB] pt-4 dark:border-[#232836]">
              <button
                type="button"
                disabled={cleaning || (stats?.tempFileCount ?? 0) === 0}
                onClick={handleCleanTempFiles}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E6EB] bg-white px-4 py-2 text-xs font-medium text-[#111318] hover:bg-[#F3F4F6] disabled:opacity-50 dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#F3F4F6] dark:hover:bg-[#1B202C]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clean Temporary Files
              </button>
              <button
                type="button"
                disabled={cleaning || jobs.length === 0}
                onClick={handleClearHistory}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#FEE2E2] disabled:opacity-50 dark:border-[#7F1D1D] dark:bg-[#2A1215] dark:text-[#FCA5A5]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Conversion History
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
