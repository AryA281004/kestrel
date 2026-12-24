import React, { useEffect, useState } from 'react';
import type { FormatCategory } from '../../shared/types.ts';
import { useAppStore } from '../store/useAppStore.tsx';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'lord-icon': React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src: string;
          trigger?: 'hover' | 'click' | 'loop' | 'loop-on-hover' | 'morph' | 'boomerang' | 'in' | 'none';
          colors?: string;
          stroke?: 'light' | 'regular' | 'bold' | string;
          delay?: string | number;
          state?: string;
          target?: string;
        },
        HTMLElement
      >;
    }
  }
}

/**
 * Curated, live-verified Lordicon CDN Lottie animation sources.
 */
export const LORDICON_SOURCES = {
  // Core UI actions
  upload: 'https://cdn.lordicon.com/smwmetfi.json',
  download: 'https://cdn.lordicon.com/xcrjfuzb.json',
  convert: 'https://cdn.lordicon.com/rsbokaso.json',
  arrowRight: 'https://cdn.lordicon.com/vduvxizq.json',
  arrowSwap: 'https://cdn.lordicon.com/krmfspeu.json',
  search: 'https://cdn.lordicon.com/kkvxgpti.json',
  edit: 'https://cdn.lordicon.com/wuvorxbv.json',
  trash: 'https://cdn.lordicon.com/wpyrrmcq.json',
  plus: 'https://cdn.lordicon.com/pdsourfn.json',
  check: 'https://cdn.lordicon.com/oqdmuxru.json',
  confetti: 'https://cdn.lordicon.com/lupuorrc.json',
  error: 'https://cdn.lordicon.com/ygvjgdmk.json',
  loader: 'https://cdn.lordicon.com/xjovhxra.json',
  clock: 'https://cdn.lordicon.com/kbtmbyzy.json',
  settings: 'https://cdn.lordicon.com/lecprnjb.json',
  tool: 'https://cdn.lordicon.com/sbiheqdr.json',
  lock: 'https://cdn.lordicon.com/rqqkvjqf.json',
  shield: 'https://cdn.lordicon.com/huwchbks.json',
  ai: 'https://cdn.lordicon.com/wzrwaorf.json',
  trending: 'https://cdn.lordicon.com/yxyampao.json',
  addCard: 'https://cdn.lordicon.com/hqymfzvj.json',

  // File categories & domain symbols
  document: 'https://cdn.lordicon.com/vdjwmfqs.json',
  editDocument: 'https://cdn.lordicon.com/ghhwiltn.json',
  assignment: 'https://cdn.lordicon.com/vdjwmfqs.json',
  photo: 'https://cdn.lordicon.com/rehjpyyh.json',
  camera: 'https://cdn.lordicon.com/vixtkkbk.json',
  spreadsheet: 'https://cdn.lordicon.com/abwrkdvl.json',
  assessment: 'https://cdn.lordicon.com/zrtfxghu.json',
  presentation: 'https://cdn.lordicon.com/xirobkro.json',
  play: 'https://cdn.lordicon.com/aklfruoc.json',
  multimedia: 'https://cdn.lordicon.com/gvtjlyjf.json',
  folder: 'https://cdn.lordicon.com/jkzgajyr.json',
  book: 'https://cdn.lordicon.com/zyzoecaw.json',
  code: 'https://cdn.lordicon.com/lzgmgrnn.json',
  terminal: 'https://cdn.lordicon.com/xynjytfp.json',
  globe: 'https://cdn.lordicon.com/pbbsmkso.json',
} as const;

export type LordIconKey = keyof typeof LORDICON_SOURCES;

export const CATEGORY_LORDICON: Record<FormatCategory, LordIconKey> = {
  pdf: 'document',
  document: 'editDocument',
  image: 'photo',
  spreadsheet: 'spreadsheet',
  presentation: 'presentation',
  audio: 'play',
  video: 'multimedia',
  archive: 'folder',
  ebook: 'book',
  text: 'code',
  data: 'terminal',
  model3d: 'globe',
};

export const CATEGORY_LORDICON_PALETTE: Record<
  FormatCategory,
  { light: { primary: string; secondary: string }; dark: { primary: string; secondary: string } }
> = {
  pdf: {
    light: { primary: '#be123c', secondary: '#fb7185' },
    dark: { primary: '#fda4af', secondary: '#f43f5e' },
  },
  document: {
    light: { primary: '#1d4ed8', secondary: '#60a5fa' },
    dark: { primary: '#93c5fd', secondary: '#3b82f6' },
  },
  image: {
    light: { primary: '#0f766e', secondary: '#2dd4bf' },
    dark: { primary: '#5eead4', secondary: '#14b8a6' },
  },
  spreadsheet: {
    light: { primary: '#15803d', secondary: '#4ade80' },
    dark: { primary: '#86efac', secondary: '#22c55e' },
  },
  presentation: {
    light: { primary: '#c2410c', secondary: '#fb923c' },
    dark: { primary: '#fdba74', secondary: '#f97316' },
  },
  audio: {
    light: { primary: '#6d28d9', secondary: '#a78bfa' },
    dark: { primary: '#c4b5fd', secondary: '#8b5cf6' },
  },
  video: {
    light: { primary: '#4338ca', secondary: '#818cf8' },
    dark: { primary: '#a5b4fc', secondary: '#6366f1' },
  },
  archive: {
    light: { primary: '#334155', secondary: '#94a3b8' },
    dark: { primary: '#cbd5e1', secondary: '#64748b' },
  },
  ebook: {
    light: { primary: '#9f1239', secondary: '#fb7185' },
    dark: { primary: '#fda4af', secondary: '#e11d48' },
  },
  text: {
    light: { primary: '#0369a1', secondary: '#38bdf8' },
    dark: { primary: '#7dd3fc', secondary: '#0ea5e9' },
  },
  data: {
    light: { primary: '#0e7490', secondary: '#22d3ee' },
    dark: { primary: '#67e8f9', secondary: '#06b6d4' },
  },
  model3d: {
    light: { primary: '#44403c', secondary: '#a8a29e' },
    dark: { primary: '#d6d3d1', secondary: '#78716c' },
  },
};

export type LordIconTone = 'default' | 'accent' | 'inverse' | 'success' | 'danger' | 'muted';

interface LordIconProps {
  icon: LordIconKey;
  size?: number;
  trigger?: 'hover' | 'click' | 'loop' | 'loop-on-hover' | 'morph' | 'boomerang' | 'in' | 'none';
  tone?: LordIconTone;
  category?: FormatCategory;
  customColors?: { light: { primary: string; secondary: string }; dark: { primary: string; secondary: string } };
  target?: string;
  stroke?: 'light' | 'regular' | 'bold';
  className?: string;
}

export function LordIcon({
  icon,
  size = 24,
  trigger = 'hover',
  tone = 'default',
  category,
  customColors,
  target,
  stroke = 'bold',
  className = '',
}: LordIconProps) {
  const { theme } = useAppStore();
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const isDark = theme === 'dark';

  let primary = isDark ? '#f1f5f9' : '#0f172a';
  let secondary = isDark ? '#818cf8' : '#4338ca';

  if (tone === 'inverse') {
    primary = '#ffffff';
    secondary = '#e0e7ff';
  } else if (tone === 'accent') {
    primary = isDark ? '#a5b4fc' : '#3730a3';
    secondary = isDark ? '#6366f1' : '#6366f1';
  } else if (tone === 'success') {
    primary = isDark ? '#4ade80' : '#059669';
    secondary = isDark ? '#86efac' : '#34d399';
  } else if (tone === 'danger') {
    primary = isDark ? '#fca5a5' : '#dc2626';
    secondary = isDark ? '#f87171' : '#ef4444';
  } else if (tone === 'muted') {
    primary = isDark ? '#94a3b8' : '#475569';
    secondary = isDark ? '#64748b' : '#94a3b8';
  } else if (customColors) {
    primary = isDark ? customColors.dark.primary : customColors.light.primary;
    secondary = isDark ? customColors.dark.secondary : customColors.light.secondary;
  } else if (category) {
    const palette = CATEGORY_LORDICON_PALETTE[category];
    primary = isDark ? palette.dark.primary : palette.light.primary;
    secondary = isDark ? palette.dark.secondary : palette.light.secondary;
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <lord-icon
        src={LORDICON_SOURCES[icon]}
        trigger={reducedMotion ? 'click' : trigger}
        stroke={stroke}
        target={target}
        colors={`primary:${primary},secondary:${secondary}`}
        style={{ width: `${size}px`, height: `${size}px`, display: 'block' }}
      />
    </span>
  );
}
