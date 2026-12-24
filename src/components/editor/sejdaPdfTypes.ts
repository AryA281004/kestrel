import type { PdfStandardFamily } from '../../utils/quickEditorUtils.ts';

export type SejdaTool =
  | 'text'
  | 'link'
  | 'form'
  | 'image'
  | 'sign'
  | 'whiteout'
  | 'annotate'
  | 'shape'
  | 'select';

export type SejdaAnnotateKind = 'highlight' | 'underline' | 'strike' | 'redact' | 'pen';
export type SejdaShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow' | 'check' | 'cross';
export type SejdaFormKind = 'form-text' | 'form-check';

export interface PdfExistingTextOverride {
  pageId: string;
  blockId: string;
  originalText: string;
  text: string;
  // Original bbox & style (preserved unless explicitly edited)
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  origBaselineY: number;
  origFontSizePt: number;
  origFontFamily: PdfStandardFamily;
  origFontWeight: number;
  origRawFontName: string;
  origBold: boolean;
  origItalic: boolean;
  origColor: string;
  bgColor: string;
  // Placement & style (starts identical to original block, user can customize)
  x: number;
  baselineY: number;
  fontSizePt: number;
  fontFamily: PdfStandardFamily;
  fontWeight: number;
  rawFontName: string;
  fontLoadedName: string;
  resolvedFontLabel: string;
  resolvedFontCss?: string;
  resolvedFontSource?: 'local' | 'google' | 'ctan' | 'fallback';
  fontLoading?: boolean;
  bold: boolean;
  italic: boolean;
  color: string;
  deleted: boolean;
}

export function isOverrideModified(ov: PdfExistingTextOverride): boolean {
  return (
    ov.deleted ||
    ov.text !== ov.originalText ||
    Math.abs(ov.x - ov.origX) > 0.001 ||
    Math.abs(ov.baselineY - ov.origBaselineY) > 0.001 ||
    ov.fontFamily !== ov.origFontFamily ||
    ov.fontWeight !== ov.origFontWeight ||
    ov.rawFontName !== ov.origRawFontName ||
    ov.bold !== ov.origBold ||
    ov.italic !== ov.origItalic ||
    Math.abs(ov.fontSizePt - ov.origFontSizePt) > 0.05 ||
    ov.color.toLowerCase() !== ov.origColor.toLowerCase()
  );
}

export interface PdfTextAnnotation {
  id: string;
  kind: 'text';
  pageId: string;
  x: number; // normalized 0..1 left
  y: number; // normalized 0..1 baseline Y
  text: string;
  fontSize: number;
  fontFamily: PdfStandardFamily;
  rawFontName?: string;
  fontWeight?: number;
  resolvedFontCss?: string;
  resolvedFontLabel?: string;
  bold: boolean;
  italic: boolean;
  color: string;
}

export interface PdfRectAnnotation {
  id: string;
  kind: 'whiteout' | 'highlight' | 'redact' | 'underline' | 'strike';
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface PdfLinkAnnotation {
  id: string;
  kind: 'link';
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  url: string;
}

export interface PdfFormAnnotation {
  id: string;
  kind: SejdaFormKind;
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fieldName: string;
  value: string;
  checked: boolean;
}

export interface PdfShapeAnnotation {
  id: string;
  kind: 'shape';
  shape: SejdaShapeKind;
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
}

export interface PdfPenAnnotation {
  id: string;
  kind: 'pen';
  pageId: string;
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

export interface PdfImageAnnotation {
  id: string;
  kind: 'image';
  pageId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  dataUrl: string;
}

export type PdfAnnotation =
  | PdfTextAnnotation
  | PdfRectAnnotation
  | PdfLinkAnnotation
  | PdfFormAnnotation
  | PdfShapeAnnotation
  | PdfPenAnnotation
  | PdfImageAnnotation;

export interface SavedSignatureStamp {
  id: string;
  label: string;
  dataUrl: string;
  aspect: number;
}

export function cssFontFamilyForPdf(family: PdfStandardFamily): string {
  if (family === 'times') return 'Times New Roman, Times, serif';
  if (family === 'courier') return 'Courier New, Courier, monospace';
  return 'Helvetica, Arial, sans-serif';
}

export function cssFontFamilyForOverride(
  ov: Pick<PdfExistingTextOverride, 'resolvedFontCss' | 'resolvedFontSource' | 'fontLoadedName' | 'fontFamily'>
): string {
  const parts: string[] = [];
  if (ov.resolvedFontSource === 'fallback' && ov.fontLoadedName) {
    parts.push(`"${ov.fontLoadedName}"`);
    if (ov.resolvedFontCss) parts.push(`"${ov.resolvedFontCss}"`);
  } else {
    if (ov.resolvedFontCss) parts.push(`"${ov.resolvedFontCss}"`);
    if (ov.fontLoadedName) parts.push(`"${ov.fontLoadedName}"`);
  }
  parts.push(cssFontFamilyForPdf(ov.fontFamily));
  return parts.join(', ');
}
