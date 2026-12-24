import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Copy,
  FilePlus2,
  Italic,
  Link2,
  Move,
  Palette,
  RotateCcw,
  RotateCw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { parsePdfFontSpec } from '../../../shared/fontResolver.ts';
import {
  groupPdfTextSpansIntoLines,
  multiplyAffine2d,
  type PdfEditableTextBlock,
  type PdfFontHints,
  type PdfPageItem,
  type PdfRawTextSpan,
  type PdfStandardFamily,
} from '../../utils/quickEditorUtils.ts';
import {
  cssFontFamilyForOverride,
  cssFontFamilyForPdf,
  isOverrideModified,
  type PdfAnnotation,
  type PdfExistingTextOverride,
  type SejdaAnnotateKind,
  type SejdaFormKind,
  type SejdaShapeKind,
  type SejdaTool,
} from './sejdaPdfTypes.ts';

interface SejdaPageCanvasProps {
  pageSpec: PdfPageItem;
  pageIndex: number;
  totalPages: number;
  pdfDoc: PDFDocumentProxy | null;
  zoom: number;
  tool: SejdaTool;
  annotateKind: SejdaAnnotateKind;
  shapeKind: SejdaShapeKind;
  formKind: SejdaFormKind;
  strokeColor: string;
  fontFamily: PdfStandardFamily;
  fontBold: boolean;
  fontItalic: boolean;
  fontSize: number;
  penSize: number;
  pendingStamp: { dataUrl: string; aspect: number } | null;
  annotations: PdfAnnotation[];
  textOverrides: PdfExistingTextOverride[];
  selectedAnnId: string | null;
  activeBlockEdit: { pageId: string; blockId: string } | null;
  activeTextAnnId: string | null;
  onSelectAnn: (id: string | null) => void;
  onActivateBlockEdit: (target: { pageId: string; blockId: string } | null) => void;
  onActivateTextAnn: (id: string | null) => void;
  onExtractedBlocks: (pageId: string, blocks: PdfEditableTextBlock[]) => void;
  onUpsertOverride: (override: PdfExistingTextOverride) => void;
  onRemoveOverride: (pageId: string, blockId: string) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
  onUpdateAnnotation: (id: string, updater: (ann: PdfAnnotation) => PdfAnnotation, recordHistory?: boolean) => void;
  onDeleteAnnotation: (id: string) => void;
  onMovePage: (index: number, delta: -1 | 1) => void;
  onRotatePage: (index: number, deltaDeg?: number) => void;
  onDuplicatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onInsertBlankBefore: (index: number) => void;
  onInsertBlankAfter: (index: number) => void;
  onZoomDelta: (delta: number) => void;
  onRequestImageUpload: () => void;
  onFocusPage: (index: number) => void;
}

const PDF_BASE_SCALE = 1.38;

let measureCtx: CanvasRenderingContext2D | null = null;
function measureTextPx(text: string, fontCss: string, fontSizePx: number, weight: number | string, italic: boolean): number {
  if (typeof document === 'undefined') return text.length * fontSizePx * 0.56;
  if (!measureCtx) {
    const c = document.createElement('canvas');
    measureCtx = c.getContext('2d');
  }
  if (!measureCtx) return text.length * fontSizePx * 0.56;
  measureCtx.font = `${italic ? 'italic ' : ''}${weight} ${fontSizePx}px ${fontCss}`;
  return measureCtx.measureText(text || ' ').width;
}

const FONT_SIZE_PRESETS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function sampleSpanColors(
  ctx: CanvasRenderingContext2D | null,
  canvasWidth: number,
  canvasHeight: number,
  xPx: number,
  baselineYPx: number,
  widthPx: number,
  heightPx: number
): { color: string; bgColor: string } {
  if (!ctx || canvasWidth <= 0 || canvasHeight <= 0) {
    return { color: '#0F172A', bgColor: '#FFFFFF' };
  }
  const sx = Math.max(0, Math.floor(xPx));
  const sy = Math.max(0, Math.floor(baselineYPx - heightPx * 0.85));
  const sw = Math.max(2, Math.min(canvasWidth - sx, Math.ceil(widthPx)));
  const sh = Math.max(2, Math.min(canvasHeight - sy, Math.ceil(heightPx * 1.05)));
  if (sw <= 1 || sh <= 1) return { color: '#0F172A', bgColor: '#FFFFFF' };

  try {
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    // Estimate local background from top/bottom perimeter corners
    const cornerIdx = [
      0,
      (sw - 1) * 4,
      (sh - 1) * sw * 4,
      ((sh - 1) * sw + (sw - 1)) * 4,
    ];
    let bgR = 0;
    let bgG = 0;
    let bgB = 0;
    let bgCount = 0;
    for (const idx of cornerIdx) {
      if (idx >= 0 && idx + 3 < data.length && data[idx + 3] > 200) {
        bgR += data[idx];
        bgG += data[idx + 1];
        bgB += data[idx + 2];
        bgCount++;
      }
    }
    const localBgR = bgCount > 0 ? bgR / bgCount : 255;
    const localBgG = bgCount > 0 ? bgG / bgCount : 255;
    const localBgB = bgCount > 0 ? bgB / bgCount : 255;
    const bgColor =
      localBgR >= 246 && localBgG >= 246 && localBgB >= 246
        ? '#FFFFFF'
        : rgbToHex(localBgR, localBgG, localBgB);

    const stepX = sw > 180 ? 2 : 1;
    const stepY = sh > 80 ? 2 : 1;
    const candidates: { dist: number; r: number; g: number; b: number }[] = [];
    for (let y = 0; y < sh; y += stepY) {
      for (let x = 0; x < sw; x += stepX) {
        const idx = (y * sw + x) * 4;
        if (data[idx + 3] < 128) continue;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const dist = Math.hypot(r - localBgR, g - localBgG, b - localBgB);
        if (dist > 42) {
          candidates.push({ dist, r, g, b });
        }
      }
    }

    if (candidates.length === 0) {
      return { color: '#000000', bgColor };
    }
    candidates.sort((a, b) => b.dist - a.dist);
    // Sample only the core stroke pixels (top 6%, max 18) so anti-aliased edge gray does not wash out crisp black ink
    const takeCount = Math.max(1, Math.min(candidates.length, Math.min(18, Math.ceil(candidates.length * 0.06))));
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    for (let i = 0; i < takeCount; i++) {
      rSum += candidates[i].r;
      gSum += candidates[i].g;
      bSum += candidates[i].b;
    }
    const avgR = rSum / takeCount;
    const avgG = gSum / takeCount;
    const avgB = bSum / takeCount;
    const spread = Math.max(avgR, avgG, avgB) - Math.min(avgR, avgG, avgB);
    const snappedColor =
      avgR < 38 && avgG < 38 && avgB < 38 && spread <= 6
        ? '#000000'
        : rgbToHex(avgR, avgG, avgB);
    return {
      color: snappedColor,
      bgColor,
    };
  } catch {
    return { color: '#0F172A', bgColor: '#FFFFFF' };
  }
}

export function SejdaPageCanvas({
  pageSpec,
  pageIndex,
  totalPages,
  pdfDoc,
  zoom,
  tool,
  annotateKind,
  shapeKind,
  formKind,
  strokeColor,
  fontFamily,
  fontBold,
  fontItalic,
  fontSize,
  penSize,
  pendingStamp,
  annotations,
  textOverrides,
  selectedAnnId,
  activeBlockEdit,
  activeTextAnnId,
  onSelectAnn,
  onActivateBlockEdit,
  onActivateTextAnn,
  onExtractedBlocks,
  onUpsertOverride,
  onRemoveOverride,
  onAddAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onMovePage,
  onRotatePage,
  onDuplicatePage,
  onDeletePage,
  onInsertBlankBefore,
  onInsertBlankAfter,
  onZoomDelta,
  onRequestImageUpload,
  onFocusPage,
}: SejdaPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);
  const [pageDims, setPageDims] = useState({ width: 845, height: 1093 });
  const [extractedBlocks, setExtractedBlocks] = useState<PdfEditableTextBlock[]>([]);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);
  const [sizeMenuOpen, setSizeMenuOpen] = useState(false);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const draftRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const draftLineRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const draftPenRef = useRef<{ x: number; y: number }[] | null>(null);
  const draggingRef = useRef<{ kind: 'move' | 'resize'; id: string; lastPt: { x: number; y: number } } | null>(null);

  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [draftLine, setDraftLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [draftPen, setDraftPen] = useState<{ x: number; y: number }[] | null>(null);

  const scaleFactor = PDF_BASE_SCALE * zoom;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;

    (async () => {
      try {
        if (pageSpec.sourcePageNumber === 0) {
          const rot = ((pageSpec.rotationDeg % 360) + 360) % 360;
          const swap = rot === 90 || rot === 270;
          const w = Math.round((swap ? 792 : 612) * scaleFactor);
          const h = Math.round((swap ? 612 : 792) * scaleFactor);
          if (!active) return;
          canvas.width = w;
          canvas.height = h;
          setPageDims({ width: w, height: h });
          setExtractedBlocks([]);
          onExtractedBlocks(pageSpec.id, []);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
          }
          return;
        }

        if (!pdfDoc) return;
        const page = await pdfDoc.getPage(Math.min(pageSpec.sourcePageNumber, pdfDoc.numPages));
        if (!active) return;
        const rot = (((page.rotate || 0) + pageSpec.rotationDeg) % 360 + 360) % 360;
        const viewport = page.getViewport({ scale: scaleFactor, rotation: rot });
        if (!active) return;

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        setPageDims({ width: canvas.width, height: canvas.height });

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }
        if (!active) return;

        const textContent = await page.getTextContent();
        if (!active) return;

        const styles = (textContent.styles || {}) as Record<string, { fontFamily?: string }>;
        const spans: PdfRawTextSpan[] = [];
        for (const item of textContent.items) {
          if (!('str' in item) || !item.str) continue;
          const tx = multiplyAffine2d(viewport.transform, item.transform);
          // Skip diagonal/tilted watermark spans (> ~12.5 degrees from horizontal) so they do not steal clicks from body text
          const baselineAngle = Math.abs(Math.atan2(tx[1], tx[0]));
          if (baselineAngle > 0.22) continue;

          const fontHeightPx = Math.max(4, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12);
          const unscaledPt = Math.hypot(item.transform[2], item.transform[3]) || Math.hypot(item.transform[0], item.transform[1]) || item.height || 0;
          const fontSizePt = Math.max(4, Math.min(144, unscaledPt > 0 ? unscaledPt : fontHeightPx / scaleFactor));
          const widthPx = Math.max(2, (item.width || 0) * scaleFactor);
          const styleHint = styles[item.fontName]?.fontFamily || '';

          interface PdfCommonFontObj {
            name?: string;
            loadedName?: string;
            bold?: boolean;
            italic?: boolean;
            black?: boolean;
            isSerifFont?: boolean;
            isMonospace?: boolean;
            fallbackName?: string;
          }
          let fontObj: PdfCommonFontObj | null = null;
          try {
            if (item.fontName && page.commonObjs.has(item.fontName)) {
              fontObj = page.commonObjs.get(item.fontName) as PdfCommonFontObj | null;
            }
          } catch {
            fontObj = null;
          }

          const fontHints: PdfFontHints | undefined = fontObj
            ? {
                bold: Boolean(fontObj.bold),
                italic: Boolean(fontObj.italic),
                black: Boolean(fontObj.black),
                isSerifFont: fontObj.isSerifFont,
                isMonospace: fontObj.isMonospace,
                fallbackName: fontObj.fallbackName || styleHint,
              }
            : styleHint
            ? { fallbackName: styleHint }
            : undefined;

          const { color, bgColor } = sampleSpanColors(
            ctx,
            canvas.width,
            canvas.height,
            tx[4],
            tx[5],
            widthPx,
            fontHeightPx
          );

          spans.push({
            str: item.str,
            xPx: tx[4],
            baselineYPx: tx[5],
            widthPx,
            heightPx: fontHeightPx,
            fontSizePt,
            fontName: [item.fontName, fontObj?.name, fontObj?.loadedName, styleHint].filter(Boolean).join(' '),
            rawFontName: fontObj?.name || item.fontName || '',
            fontLoadedName: fontObj?.loadedName || '',
            fontHints,
            color,
            bgColor,
          });
        }

        const grouped = groupPdfTextSpansIntoLines(spans, viewport.width, viewport.height);
        if (!active) return;
        setExtractedBlocks(grouped);
        onExtractedBlocks(pageSpec.id, grouped);
      } catch {
        // Ignore transient cancellation on rapid zoom/rotation
      }
    })();

    return () => {
      active = false;
    };
  }, [pdfDoc, pageSpec.id, pageSpec.sourcePageNumber, pageSpec.rotationDeg, scaleFactor, onExtractedBlocks]);

  const overrideMap = useMemo(() => {
    const map = new Map<string, PdfExistingTextOverride>();
    for (const o of textOverrides) {
      if (o.pageId === pageSpec.id) map.set(o.blockId, o);
    }
    return map;
  }, [textOverrides, pageSpec.id]);

  const pageAnnotations = useMemo(
    () => annotations.filter((a) => a.pageId === pageSpec.id),
    [annotations, pageSpec.id]
  );

  const selectedAnn = useMemo(
    () => pageAnnotations.find((a) => a.id === selectedAnnId) || null,
    [pageAnnotations, selectedAnnId]
  );

  const activeBlockTarget =
    activeBlockEdit && activeBlockEdit.pageId === pageSpec.id
      ? extractedBlocks.find((b) => b.id === activeBlockEdit.blockId) || null
      : null;

  const activeOverride = activeBlockTarget ? overrideMap.get(activeBlockTarget.id) || null : null;

  const activeInlineTextAnn = useMemo(
    () => pageAnnotations.find((a): a is Extract<PdfAnnotation, { kind: 'text' }> => a.kind === 'text' && a.id === activeTextAnnId) || null,
    [pageAnnotations, activeTextAnnId]
  );

  const getNormPt = (clientX: number, clientY: number) => {
    const svg = overlayRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const openBlockForEditing = (block: PdfEditableTextBlock) => {
    onFocusPage(pageIndex);
    onSelectAnn(null);
    onActivateTextAnn(null);
    setSizeMenuOpen(false);
    const existing = overrideMap.get(block.id);
    if (!existing) {
      onUpsertOverride({
        pageId: pageSpec.id,
        blockId: block.id,
        originalText: block.originalText,
        text: block.originalText,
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
        fontLoading: true,
        bold: block.bold,
        italic: block.italic,
        color: block.color,
        deleted: false,
      });
    } else if (!existing.resolvedFontCss) {
      onUpsertOverride({ ...existing, fontLoading: true });
    }
    onActivateBlockEdit({ pageId: pageSpec.id, blockId: block.id });
  };

  const startDragMoveOverride = (e: React.PointerEvent, ov: PdfExistingTextOverride) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const baseOvX = ov.x;
    const baseOvY = ov.baselineY;
    const onMove = (mv: PointerEvent) => {
      const dx = (mv.clientX - startX) / Math.max(1, pageDims.width);
      const dy = (mv.clientY - startY) / Math.max(1, pageDims.height);
      onUpsertOverride({
        ...ov,
        x: Math.max(0.01, Math.min(0.95, baseOvX + dx)),
        baselineY: Math.max(0.02, Math.min(0.98, baseOvY + dy)),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startDragMoveTextAnn = (e: React.PointerEvent, ann: Extract<PdfAnnotation, { kind: 'text' }>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const baseX = ann.x;
    const baseY = ann.y;
    const onMove = (mv: PointerEvent) => {
      const dx = (mv.clientX - startX) / Math.max(1, pageDims.width);
      const dy = (mv.clientY - startY) / Math.max(1, pageDims.height);
      onUpdateAnnotation(
        ann.id,
        (cur) =>
          cur.kind === 'text'
            ? {
                ...cur,
                x: Math.max(0.01, Math.min(0.95, baseX + dx)),
                y: Math.max(0.02, Math.min(0.98, baseY + dy)),
              }
            : cur,
        false
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    onFocusPage(pageIndex);
    const pt = getNormPt(e.clientX, e.clientY);

    if (activeBlockEdit || activeTextAnnId) {
      if (activeTextAnnId) {
        const curAnn = annotations.find((a) => a.id === activeTextAnnId);
        if (curAnn && curAnn.kind === 'text' && !curAnn.text.trim()) {
          onDeleteAnnotation(curAnn.id);
        }
      }
      onActivateBlockEdit(null);
      onActivateTextAnn(null);
      return;
    }

    if (tool === 'select') {
      onSelectAnn(null);
      return;
    }

    if (tool === 'text') {
      const id = `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const baselineOffset = (fontSize * scaleFactor * 0.35) / Math.max(1, pageDims.height);
      onAddAnnotation({
        id,
        kind: 'text',
        pageId: pageSpec.id,
        x: Math.min(0.92, pt.x),
        y: Math.max(0.03, Math.min(0.98, pt.y + baselineOffset)),
        text: '',
        fontSize,
        fontFamily,
        bold: fontBold,
        italic: fontItalic,
        color: strokeColor,
      });
      onSelectAnn(id);
      onActivateTextAnn(id);
      return;
    }

    if (tool === 'image' || tool === 'sign') {
      if (!pendingStamp) {
        onRequestImageUpload();
        return;
      }
      const w = 0.24;
      const pageAspect = pageDims.width / Math.max(1, pageDims.height);
      const h = Math.min(0.45, Math.max(0.045, (w * pageAspect) / pendingStamp.aspect));
      const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      onAddAnnotation({
        id,
        kind: 'image',
        pageId: pageSpec.id,
        x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
        y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
        w,
        h,
        dataUrl: pendingStamp.dataUrl,
      });
      onSelectAnn(id);
      return;
    }

    if (tool === 'form') {
      const id = `frm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      if (formKind === 'form-check') {
        const w = 0.03;
        const h = w * (pageDims.width / Math.max(1, pageDims.height));
        onAddAnnotation({
          id,
          kind: 'form-check',
          pageId: pageSpec.id,
          x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
          y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
          w,
          h,
          fieldName: `check_${annotations.length + 1}`,
          value: '',
          checked: true,
        });
        onSelectAnn(id);
        return;
      }
      const w = 0.24;
      const h = 0.036;
      onAddAnnotation({
        id,
        kind: 'form-text',
        pageId: pageSpec.id,
        x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
        y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
        w,
        h,
        fieldName: `field_${annotations.length + 1}`,
        value: 'Fillable text',
        checked: false,
      });
      onSelectAnn(id);
      return;
    }

    if (tool === 'shape' && (shapeKind === 'check' || shapeKind === 'cross')) {
      const w = 0.04;
      const h = w * (pageDims.width / Math.max(1, pageDims.height));
      const id = `shp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      onAddAnnotation({
        id,
        kind: 'shape',
        shape: shapeKind,
        pageId: pageSpec.id,
        x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
        y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
        w,
        h,
        x2: pt.x,
        y2: pt.y,
        color: strokeColor,
        strokeWidth: penSize,
      });
      onSelectAnn(id);
      return;
    }

    if (tool === 'shape' && (shapeKind === 'line' || shapeKind === 'arrow')) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      dragStartRef.current = pt;
      const line = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      draftLineRef.current = line;
      setDraftLine(line);
      return;
    }

    if (tool === 'annotate' && annotateKind === 'pen') {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      const pts = [pt];
      draftPenRef.current = pts;
      setDraftPen(pts);
      return;
    }

    if (tool === 'whiteout' || tool === 'annotate' || tool === 'shape' || tool === 'link') {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      dragStartRef.current = pt;
      const rect = { x: pt.x, y: pt.y, w: 0, h: 0 };
      draftRectRef.current = rect;
      setDraftRect(rect);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getNormPt(e.clientX, e.clientY);

    if (draggingRef.current) {
      const { kind, id, lastPt } = draggingRef.current;
      const dx = pt.x - lastPt.x;
      const dy = pt.y - lastPt.y;
      draggingRef.current.lastPt = pt;
      if (dx === 0 && dy === 0) return;

      onUpdateAnnotation(
        id,
        (a) => {
          if (kind === 'resize') {
            if (a.kind === 'image' || a.kind === 'whiteout' || a.kind === 'highlight' || a.kind === 'redact' || a.kind === 'underline' || a.kind === 'strike' || a.kind === 'link' || a.kind === 'form-text' || a.kind === 'form-check') {
              const nw = Math.max(0.03, Math.min(1 - a.x, a.w + dx));
              const nh = a.kind === 'image'
                ? Math.min(1 - a.y, nw * (a.h / Math.max(0.01, a.w)))
                : Math.max(0.02, Math.min(1 - a.y, a.h + dy));
              return { ...a, w: nw, h: nh };
            }
            if (a.kind === 'shape') {
              return {
                ...a,
                w: Math.max(0.02, Math.min(1 - a.x, a.w + dx)),
                h: Math.max(0.02, Math.min(1 - a.y, a.h + dy)),
                x2: Math.max(0, Math.min(1, a.x2 + dx)),
                y2: Math.max(0, Math.min(1, a.y2 + dy)),
              };
            }
            return a;
          }

          if (a.kind === 'text') {
            return {
              ...a,
              x: Math.max(0, Math.min(0.95, a.x + dx)),
              y: Math.max(0.02, Math.min(0.99, a.y + dy)),
            };
          }
          if (a.kind === 'pen') {
            return {
              ...a,
              points: a.points.map((p) => ({
                x: Math.max(0, Math.min(1, p.x + dx)),
                y: Math.max(0, Math.min(1, p.y + dy)),
              })),
            };
          }
          if (a.kind === 'shape') {
            return {
              ...a,
              x: Math.max(0, Math.min(1 - a.w, a.x + dx)),
              y: Math.max(0, Math.min(1 - a.h, a.y + dy)),
              x2: Math.max(0, Math.min(1, a.x2 + dx)),
              y2: Math.max(0, Math.min(1, a.y2 + dy)),
            };
          }
          return {
            ...a,
            x: Math.max(0, Math.min(1 - a.w, a.x + dx)),
            y: Math.max(0, Math.min(1 - a.h, a.y + dy)),
          };
        },
        false
      );
      return;
    }

    if (tool === 'shape' && (shapeKind === 'line' || shapeKind === 'arrow') && dragStartRef.current) {
      const s = dragStartRef.current;
      const line = { x1: s.x, y1: s.y, x2: pt.x, y2: pt.y };
      draftLineRef.current = line;
      setDraftLine(line);
      return;
    }

    if (tool === 'annotate' && annotateKind === 'pen' && draftPenRef.current) {
      const next = [...draftPenRef.current, pt];
      draftPenRef.current = next;
      setDraftPen(next);
      return;
    }

    if (dragStartRef.current) {
      const s = dragStartRef.current;
      const rect = {
        x: Math.min(s.x, pt.x),
        y: Math.min(s.y, pt.y),
        w: Math.abs(pt.x - s.x),
        h: Math.abs(pt.y - s.y),
      };
      draftRectRef.current = rect;
      setDraftRect(rect);
    }
  };

  const handleSvgPointerUp = () => {
    if (draggingRef.current) {
      draggingRef.current = null;
      return;
    }

    const line = draftLineRef.current;
    if (tool === 'shape' && (shapeKind === 'line' || shapeKind === 'arrow') && line) {
      if (Math.hypot(line.x2 - line.x1, line.y2 - line.y1) > 0.015) {
        const id = `shp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        onAddAnnotation({
          id,
          kind: 'shape',
          shape: shapeKind,
          pageId: pageSpec.id,
          x: line.x1,
          y: line.y1,
          w: Math.abs(line.x2 - line.x1),
          h: Math.abs(line.y2 - line.y1),
          x2: line.x2,
          y2: line.y2,
          color: strokeColor,
          strokeWidth: penSize,
        });
        onSelectAnn(id);
      }
      dragStartRef.current = null;
      draftLineRef.current = null;
      setDraftLine(null);
      return;
    }

    const pts = draftPenRef.current;
    if (tool === 'annotate' && annotateKind === 'pen' && pts) {
      if (pts.length >= 2) {
        const id = `pen_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        onAddAnnotation({
          id,
          kind: 'pen',
          pageId: pageSpec.id,
          color: strokeColor,
          width: penSize,
          points: pts,
        });
        onSelectAnn(id);
      }
      draftPenRef.current = null;
      setDraftPen(null);
      return;
    }

    const rect = draftRectRef.current;
    if (rect) {
      if (rect.w > 0.012 && rect.h > 0.01) {
        if (tool === 'link') {
          const id = `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          onAddAnnotation({
            id,
            kind: 'link',
            pageId: pageSpec.id,
            ...rect,
            url: 'https://',
          });
          onSelectAnn(id);
        } else if (tool === 'whiteout') {
          const id = `wht_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          onAddAnnotation({
            id,
            kind: 'whiteout',
            pageId: pageSpec.id,
            ...rect,
            color: '#FFFFFF',
          });
          onSelectAnn(id);
        } else if (tool === 'annotate' && annotateKind !== 'pen') {
          const id = `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          onAddAnnotation({
            id,
            kind: annotateKind,
            pageId: pageSpec.id,
            ...rect,
            color: annotateKind === 'highlight' ? '#FDE047' : annotateKind === 'redact' ? '#0F172A' : strokeColor,
          });
          onSelectAnn(id);
        } else if (tool === 'shape') {
          const id = `shp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          onAddAnnotation({
            id,
            kind: 'shape',
            shape: shapeKind,
            pageId: pageSpec.id,
            ...rect,
            x2: rect.x + rect.w,
            y2: rect.y + rect.h,
            color: strokeColor,
            strokeWidth: penSize,
          });
          onSelectAnn(id);
        }
      }
      dragStartRef.current = null;
      draftRectRef.current = null;
      setDraftRect(null);
    }
  };

  const renderArrowHead = (x1: number, y1: number, x2: number, y2: number, color: string, sw: number) => {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.max(10, sw * 4);
    const p1x = x2 - len * Math.cos(angle - Math.PI / 6);
    const p1y = y2 - len * Math.sin(angle - Math.PI / 6);
    const p2x = x2 - len * Math.cos(angle + Math.PI / 6);
    const p2y = y2 - len * Math.sin(angle + Math.PI / 6);
    return (
      <polyline
        points={`${p1x},${p1y} ${x2},${y2} ${p2x},${p2y}`}
        fill="none"
        stroke={color}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  };

  return (
    <div className="flex flex-col items-center">
      {/* Sejda Centered Per-Page Header Strip */}
      <div
        className="mb-2.5 flex w-full flex-wrap items-center justify-center gap-2.5 text-xs text-[#475569] dark:text-[#94A3B8]"
        style={{ maxWidth: `${pageDims.width}px` }}
      >
        <span className="font-display text-lg font-medium text-[#3B82F6] tabular-nums dark:text-[#60A5FA]">
          {pageIndex + 1}
        </span>

        <div className="inline-flex items-center divide-x divide-[#CBD5E1] overflow-hidden rounded-[4px] border border-[#93C5FD] bg-white shadow-2xs dark:divide-[#334155] dark:border-[#334155] dark:bg-[#111622]">
          <button
            type="button"
            disabled={totalPages <= 1}
            onClick={() => onDeletePage(pageIndex)}
            aria-label={`Delete page ${pageIndex + 1}`}
            title="Delete page"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] hover:text-[#DC2626] disabled:opacity-30 cursor-pointer dark:text-[#60A5FA]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={zoom >= 1.75}
            onClick={() => onZoomDelta(0.15)}
            aria-label={`Zoom in page ${pageIndex + 1}`}
            title="Zoom in"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-30 cursor-pointer dark:text-[#60A5FA]"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={zoom <= 0.6}
            onClick={() => onZoomDelta(-0.15)}
            aria-label={`Zoom out page ${pageIndex + 1}`}
            title="Zoom out"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-30 cursor-pointer dark:text-[#60A5FA]"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onRotatePage(pageIndex, -90)}
            aria-label={`Rotate page ${pageIndex + 1} left`}
            title="Rotate counter-clockwise 90°"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer dark:text-[#60A5FA]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onRotatePage(pageIndex, 90)}
            aria-label={`Rotate page ${pageIndex + 1}`}
            title="Rotate clockwise 90°"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer dark:text-[#60A5FA]"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          {totalPages > 1 && (
            <>
              <button
                type="button"
                disabled={pageIndex === 0}
                onClick={() => onMovePage(pageIndex, -1)}
                aria-label={`Move page ${pageIndex + 1} up`}
                title="Move page up"
                className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-30 cursor-pointer dark:text-[#60A5FA]"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={pageIndex >= totalPages - 1}
                onClick={() => onMovePage(pageIndex, 1)}
                aria-label={`Move page ${pageIndex + 1} down`}
                title="Move page down"
                className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] disabled:opacity-30 cursor-pointer dark:text-[#60A5FA]"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => onDuplicatePage(pageIndex)}
            aria-label={`Duplicate page ${pageIndex + 1}`}
            title="Duplicate page"
            className="inline-flex h-7 w-7 items-center justify-center text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer dark:text-[#60A5FA]"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onInsertBlankBefore(pageIndex)}
          aria-label={`Insert blank page before page ${pageIndex + 1}`}
          className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-[#93C5FD] bg-white px-2.5 text-xs font-medium text-[#2563EB] shadow-2xs hover:bg-[#EFF6FF] whitespace-nowrap shrink-0 cursor-pointer dark:border-[#334155] dark:bg-[#111622] dark:text-[#60A5FA]"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          <span>Insert page here</span>
        </button>

        {(pageSpec.rotationDeg !== 0 || pageSpec.sourcePageNumber === 0) && (
          <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
            {pageSpec.sourcePageNumber === 0 ? 'Blank' : ''}
            {pageSpec.sourcePageNumber === 0 && pageSpec.rotationDeg !== 0 ? ' · ' : ''}
            {pageSpec.rotationDeg !== 0 ? `${pageSpec.rotationDeg}°` : ''}
          </span>
        )}
      </div>

      {/* Paper Sheet Container */}
      <div
        className="relative bg-white shadow-md ring-1 ring-[#CBD5E1]/70 dark:ring-[#334155]"
        data-testid={`pdf-page-sheet-${pageIndex + 1}`}
        style={{ width: `${pageDims.width}px`, height: `${pageDims.height}px` }}
      >
        <canvas ref={canvasRef} className="block h-full w-full bg-white" />

        {/* Interactive Vector SVG Overlay */}
        <svg
          ref={overlayRef}
          data-testid={pageIndex === 0 ? 'pdf-annotation-overlay' : `pdf-annotation-overlay-${pageIndex + 1}`}
          viewBox={`0 0 ${pageDims.width} ${pageDims.height}`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
          className={`absolute inset-0 h-full w-full ${
            tool === 'text' ? 'cursor-text' : tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
          }`}
        >
          {/* 1. In-Place Edited/Deleted Original PDF Text Masks & Replacement Vector Text */}
          {Array.from(overrideMap.values()).map((ov) => {
            if (!isOverrideModified(ov)) return null;
            const fsPx = ov.fontSizePt * scaleFactor;
            return (
              <g key={`ov_${ov.blockId}`}>
                <rect
                  x={Math.max(0, ov.origX * pageDims.width - 1)}
                  y={Math.max(0, ov.origY * pageDims.height - 1)}
                  width={ov.origW * pageDims.width + 3}
                  height={ov.origH * pageDims.height + 2}
                  fill={ov.bgColor || '#FFFFFF'}
                />
                {!ov.deleted && ov.text && (
                  <text
                    x={ov.x * pageDims.width}
                    y={ov.baselineY * pageDims.height}
                    dominantBaseline="alphabetic"
                    fill={ov.color}
                    fontSize={fsPx}
                    fontWeight={ov.bold ? (ov.fontWeight >= 600 ? ov.fontWeight : 700) : Math.min(500, ov.fontWeight || 400)}
                    fontStyle={ov.italic ? 'italic' : 'normal'}
                    fontFamily={cssFontFamilyForOverride(ov)}
                  >
                    {ov.text}
                  </text>
                )}
              </g>
            );
          })}

          {/* 2. User Annotations */}
          {pageAnnotations.map((a) => {
            const isSel = a.id === selectedAnnId;
            const dragEvents = {
              onPointerDown: (e: React.PointerEvent<SVGElement>) => {
                if (tool === 'select' || a.kind === 'image' || a.kind === 'link' || a.kind === 'form-text' || a.kind === 'form-check') {
                  e.stopPropagation();
                  onFocusPage(pageIndex);
                  onSelectAnn(a.id);
                  draggingRef.current = { kind: 'move', id: a.id, lastPt: getNormPt(e.clientX, e.clientY) };
                  try { overlayRef.current?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
                } else if (tool === 'text' && a.kind === 'text') {
                  e.stopPropagation();
                  onFocusPage(pageIndex);
                  onSelectAnn(a.id);
                  onActivateTextAnn(a.id);
                }
              },
              onDoubleClick: (e: React.MouseEvent<SVGElement>) => {
                if (a.kind === 'text') {
                  e.stopPropagation();
                  onSelectAnn(a.id);
                  onActivateTextAnn(a.id);
                }
              },
              style: { cursor: tool === 'select' ? 'move' : a.kind === 'text' ? 'text' : undefined },
            };

            if (a.kind === 'whiteout') {
              return (
                <rect
                  key={a.id}
                  {...dragEvents}
                  x={a.x * pageDims.width}
                  y={a.y * pageDims.height}
                  width={a.w * pageDims.width}
                  height={a.h * pageDims.height}
                  fill="#FFFFFF"
                  stroke={isSel ? '#2563EB' : '#CBD5E1'}
                  strokeDasharray={isSel ? '4 2' : '2 2'}
                  strokeWidth={isSel ? 1.8 : 1}
                />
              );
            }
            if (a.kind === 'highlight') {
              return (
                <rect
                  key={a.id}
                  {...dragEvents}
                  x={a.x * pageDims.width}
                  y={a.y * pageDims.height}
                  width={a.w * pageDims.width}
                  height={a.h * pageDims.height}
                  fill={a.color}
                  fillOpacity={0.42}
                  stroke={isSel ? '#2563EB' : 'none'}
                  strokeDasharray={isSel ? '4 2' : undefined}
                  strokeWidth={isSel ? 1.5 : 0}
                />
              );
            }
            if (a.kind === 'underline') {
              const yLine = (a.y + a.h) * pageDims.height;
              return (
                <g key={a.id} {...dragEvents}>
                  <rect
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    fill="transparent"
                  />
                  <line
                    x1={a.x * pageDims.width}
                    y1={yLine}
                    x2={(a.x + a.w) * pageDims.width}
                    y2={yLine}
                    stroke={a.color}
                    strokeWidth={2.5}
                  />
                </g>
              );
            }
            if (a.kind === 'strike') {
              const yMid = (a.y + a.h / 2) * pageDims.height;
              return (
                <g key={a.id} {...dragEvents}>
                  <rect
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    fill="transparent"
                  />
                  <line
                    x1={a.x * pageDims.width}
                    y1={yMid}
                    x2={(a.x + a.w) * pageDims.width}
                    y2={yMid}
                    stroke="#DC2626"
                    strokeWidth={2.2}
                  />
                </g>
              );
            }
            if (a.kind === 'redact') {
              return (
                <rect
                  key={a.id}
                  {...dragEvents}
                  x={a.x * pageDims.width}
                  y={a.y * pageDims.height}
                  width={a.w * pageDims.width}
                  height={a.h * pageDims.height}
                  fill="#0F172A"
                  stroke={isSel ? '#2563EB' : 'none'}
                  strokeDasharray={isSel ? '4 2' : undefined}
                  strokeWidth={isSel ? 1.5 : 0}
                />
              );
            }
            if (a.kind === 'link') {
              return (
                <g key={a.id} {...dragEvents}>
                  <rect
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    fill="rgba(37, 99, 235, 0.1)"
                    stroke="#2563EB"
                    strokeDasharray="4 2"
                    strokeWidth={isSel ? 2 : 1.2}
                    rx={2}
                  />
                </g>
              );
            }
            if (a.kind === 'form-text') {
              return (
                <g key={a.id} {...dragEvents}>
                  <rect
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    fill="rgba(219, 234, 254, 0.55)"
                    stroke={isSel ? '#1D4ED8' : '#3B82F6'}
                    strokeWidth={1.5}
                    rx={2}
                  />
                  <text
                    x={a.x * pageDims.width + 6}
                    y={(a.y + a.h * 0.68) * pageDims.height}
                    fontSize={Math.max(10, a.h * pageDims.height * 0.55)}
                    fill="#1E3A8A"
                    fontFamily="Helvetica, Arial, sans-serif"
                  >
                    {a.value || a.fieldName}
                  </text>
                </g>
              );
            }
            if (a.kind === 'form-check') {
              const cx = a.x * pageDims.width;
              const cy = a.y * pageDims.height;
              const cw = a.w * pageDims.width;
              const ch = a.h * pageDims.height;
              return (
                <g key={a.id} {...dragEvents}>
                  <rect
                    x={cx}
                    y={cy}
                    width={cw}
                    height={ch}
                    fill="rgba(219, 234, 254, 0.7)"
                    stroke="#2563EB"
                    strokeWidth={1.5}
                    rx={2}
                  />
                  {a.checked && (
                    <polyline
                      points={`${cx + cw * 0.2},${cy + ch * 0.52} ${cx + cw * 0.42},${cy + ch * 0.78} ${cx + cw * 0.82},${cy + ch * 0.24}`}
                      fill="none"
                      stroke="#1E3A8A"
                      strokeWidth={2.2}
                      strokeLinecap="round"
                    />
                  )}
                </g>
              );
            }
            if (a.kind === 'text') {
              if (a.id === activeTextAnnId) return null; // rendered in HTML inline editor overlay
              const fs = a.fontSize * scaleFactor;
              const familyCss = a.resolvedFontCss
                ? `"${a.resolvedFontCss}", ${cssFontFamilyForPdf(a.fontFamily)}`
                : cssFontFamilyForPdf(a.fontFamily);
              const weightVal = a.bold ? (a.fontWeight && a.fontWeight >= 600 ? a.fontWeight : 700) : Math.min(500, a.fontWeight || 400);
              return (
                <g key={a.id} {...dragEvents}>
                  {isSel && (
                    <rect
                      x={a.x * pageDims.width - 4}
                      y={a.y * pageDims.height - fs}
                      width={Math.max(44, measureTextPx(a.text || 'Text', familyCss, fs, weightVal, a.italic) + 10)}
                      height={fs * 1.25}
                      fill="rgba(37, 99, 235, 0.08)"
                      stroke="#2563EB"
                      strokeDasharray="4 2"
                      strokeWidth={1.2}
                      rx={3}
                    />
                  )}
                  <text
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    dominantBaseline="alphabetic"
                    fill={a.color}
                    fontSize={fs}
                    fontWeight={weightVal}
                    fontStyle={a.italic ? 'italic' : 'normal'}
                    fontFamily={familyCss}
                  >
                    {a.text || 'Text'}
                  </text>
                </g>
              );
            }
            if (a.kind === 'shape') {
              const sw = Math.max(1.5, a.strokeWidth * 1.2 * zoom);
              if (a.shape === 'rect') {
                return (
                  <rect
                    key={a.id}
                    {...dragEvents}
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    fill="transparent"
                    stroke={a.color}
                    strokeWidth={sw}
                    strokeDasharray={isSel ? '5 3' : undefined}
                  />
                );
              }
              if (a.shape === 'ellipse') {
                return (
                  <ellipse
                    key={a.id}
                    {...dragEvents}
                    cx={(a.x + a.w / 2) * pageDims.width}
                    cy={(a.y + a.h / 2) * pageDims.height}
                    rx={(a.w * pageDims.width) / 2}
                    ry={(a.h * pageDims.height) / 2}
                    fill="transparent"
                    stroke={a.color}
                    strokeWidth={sw}
                    strokeDasharray={isSel ? '5 3' : undefined}
                  />
                );
              }
              if (a.shape === 'line' || a.shape === 'arrow') {
                const x1 = a.x * pageDims.width;
                const y1 = a.y * pageDims.height;
                const x2 = a.x2 * pageDims.width;
                const y2 = a.y2 * pageDims.height;
                return (
                  <g key={a.id} {...dragEvents}>
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={a.color} strokeWidth={sw} strokeLinecap="round" />
                    {a.shape === 'arrow' && renderArrowHead(x1, y1, x2, y2, a.color, sw)}
                  </g>
                );
              }
              if (a.shape === 'check') {
                const p1 = `${((a.x + a.w * 0.15) * pageDims.width).toFixed(1)},${((a.y + a.h * 0.55) * pageDims.height).toFixed(1)}`;
                const p2 = `${((a.x + a.w * 0.42) * pageDims.width).toFixed(1)},${((a.y + a.h * 0.82) * pageDims.height).toFixed(1)}`;
                const p3 = `${((a.x + a.w * 0.88) * pageDims.width).toFixed(1)},${((a.y + a.h * 0.22) * pageDims.height).toFixed(1)}`;
                return (
                  <polyline
                    key={a.id}
                    {...dragEvents}
                    points={`${p1} ${p2} ${p3}`}
                    fill="none"
                    stroke={a.color}
                    strokeWidth={sw}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              }
              return (
                <g key={a.id} {...dragEvents}>
                  <line
                    x1={(a.x + a.w * 0.18) * pageDims.width}
                    y1={(a.y + a.h * 0.18) * pageDims.height}
                    x2={(a.x + a.w * 0.82) * pageDims.width}
                    y2={(a.y + a.h * 0.82) * pageDims.height}
                    stroke={a.color}
                    strokeWidth={sw}
                    strokeLinecap="round"
                  />
                  <line
                    x1={(a.x + a.w * 0.82) * pageDims.width}
                    y1={(a.y + a.h * 0.18) * pageDims.height}
                    x2={(a.x + a.w * 0.18) * pageDims.width}
                    y2={(a.y + a.h * 0.82) * pageDims.height}
                    stroke={a.color}
                    strokeWidth={sw}
                    strokeLinecap="round"
                  />
                </g>
              );
            }
            if (a.kind === 'pen') {
              const pts = a.points
                .map((p) => `${(p.x * pageDims.width).toFixed(1)},${(p.y * pageDims.height).toFixed(1)}`)
                .join(' ');
              return (
                <polyline
                  key={a.id}
                  {...dragEvents}
                  points={pts}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={a.width * 1.2 * zoom}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }
            if (a.kind === 'image') {
              return (
                <g key={a.id} {...dragEvents}>
                  <image
                    href={a.dataUrl}
                    x={a.x * pageDims.width}
                    y={a.y * pageDims.height}
                    width={a.w * pageDims.width}
                    height={a.h * pageDims.height}
                    preserveAspectRatio="none"
                  />
                  {isSel && (
                    <rect
                      x={a.x * pageDims.width}
                      y={a.y * pageDims.height}
                      width={a.w * pageDims.width}
                      height={a.h * pageDims.height}
                      fill="none"
                      stroke="#2563EB"
                      strokeDasharray="4 2"
                      strokeWidth={1.6}
                    />
                  )}
                </g>
              );
            }
            return null;
          })}

          {/* Draft overlays while dragging */}
          {draftRect && (
            tool === 'shape' && shapeKind === 'ellipse' ? (
              <ellipse
                cx={(draftRect.x + draftRect.w / 2) * pageDims.width}
                cy={(draftRect.y + draftRect.h / 2) * pageDims.height}
                rx={(draftRect.w * pageDims.width) / 2}
                ry={(draftRect.h * pageDims.height) / 2}
                fill="transparent"
                stroke={strokeColor}
                strokeWidth={penSize * 1.2 * zoom}
                strokeDasharray="4 4"
              />
            ) : (
              <rect
                x={draftRect.x * pageDims.width}
                y={draftRect.y * pageDims.height}
                width={draftRect.w * pageDims.width}
                height={draftRect.h * pageDims.height}
                fill={
                  tool === 'whiteout'
                    ? '#FFFFFF'
                    : tool === 'annotate' && annotateKind === 'redact'
                    ? '#0F172A'
                    : tool === 'annotate' && annotateKind === 'highlight'
                    ? '#FDE047'
                    : tool === 'link'
                    ? 'rgba(37, 99, 235, 0.14)'
                    : 'transparent'
                }
                fillOpacity={tool === 'annotate' && annotateKind === 'highlight' ? 0.42 : 1}
                stroke={tool === 'shape' ? strokeColor : '#2563EB'}
                strokeWidth={tool === 'shape' ? penSize * 1.2 * zoom : 1.5}
                strokeDasharray="4 4"
              />
            )
          )}

          {draftLine && (
            <g>
              <line
                x1={draftLine.x1 * pageDims.width}
                y1={draftLine.y1 * pageDims.height}
                x2={draftLine.x2 * pageDims.width}
                y2={draftLine.y2 * pageDims.height}
                stroke={strokeColor}
                strokeWidth={penSize * 1.2 * zoom}
                strokeDasharray="4 4"
              />
              {shapeKind === 'arrow' &&
                renderArrowHead(
                  draftLine.x1 * pageDims.width,
                  draftLine.y1 * pageDims.height,
                  draftLine.x2 * pageDims.width,
                  draftLine.y2 * pageDims.height,
                  strokeColor,
                  penSize * 1.2 * zoom
                )}
            </g>
          )}

          {draftPen && draftPen.length >= 2 && (
            <polyline
              points={draftPen
                .map((p) => `${(p.x * pageDims.width).toFixed(1)},${(p.y * pageDims.height).toFixed(1)}`)
                .join(' ')}
              fill="none"
              stroke={strokeColor}
              strokeWidth={penSize * 1.2 * zoom}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>

        {/* 3. Clickable Existing PDF Text Hitboxes (Sejda In-Place Text Editing!) */}
        {(tool === 'text' || tool === 'select') && (
          <div className="pointer-events-none absolute inset-0">
            {extractedBlocks.map((block) => {
              const ov = overrideMap.get(block.id);
              const isEditingThis = activeBlockEdit?.pageId === pageSpec.id && activeBlockEdit.blockId === block.id;
              if (isEditingThis || ov?.deleted) return null;
              const isHovered = hoveredBlockId === block.id;
              return (
                <button
                  key={block.id}
                  type="button"
                  data-testid={`pdf-text-block-${pageIndex + 1}`}
                  aria-label={`Edit PDF text: ${ov ? ov.text : block.originalText}`}
                  onMouseEnter={() => setHoveredBlockId(block.id)}
                  onMouseLeave={() => setHoveredBlockId((h) => (h === block.id ? null : h))}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openBlockForEditing(block);
                  }}
                  className={`pointer-events-auto absolute rounded-[2px] border text-left transition-colors ${
                    isHovered
                      ? 'border-dashed border-[#2563EB] bg-[#2563EB]/8 cursor-text'
                      : 'border-transparent hover:border-dashed hover:border-[#2563EB]/70 cursor-text'
                  }`}
                  style={{
                    left: `${(ov ? ov.x : block.x) * 100}%`,
                    top: `${(ov ? Math.max(0, ov.baselineY - block.h * 0.78) : block.y) * 100}%`,
                    width: `${Math.max(3, block.w * 100)}%`,
                    height: `${Math.max(1.8, block.h * 100)}%`,
                  }}
                />
              );
            })}
          </div>
        )}

        {/* 4. Active Inline Editor for Existing PDF Text Block (Sejda Connected Micro-Toolbar + Zero-Jump Input) */}
        {activeBlockTarget && activeOverride && (() => {
          const fsPx = activeOverride.fontSizePt * scaleFactor;
          const fontCss = cssFontFamilyForOverride(activeOverride);
          const weightVal = activeOverride.bold
            ? activeOverride.fontWeight >= 600
              ? activeOverride.fontWeight
              : 700
            : Math.min(500, activeOverride.fontWeight || 400);
          const measuredPx = measureTextPx(activeOverride.text, fontCss, fsPx, weightVal, activeOverride.italic);
          const boxWidthPx = Math.max(44, Math.ceil(measuredPx + 14));
          const boxHeightPx = Math.max(16, Math.ceil(fsPx * 1.18 + 2));
          const inputTopPx = Math.max(1, activeOverride.baselineY * pageDims.height - fsPx * 0.90 - 1);
          const inputLeftPx = Math.max(1, activeOverride.x * pageDims.width - 3);
          const toolbarBelow = inputTopPx < 48;

          const parsedActive = parsePdfFontSpec(activeOverride.rawFontName, {
            fallbackCategory: activeOverride.fontFamily,
            weightHint: activeOverride.fontWeight,
            italicHint: activeOverride.italic,
          });
          const selectVal =
            parsedActive.queryFamily === 'Liberation Sans'
              ? 'cat:helvetica'
              : parsedActive.queryFamily === 'Liberation Serif'
              ? 'cat:times'
              : parsedActive.queryFamily === 'Liberation Mono'
              ? 'cat:courier'
              : `font:${parsedActive.queryFamily}`;
          const presetFonts = [
            'TeX Gyre Heros',
            'Lato',
            'Roboto',
            'Inter',
            'Open Sans',
            'Carlito',
            'Caladea',
            'EB Garamond',
            'Merriweather',
            'JetBrains Mono',
          ];
          const isCustomMatched =
            selectVal.startsWith('font:') && !presetFonts.includes(parsedActive.queryFamily);

          return (
            <div
              className="absolute z-30"
              style={{
                left: `${inputLeftPx}px`,
                top: `${inputTopPx}px`,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {/* Sejda Connected White/Blue Micro-Toolbar */}
              <div
                className={`absolute left-0 z-40 inline-flex flex-nowrap items-center divide-x divide-[#CBD5E1] rounded-[4px] border border-[#93C5FD] bg-white text-xs text-[#2563EB] shadow-md dark:divide-[#334155] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#60A5FA] ${
                  toolbarBelow ? 'top-full mt-2' : 'bottom-full mb-2'
                }`}
              >
                <button
                  type="button"
                  aria-label="Inline text bold"
                  title="Bold"
                  onClick={() => {
                    const nextBold = !activeOverride.bold;
                    const nextWeight = nextBold
                      ? Math.max(700, activeOverride.origFontWeight >= 700 ? activeOverride.origFontWeight : 700)
                      : 400;
                    onUpsertOverride({
                      ...activeOverride,
                      bold: nextBold,
                      fontWeight: nextWeight,
                      resolvedFontCss: undefined,
                      fontLoading: true,
                    });
                  }}
                  className={`inline-flex h-7 w-7 items-center justify-center cursor-pointer ${
                    activeOverride.bold ? 'bg-[#DBEAFE] text-[#1D4ED8]' : 'hover:bg-[#EFF6FF]'
                  }`}
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Inline text italic"
                  title="Italic"
                  onClick={() =>
                    onUpsertOverride({
                      ...activeOverride,
                      italic: !activeOverride.italic,
                      resolvedFontCss: undefined,
                      fontLoading: true,
                    })
                  }
                  className={`inline-flex h-7 w-7 items-center justify-center cursor-pointer ${
                    activeOverride.italic ? 'bg-[#DBEAFE] text-[#1D4ED8]' : 'hover:bg-[#EFF6FF]'
                  }`}
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>

                {/* Font Size numeric + preset popover */}
                <div className="relative flex items-center">
                  <input
                    type="number"
                    aria-label="Inline text font size"
                    min={4}
                    max={144}
                    step={0.5}
                    value={Number(activeOverride.fontSizePt.toFixed(2))}
                    onChange={(e) =>
                      onUpsertOverride({
                        ...activeOverride,
                        fontSizePt: Math.max(4, Math.min(144, Number(e.target.value) || 12)),
                      })
                    }
                    className="h-7 w-12 bg-transparent px-1.5 text-center font-mono text-[11px] font-semibold text-[#1E293B] outline-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none dark:text-[#F8FAFC]"
                  />
                  <button
                    type="button"
                    aria-label="Font size presets"
                    onClick={() => setSizeMenuOpen((o) => !o)}
                    className="inline-flex h-7 items-center px-1 text-[10px] hover:bg-[#EFF6FF] cursor-pointer"
                  >
                    ▾
                  </button>
                  {sizeMenuOpen && (
                    <div className="absolute left-0 top-full z-50 mt-1 grid w-28 grid-cols-2 gap-0.5 rounded-md border border-[#CBD5E1] bg-white p-1 shadow-lg dark:border-[#334155] dark:bg-[#1E293B]">
                      {FONT_SIZE_PRESETS.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            onUpsertOverride({ ...activeOverride, fontSizePt: sz });
                            setSizeMenuOpen(false);
                          }}
                          className={`rounded px-1.5 py-1 text-left font-mono text-[11px] tabular-nums cursor-pointer ${
                            Math.abs(activeOverride.fontSizePt - sz) < 0.3
                              ? 'bg-[#DBEAFE] font-bold text-[#1D4ED8]'
                              : 'text-[#334155] hover:bg-[#F1F5F9] dark:text-[#CBD5E1]'
                          }`}
                        >
                          {sz} pt
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Font Family */}
                <select
                  aria-label="Inline text font family"
                  value={selectVal}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('cat:')) {
                      const cat = val.slice(4) as PdfStandardFamily;
                      const label = cat === 'times' ? 'Times New Roman' : cat === 'courier' ? 'Courier New' : 'Arial';
                      onUpsertOverride({
                        ...activeOverride,
                        fontFamily: cat,
                        rawFontName: label,
                        resolvedFontLabel: label,
                        resolvedFontCss: undefined,
                        fontLoading: true,
                      });
                    } else {
                      const chosen = val.slice(5);
                      const chosenSpec = parsePdfFontSpec(chosen, {
                        fallbackCategory: activeOverride.fontFamily,
                        weightHint: activeOverride.fontWeight,
                        italicHint: activeOverride.italic,
                      });
                      onUpsertOverride({
                        ...activeOverride,
                        fontFamily: chosenSpec.category,
                        rawFontName: chosen,
                        resolvedFontLabel: chosenSpec.displayLabel,
                        resolvedFontCss: undefined,
                        fontLoading: true,
                      });
                    }
                  }}
                  className="h-7 max-w-[178px] bg-transparent px-1.5 text-[11px] font-medium text-[#1E293B] outline-none dark:text-[#F8FAFC]"
                >
                  {isCustomMatched && (
                    <option value={selectVal}>
                      {activeOverride.resolvedFontLabel || parsedActive.displayLabel}
                    </option>
                  )}
                  <option value="cat:helvetica">Arial / Liberation</option>
                  <option value="font:TeX Gyre Heros">Helvetica / TeX Gyre Heros</option>
                  <option value="cat:times">Times / Serif</option>
                  <option value="cat:courier">Courier / Mono</option>
                  <option value="font:Lato">Lato</option>
                  <option value="font:Roboto">Roboto</option>
                  <option value="font:Inter">Inter</option>
                  <option value="font:Open Sans">Open Sans</option>
                  <option value="font:Carlito">Calibri (Carlito)</option>
                  <option value="font:Caladea">Cambria (Caladea)</option>
                  <option value="font:EB Garamond">EB Garamond</option>
                  <option value="font:Merriweather">Merriweather</option>
                  <option value="font:JetBrains Mono">JetBrains Mono</option>
                </select>

                {/* Text Color */}
                <label
                  title="Text color"
                  className="relative inline-flex h-7 w-8 cursor-pointer items-center justify-center hover:bg-[#EFF6FF]"
                >
                  <Palette className="h-3.5 w-3.5" style={{ color: activeOverride.color }} />
                  <input
                    type="color"
                    aria-label="Inline text color"
                    value={activeOverride.color}
                    onChange={(e) => onUpsertOverride({ ...activeOverride, color: e.target.value })}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </label>

                {/* Drag-Move Handle */}
                <button
                  type="button"
                  aria-label="Move existing PDF text block"
                  title="Drag to move text"
                  onPointerDown={(e) => startDragMoveOverride(e, activeOverride)}
                  className="inline-flex h-7 w-7 items-center justify-center hover:bg-[#EFF6FF] cursor-grab active:cursor-grabbing"
                >
                  <Move className="h-3.5 w-3.5" />
                </button>

                {/* Duplicate Line */}
                <button
                  type="button"
                  aria-label="Duplicate PDF text line"
                  title="Duplicate line"
                  onClick={() => {
                    const dupId = `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                    onAddAnnotation({
                      id: dupId,
                      kind: 'text',
                      pageId: pageSpec.id,
                      x: activeOverride.x,
                      y: Math.min(0.96, activeOverride.baselineY + Math.max(0.024, (activeOverride.fontSizePt * 1.45) / Math.max(1, pageDims.height / scaleFactor))),
                      text: activeOverride.text,
                      fontSize: activeOverride.fontSizePt,
                      fontFamily: activeOverride.fontFamily,
                      rawFontName: activeOverride.rawFontName,
                      fontWeight: weightVal,
                      resolvedFontCss: activeOverride.resolvedFontCss,
                      resolvedFontLabel: activeOverride.resolvedFontLabel,
                      bold: activeOverride.bold,
                      italic: activeOverride.italic,
                      color: activeOverride.color,
                    });
                    onActivateBlockEdit(null);
                    onSelectAnn(dupId);
                    onActivateTextAnn(dupId);
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center hover:bg-[#EFF6FF] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>

                {isOverrideModified(activeOverride) && (
                  <button
                    type="button"
                    aria-label="Revert to original PDF text"
                    title="Revert to original"
                    onClick={() => {
                      onRemoveOverride(pageSpec.id, activeBlockTarget.id);
                      onActivateBlockEdit(null);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center text-[#475569] hover:bg-[#F1F5F9] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}

                {/* Delete */}
                <button
                  type="button"
                  aria-label="Delete original PDF text line"
                  title="Delete text line"
                  onClick={() => {
                    onUpsertOverride({ ...activeOverride, deleted: true, text: '' });
                    onActivateBlockEdit(null);
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <input
                type="text"
                autoFocus
                aria-label="Edit existing PDF text input"
                value={activeOverride.text}
                onChange={(e) => onUpsertOverride({ ...activeOverride, text: e.target.value, deleted: false })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    onActivateBlockEdit(null);
                  }
                }}
                className="box-border border border-[#0EA5E9] px-[2px] py-0 outline-none shadow-2xs"
                style={{
                  backgroundColor: activeOverride.bgColor || '#FFFFFF',
                  width: `${boxWidthPx}px`,
                  height: `${boxHeightPx}px`,
                  fontSize: `${fsPx}px`,
                  lineHeight: 1,
                  fontFamily: fontCss,
                  fontWeight: weightVal,
                  fontStyle: activeOverride.italic ? 'italic' : 'normal',
                  color: activeOverride.color,
                }}
              />
            </div>
          );
        })()}

        {/* 5. Active Inline Editor for Newly Added Text Annotation (Exact Same Sejda Micro-Toolbar) */}
        {activeInlineTextAnn && (() => {
          const fsPx = activeInlineTextAnn.fontSize * scaleFactor;
          const fontCss = activeInlineTextAnn.resolvedFontCss
            ? `"${activeInlineTextAnn.resolvedFontCss}", ${cssFontFamilyForPdf(activeInlineTextAnn.fontFamily)}`
            : cssFontFamilyForPdf(activeInlineTextAnn.fontFamily);
          const weightVal = activeInlineTextAnn.bold
            ? activeInlineTextAnn.fontWeight && activeInlineTextAnn.fontWeight >= 600
              ? activeInlineTextAnn.fontWeight
              : 700
            : Math.min(500, activeInlineTextAnn.fontWeight || 400);
          const measuredPx = measureTextPx(
            activeInlineTextAnn.text || 'Type text...',
            fontCss,
            fsPx,
            weightVal,
            activeInlineTextAnn.italic
          );
          const inputTopPx = Math.max(2, activeInlineTextAnn.y * pageDims.height - fsPx * 0.90 - 1);
          const inputLeftPx = Math.max(2, activeInlineTextAnn.x * pageDims.width - 3);
          const boxWidthPx = Math.max(110, Math.ceil(measuredPx + 18));
          const boxHeightPx = Math.max(18, Math.ceil(fsPx * 1.18 + 2));

          return (
            <div
              className="absolute z-30"
              style={{
                left: `${inputLeftPx}px`,
                top: `${inputTopPx}px`,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                className={`absolute left-0 z-40 inline-flex flex-nowrap items-center divide-x divide-[#CBD5E1] rounded-[4px] border border-[#93C5FD] bg-white text-xs text-[#2563EB] shadow-md dark:divide-[#334155] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#60A5FA] ${
                  inputTopPx < 48 ? 'top-full mt-2' : 'bottom-full mb-2'
                }`}
              >
                <button
                  type="button"
                  aria-label="New text bold"
                  onClick={() =>
                    onUpdateAnnotation(activeInlineTextAnn.id, (a) =>
                      a.kind === 'text' ? { ...a, bold: !a.bold } : a
                    )
                  }
                  className={`inline-flex h-7 w-7 items-center justify-center cursor-pointer ${
                    activeInlineTextAnn.bold ? 'bg-[#DBEAFE] text-[#1D4ED8]' : 'hover:bg-[#EFF6FF]'
                  }`}
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="New text italic"
                  onClick={() =>
                    onUpdateAnnotation(activeInlineTextAnn.id, (a) =>
                      a.kind === 'text' ? { ...a, italic: !a.italic } : a
                    )
                  }
                  className={`inline-flex h-7 w-7 items-center justify-center cursor-pointer ${
                    activeInlineTextAnn.italic ? 'bg-[#DBEAFE] text-[#1D4ED8]' : 'hover:bg-[#EFF6FF]'
                  }`}
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
                <input
                  type="number"
                  aria-label="New text font size"
                  min={6}
                  max={72}
                  value={activeInlineTextAnn.fontSize}
                  onChange={(e) =>
                    onUpdateAnnotation(activeInlineTextAnn.id, (a) =>
                      a.kind === 'text' ? { ...a, fontSize: Math.max(6, Math.min(72, Number(e.target.value) || 14)) } : a
                    )
                  }
                  className="h-7 w-12 bg-transparent px-1.5 text-center font-mono text-[11px] font-semibold text-[#1E293B] outline-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none dark:text-[#F8FAFC]"
                />
                <select
                  aria-label="New text font family"
                  value={activeInlineTextAnn.fontFamily}
                  onChange={(e) =>
                    onUpdateAnnotation(activeInlineTextAnn.id, (a) =>
                      a.kind === 'text'
                        ? {
                            ...a,
                            fontFamily: e.target.value as PdfStandardFamily,
                            rawFontName: undefined,
                            resolvedFontCss: undefined,
                          }
                        : a
                    )
                  }
                  className="h-7 bg-transparent px-1.5 text-[11px] font-medium text-[#1E293B] outline-none dark:text-[#F8FAFC]"
                >
                  <option value="helvetica">Helvetica</option>
                  <option value="times">Times</option>
                  <option value="courier">Courier</option>
                </select>
                <label
                  title="Text color"
                  className="relative inline-flex h-7 w-8 cursor-pointer items-center justify-center hover:bg-[#EFF6FF]"
                >
                  <Palette className="h-3.5 w-3.5" style={{ color: activeInlineTextAnn.color }} />
                  <input
                    type="color"
                    aria-label="New text color"
                    value={activeInlineTextAnn.color}
                    onChange={(e) =>
                      onUpdateAnnotation(activeInlineTextAnn.id, (a) =>
                        a.kind === 'text' ? { ...a, color: e.target.value } : a
                      )
                    }
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Move text box"
                  title="Drag to move text"
                  onPointerDown={(e) => startDragMoveTextAnn(e, activeInlineTextAnn)}
                  className="inline-flex h-7 w-7 items-center justify-center hover:bg-[#EFF6FF] cursor-grab active:cursor-grabbing"
                >
                  <Move className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Duplicate new text box"
                  title="Duplicate text"
                  onClick={() => {
                    const dupId = `txt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                    onAddAnnotation({
                      ...activeInlineTextAnn,
                      id: dupId,
                      y: Math.min(0.96, activeInlineTextAnn.y + 0.028),
                    });
                    onSelectAnn(dupId);
                    onActivateTextAnn(dupId);
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center hover:bg-[#EFF6FF] cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Delete new text box"
                  onClick={() => {
                    onDeleteAnnotation(activeInlineTextAnn.id);
                    onActivateTextAnn(null);
                  }}
                  className="inline-flex h-7 w-7 items-center justify-center text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              <input
                type="text"
                autoFocus
                aria-label="New PDF text input"
                placeholder="Type text..."
                value={activeInlineTextAnn.text}
                onChange={(e) =>
                  onUpdateAnnotation(
                    activeInlineTextAnn.id,
                    (a) => (a.kind === 'text' ? { ...a, text: e.target.value } : a),
                    false
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    if (!activeInlineTextAnn.text.trim()) {
                      onDeleteAnnotation(activeInlineTextAnn.id);
                    }
                    onActivateTextAnn(null);
                  }
                }}
                className="box-border border border-[#0EA5E9] bg-white/95 px-[2px] py-0 outline-none shadow-2xs"
                style={{
                  width: `${boxWidthPx}px`,
                  height: `${boxHeightPx}px`,
                  fontSize: `${fsPx}px`,
                  lineHeight: 1,
                  fontFamily: fontCss,
                  fontWeight: weightVal,
                  fontStyle: activeInlineTextAnn.italic ? 'italic' : 'normal',
                  color: activeInlineTextAnn.color,
                }}
              />
            </div>
          );
        })()}

        {/* 6. Floating Link URL Bar or Resize Handle for Selected Image/Link/Form */}
        {selectedAnn && selectedAnn.kind === 'link' && (
          <div
            className="absolute z-30 flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs shadow-lg dark:border-[#334155] dark:bg-[#1E293B]"
            style={{
              left: `${selectedAnn.x * pageDims.width}px`,
              top: `${Math.max(4, selectedAnn.y * pageDims.height - 38)}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Link2 className="h-3.5 w-3.5 text-[#2563EB]" />
            <input
              type="url"
              aria-label="Link target URL"
              value={selectedAnn.url}
              onChange={(e) =>
                onUpdateAnnotation(selectedAnn.id, (a) => (a.kind === 'link' ? { ...a, url: e.target.value } : a), false)
              }
              placeholder="https://example.com"
              className="h-6 w-48 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs"
            />
            <button
              type="button"
              aria-label="Delete link annotation"
              onClick={() => onDeleteAnnotation(selectedAnn.id)}
              className="rounded p-1 text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {selectedAnn && (selectedAnn.kind === 'form-text' || selectedAnn.kind === 'form-check') && (
          <div
            className="absolute z-30 flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs shadow-lg dark:border-[#334155] dark:bg-[#1E293B]"
            style={{
              left: `${selectedAnn.x * pageDims.width}px`,
              top: `${Math.max(4, selectedAnn.y * pageDims.height - 38)}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              aria-label="Form field name"
              value={selectedAnn.fieldName}
              onChange={(e) =>
                onUpdateAnnotation(
                  selectedAnn.id,
                  (a) => (a.kind === 'form-text' || a.kind === 'form-check' ? { ...a, fieldName: e.target.value } : a),
                  false
                )
              }
              placeholder="Field name"
              className="h-6 w-24 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 font-mono text-[11px]"
            />
            {selectedAnn.kind === 'form-text' ? (
              <input
                type="text"
                aria-label="Form default value"
                value={selectedAnn.value}
                onChange={(e) =>
                  onUpdateAnnotation(
                    selectedAnn.id,
                    (a) => (a.kind === 'form-text' ? { ...a, value: e.target.value } : a),
                    false
                  )
                }
                placeholder="Default text"
                className="h-6 w-28 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 text-[11px]"
              />
            ) : (
              <label className="flex items-center gap-1 text-[11px] font-medium">
                <input
                  type="checkbox"
                  checked={selectedAnn.checked}
                  onChange={(e) =>
                    onUpdateAnnotation(selectedAnn.id, (a) =>
                      a.kind === 'form-check' ? { ...a, checked: e.target.checked } : a
                    )
                  }
                />
                Checked
              </label>
            )}
            <button
              type="button"
              aria-label="Delete form field"
              onClick={() => onDeleteAnnotation(selectedAnn.id)}
              className="rounded p-1 text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Corner Resize Handle for Selected Box/Image/Stamp */}
        {selectedAnn &&
          (selectedAnn.kind === 'image' ||
            selectedAnn.kind === 'whiteout' ||
            selectedAnn.kind === 'highlight' ||
            selectedAnn.kind === 'redact' ||
            selectedAnn.kind === 'link' ||
            selectedAnn.kind === 'form-text' ||
            selectedAnn.kind === 'shape') && (
            <button
              type="button"
              aria-label="Resize selected item"
              onPointerDown={(e) => {
                e.stopPropagation();
                draggingRef.current = { kind: 'resize', id: selectedAnn.id, lastPt: getNormPt(e.clientX, e.clientY) };
                try { overlayRef.current?.setPointerCapture(e.pointerId); } catch { /* ignore */ }
              }}
              className="absolute z-30 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#2563EB] shadow cursor-nwse-resize"
              style={{
                left: `${(selectedAnn.x + selectedAnn.w) * pageDims.width}px`,
                top: `${(selectedAnn.y + selectedAnn.h) * pageDims.height}px`,
              }}
            />
          )}
      </div>

      {/* Bottom "+ Insert page here" Strip after last page */}
      {pageIndex === totalPages - 1 && (
        <div className="my-3 flex items-center justify-center">
          <button
            type="button"
            onClick={() => onInsertBlankAfter(pageIndex)}
            aria-label={`Insert blank page after page ${pageIndex + 1}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-[#93C5FD] bg-white px-3 text-xs font-medium text-[#2563EB] shadow-2xs hover:bg-[#EFF6FF] cursor-pointer dark:border-[#334155] dark:bg-[#111622] dark:text-[#60A5FA]"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span>Insert page here</span>
          </button>
        </div>
      )}
    </div>
  );
}
