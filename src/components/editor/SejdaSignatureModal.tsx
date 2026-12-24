import { useEffect, useRef, useState } from 'react';
import { PenTool, RotateCcw, Type, X } from 'lucide-react';

interface SejdaSignatureModalProps {
  open: boolean;
  onClose: () => void;
  onSaveSignature: (stamp: { dataUrl: string; aspect: number; label: string }) => void;
}

const SIGNATURE_FONTS = [
  { id: 'script', label: 'Brush Script', css: 'italic 54px "Brush Script MT", "Segoe Script", Georgia, cursive' },
  { id: 'serif', label: 'Classic Italic', css: 'italic 50px "Playfair Display", Georgia, "Times New Roman", serif' },
  { id: 'editorial', label: 'Formal Serif', css: '600 46px Georgia, "Times New Roman", serif' },
  { id: 'clean', label: 'Clean Sans', css: '600 44px "DM Sans", Arial, sans-serif' },
];

const INK_COLORS = ['#0F172A', '#1E3A8A', '#1D4ED8', '#B91C1C'];

export function SejdaSignatureModal({ open, onClose, onSaveSignature }: SejdaSignatureModalProps) {
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [inkColor, setInkColor] = useState('#0F172A');
  const [typedName, setTypedName] = useState('');
  const [fontIdx, setFontIdx] = useState(0);
  const [hasDrawnStroke, setHasDrawnStroke] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open || mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawnStroke(false);
  }, [open, mode]);

  if (!open) return null;

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = inkColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
      ctx.fill();
      setHasDrawnStroke(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
    setHasDrawnStroke(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const clearPad = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawnStroke(false);
  };

  const trimTransparentCanvas = (src: HTMLCanvasElement): { dataUrl: string; aspect: number } | null => {
    const ctx = src.getContext('2d');
    if (!ctx) return null;
    const { width, height } = src;
    const imgData = ctx.getImageData(0, 0, width, height).data;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = imgData[(y * width + x) * 4 + 3];
        if (alpha > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    const pad = 10;
    const cx = Math.max(0, minX - pad);
    const cy = Math.max(0, minY - pad);
    const cw = Math.min(width - cx, maxX - minX + 1 + pad * 2);
    const ch = Math.min(height - cy, maxY - minY + 1 + pad * 2);
    const out = document.createElement('canvas');
    out.width = Math.max(1, cw);
    out.height = Math.max(1, ch);
    const octx = out.getContext('2d');
    if (!octx) return null;
    octx.drawImage(src, cx, cy, cw, ch, 0, 0, cw, ch);
    return {
      dataUrl: out.toDataURL('image/png'),
      aspect: cw / Math.max(1, ch),
    };
  };

  const handleSave = () => {
    if (mode === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const trimmed = trimTransparentCanvas(canvas);
      if (!trimmed) return;
      onSaveSignature({ ...trimmed, label: 'Drawn signature' });
      onClose();
      return;
    }

    const cleanName = typedName.trim();
    if (!cleanName) return;
    const off = document.createElement('canvas');
    off.width = 640;
    off.height = 180;
    const ctx = off.getContext('2d');
    if (!ctx) return;
    const chosen = SIGNATURE_FONTS[fontIdx] || SIGNATURE_FONTS[0];
    ctx.font = chosen.css;
    ctx.fillStyle = inkColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanName, 24, 92);
    const trimmed = trimTransparentCanvas(off);
    if (!trimmed) return;
    onSaveSignature({ ...trimmed, label: cleanName });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create signature"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xl dark:border-[#1E293B] dark:bg-[#111622]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3 dark:border-[#1E293B]">
          <h3 className="font-display text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]">
            Create Signature
          </h3>
          <button
            type="button"
            aria-label="Close signature dialog"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs & Ink Colors */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#F1F5F9] p-1 dark:bg-[#0D111A]">
            <button
              type="button"
              onClick={() => setMode('draw')}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold cursor-pointer ${
                mode === 'draw'
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#1E293B] dark:text-[#F8FAFC]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8]'
              }`}
            >
              <PenTool className="h-3.5 w-3.5" />
              Draw
            </button>
            <button
              type="button"
              onClick={() => setMode('type')}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold cursor-pointer ${
                mode === 'type'
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#1E293B] dark:text-[#F8FAFC]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8]'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              Type
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {INK_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                aria-label={`Signature ink ${col}`}
                onClick={() => setInkColor(col)}
                className={`h-6 w-6 rounded-full border-2 cursor-pointer ${
                  inkColor === col ? 'border-[#3730A3] scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: col }}
              />
            ))}
          </div>
        </div>

        {mode === 'draw' ? (
          <div className="mt-4 space-y-2">
            <div className="relative overflow-hidden rounded-xl border border-dashed border-[#CBD5E1] bg-[#FAFAFC] dark:border-[#334155] dark:bg-[#0B0F17]">
              <canvas
                ref={canvasRef}
                width={520}
                height={180}
                data-testid="signature-draw-canvas"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="h-44 w-full touch-none cursor-crosshair"
              />
              {!hasDrawnStroke && (
                <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#94A3B8]">
                  Draw your signature here
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearPad}
                className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer dark:text-[#94A3B8]"
              >
                <RotateCcw className="h-3 w-3" /> Clear Pad
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <input
              type="text"
              aria-label="Typed signature name"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder="Type your name..."
              className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-sm text-[#0F172A] focus:border-[#4338CA] focus:outline-none dark:border-[#1E293B] dark:bg-[#0D111A] dark:text-[#F8FAFC]"
            />
            <div className="grid grid-cols-2 gap-2">
              {SIGNATURE_FONTS.map((f, idx) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFontIdx(idx)}
                  className={`flex h-16 items-center justify-center overflow-hidden rounded-lg border px-3 text-center cursor-pointer ${
                    fontIdx === idx
                      ? 'border-[#3730A3] bg-[#EEF2FF]/60 dark:border-[#6366F1] dark:bg-[#1E1B4B]/40'
                      : 'border-[#E2E8F0] bg-white dark:border-[#1E293B] dark:bg-[#0D111A]'
                  }`}
                >
                  <span
                    className="truncate text-xl"
                    style={{
                      color: inkColor,
                      fontStyle: f.id === 'script' || f.id === 'serif' ? 'italic' : 'normal',
                      fontWeight: f.id === 'editorial' || f.id === 'clean' ? 600 : 400,
                      fontFamily:
                        f.id === 'script'
                          ? '"Brush Script MT", "Segoe Script", Georgia, cursive'
                          : f.id === 'clean'
                          ? 'var(--font-sans)'
                          : 'Georgia, "Times New Roman", serif',
                    }}
                  >
                    {typedName.trim() || f.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg border border-[#E2E8F0] px-4 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] cursor-pointer dark:border-[#1E293B] dark:text-[#CBD5E1]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={mode === 'draw' ? !hasDrawnStroke : !typedName.trim()}
            onClick={handleSave}
            className="inline-flex h-9 items-center rounded-lg bg-[#3730A3] px-4 text-xs font-semibold text-white hover:bg-[#312E81] disabled:opacity-40 cursor-pointer dark:bg-[#4F46E5]"
          >
            Save &amp; Place Signature
          </button>
        </div>
      </div>
    </div>
  );
}
