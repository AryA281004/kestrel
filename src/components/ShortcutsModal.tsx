import { X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore.tsx';

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + K', desc: 'Open Universal Tools Search (natural language)' },
  { keys: 'Ctrl / Cmd + V', desc: 'Paste image or text directly into Workspace' },
  { keys: 'Ctrl / Cmd + J', desc: 'Toggle Light / Dark appearance' },
  { keys: 'Alt + 1', desc: 'Go to Conversion Workspace' },
  { keys: 'Alt + 2', desc: 'Go to Universal Tools Directory' },
  { keys: 'Alt + 3', desc: 'Go to File Editor' },
  { keys: 'Alt + 4', desc: 'Go to History & Settings' },
  { keys: '?', desc: 'Open or close keyboard shortcuts' },
  { keys: 'Esc', desc: 'Close active preview, search, or mega-menu' },
];

export function ShortcutsModal() {
  const { shortcutsOpen, setShortcutsOpen } = useAppStore();
  if (!shortcutsOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => setShortcutsOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#E4E6EB] bg-white p-6 dark:border-[#232836] dark:bg-[#12151C]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E4E6EB] pb-3 dark:border-[#232836]">
          <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#F3F4F6]">
            Keyboard Shortcuts
          </h2>
          <button
            type="button"
            onClick={() => setShortcutsOpen(false)}
            aria-label="Close shortcuts dialog"
            className="rounded-lg p-1.5 text-[#5A6270] hover:bg-[#F3F4F6] dark:text-[#9CA3AF] dark:hover:bg-[#1B202C]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-4 divide-y divide-[#F1F3F5] text-sm dark:divide-[#1B202C]">
          {SHORTCUTS.map((s) => (
            <li key={s.keys} className="flex items-center justify-between gap-4 py-2.5">
              <span className="text-[#374151] dark:text-[#D1D5DB]">{s.desc}</span>
              <kbd className="rounded border border-[#E4E6EB] bg-[#FAFAFB] px-2 py-0.5 font-mono text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0B0D11] dark:text-[#E5E7EB] whitespace-nowrap">
                {s.keys}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
