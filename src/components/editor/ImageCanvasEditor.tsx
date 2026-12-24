import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Crop,
  Download,
  Eraser,
  Eye,
  FlipHorizontal,
  FlipVertical,
  MousePointer,
  PenTool,
  RotateCcw,
  RotateCw,
  Square,
  Type,
  Undo2,
  Upload,
} from 'lucide-react';
import type { UploadedFileRecord } from '../../../shared/types.ts';
import { api } from '../../api/client.ts';
import { useAppStore } from '../../store/useAppStore.tsx';
import { clampNormalizedRect, type NormalizedRect } from '../../utils/quickEditorUtils.ts';

type ImageTool = 'view' | 'crop' | 'pen' | 'rect' | 'arrow' | 'text';

interface ImageStroke {
  id: string;
  kind: 'pen';
  color: string;
  size: number;
  points: { x: number; y: number }[];
}

interface ImageShape {
  id: string;
  kind: 'rect' | 'arrow';
  color: string;
  size: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface ImageCaption {
  id: string;
  kind: 'text';
  color: string;
  size: number;
  x: number;
  y: number;
  text: string;
}

type MarkupItem = ImageStroke | ImageShape | ImageCaption;

interface ImageCanvasEditorProps {
  activeFile: UploadedFileRecord | null;
  onUploadImage: () => void;
  onFileSaved: (fileId: string) => void;
}

export function ImageCanvasEditor({
  activeFile,
  onUploadImage,
  onFileSaved,
}: ImageCanvasEditorProps) {
  const { refreshWorkspace, openPreview, showToast } = useAppStore();

  const [imageEl, setImageEl] = useState<HTMLImageElement | null>(null);
  const [blankBg, setBlankBg] = useState<'#FFFFFF' | 'transparent'>('#FFFFFF');
  const [baseWidth, setBaseWidth] = useState(1200);
  const [baseHeight, setBaseHeight] = useState(800);
  const [exportWidth, setExportWidth] = useState(1200);
  const [exportHeight, setExportHeight] = useState(800);

  const [tool, setTool] = useState<ImageTool>('view');
  const [rotateDeg, setRotateDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);

  // Color filters
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [blurPx, setBlurPx] = useState(0);
  const [grayscale, setGrayscale] = useState(false);
  const [sepia, setSepia] = useState(false);
  const [invert, setInvert] = useState(false);

  // Crop box (normalized 0..1)
  const [activeCrop, setActiveCrop] = useState<NormalizedRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [draftCrop, setDraftCrop] = useState<NormalizedRect | null>(null);

  // Markup
  const [color, setColor] = useState('#3730A3');
  const [brushSize, setBrushSize] = useState(5);
  const [captionText, setCaptionText] = useState('Label');
  const [markup, setMarkup] = useState<MarkupItem[]>([]);
  const [draftPen, setDraftPen] = useState<{ x: number; y: number }[] | null>(null);
  const [draftShape, setDraftShape] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  // Export
  const [quality, setQuality] = useState(88);
  const [targetFmt, setTargetFmt] = useState('png');
  const [transparentWhite, setTransparentWhite] = useState(false);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!activeFile || activeFile.category !== 'image') {
      setImageEl(null);
      setBaseWidth(1200);
      setBaseHeight(800);
      setExportWidth(1200);
      setExportHeight(800);
      setActiveCrop({ x: 0, y: 0, w: 1, h: 1 });
      setDraftCrop(null);
      setMarkup([]);
      setRotateDeg(0);
      setFlipH(false);
      setFlipV(false);
      return;
    }

    let cancelled = false;
    let objUrl: string | null = null;
    (async () => {
      try {
        const blob = await api.fetchRawBlob(activeFile.id);
        if (cancelled) return;
        objUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          if (cancelled) return;
          setImageEl(img);
          setBaseWidth(img.naturalWidth || 800);
          setBaseHeight(img.naturalHeight || 600);
          setExportWidth(img.naturalWidth || 800);
          setExportHeight(img.naturalHeight || 600);
          setActiveCrop({ x: 0, y: 0, w: 1, h: 1 });
          setDraftCrop(null);
          setMarkup([]);
        };
        img.src = objUrl;
      } catch (err) {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : 'Unable to load image.', 'error');
        }
      }
    })();

    return () => {
      cancelled = true;
      if (objUrl) {
        const u = objUrl;
        window.setTimeout(() => URL.revokeObjectURL(u), 2000);
      }
    };
  }, [activeFile, showToast]);

  const cssFilterString = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%) blur(${blurPx}px) grayscale(${
    grayscale ? 100 : 0
  }%) sepia(${sepia ? 100 : 0}%) invert(${invert ? 100 : 0}%)`;

  const renderCompositeToCanvas = useCallback(
    (
      canvas: HTMLCanvasElement,
      outW: number,
      outH: number,
      cropRect: NormalizedRect,
      showCropOverlay: boolean
    ) => {
      canvas.width = Math.max(1, outW);
      canvas.height = Math.max(1, outH);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (compareOriginal && imageEl) {
        ctx.drawImage(imageEl, 0, 0, canvas.width, canvas.height);
        return;
      }

      ctx.save();
      ctx.filter = cssFilterString;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotateDeg * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

      const rotatedSwap = rotateDeg % 180 !== 0;
      const drawW = rotatedSwap ? canvas.height : canvas.width;
      const drawH = rotatedSwap ? canvas.width : canvas.height;

      if (imageEl) {
        const sx = cropRect.x * imageEl.naturalWidth;
        const sy = cropRect.y * imageEl.naturalHeight;
        const sw = Math.max(1, cropRect.w * imageEl.naturalWidth);
        const sh = Math.max(1, cropRect.h * imageEl.naturalHeight);
        ctx.drawImage(imageEl, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
      } else {
        if (blankBg !== 'transparent') {
          ctx.fillStyle = blankBg;
          ctx.fillRect(-drawW / 2, -drawH / 2, drawW, drawH);
        }
      }
      ctx.restore();

      // Vector markup layer
      ctx.save();
      const drawItem = (item: MarkupItem) => {
        ctx.strokeStyle = item.color;
        ctx.fillStyle = item.color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (item.kind === 'pen' && item.points.length >= 2) {
          ctx.lineWidth = item.size;
          ctx.beginPath();
          ctx.moveTo(item.points[0].x * canvas.width, item.points[0].y * canvas.height);
          for (let i = 1; i < item.points.length; i++) {
            ctx.lineTo(item.points[i].x * canvas.width, item.points[i].y * canvas.height);
          }
          ctx.stroke();
        } else if (item.kind === 'rect') {
          ctx.lineWidth = item.size;
          const x = Math.min(item.x1, item.x2) * canvas.width;
          const y = Math.min(item.y1, item.y2) * canvas.height;
          const w = Math.abs(item.x2 - item.x1) * canvas.width;
          const h = Math.abs(item.y2 - item.y1) * canvas.height;
          ctx.strokeRect(x, y, w, h);
        } else if (item.kind === 'arrow') {
          ctx.lineWidth = item.size;
          const x1 = item.x1 * canvas.width;
          const y1 = item.y1 * canvas.height;
          const x2 = item.x2 * canvas.width;
          const y2 = item.y2 * canvas.height;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(12, item.size * 3.2);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
          ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
          ctx.closePath();
          ctx.fill();
        } else if (item.kind === 'text') {
          ctx.font = `600 ${Math.max(16, item.size * 4)}px system-ui, -apple-system, sans-serif`;
          ctx.fillText(item.text, item.x * canvas.width, item.y * canvas.height);
        }
      };

      for (const m of markup) drawItem(m);
      if (draftPen && draftPen.length >= 2) {
        drawItem({ id: 'draft', kind: 'pen', color, size: brushSize, points: draftPen });
      }
      if (draftShape && (tool === 'rect' || tool === 'arrow')) {
        drawItem({
          id: 'draft-shape',
          kind: tool,
          color,
          size: brushSize,
          ...draftShape,
        });
      }

      if (showCropOverlay && draftCrop) {
        const cx = draftCrop.x * canvas.width;
        const cy = draftCrop.y * canvas.height;
        const cw = draftCrop.w * canvas.width;
        const ch = draftCrop.h * canvas.height;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
        ctx.fillRect(0, 0, canvas.width, cy);
        ctx.fillRect(0, cy + ch, canvas.width, canvas.height - (cy + ch));
        ctx.fillRect(0, cy, cx, ch);
        ctx.fillRect(cx + cw, cy, canvas.width - (cx + cw), ch);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(cx, cy, cw, ch);
        ctx.setLineDash([]);
      }
      ctx.restore();
    },
    [
      blankBg,
      brushSize,
      color,
      cssFilterString,
      draftCrop,
      draftPen,
      draftShape,
      flipH,
      flipV,
      imageEl,
      markup,
      rotateDeg,
      tool,
      compareOriginal,
    ]
  );

  // Preview canvas redraw
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (compareOriginal && imageEl) {
      renderCompositeToCanvas(canvas, baseWidth, baseHeight, { x: 0, y: 0, w: 1, h: 1 }, false);
      return;
    }
    const rotatedSwap = rotateDeg % 180 !== 0;
    const rawW = Math.round(baseWidth * activeCrop.w);
    const rawH = Math.round(baseHeight * activeCrop.h);
    const previewW = rotatedSwap ? rawH : rawW;
    const previewH = rotatedSwap ? rawW : rawH;
    renderCompositeToCanvas(canvas, previewW, previewH, activeCrop, tool === 'crop');
  }, [activeCrop, baseHeight, baseWidth, renderCompositeToCanvas, rotateDeg, tool]);

  const getPointerPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getPointerPt(e);
    if (tool === 'text') {
      setMarkup((prev) => [
        ...prev,
        {
          id: `txt_${Date.now()}`,
          kind: 'text',
          color,
          size: brushSize,
          x: pt.x,
          y: pt.y,
          text: captionText.trim() || 'Label',
        },
      ]);
      return;
    }
    if (tool === 'pen') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftPen([pt]);
      return;
    }
    if (tool === 'rect' || tool === 'arrow') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragOriginRef.current = pt;
      setDraftShape({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
      return;
    }
    if (tool === 'crop') {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragOriginRef.current = pt;
      setDraftCrop({ x: pt.x, y: pt.y, w: 0.04, h: 0.04 });
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getPointerPt(e);
    if (tool === 'pen' && draftPen) {
      setDraftPen((prev) => (prev ? [...prev, pt] : [pt]));
    } else if ((tool === 'rect' || tool === 'arrow') && dragOriginRef.current) {
      setDraftShape({ x1: dragOriginRef.current.x, y1: dragOriginRef.current.y, x2: pt.x, y2: pt.y });
    } else if (tool === 'crop' && dragOriginRef.current) {
      const s = dragOriginRef.current;
      setDraftCrop(
        clampNormalizedRect({
          x: Math.min(s.x, pt.x),
          y: Math.min(s.y, pt.y),
          w: Math.abs(pt.x - s.x),
          h: Math.abs(pt.y - s.y),
        })
      );
    }
  };

  const handleCanvasPointerUp = () => {
    if (tool === 'pen' && draftPen) {
      if (draftPen.length >= 2) {
        setMarkup((prev) => [...prev, { id: `pen_${Date.now()}`, kind: 'pen', color, size: brushSize, points: draftPen }]);
      }
      setDraftPen(null);
    } else if ((tool === 'rect' || tool === 'arrow') && draftShape) {
      if (Math.hypot(draftShape.x2 - draftShape.x1, draftShape.y2 - draftShape.y1) > 0.02) {
        setMarkup((prev) => [
          ...prev,
          { id: `shp_${Date.now()}`, kind: tool, color, size: brushSize, ...draftShape },
        ]);
      }
      dragOriginRef.current = null;
      setDraftShape(null);
    } else if (tool === 'crop') {
      dragOriginRef.current = null;
    }
  };

  const applyAspectCrop = (ratio: number | null) => {
    if (ratio === null) {
      setActiveCrop({ x: 0, y: 0, w: 1, h: 1 });
      setDraftCrop(null);
      return;
    }
    const currentAspect = baseWidth / Math.max(1, baseHeight);
    let w = 0.8;
    let h = (w * currentAspect) / ratio;
    if (h > 0.85) {
      h = 0.85;
      w = (h * ratio) / currentAspect;
    }
    setDraftCrop(
      clampNormalizedRect({
        x: (1 - w) / 2,
        y: (1 - h) / 2,
        w,
        h,
      })
    );
  };

  const handleCommitCrop = () => {
    if (!draftCrop) return;
    const merged: NormalizedRect = clampNormalizedRect({
      x: activeCrop.x + draftCrop.x * activeCrop.w,
      y: activeCrop.y + draftCrop.y * activeCrop.h,
      w: draftCrop.w * activeCrop.w,
      h: draftCrop.h * activeCrop.h,
    });
    setActiveCrop(merged);
    const rotatedSwap = rotateDeg % 180 !== 0;
    const rawW = Math.max(1, Math.round(baseWidth * merged.w));
    const rawH = Math.max(1, Math.round(baseHeight * merged.h));
    setExportWidth(rotatedSwap ? rawH : rawW);
    setExportHeight(rotatedSwap ? rawW : rawH);
    setDraftCrop(null);
    setTool('view');
    showToast('Applied crop to canvas.', 'success');
  };

  const handleResetAll = () => {
    setRotateDeg(0);
    setFlipH(false);
    setFlipV(false);
    setBrightness(100);
    setContrast(100);
    setSaturation(100);
    setBlurPx(0);
    setGrayscale(false);
    setSepia(false);
    setInvert(false);
    setActiveCrop({ x: 0, y: 0, w: 1, h: 1 });
    setDraftCrop(null);
    setExportWidth(baseWidth);
    setExportHeight(baseHeight);
    setMarkup([]);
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

  const handleExportImage = async () => {
    setSaving(true);
    try {
      const offscreen = document.createElement('canvas');
      const finalW = Math.max(16, exportWidth || baseWidth);
      const finalH = Math.max(16, exportHeight || baseHeight);
      renderCompositeToCanvas(offscreen, finalW, finalH, activeCrop, false);

      const pngBlob = await new Promise<Blob>((resolve, reject) =>
        offscreen.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed.'))), 'image/png')
      );
      const baseName = activeFile ? activeFile.originalName.replace(/\.[^.]+$/, '') : 'canvas-artwork';
      const pngFile = new File([pngBlob], `${baseName}-edited.png`, { type: 'image/png' });
      const uploadRes = await api.uploadFiles([pngFile]);
      const staged = uploadRes.files[0];
      if (!staged) throw new Error('Unable to stage edited image.');

      await refreshWorkspace();
      onFileSaved(staged.id);

      if (targetFmt === 'png' && !transparentWhite) {
        showToast(`Saved ${staged.originalName}.`, 'success');
        openPreview(staged.id);
        return;
      }

      const { job } = await api.createConversion({
        inputFileIds: [staged.id],
        outputFormat: targetFmt,
        operation: 'convert',
        options: {
          quality,
          makeTransparent: targetFmt === 'png' && transparentWhite,
          stripMetadata: true,
        },
      });
      const done = await pollJobUntilDone(job.id);
      await refreshWorkspace();
      if (done?.status === 'completed' && done.outputFileId) {
        showToast(`Exported ${done.outputFileName}.`, 'success');
        openPreview(done.outputFileId, done);
      } else {
        showToast(done?.error || 'Image conversion failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to export image.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left: Interactive Canvas & Tool Strip */}
      <div className="space-y-3 lg:col-span-8">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white p-2.5 dark:border-[#1E293B] dark:bg-[#111622]">
          {[
            { id: 'view' as const, label: 'View', icon: MousePointer },
            { id: 'crop' as const, label: 'Crop', icon: Crop },
            { id: 'pen' as const, label: 'Draw', icon: PenTool },
            { id: 'rect' as const, label: 'Rect', icon: Square },
            { id: 'arrow' as const, label: 'Arrow', icon: ArrowUpRight },
            { id: 'text' as const, label: 'Text', icon: Type },
          ].map((btn) => {
            const Icon = btn.icon;
            const active = tool === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => setTool(btn.id)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold cursor-pointer ${
                  active
                    ? 'bg-[#3730A3] text-white dark:bg-[#4F46E5]'
                    : 'text-[#475569] hover:bg-[#F8FAFC] dark:text-[#CBD5E1] dark:hover:bg-[#161D2B]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{btn.label}</span>
              </button>
            );
          })}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <input
              type="color"
              aria-label="Markup color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-7 w-7 cursor-pointer rounded border border-[#E2E8F0] bg-transparent p-0.5"
            />
            <button
              type="button"
              disabled={markup.length === 0}
              onClick={() => setMarkup((prev) => prev.slice(0, -1))}
              aria-label="Undo last markup"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] disabled:opacity-40 cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={markup.length === 0}
              onClick={() => setMarkup([])}
              aria-label="Clear all markup"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] disabled:opacity-40 cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>
            {imageEl && (
              <button
                type="button"
                aria-pressed={compareOriginal}
                onClick={() => setCompareOriginal((v) => !v)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                  compareOriginal
                    ? 'border-[#4338CA] bg-[#EEF2FF] text-[#3730A3] dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                    : 'border-[#E2E8F0] text-[#334155] hover:border-[#4338CA] dark:border-[#1E293B] dark:text-[#CBD5E1]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{compareOriginal ? 'Original' : 'Compare'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 text-xs font-medium text-[#334155] hover:border-[#4338CA] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Contextual Sub-toolbar for Crop / Markup / Blank Canvas */}
        {tool === 'crop' && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#111622]">
            <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Aspect:</span>
            {[
              { label: '1:1', ratio: 1 },
              { label: '16:9', ratio: 16 / 9 },
              { label: '4:3', ratio: 4 / 3 },
              { label: 'Reset Crop', ratio: null },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyAspectCrop(p.ratio)}
                className="rounded-md border border-[#E2E8F0] px-2.5 py-1 font-medium text-[#334155] hover:border-[#4338CA] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
              >
                {p.label}
              </button>
            ))}
            {draftCrop && (
              <button
                type="button"
                onClick={handleCommitCrop}
                className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[#3730A3] px-3 py-1 font-semibold text-white cursor-pointer dark:bg-[#4F46E5]"
              >
                <Check className="h-3.5 w-3.5" /> Apply Crop
              </button>
            )}
          </div>
        )}

        {(tool === 'pen' || tool === 'rect' || tool === 'arrow' || tool === 'text') && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#111622]">
            <label className="font-medium text-[#475569] dark:text-[#CBD5E1]">
              Size ({brushSize}px):
            </label>
            <input
              type="range"
              min={2}
              max={18}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="w-28 accent-[#3730A3]"
            />
            {tool === 'text' && (
              <input
                type="text"
                aria-label="Text caption"
                value={captionText}
                onChange={(e) => setCaptionText(e.target.value)}
                placeholder="Type text then click canvas"
                className="h-7 flex-1 min-w-[160px] rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 text-xs dark:border-[#1E293B] dark:bg-[#0D111A]"
              />
            )}
          </div>
        )}

        {!imageEl && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs dark:border-[#1E293B] dark:bg-[#111622]">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Blank Canvas:</span>
              <button
                type="button"
                onClick={() => setBlankBg(blankBg === '#FFFFFF' ? 'transparent' : '#FFFFFF')}
                className="rounded-md border border-[#E2E8F0] px-2.5 py-1 font-medium hover:border-[#4338CA] cursor-pointer dark:border-[#1E293B]"
              >
                Background: {blankBg === '#FFFFFF' ? 'Solid White' : 'Transparent'}
              </button>
            </div>
            <button
              type="button"
              onClick={onUploadImage}
              className="inline-flex items-center gap-1.5 font-semibold text-[#3730A3] hover:underline cursor-pointer dark:text-[#A5B4FC]"
            >
              <Upload className="h-3.5 w-3.5" /> Load an image instead
            </button>
          </div>
        )}

        <div className="flex min-h-[380px] items-center justify-center overflow-auto rounded-xl border border-[#E2E8F0] bg-[#F1F5F9] p-4 dark:border-[#1E293B] dark:bg-[#090C12]">
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            className={`max-h-[58vh] max-w-full rounded border border-[#CBD5E1] bg-[image:linear-gradient(45deg,#e2e8f0_25%,transparent_25%),linear-gradient(-45deg,#e2e8f0_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#e2e8f0_75%),linear-gradient(-45deg,transparent_75%,#e2e8f0_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0px] shadow-sm dark:border-[#334155] ${
              tool === 'view' ? 'cursor-default' : 'cursor-crosshair'
            }`}
          />
        </div>
      </div>

      {/* Right: Filters, Geometry, & Export */}
      <aside className="space-y-4 rounded-xl border border-[#E2E8F0] bg-white p-4 lg:col-span-4 dark:border-[#1E293B] dark:bg-[#111622]">
        <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Filters, Resize &amp; Export
        </h2>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-label="Rotate image 90 degrees"
            onClick={() => {
              setRotateDeg((r) => (r + 90) % 360);
              setExportWidth(exportHeight);
              setExportHeight(exportWidth);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium cursor-pointer dark:border-[#1E293B]"
          >
            <RotateCw className="h-3.5 w-3.5" /> {rotateDeg}°
          </button>
          <button
            type="button"
            onClick={() => setFlipH((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
              flipH ? 'border-[#4338CA] text-[#3730A3] dark:text-[#A5B4FC]' : 'border-[#E2E8F0] dark:border-[#1E293B]'
            }`}
          >
            <FlipHorizontal className="h-3.5 w-3.5" /> Flip H
          </button>
          <button
            type="button"
            onClick={() => setFlipV((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
              flipV ? 'border-[#4338CA] text-[#3730A3] dark:text-[#A5B4FC]' : 'border-[#E2E8F0] dark:border-[#1E293B]'
            }`}
          >
            <FlipVertical className="h-3.5 w-3.5" /> Flip V
          </button>
        </div>

        {/* Live Color Filters */}
        <div className="space-y-2.5 border-t border-[#F1F5F9] pt-3 dark:border-[#1E293B]">
          {[
            { label: 'Brightness', val: brightness, min: 40, max: 180, unit: '%', set: setBrightness },
            { label: 'Contrast', val: contrast, min: 40, max: 180, unit: '%', set: setContrast },
            { label: 'Saturation', val: saturation, min: 0, max: 200, unit: '%', set: setSaturation },
            { label: 'Blur', val: blurPx, min: 0, max: 10, unit: 'px', set: setBlurPx },
          ].map((sl) => (
            <div key={sl.label}>
              <div className="flex justify-between text-xs text-[#475569] dark:text-[#CBD5E1]">
                <span>{sl.label}</span>
                <span className="font-mono tabular-nums">
                  {sl.val}
                  {sl.unit}
                </span>
              </div>
              <input
                type="range"
                aria-label={sl.label}
                min={sl.min}
                max={sl.max}
                value={sl.val}
                onChange={(e) => sl.set(Number(e.target.value))}
                className="w-full accent-[#3730A3]"
              />
            </div>
          ))}

          <div className="flex flex-wrap gap-2 pt-1">
            {[
              { label: 'Grayscale', active: grayscale, toggle: () => setGrayscale((v) => !v) },
              { label: 'Sepia', active: sepia, toggle: () => setSepia((v) => !v) },
              { label: 'Invert', active: invert, toggle: () => setInvert((v) => !v) },
            ].map((fx) => (
              <button
                key={fx.label}
                type="button"
                onClick={fx.toggle}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  fx.active
                    ? 'border-[#4338CA] bg-[#EEF2FF] text-[#3730A3] dark:bg-[#1E1B4B] dark:text-[#C7D2FE]'
                    : 'border-[#E2E8F0] text-[#475569] dark:border-[#1E293B] dark:text-[#CBD5E1]'
                }`}
              >
                {fx.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dimensions & Output Format */}
        <div className="grid grid-cols-2 gap-2.5 border-t border-[#F1F5F9] pt-3 dark:border-[#1E293B]">
          <div>
            <label className="block text-xs text-[#64748B] dark:text-[#94A3B8]">Width (px)</label>
            <input
              type="number"
              aria-label="Output width pixels"
              value={exportWidth}
              onChange={(e) => setExportWidth(Number(e.target.value))}
              className="mt-1 h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs tabular-nums dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
          </div>
          <div>
            <label className="block text-xs text-[#64748B] dark:text-[#94A3B8]">Height (px)</label>
            <input
              type="number"
              aria-label="Output height pixels"
              value={exportHeight}
              onChange={(e) => setExportHeight(Number(e.target.value))}
              className="mt-1 h-8 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2 font-mono text-xs tabular-nums dark:border-[#1E293B] dark:bg-[#0D111A]"
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs text-[#475569] dark:text-[#CBD5E1]">
            <span>Export Quality</span>
            <span className="font-mono tabular-nums">{quality}%</span>
          </div>
          <input
            type="range"
            min={20}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="w-full accent-[#3730A3]"
          />
        </div>

        <div>
          <label htmlFor="img-editor-format" className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
            Output Format
          </label>
          <select
            id="img-editor-format"
            value={targetFmt}
            onChange={(e) => setTargetFmt(e.target.value)}
            className="mt-1 h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 font-mono text-xs font-semibold uppercase dark:border-[#1E293B] dark:bg-[#0D111A]"
          >
            {['png', 'webp', 'jpg', 'avif', 'ico', 'tiff', 'bmp', 'pdf'].map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {targetFmt === 'png' && (
          <label className="flex items-center gap-2 text-xs text-[#475569] dark:text-[#CBD5E1]">
            <input
              type="checkbox"
              checked={transparentWhite}
              onChange={(e) => setTransparentWhite(e.target.checked)}
              className="h-4 w-4 accent-[#3730A3]"
            />
            <span>Make pure white background transparent</span>
          </label>
        )}

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleExportImage()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#3730A3] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-50 cursor-pointer dark:bg-[#4F46E5]"
        >
          <Download className="h-4 w-4" />
          <span>{saving ? 'Exporting...' : `Save & Export ${targetFmt.toUpperCase()}`}</span>
        </button>
      </aside>
    </div>
  );
}
