import fsp from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import {
  renderTextToPdf,
  replaceExt,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

const SPREADSHEET_OPS = new Set([
  'convert',
  'merge-excel',
  'split-sheets',
  'remove-duplicates',
  'clean-data',
  'sort-data',
  'remove-formulas',
]);

async function readWorkbookFromFile(diskPath: string, format: string): Promise<XLSX.WorkBook> {
  if (format === 'json') {
    const parsed = JSON.parse(await fsp.readFile(diskPath, 'utf8')) as unknown;
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [{ value: parsed }];
    const ws = XLSX.utils.json_to_sheet(rows as Record<string, unknown>[]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');
    return wb;
  }
  if (format === 'xml') {
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(await fsp.readFile(diskPath, 'utf8')) as Record<string, unknown>;
    const rows = extractRowsFromObject(parsed);
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'XMLData');
    return wb;
  }
  if (format === 'csv' || format === 'tsv') {
    const raw = await fsp.readFile(diskPath, 'utf8');
    return XLSX.read(raw, { type: 'string', FS: format === 'tsv' ? '\t' : ',' });
  }
  const buf = await fsp.readFile(diskPath);
  return XLSX.read(buf, { type: 'buffer', cellFormula: true, cellStyles: true });
}

function extractRowsFromObject(obj: Record<string, unknown>): Record<string, unknown>[] {
  for (const val of Object.values(obj)) {
    if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
      return val as Record<string, unknown>[];
    }
    if (val && typeof val === 'object') {
      const nested = extractRowsFromObject(val as Record<string, unknown>);
      if (nested.length > 0) return nested;
    }
  }
  return [obj];
}

export class SpreadsheetConverter implements ConverterAdapter {
  name = 'SpreadsheetConverter';
  engine = 'SheetJS (xlsx)';
  inputFormats = ['xlsx', 'xls', 'csv', 'tsv', 'ods', 'json', 'xml'];
  outputFormats = ['xlsx', 'xls', 'csv', 'tsv', 'ods', 'json', 'xml', 'html', 'pdf', 'zip'];
  operations = Array.from(SPREADSHEET_OPS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!SPREADSHEET_OPS.has(operation)) return false;
    if (operation === 'split-sheets') {
      return ['xlsx', 'xls', 'ods'].includes(inputFormat) && outputFormat === 'zip';
    }
    if (operation !== 'convert') {
      return ['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(inputFormat) && ['xlsx', 'csv', 'tsv', 'ods', 'json'].includes(outputFormat);
    }
    if (inputFormat === outputFormat) return false;
    const spreadsheetNative = ['xlsx', 'xls', 'ods'];
    const isSpreadsheetInvolved =
      spreadsheetNative.includes(inputFormat) ||
      spreadsheetNative.includes(outputFormat) ||
      ((inputFormat === 'csv' || inputFormat === 'tsv') && ['html', 'pdf', 'xlsx', 'ods', 'xls', 'tsv', 'csv'].includes(outputFormat));
    return isSpreadsheetInvolved && this.inputFormats.includes(inputFormat) && this.outputFormats.includes(outputFormat) && outputFormat !== 'zip';
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'A spreadsheet or tabular data file is required.';
    if (ctx.operation === 'merge-excel' && ctx.inputs.length < 2) {
      return 'Merging spreadsheets requires uploading at least 2 files.';
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];

    // 1. Merge multiple Excel/CSV workbooks into one multi-sheet XLSX
    if (ctx.operation === 'merge-excel') {
      ctx.onProgress(30, `Merging ${ctx.inputs.length} spreadsheets`);
      const mergedWb = XLSX.utils.book_new();
      const usedNames = new Set<string>();

      for (const inp of ctx.inputs) {
        const wb = await readWorkbookFromFile(inp.diskPath, inp.format);
        const base = path.basename(inp.originalName, path.extname(inp.originalName)).replace(/[\\/*?:[\]]/g, '_').slice(0, 22);
        for (const sName of wb.SheetNames) {
          let finalName = wb.SheetNames.length === 1 ? base : `${base}_${sName}`.slice(0, 31);
          let n = 2;
          while (usedNames.has(finalName)) {
            finalName = `${finalName.slice(0, 27)}_${n++}`;
          }
          usedNames.add(finalName);
          XLSX.utils.book_append_sheet(mergedWb, wb.Sheets[sName], finalName);
        }
      }

      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.xlsx`);
      await fsp.writeFile(outPath, XLSX.write(mergedWb, { type: 'buffer', bookType: 'xlsx' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'xlsx',
        outputFileName: replaceExt(primary.originalName, 'xlsx', '-merged'),
        mimeType: getMimeForFormat('xlsx'),
        warnings,
        metadata: { sheetCount: mergedWb.SheetNames.length },
      };
    }

    ctx.onProgress(25, `Parsing ${ctx.inputFormat.toUpperCase()} workbook`);
    let workbook = await readWorkbookFromFile(primary.diskPath, ctx.inputFormat);

    // 2. Split all sheets into separate CSVs inside a ZIP
    if (ctx.operation === 'split-sheets') {
      ctx.onProgress(55, `Splitting ${workbook.SheetNames.length} sheets into CSVs`);
      const zip = new JSZip();
      workbook.SheetNames.forEach((name, idx) => {
        const safeName = name.replace(/[^\w.-]+/g, '_') || `sheet_${idx + 1}`;
        zip.file(`${safeName}.csv`, XLSX.utils.sheet_to_csv(workbook.Sheets[name]));
      });
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.zip`);
      await fsp.writeFile(outPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: 'zip',
        outputFileName: replaceExt(primary.originalName, 'zip', '-sheets'),
        mimeType: 'application/zip',
        warnings,
        metadata: { sheetCount: workbook.SheetNames.length },
      };
    }

    const sheetIndex = Math.max(0, Math.min(workbook.SheetNames.length - 1, Number(ctx.options.sheetIndex || 0)));
    const activeName = workbook.SheetNames[sheetIndex] || workbook.SheetNames[0];
    let sheet = workbook.Sheets[activeName];

    // 3. Data Cleaning / Deduplication / Sorting / Formula Stripping
    if (ctx.operation === 'remove-duplicates') {
      ctx.onProgress(50, 'Removing duplicate rows');
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
      const seen = new Set<string>();
      const unique: unknown[][] = [];
      let removed = 0;
      for (const row of rows) {
        const key = JSON.stringify(row.map((v) => String(v ?? '').trim()));
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(row);
        } else {
          removed++;
        }
      }
      sheet = XLSX.utils.aoa_to_sheet(unique);
      workbook.Sheets[activeName] = sheet;
      warnings.push(`Removed ${removed} duplicate row${removed === 1 ? '' : 's'}; ${unique.length} unique rows retained.`);
    } else if (ctx.operation === 'clean-data') {
      ctx.onProgress(50, 'Removing empty rows and columns');
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' })
        .map((r) => r.map((cell) => (typeof cell === 'string' ? cell.trim() : cell)))
        .filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''));

      const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
      const nonEmptyCols: number[] = [];
      for (let c = 0; c < maxCols; c++) {
        if (rows.some((r) => String(r[c] ?? '').trim() !== '')) nonEmptyCols.push(c);
      }
      const cleaned = rows.map((r) => nonEmptyCols.map((c) => r[c] ?? ''));
      sheet = XLSX.utils.aoa_to_sheet(cleaned);
      workbook.Sheets[activeName] = sheet;
    } else if (ctx.operation === 'sort-data') {
      ctx.onProgress(50, 'Sorting spreadsheet rows');
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
      const colIdx = Math.max(0, Number(ctx.options.columnIndex || 0));
      const desc = String(ctx.options.direction || 'asc') === 'desc';
      if (rows.length > 1) {
        const [header, ...body] = rows;
        body.sort((a, b) => {
          const av = a[colIdx] ?? '';
          const bv = b[colIdx] ?? '';
          const an = Number(av);
          const bn = Number(bv);
          const cmp =
            !Number.isNaN(an) && !Number.isNaN(bn) && String(av).trim() !== '' && String(bv).trim() !== ''
              ? an - bn
              : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
          return desc ? -cmp : cmp;
        });
        sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
        workbook.Sheets[activeName] = sheet;
      }
    } else if (ctx.operation === 'remove-formulas') {
      ctx.onProgress(50, 'Flattening formulas to static values');
      const cleanWb = XLSX.utils.book_new();
      for (const sName of workbook.SheetNames) {
        const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sName], { header: 1, raw: true });
        XLSX.utils.book_append_sheet(cleanWb, XLSX.utils.aoa_to_sheet(rows), sName);
      }
      workbook = cleanWb;
      sheet = workbook.Sheets[activeName];
    }

    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    ctx.onProgress(70, `Serializing to ${ctx.outputFormat.toUpperCase()}`);

    if (['xlsx', 'xls', 'ods'].includes(ctx.outputFormat)) {
      const bookType = ctx.outputFormat as XLSX.BookType;
      const buf = XLSX.write(workbook, { type: 'buffer', bookType });
      await fsp.writeFile(outPath, buf);
    } else if (ctx.outputFormat === 'csv' || ctx.outputFormat === 'tsv') {
      if (workbook.SheetNames.length > 1 && ctx.operation === 'convert') {
        warnings.push(`Exported sheet "${activeName}" (${workbook.SheetNames.length} total sheets); formulas and styling are omitted in ${ctx.outputFormat.toUpperCase()}.`);
      }
      const fsSep = ctx.outputFormat === 'tsv' ? '\t' : String(ctx.options.delimiter || ',');
      const csv = XLSX.utils.sheet_to_csv(sheet, { FS: fsSep });
      await fsp.writeFile(outPath, csv, 'utf8');
    } else if (ctx.outputFormat === 'json') {
      const data = XLSX.utils.sheet_to_json(sheet, { defval: null });
      await fsp.writeFile(outPath, JSON.stringify(data, null, 2), 'utf8');
    } else if (ctx.outputFormat === 'xml') {
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      const builder = new XMLBuilder({ format: true, ignoreAttributes: false });
      const xml = builder.build({ workbook: { sheet: { '@_name': activeName, row: rows } } });
      await fsp.writeFile(outPath, `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`, 'utf8');
    } else if (ctx.outputFormat === 'html') {
      const tableHtml = XLSX.utils.sheet_to_html(sheet);
      await fsp.writeFile(outPath, tableHtml, 'utf8');
    } else if (ctx.outputFormat === 'pdf') {
      const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
      const formatted = rows
        .slice(0, 500)
        .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '')).join('  |  ') : ''))
        .join('\n');
      await renderTextToPdf(formatted || '(Empty sheet)', outPath, {
        title: path.basename(primary.originalName, path.extname(primary.originalName)),
        subtitle: `Sheet: ${activeName} (${rows.length} rows)`,
      });
      if (rows.length > 500) {
        warnings.push('PDF summary includes the first 500 rows for readable page layout.');
      }
    } else {
      throw new Error(`Unsupported spreadsheet output format: ${ctx.outputFormat}`);
    }

    await verifyNonEmptyFile(outPath);
    const suffix = ctx.operation === 'convert' ? '' : `-${ctx.operation}`;
    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat, suffix),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
      metadata: {
        sheetCount: workbook.SheetNames.length,
        activeSheet: activeName,
      },
    };
  }
}
