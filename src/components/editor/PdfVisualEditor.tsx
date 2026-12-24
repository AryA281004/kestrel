import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  Eraser,
  Eye,
  FilePlus2,
  FileText,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  Minus,
  MousePointer,
  PanelLeft,
  PenTool,
  Play,
  Redo2,
  Replace,
  RotateCw,
  Search,
  Shapes,
  Square,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import fontkit from '@pdf-lib/fontkit';
import {
  LineCapStyle,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
} from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { formatBytes } from '../../../shared/catalog.ts';
import { parsePdfFontSpec } from '../../../shared/fontResolver.ts';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import { api } from '../../api/client.ts';
import { useAppStore } from '../../store/useAppStore.tsx';
import { fetchResolvedPdfFont, getCachedResolvedPdfFont } from '../../utils/pdfFontCache.ts';
import {
  pruneUnusedPageFonts,
  suppressOriginalPdfTextInPage,
  type PdfShiftBlockTarget,
} from '../../utils/pdfStreamEditor.ts';
import {
  createInitialPdfPages,
  deletePdfPage,
  duplicatePdfPage,
  insertBlankPdfPage,
  movePdfPage,
  rotateNormalizedPoint90Cw,
  rotateNormalizedRect90Cw,
  rotatePdfPage,
  sanitizeWinAnsiText,
  visualNormRectToPdfRect,
  visualNormToPdfPoint,
  type PdfEditableTextBlock,
  type PdfPageItem,
  type PdfStandardFamily,
} from '../../utils/quickEditorUtils.ts';
import { SejdaPageCanvas } from './SejdaPageCanvas.tsx';
import { SejdaSignatureModal } from './SejdaSignatureModal.tsx';
import {
  isOverrideModified,
  type PdfAnnotation,
  type PdfExistingTextOverride,
  type SavedSignatureStamp,
  type SejdaAnnotateKind,
  type SejdaFormKind,
  type SejdaShapeKind,
  type SejdaTool,
} from './sejdaPdfTypes.ts';

interface PdfVisualEditorProps {
  activeFile: UploadedFileRecord | null;
  onUploadPdf: () => void;
  onFileUpdated: (fileId: string) => void;
}

interface EditorSnapshot {
  annotations: PdfAnnotation[];
  textOverrides: PdfExistingTextOverride[];
}

function hexToPdfRgb(hex: string) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return rgb(0.06, 0.09, 0.16);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0);
}

function rotatePngDataUrl90Cw(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalHeight || 1;
      c.height = img.naturalWidth || 1;
      const ctx = c.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function PdfThumbnailCanvas({
  pdfDoc,
  sourcePageNumber,
  rotationDeg,
}: {
  pdfDoc: PDFDocumentProxy | null;
  sourcePageNumber: number;
  rotationDeg: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (sourcePageNumber === 0) {
      const swap = rotationDeg % 180 !== 0;
      canvas.width = swap ? 105 : 80;
      canvas.height = swap ? 80 : 105;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    if (!pdfDoc) return;
    let active = true;
    (async () => {
      try {
        const page = await pdfDoc.getPage(Math.min(sourcePageNumber, pdfDoc.numPages));
        const rot = (((page.rotate || 0) + rotationDeg) % 360 + 360) % 360;
        const viewport = page.getViewport({ scale: 0.16, rotation: rot });
        if (!active) return;
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }
      } catch {
        // ignore thumbnail render cancellation
      }
    })();
    return () => {
      active = false;
    };
  }, [pdfDoc, sourcePageNumber, rotationDeg]);

  return (
    <canvas
      ref={canvasRef}
      className="h-14 w-auto max-w-[50px] shrink-0 rounded border border-[#CBD5E1] bg-white shadow-2xs dark:border-[#334155]"
    />
  );
}

export function PdfVisualEditor({
  activeFile,
  onUploadPdf,
  onFileUpdated,
}: PdfVisualEditorProps) {
  const { refreshWorkspace, openPreview, showToast } = useAppStore();

  const [pdfBytes, setPdfBytes] = useState<ArrayBuffer | null>(null);
  const [pdfJsDoc, setPdfJsDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pages, setPages] = useState<PdfPageItem[]>([]);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [showThumbnails, setShowThumbnails] = useState(false);
  const [showMoreDrawer, setShowMoreDrawer] = useState(false);
  const [openToolbarMenu, setOpenToolbarMenu] = useState<
    'text' | 'form' | 'image' | 'sign' | 'annotate' | 'shape' | null
  >(null);
  const [lastSavedRecord, setLastSavedRecord] = useState<{
    id: string;
    name: string;
    pages: number;
  } | null>(null);
  const justSavedFileIdRef = useRef<string | null>(null);

  // Sejda defaults to Text tool so clicking any existing PDF text edits it immediately
  const [tool, setTool] = useState<SejdaTool>('text');
  const [annotateKind, setAnnotateKind] = useState<SejdaAnnotateKind>('highlight');
  const [shapeKind, setShapeKind] = useState<SejdaShapeKind>('rect');
  const [formKind, setFormKind] = useState<SejdaFormKind>('form-text');

  const [strokeColor, setStrokeColor] = useState('#0F172A');
  const [fontFamily, setFontFamily] = useState<PdfStandardFamily>('helvetica');
  const [fontBold, setFontBold] = useState(false);
  const [fontItalic, setFontItalic] = useState(false);
  const [fontSize, setFontSize] = useState(14);
  const [penSize, setPenSize] = useState(3);

  const [pendingStamp, setPendingStamp] = useState<{ dataUrl: string; aspect: number } | null>(null);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignatureStamp[]>([]);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);

  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [textOverrides, setTextOverrides] = useState<PdfExistingTextOverride[]>([]);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);

  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [activeBlockEdit, setActiveBlockEdit] = useState<{ pageId: string; blockId: string } | null>(null);
  const [activeTextAnnId, setActiveTextAnnId] = useState<string | null>(null);

  // Find & Replace across extracted PDF text blocks
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceValue, setReplaceValue] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [extractedByPage, setExtractedByPage] = useState<Record<string, PdfEditableTextBlock[]>>({});

  // Server PDF Actions drawer
  const [backendOp, setBackendOp] = useState<'watermark' | 'compress' | 'metadata' | 'convert'>('watermark');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfAuthor, setPdfAuthor] = useState('');
  const [convertTarget, setConvertTarget] = useState('docx');
  const [processing, setProcessing] = useState(false);

  const stampInputRef = useRef<HTMLInputElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const closeMenu = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenToolbarMenu(null);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenToolbarMenu(null);
    };
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

  useEffect(() => {
    if (!activeFile || activeFile.detectedFormat !== 'pdf') {
      setLoadingPdf(false);
      setPdfBytes(null);
      setPdfJsDoc(null);
      setPages([]);
      setAnnotations([]);
      setTextOverrides([]);
      setUndoStack([]);
      setRedoStack([]);
      setExtractedByPage({});
      setSelectedAnnId(null);
      setActiveBlockEdit(null);
      setActiveTextAnnId(null);
      setLastSavedRecord(null);
      return;
    }

    if (justSavedFileIdRef.current !== activeFile.id) {
      setLastSavedRecord(null);
    }

    let cancelled = false;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    setLoadingPdf(true);
    setPdfJsDoc(null);
    setPages([]);
    setAnnotations([]);
    setTextOverrides([]);
    setUndoStack([]);
    setRedoStack([]);
    setExtractedByPage({});
    setSelectedAnnId(null);
    setActiveBlockEdit(null);
    setActiveTextAnnId(null);

    (async () => {
      try {
        setPdfTitle(String(activeFile.metadata.title || ''));
        setPdfAuthor(String(activeFile.metadata.author || ''));
        const blob = await api.fetchRawBlob(activeFile.id);
        const bytes = await blob.arrayBuffer();
        if (cancelled) return;
        setPdfBytes(bytes);
        setSelectedPageIdx(0);
        setTool('text');

        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url
        ).toString();
        const task = pdfjs.getDocument({ data: bytes.slice(0), fontExtraProperties: true });
        loadingTask = task;
        const doc = await task.promise;
        if (cancelled) {
          void task.destroy();
          return;
        }
        setPdfJsDoc(doc);
        setPages(createInitialPdfPages(doc.numPages));
        setLoadingPdf(false);
      } catch (err) {
        if (!cancelled) {
          setLoadingPdf(false);
          showToast(err instanceof Error ? err.message : 'Unable to load PDF.', 'error');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [activeFile, showToast]);

  const pushSnapshot = useCallback(
    (snap: EditorSnapshot) => {
      setUndoStack((prev) => [...prev.slice(-29), snap]);
      setRedoStack([]);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, { annotations, textOverrides }]);
      setAnnotations(last.annotations);
      setTextOverrides(last.textOverrides);
      setSelectedAnnId(null);
      setActiveBlockEdit(null);
      setActiveTextAnnId(null);
      return prev.slice(0, -1);
    });
  }, [annotations, textOverrides]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, { annotations, textOverrides }]);
      setAnnotations(next.annotations);
      setTextOverrides(next.textOverrides);
      setSelectedAnnId(null);
      setActiveBlockEdit(null);
      setActiveTextAnnId(null);
      return prev.slice(0, -1);
    });
  }, [annotations, textOverrides]);

  // Keyboard shortcuts: Delete selected item, Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (!inInput && selectedAnnId && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        pushSnapshot({ annotations, textOverrides });
        setAnnotations((prev) => prev.filter((a) => a.id !== selectedAnnId));
        setSelectedAnnId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedAnnId, annotations, textOverrides, pushSnapshot, handleUndo, handleRedo]);

  const handleExtractedBlocks = useCallback((pageId: string, blocks: PdfEditableTextBlock[]) => {
    setExtractedByPage((prev) => {
      if (prev[pageId]?.length === blocks.length && prev[pageId]?.[0]?.id === blocks[0]?.id) {
        return prev;
      }
      return { ...prev, [pageId]: blocks };
    });
  }, []);

  const handleAddAnnotation = useCallback(
    (ann: PdfAnnotation) => {
      pushSnapshot({ annotations, textOverrides });
      setAnnotations((prev) => [...prev, ann]);
    },
    [annotations, textOverrides, pushSnapshot]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, updater: (ann: PdfAnnotation) => PdfAnnotation, recordHistory = true) => {
      if (recordHistory) {
        pushSnapshot({ annotations, textOverrides });
      }
      setAnnotations((prev) => prev.map((a) => (a.id === id ? updater(a) : a)));
    },
    [annotations, textOverrides, pushSnapshot]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      pushSnapshot({ annotations, textOverrides });
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
      setSelectedAnnId((cur) => (cur === id ? null : cur));
      setActiveTextAnnId((cur) => (cur === id ? null : cur));
    },
    [annotations, textOverrides, pushSnapshot]
  );

  const handleUpsertOverride = useCallback((override: PdfExistingTextOverride) => {
    const cached = getCachedResolvedPdfFont({
      rawFontName: override.rawFontName,
      fallbackFamily: override.fontFamily,
      weight: override.fontWeight,
      italic: override.italic,
    });

    const immediate: PdfExistingTextOverride = cached
      ? {
          ...override,
          resolvedFontCss: cached.cssFamily,
          resolvedFontLabel: cached.label,
          resolvedFontSource: cached.source,
          fontLoading: false,
        }
      : override;

    setTextOverrides((prev) => {
      const idx = prev.findIndex((o) => o.pageId === immediate.pageId && o.blockId === immediate.blockId);
      if (idx === -1) return [...prev, immediate];
      const next = [...prev];
      next[idx] = immediate;
      return next;
    });

    if (!cached) {
      const targetPageId = override.pageId;
      const targetBlockId = override.blockId;
      const reqRawName = override.rawFontName;
      const reqWeight = override.fontWeight;
      const reqItalic = override.italic;

      void fetchResolvedPdfFont({
        rawFontName: reqRawName,
        fallbackFamily: override.fontFamily,
        weight: reqWeight,
        italic: reqItalic,
      })
        .then((resolved) => {
          setTextOverrides((prev) =>
            prev.map((cur) => {
              if (cur.pageId !== targetPageId || cur.blockId !== targetBlockId) return cur;
              if (
                cur.rawFontName !== reqRawName ||
                cur.fontWeight !== reqWeight ||
                cur.italic !== reqItalic
              ) {
                return cur;
              }
              return {
                ...cur,
                resolvedFontCss: resolved.cssFamily,
                resolvedFontLabel: resolved.label,
                resolvedFontSource: resolved.source,
                fontLoading: false,
              };
            })
          );
        })
        .catch(() => {
          setTextOverrides((prev) =>
            prev.map((cur) =>
              cur.pageId === targetPageId && cur.blockId === targetBlockId
                ? { ...cur, fontLoading: false }
                : cur
            )
          );
        });
    }
  }, []);

  const handleRemoveOverride = useCallback((pageId: string, blockId: string) => {
    setTextOverrides((prev) => prev.filter((o) => !(o.pageId === pageId && o.blockId === blockId)));
  }, []);

  const handleStampFilePicked = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        off.width = Math.max(1, Math.round((img.naturalWidth || 200) * scale));
        off.height = Math.max(1, Math.round((img.naturalHeight || 200) * scale));
        const ctx = off.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, off.width, off.height);
        const pngDataUrl = off.toDataURL('image/png');
        setPendingStamp({
          dataUrl: pngDataUrl,
          aspect: off.width / Math.max(1, off.height),
        });
        setTool('image');
        showToast('Image ready — click anywhere on a page to place and resize it.', 'info');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleRotatePageWithItems = useCallback(
    (idx: number, deltaDeg = 90) => {
      const targetId = pages[idx]?.id;
      if (!targetId) return;
      const steps = ((Math.round(deltaDeg / 90) % 4) + 4) % 4;
      const rotPt = (x: number, y: number) => {
        let p = { x, y };
        for (let i = 0; i < steps; i++) p = rotateNormalizedPoint90Cw(p.x, p.y);
        return p;
      };
      const rotRect = (r: { x: number; y: number; w: number; h: number }) => {
        let cur = r;
        for (let i = 0; i < steps; i++) cur = rotateNormalizedRect90Cw(cur);
        return cur;
      };
      setPages((prev) => rotatePdfPage(prev, idx, deltaDeg));
      const imgRotationJobs: Promise<{ id: string; dataUrl: string }>[] = [];
      setAnnotations((prev) =>
        prev.map((a) => {
          if (a.pageId !== targetId) return a;
          if (a.kind === 'text') {
            const pt = rotPt(a.x, a.y);
            return { ...a, x: pt.x, y: pt.y };
          }
          if (a.kind === 'pen') {
            return { ...a, points: a.points.map((pt) => rotPt(pt.x, pt.y)) };
          }
          if (a.kind === 'shape') {
            if (a.shape === 'line' || a.shape === 'arrow') {
              const p1 = rotPt(a.x, a.y);
              const p2 = rotPt(a.x2, a.y2);
              return {
                ...a,
                x: p1.x,
                y: p1.y,
                x2: p2.x,
                y2: p2.y,
                w: Math.abs(p2.x - p1.x),
                h: Math.abs(p2.y - p1.y),
              };
            }
            const r = rotRect({ x: a.x, y: a.y, w: a.w, h: a.h });
            return { ...a, ...r, x2: r.x + r.w, y2: r.y + r.h };
          }
          const r = rotRect({ x: a.x, y: a.y, w: a.w, h: a.h });
          if (a.kind === 'image') {
            imgRotationJobs.push(
              (async () => {
                let url = a.dataUrl;
                for (let i = 0; i < steps; i++) url = await rotatePngDataUrl90Cw(url);
                return { id: a.id, dataUrl: url };
              })()
            );
          }
          return { ...a, ...r };
        })
      );
      // Clear extracted text overrides on rotated page so fresh rotated coordinates apply cleanly
      setTextOverrides((prev) => prev.filter((o) => o.pageId !== targetId));
      window.setTimeout(() => {
        if (imgRotationJobs.length === 0) return;
        void Promise.all(imgRotationJobs).then((rotated) => {
          const byId = new Map(rotated.map((r) => [r.id, r.dataUrl]));
          setAnnotations((prev) =>
            prev.map((a) => (a.kind === 'image' && byId.has(a.id) ? { ...a, dataUrl: byId.get(a.id)! } : a))
          );
        });
      }, 0);
    },
    [pages]
  );

  // Find & Replace match computation across all pages
  const findMatches = useMemo(() => {
    const q = findQuery.trim();
    if (!q) return [];
    const results: { pageId: string; block: PdfEditableTextBlock }[] = [];
    for (const page of pages) {
      const blocks = extractedByPage[page.id] || [];
      for (const block of blocks) {
        const currentOv = textOverrides.find((o) => o.pageId === page.id && o.blockId === block.id);
        if (currentOv?.deleted) continue;
        const sourceText = currentOv ? currentOv.text : block.originalText;
        const hit = matchCase
          ? sourceText.includes(q)
          : sourceText.toLowerCase().includes(q.toLowerCase());
        if (hit) results.push({ pageId: page.id, block });
      }
    }
    return results;
  }, [findQuery, matchCase, pages, extractedByPage, textOverrides]);

  const handleReplaceAllPdf = () => {
    const q = findQuery;
    if (!q || findMatches.length === 0) return;
    pushSnapshot({ annotations, textOverrides });
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, matchCase ? 'g' : 'gi');
    let replacedCount = 0;

    const nextOverrides = [...textOverrides];
    for (const { pageId, block } of findMatches) {
      const idx = nextOverrides.findIndex((o) => o.pageId === pageId && o.blockId === block.id);
      const curText = idx !== -1 ? nextOverrides[idx].text : block.originalText;
      const updatedText = curText.replace(regex, replaceValue);
      if (updatedText !== curText) {
        replacedCount++;
        if (idx !== -1) {
          nextOverrides[idx] = { ...nextOverrides[idx], text: updatedText, deleted: updatedText.trim() === '' };
        } else {
          nextOverrides.push({
            pageId,
            blockId: block.id,
            originalText: block.originalText,
            text: updatedText,
            origX: block.x,
            origY: block.y,
            origW: block.w,
            origH: block.h,
            origBaselineY: block.baselineY,
            origFontSizePt: block.fontSizePt,
            origFontFamily: block.fontFamily,
            origFontWeight: block.fontWeight,
            origRawFontName: block.rawFontName,
            origBold: block.bold,
            origItalic: block.italic,
            origColor: block.color,
            bgColor: block.bgColor,
            x: block.x,
            baselineY: block.baselineY,
            fontSizePt: block.fontSizePt,
            fontFamily: block.fontFamily,
            fontWeight: block.fontWeight,
            rawFontName: block.rawFontName,
            fontLoadedName: block.fontLoadedName,
            resolvedFontLabel: block.fontLabel,
            bold: block.bold,
            italic: block.italic,
            color: block.color,
            deleted: updatedText.trim() === '',
          });
        }
      }
    }

    setTextOverrides(nextOverrides);
    showToast(`Replaced "${q}" in ${replacedCount} text line${replacedCount === 1 ? '' : 's'}.`, 'success');
  };

  const handleSaveEditedPdf = async () => {
    if (!activeFile || !pdfBytes || pages.length === 0) return;
    setProcessing(true);
    try {
      const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const outDoc = await PDFDocument.create();
      outDoc.registerFontkit(fontkit);

      const fontCache: Partial<Record<string, PDFFont>> = {};
      const getPdfFont = async (family: PdfStandardFamily, bold: boolean, italic: boolean) => {
        const key = `${family}_${bold ? 'b' : 'r'}_${italic ? 'i' : 'n'}`;
        if (!fontCache[key]) {
          let std = StandardFonts.Helvetica;
          if (family === 'times') {
            std = bold && italic
              ? StandardFonts.TimesRomanBoldItalic
              : bold
              ? StandardFonts.TimesRomanBold
              : italic
              ? StandardFonts.TimesRomanItalic
              : StandardFonts.TimesRoman;
          } else if (family === 'courier') {
            std = bold && italic
              ? StandardFonts.CourierBoldOblique
              : bold
              ? StandardFonts.CourierBold
              : italic
              ? StandardFonts.CourierOblique
              : StandardFonts.Courier;
          } else {
            std = bold && italic
              ? StandardFonts.HelveticaBoldOblique
              : bold
              ? StandardFonts.HelveticaBold
              : italic
              ? StandardFonts.HelveticaOblique
              : StandardFonts.Helvetica;
          }
          fontCache[key] = await outDoc.embedFont(std);
        }
        return fontCache[key]!;
      };

      const ttfEmbedCache = new Map<string, PDFFont>();
      const embedTrueTypeSpec = async (
        rawFontName: string,
        fallbackFamily: PdfStandardFamily,
        weight: number,
        italic: boolean,
        bold: boolean
      ): Promise<PDFFont> => {
        try {
          const resolved = await fetchResolvedPdfFont({
            rawFontName,
            fallbackFamily,
            weight: bold ? Math.max(600, weight || 700) : Math.min(500, weight || 400),
            italic,
          });
          const existing = ttfEmbedCache.get(resolved.cacheKey);
          if (existing) return existing;
          const isOtf =
            resolved.ttfBytes.length >= 4 &&
            resolved.ttfBytes[0] === 0x4f &&
            resolved.ttfBytes[1] === 0x54 &&
            resolved.ttfBytes[2] === 0x54 &&
            resolved.ttfBytes[3] === 0x4f;
          const embedded = await outDoc.embedFont(resolved.ttfBytes, { subset: !isOtf });
          ttfEmbedCache.set(resolved.cacheKey, embedded);
          return embedded;
        } catch {
          return getPdfFont(fallbackFamily, bold, italic);
        }
      };

      const getEmbeddedTrueTypeFont = async (ov: PdfExistingTextOverride): Promise<PDFFont> =>
        embedTrueTypeSpec(ov.rawFontName, ov.fontFamily, ov.fontWeight, ov.italic, ov.bold);

      const encodeTextForFont = (font: PDFFont, txt: string): string => {
        try {
          font.encodeText(txt);
          return txt;
        } catch {
          return sanitizeWinAnsiText(txt);
        }
      };

      const imgCache = new Map<string, Awaited<ReturnType<typeof outDoc.embedPng>>>();
      const getEmbeddedPng = async (dataUrl: string) => {
        const existing = imgCache.get(dataUrl);
        if (existing) return existing;
        const base64 = dataUrl.split(',')[1] || '';
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const embedded = await outDoc.embedPng(bytes);
        imgCache.set(dataUrl, embedded);
        return embedded;
      };

      const usedFieldNames = new Set<string>();
      const uniqueFieldName = (base: string) => {
        const clean = (base || 'field').replace(/[^a-zA-Z0-9_]/g, '_') || 'field';
        let candidate = clean;
        let n = 1;
        while (usedFieldNames.has(candidate)) {
          candidate = `${clean}_${++n}`;
        }
        usedFieldNames.add(candidate);
        return candidate;
      };

      const sourcePageIndices = pages
        .filter((p) => p.sourcePageNumber > 0)
        .map((p) => p.sourcePageNumber - 1);
      const copiedSourcePages =
        sourcePageIndices.length > 0 ? await outDoc.copyPages(srcDoc, sourcePageIndices) : [];
      let copiedCursor = 0;

      for (const pageSpec of pages) {
        let targetPage;
        let totalRot = 0;

        if (pageSpec.sourcePageNumber === 0) {
          targetPage = outDoc.addPage([612, 792]);
          totalRot = ((pageSpec.rotationDeg % 360) + 360) % 360;
          if (totalRot !== 0) targetPage.setRotation(degrees(totalRot));
        } else {
          const copiedPage = copiedSourcePages[copiedCursor++];
          const existingRot = ((copiedPage.getRotation().angle % 360) + 360) % 360;
          totalRot = (existingRot + pageSpec.rotationDeg) % 360;
          copiedPage.setRotation(degrees(totalRot));
          outDoc.addPage(copiedPage);
          targetPage = copiedPage;
        }

        const crop = targetPage.getCropBox();
        const width = crop.width || targetPage.getSize().width;
        const height = crop.height || targetPage.getSize().height;
        const ox = crop.x || 0;
        const oy = crop.y || 0;

        // 1. Resolve replacement fonts first to measure exact rendered widths & compute same-line neighbor shifts
        const pageOverrides = textOverrides.filter(
          (o) => o.pageId === pageSpec.id && isOverrideModified(o)
        );
        const resolvedForOv = new Map<string, { font: PDFFont; encodedText: string; widthPt: number }>();
        for (const ov of pageOverrides) {
          if (!ov.deleted && ov.text.trim()) {
            const font = await getEmbeddedTrueTypeFont(ov);
            const encodedText = encodeTextForFont(font, ov.text);
            const widthPt = font.widthOfTextAtSize(encodedText, ov.fontSizePt);
            resolvedForOv.set(ov.blockId, { font, encodedText, widthPt });
          }
        }

        // Compute non-destructive horizontal shifts for untouched same-line right-hand neighbors (expand & inline shrink)
        const visW = totalRot === 90 || totalRot === 270 ? height : width;
        const visH = totalRot === 90 || totalRot === 270 ? width : height;
        const modifiedIds = new Set(pageOverrides.map((o) => o.blockId));
        const pageBlocks = extractedByPage[pageSpec.id] || [];
        const shiftTargets: PdfShiftBlockTarget[] = [];
        for (const ov of pageOverrides) {
          const measured = resolvedForOv.get(ov.blockId);
          if (!measured) continue;
          // Only cascade same-line horizontal siblings if the text block remains on its original baseline
          if (Math.abs(ov.baselineY - ov.origBaselineY) * visH > 3) continue;
          const origRightPt = (ov.origX + ov.origW) * visW;
          const newRightPt = ov.x * visW + measured.widthPt;
          const widthDeltaPt = newRightPt - origRightPt;
          const tightGapMaxPt = Math.max(11, ov.fontSizePt * 1.15);

          const rightSibs = pageBlocks
            .filter(
              (sib) =>
                !modifiedIds.has(sib.id) &&
                Math.abs(sib.baselineY - ov.origBaselineY) * visH <= Math.max(3, ov.fontSizePt * 0.38) &&
                sib.x >= ov.origX + ov.origW * 0.55
            )
            .sort((a, b) => a.x - b.x);

          let prevOrigRightPt = origRightPt;
          let prevNewRightPt = newRightPt;
          let prevDeltaPt = widthDeltaPt;

          for (const sib of rightSibs) {
            const sibLeftPt = sib.x * visW;
            const sibRightPt = (sib.x + sib.w) * visW;
            const origGapPt = sibLeftPt - prevOrigRightPt;

            let desiredDeltaPt = 0;
            if (prevNewRightPt + 3.5 > sibLeftPt + 1.5) {
              const keepGap = Math.max(3.5, Math.min(origGapPt, 6));
              desiredDeltaPt = prevNewRightPt + keepGap - sibLeftPt;
            } else if (
              prevDeltaPt < -3 &&
              origGapPt >= -3 &&
              origGapPt <= tightGapMaxPt
            ) {
              const keepGap = Math.max(2.5, origGapPt);
              desiredDeltaPt = prevNewRightPt + keepGap - sibLeftPt;
            }

            if (Math.abs(desiredDeltaPt) <= 0.5) {
              break;
            }

            const existingShift = shiftTargets.find((s) => s.blockId === sib.id);
            if (existingShift) {
              if (Math.abs(desiredDeltaPt) > Math.abs(existingShift.deltaXPt)) {
                existingShift.deltaXPt = desiredDeltaPt;
              }
            } else {
              shiftTargets.push({
                blockId: sib.id,
                origX: sib.x,
                origY: sib.y,
                origW: sib.w,
                origH: sib.h,
                baselineY: sib.baselineY,
                fontSizePt: sib.fontSizePt,
                originalText: sib.originalText,
                deltaXPt: desiredDeltaPt,
              });
            }

            prevOrigRightPt = sibRightPt;
            prevNewRightPt = sibRightPt + desiredDeltaPt;
            prevDeltaPt = desiredDeltaPt;
          }
        }

        // 2. Suppress original PDF text operators (matching original baselineY even if block was dragged) & shift neighbors cleanly
        const suppressTargets = pageOverrides.map((o) => ({ ...o, baselineY: o.origBaselineY }));
        const suppressedBlockIds =
          pageSpec.sourcePageNumber > 0 && (suppressTargets.length > 0 || shiftTargets.length > 0)
            ? suppressOriginalPdfTextInPage(outDoc, targetPage, suppressTargets, totalRot, shiftTargets)
            : new Set<string>();

        if (pageSpec.sourcePageNumber > 0 && suppressedBlockIds.size > 0) {
          pruneUnusedPageFonts(outDoc, targetPage);
        }

        for (const ov of pageOverrides) {
          // Only fall back to background masking if the operator could not be suppressed cleanly in stream
          if (!suppressedBlockIds.has(ov.blockId)) {
            const r = visualNormRectToPdfRect(
              Math.max(0, ov.origX - 0.0015),
              Math.max(0, ov.origY - 0.001),
              Math.min(1, ov.origW + 0.004),
              Math.min(1, ov.origH + 0.002),
              width,
              height,
              totalRot
            );
            targetPage.drawRectangle({
              x: ox + r.x,
              y: oy + r.y,
              width: r.width,
              height: r.height,
              color: ov.bgColor && ov.bgColor !== '#FFFFFF' ? hexToPdfRgb(ov.bgColor) : rgb(1, 1, 1),
              opacity: 1,
            });
          }
          if (!ov.deleted && ov.text.trim()) {
            const pt = visualNormToPdfPoint(ov.x, ov.baselineY, width, height, totalRot);
            const info = resolvedForOv.get(ov.blockId);
            const font = info ? info.font : await getEmbeddedTrueTypeFont(ov);
            const txt = info ? info.encodedText : encodeTextForFont(font, ov.text);
            targetPage.drawText(txt, {
              x: ox + pt.x,
              y: oy + pt.y,
              size: ov.fontSizePt,
              font,
              color: hexToPdfRgb(ov.color),
              rotate: degrees(pt.textRotateDeg),
            });
          }
        }

        // 2. Apply user annotations, links, fillable forms, shapes, pen strokes, and stamps
        const items = annotations.filter((a) => a.pageId === pageSpec.id);
        for (const item of items) {
          if (item.kind === 'whiteout') {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            targetPage.drawRectangle({
              x: ox + r.x,
              y: oy + r.y,
              width: r.width,
              height: r.height,
              color: rgb(1, 1, 1),
              opacity: 1,
            });
          } else if (item.kind === 'highlight') {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            targetPage.drawRectangle({
              x: ox + r.x,
              y: oy + r.y,
              width: r.width,
              height: r.height,
              color: hexToPdfRgb(item.color),
              opacity: 0.42,
            });
          } else if (item.kind === 'underline') {
            const p1 = visualNormToPdfPoint(item.x, item.y + item.h, width, height, totalRot);
            const p2 = visualNormToPdfPoint(item.x + item.w, item.y + item.h, width, height, totalRot);
            targetPage.drawLine({
              start: { x: ox + p1.x, y: oy + p1.y },
              end: { x: ox + p2.x, y: oy + p2.y },
              thickness: 1.8,
              color: hexToPdfRgb(item.color),
            });
          } else if (item.kind === 'strike') {
            const p1 = visualNormToPdfPoint(item.x, item.y + item.h / 2, width, height, totalRot);
            const p2 = visualNormToPdfPoint(item.x + item.w, item.y + item.h / 2, width, height, totalRot);
            targetPage.drawLine({
              start: { x: ox + p1.x, y: oy + p1.y },
              end: { x: ox + p2.x, y: oy + p2.y },
              thickness: 1.6,
              color: rgb(0.86, 0.15, 0.15),
            });
          } else if (item.kind === 'redact') {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            targetPage.drawRectangle({
              x: ox + r.x,
              y: oy + r.y,
              width: r.width,
              height: r.height,
              color: rgb(0.05, 0.07, 0.1),
              opacity: 1,
            });
          } else if (item.kind === 'text' && item.text.trim()) {
            const pt = visualNormToPdfPoint(item.x, item.y, width, height, totalRot);
            const font = item.rawFontName
              ? await embedTrueTypeSpec(item.rawFontName, item.fontFamily, item.fontWeight || (item.bold ? 700 : 400), item.italic, item.bold)
              : await getPdfFont(item.fontFamily, item.bold, item.italic);
            const txt = item.rawFontName ? encodeTextForFont(font, item.text) : sanitizeWinAnsiText(item.text);
            targetPage.drawText(txt, {
              x: ox + pt.x,
              y: oy + pt.y,
              size: item.fontSize,
              font,
              color: hexToPdfRgb(item.color),
              rotate: degrees(pt.textRotateDeg),
            });
          } else if (item.kind === 'link' && item.url.trim()) {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            const safeUrl = /^https?:\/\//i.test(item.url.trim()) ? item.url.trim() : `https://${item.url.trim()}`;
            const linkAnnot = outDoc.context.obj({
              Type: 'Annot',
              Subtype: 'Link',
              Rect: [ox + r.x, oy + r.y, ox + r.x + r.width, oy + r.y + r.height],
              Border: [0, 0, 0],
              A: {
                Type: 'Action',
                S: 'URI',
                URI: PDFString.of(safeUrl),
              },
            });
            const linkRef = outDoc.context.register(linkAnnot);
            const annotsKey = PDFName.of('Annots');
            const existingAnnots = targetPage.node.lookupMaybe(annotsKey, PDFArray);
            if (existingAnnots) existingAnnots.push(linkRef);
            else targetPage.node.set(annotsKey, outDoc.context.obj([linkRef]));
          } else if (item.kind === 'form-text') {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            const form = outDoc.getForm();
            const tf = form.createTextField(uniqueFieldName(item.fieldName));
            if (item.value) tf.setText(item.value);
            tf.addToPage(targetPage, {
              x: ox + r.x,
              y: oy + r.y,
              width: Math.max(24, r.width),
              height: Math.max(14, r.height),
              borderWidth: 1,
            });
          } else if (item.kind === 'form-check') {
            const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
            const form = outDoc.getForm();
            const cb = form.createCheckBox(uniqueFieldName(item.fieldName));
            cb.addToPage(targetPage, {
              x: ox + r.x,
              y: oy + r.y,
              width: Math.max(10, r.width),
              height: Math.max(10, r.height),
              borderWidth: 1,
            });
            if (item.checked) cb.check();
          } else if (item.kind === 'shape') {
            const col = hexToPdfRgb(item.color);
            const thick = Math.max(1.2, item.strokeWidth * 0.85);
            if (item.shape === 'rect') {
              const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
              targetPage.drawRectangle({
                x: ox + r.x,
                y: oy + r.y,
                width: r.width,
                height: r.height,
                borderColor: col,
                borderWidth: thick,
              });
            } else if (item.shape === 'ellipse') {
              const r = visualNormRectToPdfRect(item.x, item.y, item.w, item.h, width, height, totalRot);
              const center = visualNormToPdfPoint(item.x + item.w / 2, item.y + item.h / 2, width, height, totalRot);
              targetPage.drawEllipse({
                x: ox + center.x,
                y: oy + center.y,
                xScale: Math.max(2, r.width / 2),
                yScale: Math.max(2, r.height / 2),
                borderColor: col,
                borderWidth: thick,
              });
            } else if (item.shape === 'line' || item.shape === 'arrow') {
              const p1 = visualNormToPdfPoint(item.x, item.y, width, height, totalRot);
              const p2 = visualNormToPdfPoint(item.x2, item.y2, width, height, totalRot);
              targetPage.drawLine({
                start: { x: ox + p1.x, y: oy + p1.y },
                end: { x: ox + p2.x, y: oy + p2.y },
                thickness: thick,
                color: col,
                lineCap: LineCapStyle.Round,
              });
              if (item.shape === 'arrow') {
                const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
                const headLen = Math.max(8, thick * 4);
                const h1 = { x: p2.x - headLen * Math.cos(ang - Math.PI / 6), y: p2.y - headLen * Math.sin(ang - Math.PI / 6) };
                const h2 = { x: p2.x - headLen * Math.cos(ang + Math.PI / 6), y: p2.y - headLen * Math.sin(ang + Math.PI / 6) };
                targetPage.drawLine({ start: { x: ox + h1.x, y: oy + h1.y }, end: { x: ox + p2.x, y: oy + p2.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
                targetPage.drawLine({ start: { x: ox + h2.x, y: oy + h2.y }, end: { x: ox + p2.x, y: oy + p2.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
              }
            } else if (item.shape === 'check') {
              const a = visualNormToPdfPoint(item.x + item.w * 0.15, item.y + item.h * 0.55, width, height, totalRot);
              const b = visualNormToPdfPoint(item.x + item.w * 0.42, item.y + item.h * 0.82, width, height, totalRot);
              const c = visualNormToPdfPoint(item.x + item.w * 0.88, item.y + item.h * 0.22, width, height, totalRot);
              targetPage.drawLine({ start: { x: ox + a.x, y: oy + a.y }, end: { x: ox + b.x, y: oy + b.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
              targetPage.drawLine({ start: { x: ox + b.x, y: oy + b.y }, end: { x: ox + c.x, y: oy + c.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
            } else if (item.shape === 'cross') {
              const a = visualNormToPdfPoint(item.x + item.w * 0.18, item.y + item.h * 0.18, width, height, totalRot);
              const b = visualNormToPdfPoint(item.x + item.w * 0.82, item.y + item.h * 0.82, width, height, totalRot);
              const c = visualNormToPdfPoint(item.x + item.w * 0.82, item.y + item.h * 0.18, width, height, totalRot);
              const d = visualNormToPdfPoint(item.x + item.w * 0.18, item.y + item.h * 0.82, width, height, totalRot);
              targetPage.drawLine({ start: { x: ox + a.x, y: oy + a.y }, end: { x: ox + b.x, y: oy + b.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
              targetPage.drawLine({ start: { x: ox + c.x, y: oy + c.y }, end: { x: ox + d.x, y: oy + d.y }, thickness: thick, color: col, lineCap: LineCapStyle.Round });
            }
          } else if (item.kind === 'pen' && item.points.length >= 2) {
            const col = hexToPdfRgb(item.color);
            for (let i = 1; i < item.points.length; i++) {
              const p1 = visualNormToPdfPoint(item.points[i - 1].x, item.points[i - 1].y, width, height, totalRot);
              const p2 = visualNormToPdfPoint(item.points[i].x, item.points[i].y, width, height, totalRot);
              targetPage.drawLine({
                start: { x: ox + p1.x, y: oy + p1.y },
                end: { x: ox + p2.x, y: oy + p2.y },
                thickness: Math.max(1, item.width * 0.85),
                color: col,
                lineCap: LineCapStyle.Round,
              });
            }
          } else if (item.kind === 'image') {
            const embedded = await getEmbeddedPng(item.dataUrl);
            const pBL = visualNormToPdfPoint(item.x, item.y + item.h, width, height, totalRot);
            const visW = totalRot === 90 || totalRot === 270 ? height : width;
            const visH = totalRot === 90 || totalRot === 270 ? width : height;
            targetPage.drawImage(embedded, {
              x: ox + pBL.x,
              y: oy + pBL.y,
              width: item.w * visW,
              height: item.h * visH,
              rotate: degrees(totalRot),
            });
          }
        }
      }

      const savedBytes = await outDoc.save();
      const baseName = activeFile.originalName.replace(/\.pdf$/i, '');
      const editedFile = new File([savedBytes.slice()], `${baseName}-edited.pdf`, { type: 'application/pdf' });
      const uploaded = await api.uploadFiles([editedFile]);
      const record = uploaded.files[0];
      if (!record) throw new Error('Unable to upload edited PDF.');

      justSavedFileIdRef.current = record.id;
      await refreshWorkspace();
      onFileUpdated(record.id);
      setLastSavedRecord({ id: record.id, name: record.originalName, pages: pages.length });
      showToast(`Saved ${record.originalName} (${pages.length} page${pages.length === 1 ? '' : 's'}).`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save edited PDF.', 'error');
    } finally {
      setProcessing(false);
    }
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

  const handleRunBackendPdfOp = async () => {
    if (!activeFile) return;
    setProcessing(true);
    try {
      const options: Record<string, string | number | boolean> = {};
      let op: string = backendOp;
      let outFmt = 'pdf';

      if (backendOp === 'watermark') {
        options.watermarkText = watermarkText;
        options.addPageNumbers = true;
        options.opacity = 28;
      } else if (backendOp === 'compress') {
        options.preset = 'ebook';
      } else if (backendOp === 'metadata') {
        options.title = pdfTitle;
        options.author = pdfAuthor;
      } else if (backendOp === 'convert') {
        op = 'convert';
        outFmt = convertTarget;
      }

      const { job } = await api.createConversion({
        inputFileIds: [activeFile.id],
        outputFormat: outFmt,
        operation: op,
        options,
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Created ${done.outputFileName}.`, 'success');
        if (outFmt === 'pdf') onFileUpdated(done.outputFileId);
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'PDF operation failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PDF operation failed.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  if (!activeFile || activeFile.detectedFormat !== 'pdf') {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center dark:border-[#1E293B] dark:bg-[#111622]">
        <h2 className="font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Upload a PDF document to open the PDF Editor
        </h2>
        <p className="mx-auto mt-1.5 max-w-lg text-sm text-[#64748B] dark:text-[#94A3B8]">
          Click any existing PDF text to edit it in place, add text, links, fillable forms, signatures, whiteouts, shapes, and reorder or rotate pages.
        </p>
        <button
          type="button"
          onClick={onUploadPdf}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#3730A3] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] cursor-pointer dark:bg-[#4F46E5]"
        >
          <Upload className="h-4 w-4" />
          <span>Select PDF File</span>
        </button>
      </div>
    );
  }

  const activeInlineOverride = activeBlockEdit
    ? textOverrides.find((o) => o.pageId === activeBlockEdit.pageId && o.blockId === activeBlockEdit.blockId) || null
    : null;
  const activeInlineTextAnn = activeTextAnnId
    ? annotations.find((a): a is Extract<PdfAnnotation, { kind: 'text' }> => a.kind === 'text' && a.id === activeTextAnnId) || null
    : null;

  const displayedFontFamily = activeInlineOverride?.fontFamily ?? activeInlineTextAnn?.fontFamily ?? fontFamily;
  const displayedFontSize = activeInlineOverride?.fontSizePt ?? activeInlineTextAnn?.fontSize ?? fontSize;
  const displayedBold = activeInlineOverride?.bold ?? activeInlineTextAnn?.bold ?? fontBold;
  const displayedItalic = activeInlineOverride?.italic ?? activeInlineTextAnn?.italic ?? fontItalic;
  const displayedColor = activeInlineOverride?.color ?? activeInlineTextAnn?.color ?? strokeColor;

  const totalEditsCount =
    annotations.length +
    textOverrides.filter(isOverrideModified).length;

  return (
    <div className="space-y-3">
      <input
        ref={stampInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label="Upload image stamp or signature"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          handleStampFilePicked(f);
        }}
      />

      <SejdaSignatureModal
        open={signatureModalOpen}
        onClose={() => setSignatureModalOpen(false)}
        onSaveSignature={(sig) => {
          const entry: SavedSignatureStamp = {
            id: `sig_${Date.now()}`,
            label: sig.label,
            dataUrl: sig.dataUrl,
            aspect: sig.aspect,
          };
          setSavedSignatures((prev) => [entry, ...prev.slice(0, 4)]);
          setPendingStamp({ dataUrl: sig.dataUrl, aspect: sig.aspect });
          setTool('sign');
          showToast('Signature ready — click anywhere on a PDF page to place it.', 'info');
        }}
      />

      {/* Sticky Sejda Centered Segmented Top Toolbar */}
      <div
        ref={toolbarRef}
        className="md:sticky md:top-16 z-30 rounded-t-xl border border-[#CBD5E1] bg-[#F4F5F7] shadow-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
      >
        <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-2.5">
          {/* Connected Segmented Tool Bar matching Sejda */}
          <div className="inline-flex flex-wrap items-center divide-x divide-[#93C5FD]/80 rounded-[4px] border border-[#93C5FD] bg-white shadow-2xs dark:divide-[#334155] dark:border-[#334155] dark:bg-[#111622]">
            {/* 1. Text split button + dropdown */}
            <div className="relative flex items-center">
              <button
                type="button"
                onClick={() => {
                  setTool('text');
                  setSelectedAnnId(null);
                  setOpenToolbarMenu(null);
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'text'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <Type className="h-3.5 w-3.5" />
                <span>Text</span>
              </button>
              <button
                type="button"
                aria-label="Text tool options"
                onClick={() => setOpenToolbarMenu((m) => (m === 'text' ? null : 'text'))}
                className={`inline-flex h-8 items-center border-l border-[#CBD5E1] px-1 text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer dark:border-[#334155] ${
                  openToolbarMenu === 'text' ? 'bg-[#E6F1FD]' : ''
                }`}
              >
                <ChevronDown className="h-3 w-3" />
              </button>

              {openToolbarMenu === 'text' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-72 rounded-md border border-[#CBD5E1] bg-white p-2.5 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen((v) => !v);
                      setOpenToolbarMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 font-medium text-[#1E293B] hover:bg-[#EFF6FF] hover:text-[#2563EB] cursor-pointer dark:text-[#E2E8F0]"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>Find &amp; Replace</span>
                  </button>
                  <div className="my-2 border-t border-[#E2E8F0] dark:border-[#1E293B]" />
                  <p className="mb-1.5 px-1 text-[11px] font-medium text-[#64748B]">New Text Defaults</p>
                  <div className="flex flex-wrap items-center gap-1.5 px-1">
                    <select
                      aria-label="Font family"
                      value={displayedFontFamily}
                      onChange={(e) => {
                        const next = e.target.value as PdfStandardFamily;
                        if (activeInlineTextAnn) {
                          handleUpdateAnnotation(activeInlineTextAnn.id, (a) => (a.kind === 'text' ? { ...a, fontFamily: next } : a));
                        } else {
                          setFontFamily(next);
                        }
                      }}
                      className="h-7 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 text-xs dark:border-[#334155] dark:bg-[#0D111A]"
                    >
                      <option value="helvetica">Helvetica</option>
                      <option value="times">Times</option>
                      <option value="courier">Courier</option>
                    </select>
                    <input
                      type="number"
                      aria-label="Text font size"
                      min={4}
                      max={144}
                      step={0.5}
                      value={Number(displayedFontSize.toFixed(2))}
                      onChange={(e) => {
                        const next = Math.max(4, Math.min(144, Number(e.target.value) || 14));
                        if (activeInlineOverride) {
                          handleUpsertOverride({ ...activeInlineOverride, fontSizePt: next });
                        } else if (activeInlineTextAnn) {
                          handleUpdateAnnotation(activeInlineTextAnn.id, (a) => (a.kind === 'text' ? { ...a, fontSize: next } : a));
                        } else {
                          setFontSize(next);
                        }
                      }}
                      className="h-7 w-14 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 font-mono text-xs tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none dark:border-[#334155] dark:bg-[#0D111A]"
                    />
                    <button
                      type="button"
                      aria-label="Toggle bold font"
                      onClick={() => setFontBold((b) => !b)}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded border cursor-pointer ${
                        displayedBold ? 'border-[#2563EB] bg-[#DBEAFE] text-[#1D4ED8]' : 'border-[#E2E8F0] bg-white text-[#475569]'
                      }`}
                    >
                      <Bold className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Toggle italic font"
                      onClick={() => setFontItalic((i) => !i)}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded border cursor-pointer ${
                        displayedItalic ? 'border-[#2563EB] bg-[#DBEAFE] text-[#1D4ED8]' : 'border-[#E2E8F0] bg-white text-[#475569]'
                      }`}
                    >
                      <Italic className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="color"
                      aria-label="Annotation color"
                      value={displayedColor}
                      onChange={(e) => setStrokeColor(e.target.value)}
                      className="h-7 w-7 cursor-pointer rounded border border-[#E2E8F0] bg-white p-0.5"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 2. Links */}
            <button
              type="button"
              onClick={() => {
                setTool('link');
                setActiveBlockEdit(null);
                setActiveTextAnnId(null);
                setSelectedAnnId(null);
                setOpenToolbarMenu(null);
              }}
              className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                tool === 'link'
                  ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                  : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Links</span>
            </button>

            {/* 3. Forms */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setTool('form');
                  setActiveBlockEdit(null);
                  setActiveTextAnnId(null);
                  setSelectedAnnId(null);
                  setOpenToolbarMenu((m) => (m === 'form' ? null : 'form'));
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'form'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Forms</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>
              {openToolbarMenu === 'form' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-48 space-y-1 rounded-md border border-[#CBD5E1] bg-white p-1.5 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  <button
                    type="button"
                    onClick={() => {
                      setFormKind('form-text');
                      setTool('form');
                      setOpenToolbarMenu(null);
                    }}
                    className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 cursor-pointer ${
                      formKind === 'form-text' ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <Type className="h-3.5 w-3.5" /> Text Field
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormKind('form-check');
                      setTool('form');
                      setOpenToolbarMenu(null);
                    }}
                    className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 cursor-pointer ${
                      formKind === 'form-check' ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" /> Checkbox
                  </button>
                </div>
              )}
            </div>

            {/* 4. Images */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setTool('image');
                  setActiveBlockEdit(null);
                  setActiveTextAnnId(null);
                  setSelectedAnnId(null);
                  setOpenToolbarMenu((m) => (m === 'image' ? null : 'image'));
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'image'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>Images</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>
              {openToolbarMenu === 'image' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-48 space-y-1.5 rounded-md border border-[#CBD5E1] bg-white p-2 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenToolbarMenu(null);
                      stampInputRef.current?.click();
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded bg-[#2563EB] px-2.5 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>+ New Image</span>
                  </button>
                  <p className="text-[11px] text-[#64748B]">Click a page to place and drag the corner handle to resize.</p>
                </div>
              )}
            </div>

            {/* 5. Sign */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setTool('sign');
                  setActiveBlockEdit(null);
                  setActiveTextAnnId(null);
                  setSelectedAnnId(null);
                  setOpenToolbarMenu((m) => (m === 'sign' ? null : 'sign'));
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'sign'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" />
                <span>Sign</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>
              {openToolbarMenu === 'sign' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-52 space-y-2 rounded-md border border-[#CBD5E1] bg-white p-2 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenToolbarMenu(null);
                      setSignatureModalOpen(true);
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-[#2563EB] px-2.5 py-1.5 font-semibold text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer"
                  >
                    <PenTool className="h-3.5 w-3.5" />
                    <span>+ New Signature</span>
                  </button>
                  {savedSignatures.map((sig) => (
                    <button
                      key={sig.id}
                      type="button"
                      onClick={() => {
                        setPendingStamp({ dataUrl: sig.dataUrl, aspect: sig.aspect });
                        setTool('sign');
                        setOpenToolbarMenu(null);
                        showToast(`Selected "${sig.label}" — click page to place.`, 'info');
                      }}
                      className="flex w-full items-center justify-between rounded border border-[#E2E8F0] px-2 py-1 hover:border-[#2563EB] cursor-pointer"
                    >
                      <img src={sig.dataUrl} alt={sig.label} className="h-5 w-auto max-w-[110px] object-contain" />
                      <span className="text-[11px] text-[#64748B]">{sig.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 6. Whiteout */}
            <button
              type="button"
              onClick={() => {
                setTool('whiteout');
                setActiveBlockEdit(null);
                setActiveTextAnnId(null);
                setSelectedAnnId(null);
                setOpenToolbarMenu(null);
              }}
              className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                tool === 'whiteout'
                  ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                  : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
              }`}
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>Whiteout</span>
            </button>

            {/* 7. Annotate */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setTool('annotate');
                  setActiveBlockEdit(null);
                  setActiveTextAnnId(null);
                  setSelectedAnnId(null);
                  setOpenToolbarMenu((m) => (m === 'annotate' ? null : 'annotate'));
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'annotate'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <Highlighter className="h-3.5 w-3.5" />
                <span>Annotate</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>
              {openToolbarMenu === 'annotate' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-52 space-y-1.5 rounded-md border border-[#CBD5E1] bg-white p-2 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  {[
                    { id: 'highlight' as const, label: 'Highlight', icon: Highlighter },
                    { id: 'underline' as const, label: 'Underline', icon: Underline },
                    { id: 'strike' as const, label: 'Strikethrough', icon: Strikethrough },
                    { id: 'redact' as const, label: 'Redact', icon: Square },
                    { id: 'pen' as const, label: 'Freehand', icon: PenTool },
                  ].map((sub) => {
                    const Icon = sub.icon;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => {
                          setAnnotateKind(sub.id);
                          setTool('annotate');
                          setOpenToolbarMenu(null);
                        }}
                        className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 cursor-pointer ${
                          annotateKind === sub.id ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{sub.label}</span>
                      </button>
                    );
                  })}
                  <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-1.5">
                    <span className="text-[11px] text-[#64748B]">Ink Color</span>
                    <input
                      type="color"
                      aria-label="Annotation color"
                      value={strokeColor}
                      onChange={(e) => setStrokeColor(e.target.value)}
                      className="h-6 w-8 cursor-pointer rounded border border-[#E2E8F0] bg-white p-0.5"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 8. Shapes */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setTool('shape');
                  setActiveBlockEdit(null);
                  setActiveTextAnnId(null);
                  setSelectedAnnId(null);
                  setOpenToolbarMenu((m) => (m === 'shape' ? null : 'shape'));
                }}
                className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  tool === 'shape'
                    ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                    : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
                }`}
              >
                <Shapes className="h-3.5 w-3.5" />
                <span>Shapes</span>
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>
              {openToolbarMenu === 'shape' && (
                <div className="absolute left-0 top-full z-50 mt-1.5 w-52 space-y-2 rounded-md border border-[#CBD5E1] bg-white p-2 text-xs shadow-xl dark:border-[#334155] dark:bg-[#111622]">
                  <div className="grid grid-cols-2 gap-1">
                    {[
                      { id: 'rect' as const, label: 'Rect', icon: Square },
                      { id: 'ellipse' as const, label: 'Circle', icon: Circle },
                      { id: 'arrow' as const, label: 'Arrow', icon: ArrowUpRight },
                      { id: 'line' as const, label: 'Line', icon: Minus },
                      { id: 'check' as const, label: 'Check', icon: Check },
                      { id: 'cross' as const, label: 'Cross', icon: X },
                    ].map((s) => {
                      const Icon = s.icon;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setShapeKind(s.id);
                            setTool('shape');
                            setOpenToolbarMenu(null);
                          }}
                          className={`flex items-center gap-1.5 rounded px-2 py-1.5 cursor-pointer ${
                            shapeKind === s.id ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8]' : 'text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{s.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-1.5">
                    <input
                      type="color"
                      aria-label="Annotation color"
                      value={strokeColor}
                      onChange={(e) => setStrokeColor(e.target.value)}
                      className="h-6 w-8 cursor-pointer rounded border border-[#E2E8F0] bg-white p-0.5"
                    />
                    <label className="flex items-center gap-1.5 text-[11px] text-[#475569]">
                      <span>{penSize}px</span>
                      <input
                        type="range"
                        aria-label="PDF stroke width"
                        min={1}
                        max={10}
                        value={penSize}
                        onChange={(e) => setPenSize(Number(e.target.value))}
                        className="w-20 accent-[#2563EB]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* 9. Select */}
            <button
              type="button"
              onClick={() => {
                setTool('select');
                setActiveBlockEdit(null);
                setActiveTextAnnId(null);
                setOpenToolbarMenu(null);
              }}
              className={`inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                tool === 'select'
                  ? 'bg-[#E6F1FD] font-semibold text-[#1D4ED8] dark:bg-[#1E293B] dark:text-[#60A5FA]'
                  : 'text-[#2563EB] hover:bg-[#EFF6FF] dark:text-[#60A5FA]'
              }`}
            >
              <MousePointer className="h-3.5 w-3.5" />
              <span>Select</span>
            </button>

            {/* 10. Undo (connected right edge like Sejda) */}
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              aria-label="Undo last PDF edit"
              className="inline-flex h-8 items-center gap-1 px-2.5 text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-40 whitespace-nowrap cursor-pointer dark:text-[#60A5FA]"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Undo</span>
            </button>

            {redoStack.length > 0 && (
              <button
                type="button"
                onClick={handleRedo}
                aria-label="Redo PDF edit"
                title="Redo"
                className="inline-flex h-8 items-center px-2 text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer dark:text-[#60A5FA]"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {selectedAnnId && (
            <button
              type="button"
              aria-label="Delete selected annotation"
              onClick={() => handleDeleteAnnotation(selectedAnnId)}
              className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 text-xs font-semibold text-[#B91C1C] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          )}
        </div>

        {/* Sejda Post-Save Ready Banner (no modal interruption — instant download / preview / keep editing) */}
        {lastSavedRecord && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2 text-xs text-[#065F46] dark:border-[#065F46] dark:bg-[#064E3B]/40 dark:text-[#A7F3D0]">
            <div className="flex items-center gap-2 font-medium">
              <Check className="h-4 w-4 shrink-0 text-[#059669]" />
              <span>Ready: {lastSavedRecord.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[11px] tabular-nums">
                {lastSavedRecord.pages} page{lastSavedRecord.pages === 1 ? '' : 's'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={`/api/download/${lastSavedRecord.id}`}
                download={lastSavedRecord.name}
                className="inline-flex h-7 items-center gap-1.5 rounded bg-[#00C48C] px-3 font-semibold text-white hover:bg-[#00AD7B] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download PDF</span>
              </a>
              <button
                type="button"
                onClick={() => openPreview(lastSavedRecord.id)}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#A7F3D0] bg-white px-2.5 font-medium text-[#065F46] hover:bg-[#F0FDF4] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Preview</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss saved notice"
                onClick={() => setLastSavedRecord(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded hover:bg-[#D1FAE5] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Find & Replace Bar */}
        {findOpen && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#111622]">
            <input
              type="text"
              aria-label="Find text in PDF"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              placeholder="Find text in PDF..."
              className="h-8 min-w-[160px] flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
            <input
              type="text"
              aria-label="Replace text in PDF"
              value={replaceValue}
              onChange={(e) => setReplaceValue(e.target.value)}
              placeholder="Replace with..."
              className="h-8 min-w-[160px] flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
            <label className="flex items-center gap-1 text-[11px] text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={matchCase}
                onChange={(e) => setMatchCase(e.target.checked)}
              />
              Match case
            </label>
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
              {findQuery.trim() ? `${findMatches.length} match${findMatches.length === 1 ? '' : 'es'}` : ''}
            </span>
            <button
              type="button"
              disabled={findMatches.length === 0}
              onClick={handleReplaceAllPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#3730A3] px-3 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-40 cursor-pointer"
            >
              <Replace className="h-3.5 w-3.5" />
              Replace All
            </button>
          </div>
        )}

        {/* More PDF Server Actions Drawer */}
        {showMoreDrawer && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#111622]">
            <select
              aria-label="PDF server operation"
              value={backendOp}
              onChange={(e) => setBackendOp(e.target.value as typeof backendOp)}
              className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs font-medium dark:border-[#1E293B] dark:bg-[#0D111A]"
            >
              <option value="watermark">Watermark &amp; Page Numbers</option>
              <option value="compress">Compress PDF (Ghostscript)</option>
              <option value="metadata">Edit PDF Metadata</option>
              <option value="convert">Convert PDF to Other Format</option>
            </select>

            {backendOp === 'watermark' && (
              <input
                type="text"
                aria-label="Watermark text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="Watermark text"
                className="h-8 w-44 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
              />
            )}

            {backendOp === 'metadata' && (
              <>
                <input
                  type="text"
                  aria-label="PDF title metadata"
                  value={pdfTitle}
                  onChange={(e) => setPdfTitle(e.target.value)}
                  placeholder="Document title"
                  className="h-8 w-40 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                />
                <input
                  type="text"
                  aria-label="PDF author metadata"
                  value={pdfAuthor}
                  onChange={(e) => setPdfAuthor(e.target.value)}
                  placeholder="Author name"
                  className="h-8 w-36 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
                />
              </>
            )}

            {backendOp === 'convert' && (
              <select
                aria-label="PDF conversion target format"
                value={convertTarget}
                onChange={(e) => setConvertTarget(e.target.value)}
                className="h-8 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 font-mono text-xs uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
              >
                {['docx', 'txt', 'html', 'md', 'epub', 'png', 'jpg', 'webp'].map((f) => (
                  <option key={f} value={f}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={processing}
              onClick={() => void handleRunBackendPdfOp()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#3730A3] bg-[#EEF2FF] px-3 text-xs font-semibold text-[#3730A3] hover:bg-[#E0E7FF] disabled:opacity-50 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{processing ? 'Running...' : 'Run Action'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Sejda Studio Desk: Optional Thumbnails Rail + Full Continuous Multi-Page Paper Desk */}
      <div className="flex flex-col gap-4 lg:flex-row">
        {showThumbnails && (
          <aside className="w-full shrink-0 space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-3 dark:border-[#1E293B] dark:bg-[#111622] lg:sticky lg:top-44 lg:w-56 lg:self-start">
            <div className="flex items-center justify-between border-b border-[#F1F5F9] pb-2 dark:border-[#1E293B]">
              <span className="text-xs font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                Pages ({pages.length})
              </span>
              <button
                type="button"
                aria-label="Insert blank page"
                onClick={() => {
                  setPages((prev) => insertBlankPdfPage(prev, selectedPageIdx));
                  showToast('Inserted blank page.', 'success');
                }}
                className="inline-flex h-7 items-center gap-1 rounded border border-[#E2E8F0] px-2 text-[11px] font-semibold text-[#334155] hover:border-[#3730A3] cursor-pointer"
              >
                <FilePlus2 className="h-3.5 w-3.5" /> Blank
              </button>
            </div>
            <div className="max-h-[72vh] space-y-2 overflow-y-auto pr-1">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  className={`rounded-lg border p-2 ${
                    idx === selectedPageIdx
                      ? 'border-[#3730A3] bg-[#EEF2FF]/60 dark:border-[#6366F1] dark:bg-[#1E1B4B]/40'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#0D111A]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPageIdx(idx);
                      document
                        .querySelector(`[data-testid="pdf-page-sheet-${idx + 1}"]`)
                        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }}
                    className="flex w-full items-center gap-2 text-left cursor-pointer"
                  >
                    <PdfThumbnailCanvas
                      pdfDoc={pdfJsDoc}
                      sourcePageNumber={p.sourcePageNumber}
                      rotationDeg={p.rotationDeg}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        Page {idx + 1}
                      </p>
                      <p className="font-mono text-[11px] text-[#64748B] tabular-nums">
                        {p.sourcePageNumber === 0 ? 'Blank' : `Src #${p.sourcePageNumber}`} · {p.rotationDeg}°
                      </p>
                    </div>
                  </button>
                  <div className="mt-1.5 flex items-center gap-1 border-t border-[#E2E8F0]/70 pt-1.5">
                    <button
                      type="button"
                      onClick={() => handleRotatePageWithItems(idx)}
                      aria-label={`Thumb rotate page ${idx + 1}`}
                      className="rounded p-1 text-[#475569] hover:bg-white cursor-pointer"
                    >
                      <RotateCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPages((prev) => duplicatePdfPage(prev, idx))}
                      aria-label={`Thumb duplicate page ${idx + 1}`}
                      className="rounded p-1 text-[#475569] hover:bg-white cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={pages.length <= 1}
                      onClick={() => {
                        setPages((prev) => deletePdfPage(prev, idx));
                        setSelectedPageIdx((s) => Math.max(0, Math.min(s, pages.length - 2)));
                      }}
                      aria-label={`Thumb delete page ${idx + 1}`}
                      className="ml-auto rounded p-1 text-[#94A3B8] hover:text-[#DC2626] disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* Continuous Sejda Multi-Page Paper Desk */}
        <div className="relative min-w-0 flex-1 overflow-auto rounded-b-xl border border-[#CBD5E1] bg-[#E8EAED] p-4 pb-20 sm:p-6 sm:pb-20 dark:border-[#1E293B] dark:bg-[#090C12]">
          {/* Right-Side Minimal Sejda 3-Icon Vertical Utility Strip */}
          <div className="sticky top-2 z-20 float-right ml-2 hidden sm:flex flex-col divide-y divide-[#93C5FD]/80 overflow-hidden rounded-[4px] border border-[#93C5FD] bg-white shadow-sm dark:divide-[#334155] dark:border-[#334155] dark:bg-[#111622]">
            <button
              type="button"
              onClick={() => setShowThumbnails((v) => !v)}
              aria-label="Toggle page thumbnails sidebar"
              title={`Pages (${pages.length})`}
              className={`inline-flex h-8 w-8 items-center justify-center cursor-pointer ${
                showThumbnails ? 'bg-[#E6F1FD] text-[#1D4ED8]' : 'text-[#2563EB] hover:bg-[#EFF6FF]'
              }`}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setFindOpen((v) => !v)}
              aria-label="Find and replace in PDF"
              title="Find & Replace"
              className={`inline-flex h-8 w-8 items-center justify-center cursor-pointer ${
                findOpen ? 'bg-[#E6F1FD] text-[#1D4ED8]' : 'text-[#2563EB] hover:bg-[#EFF6FF]'
              }`}
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowMoreDrawer((v) => !v)}
              aria-label="More PDF server tools"
              title="More PDF tools"
              className={`inline-flex h-8 w-8 items-center justify-center cursor-pointer ${
                showMoreDrawer ? 'bg-[#E6F1FD] text-[#1D4ED8]' : 'text-[#2563EB] hover:bg-[#EFF6FF]'
              }`}
            >
              <Wrench className="h-4 w-4" />
            </button>
          </div>

          {loadingPdf && pages.length === 0 ? (
            <div className="flex min-h-[420px] items-center justify-center text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
              Loading PDF pages...
            </div>
          ) : (
            pages.map((pageSpec, idx) => (
              <SejdaPageCanvas
                key={pageSpec.id}
                pageSpec={pageSpec}
                pageIndex={idx}
                totalPages={pages.length}
                pdfDoc={pdfJsDoc}
                zoom={zoom}
                tool={tool}
                annotateKind={annotateKind}
                shapeKind={shapeKind}
                formKind={formKind}
                strokeColor={strokeColor}
                fontFamily={fontFamily}
                fontBold={fontBold}
                fontItalic={fontItalic}
                fontSize={fontSize}
                penSize={penSize}
                pendingStamp={pendingStamp}
                annotations={annotations}
                textOverrides={textOverrides}
                selectedAnnId={selectedAnnId}
                activeBlockEdit={activeBlockEdit}
                activeTextAnnId={activeTextAnnId}
                onSelectAnn={setSelectedAnnId}
                onActivateBlockEdit={setActiveBlockEdit}
                onActivateTextAnn={setActiveTextAnnId}
                onExtractedBlocks={handleExtractedBlocks}
                onUpsertOverride={handleUpsertOverride}
                onRemoveOverride={handleRemoveOverride}
                onAddAnnotation={handleAddAnnotation}
                onUpdateAnnotation={handleUpdateAnnotation}
                onDeleteAnnotation={handleDeleteAnnotation}
                onMovePage={(index, delta) => {
                  setPages((prev) => movePdfPage(prev, index, delta));
                  setSelectedPageIdx(Math.max(0, Math.min(pages.length - 1, index + delta)));
                }}
                onRotatePage={handleRotatePageWithItems}
                onDuplicatePage={(index) => setPages((prev) => duplicatePdfPage(prev, index))}
                onDeletePage={(index) => {
                  setPages((prev) => deletePdfPage(prev, index));
                  setSelectedPageIdx((s) => Math.max(0, Math.min(s, pages.length - 2)));
                }}
                onInsertBlankBefore={(index) => {
                  setPages((prev) => insertBlankPdfPage(prev, index - 1));
                  setSelectedPageIdx(index);
                  showToast('Inserted blank page.', 'success');
                }}
                onInsertBlankAfter={(index) => {
                  setPages((prev) => insertBlankPdfPage(prev, index));
                  setSelectedPageIdx(index + 1);
                  showToast('Inserted blank page.', 'success');
                }}
                onZoomDelta={(delta) =>
                  setZoom((z) => Math.max(0.6, Math.min(1.75, Number((z + delta).toFixed(2)))))
                }
                onRequestImageUpload={() => {
                  if (tool === 'sign') setSignatureModalOpen(true);
                  else stampInputRef.current?.click();
                }}
                onFocusPage={setSelectedPageIdx}
              />
            ))
          )}

        </div>
      </div>

      {/* Sejda Viewport-Pinned Bottom-Centered "Apply changes >" Bar */}
      {pages.length > 0 && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-[#FDE68A]/90 bg-[#FEF3C7]/95 px-3 py-2 shadow-lg backdrop-blur-xs dark:border-[#334155] dark:bg-[#1E293B]/95">
          <button
            type="button"
            disabled={processing || pages.length === 0}
            aria-label="Apply changes"
            onClick={() => void handleSaveEditedPdf()}
            className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[#00C48C] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#00AD7B] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <span>{processing ? 'Applying...' : 'Apply changes'}</span>
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="hidden sm:inline font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
            {totalEditsCount} edit{totalEditsCount === 1 ? '' : 's'} · {pages.length}p · {formatBytes(activeFile.size)}
          </span>
        </div>
      )}
    </div>
  );
}
