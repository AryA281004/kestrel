import { AppProvider, useAppStore } from './store/useAppStore.tsx';
import { TopBar } from './components/TopBar.tsx';
import { HomePage } from './components/HomePage.tsx';
import { ToolWorkspacePage } from './components/ToolWorkspacePage.tsx';
import { WorkspacePage } from './components/WorkspacePage.tsx';
import { FileEditorPage } from './components/FileEditorPage.tsx';
import { ToolsDirectoryPage } from './components/ToolsDirectoryPage.tsx';
import { DashboardPage } from './components/DashboardPage.tsx';
import { PreviewModal } from './components/PreviewModal.tsx';
import { ShortcutsModal } from './components/ShortcutsModal.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';

function AppShell() {
  const { page, toast } = useAppStore();

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] dark:bg-[#090C12] dark:text-[#F1F5F9]">
      <TopBar />
      <main>
        {page === 'home' && <HomePage />}
        {page === 'tool' && <ToolWorkspacePage />}
        {page === 'workspace' && <WorkspacePage />}
        {page === 'editor' && <FileEditorPage />}
        {page === 'tools' && <ToolsDirectoryPage />}
        {page === 'dashboard' && <DashboardPage />}
      </main>

      <PreviewModal />
      <ShortcutsModal />
      <GlobalSearchModal />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 left-5 z-50 max-w-md rounded-xl border px-4 py-3 text-xs font-medium shadow-md ${
            toast.type === 'error'
              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#2A1215] dark:text-[#FCA5A5]'
              : toast.type === 'success'
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] dark:border-[#14532D] dark:bg-[#052E16] dark:text-[#86EFAC]'
                : 'border-[#E4E6EB] bg-white text-[#111318] dark:border-[#2A3142] dark:bg-[#12151C] dark:text-[#F3F4F6]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
