import fsp from 'node:fs/promises';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import * as TOML from 'smol-toml';
import { format as formatSql } from 'sql-formatter';
import beautify from 'js-beautify';
import { minify as minifyJs } from 'terser';
import * as XLSX from 'xlsx';
import {
  replaceExt,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

const STRUCTURED_DATA = ['json', 'yaml', 'xml', 'toml', 'csv', 'tsv'];
const CODE_FORMATS = ['sql', 'html', 'css', 'js', 'ts', 'json', 'xml', 'yaml'];
const TEXT_OPS_FORMATS = ['txt', 'md', 'html', 'css', 'js', 'ts', 'sql', 'json', 'yaml', 'xml', 'toml', 'csv', 'tsv'];
const DATA_OPS = new Set([
  'convert',
  'format',
  'minify',
  'validate',
  'merge-text',
  'remove-duplicate-lines',
  'sort-lines',
  'find-replace',
  'compare-text',
  'regex-test',
]);

function minifyCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>+~])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function minifyHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export class DataConverter implements ConverterAdapter {
  name = 'DataConverter';
  engine = 'js-yaml + fast-xml-parser + smol-toml + sql-formatter + Terser';
  inputFormats = [...new Set([...STRUCTURED_DATA, ...CODE_FORMATS, ...TEXT_OPS_FORMATS])];
  outputFormats = [...new Set([...STRUCTURED_DATA, ...CODE_FORMATS, ...TEXT_OPS_FORMATS])];
  operations = Array.from(DATA_OPS);

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (!DATA_OPS.has(operation)) return false;
    if (operation === 'format' || operation === 'minify') {
      return CODE_FORMATS.includes(inputFormat) && (inputFormat === outputFormat || outputFormat === 'json' || outputFormat === 'js');
    }
    if (operation === 'validate') {
      return STRUCTURED_DATA.includes(inputFormat) && outputFormat === 'json';
    }
    if (operation === 'regex-test') {
      return TEXT_OPS_FORMATS.includes(inputFormat) && outputFormat === 'json';
    }
    if (['merge-text', 'remove-duplicate-lines', 'sort-lines', 'find-replace', 'compare-text'].includes(operation)) {
      return TEXT_OPS_FORMATS.includes(inputFormat) && TEXT_OPS_FORMATS.includes(outputFormat);
    }
    if (operation === 'convert') {
      if (inputFormat === outputFormat && CODE_FORMATS.includes(inputFormat)) return true;
      return STRUCTURED_DATA.includes(inputFormat) && STRUCTURED_DATA.includes(outputFormat) && inputFormat !== outputFormat;
    }
    return false;
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'A data, text, or source code file is required.';
    if ((ctx.operation === 'merge-text' || ctx.operation === 'compare-text') && ctx.inputs.length < 2) {
      return `${ctx.operation === 'merge-text' ? 'Merging' : 'Comparing'} text files requires at least 2 files.`;
    }
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];
    const raw = await fsp.readFile(primary.diskPath, 'utf8');
    const indent = Math.max(0, Math.min(8, Number(ctx.options.indent ?? 2)));
    const mode = String(ctx.options.mode || (ctx.operation === 'minify' ? 'minify' : 'format'));

    // 0a. Text Operations: Merge, Deduplicate Lines, Sort Lines, Find & Replace, Compare, Regex
    if (ctx.operation === 'merge-text') {
      const chunks: string[] = [];
      for (const inp of ctx.inputs) {
        const txt = await fsp.readFile(inp.diskPath, 'utf8');
        chunks.push(`/* === ${inp.originalName} === */\n${txt}`);
      }
      const outFmt = ctx.outputFormat || primary.format;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${outFmt}`);
      await fsp.writeFile(outPath, chunks.join('\n\n'), 'utf8');
      return {
        outputPath: outPath,
        outputFormat: outFmt,
        outputFileName: replaceExt(primary.originalName, outFmt, '-merged'),
        mimeType: getMimeForFormat(outFmt),
        warnings,
      };
    }

    if (ctx.operation === 'remove-duplicate-lines') {
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      const seen = new Set<string>();
      const unique: string[] = [];
      let removed = 0;
      for (const line of lines) {
        if (!seen.has(line)) {
          seen.add(line);
          unique.push(line);
        } else {
          removed++;
        }
      }
      const outFmt = ctx.inputFormat;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${outFmt}`);
      await fsp.writeFile(outPath, unique.join('\n'), 'utf8');
      warnings.push(`Removed ${removed} duplicate line${removed === 1 ? '' : 's'}; ${unique.length} unique lines retained.`);
      return {
        outputPath: outPath,
        outputFormat: outFmt,
        outputFileName: replaceExt(primary.originalName, outFmt, '-unique'),
        mimeType: getMimeForFormat(outFmt),
        warnings,
      };
    }

    if (ctx.operation === 'sort-lines') {
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      const desc = String(ctx.options.direction || 'asc') === 'desc';
      lines.sort((a, b) => {
        const cmp = a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
        return desc ? -cmp : cmp;
      });
      const outFmt = ctx.inputFormat;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${outFmt}`);
      await fsp.writeFile(outPath, lines.join('\n'), 'utf8');
      return {
        outputPath: outPath,
        outputFormat: outFmt,
        outputFileName: replaceExt(primary.originalName, outFmt, '-sorted'),
        mimeType: getMimeForFormat(outFmt),
        warnings,
      };
    }

    if (ctx.operation === 'find-replace') {
      const findStr = String(ctx.options.find || '');
      const replaceStr = String(ctx.options.replace || '');
      const useRegex = Boolean(ctx.options.useRegex);
      let result = raw;
      if (findStr) {
        if (useRegex) {
          if (findStr.length > 200) throw new Error('Regex pattern exceeds maximum length of 200 characters.');
          const re = new RegExp(findStr, 'gm');
          result = raw.replace(re, replaceStr);
        } else {
          result = raw.split(findStr).join(replaceStr);
        }
      }
      const outFmt = ctx.inputFormat;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${outFmt}`);
      await fsp.writeFile(outPath, result, 'utf8');
      return {
        outputPath: outPath,
        outputFormat: outFmt,
        outputFileName: replaceExt(primary.originalName, outFmt, '-replaced'),
        mimeType: getMimeForFormat(outFmt),
        warnings,
      };
    }

    if (ctx.operation === 'compare-text') {
      const firstLines = raw.replace(/\r\n/g, '\n').split('\n');
      const secondRaw = await fsp.readFile(ctx.inputs[1].diskPath, 'utf8');
      const secondLines = secondRaw.replace(/\r\n/g, '\n').split('\n');
      const maxLen = Math.max(firstLines.length, secondLines.length);
      const diffLines = [
        `--- ${ctx.inputs[0].originalName}`,
        `+++ ${ctx.inputs[1].originalName}`,
      ];
      let diffs = 0;
      for (let i = 0; i < maxLen; i++) {
        if (firstLines[i] !== secondLines[i]) {
          diffs++;
          if (firstLines[i] !== undefined) diffLines.push(`- L${i + 1}: ${firstLines[i]}`);
          if (secondLines[i] !== undefined) diffLines.push(`+ L${i + 1}: ${secondLines[i]}`);
        }
      }
      if (diffs === 0) diffLines.push('  (Files are identical)');
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.txt`);
      await fsp.writeFile(outPath, diffLines.join('\n'), 'utf8');
      return {
        outputPath: outPath,
        outputFormat: 'txt',
        outputFileName: replaceExt(primary.originalName, 'txt', '-diff'),
        mimeType: 'text/plain',
        warnings,
      };
    }

    if (ctx.operation === 'regex-test') {
      const pattern = String(ctx.options.pattern || '\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Z|a-z]{2,}\\b');
      if (pattern.length > 200) throw new Error('Regex pattern exceeds maximum length of 200 characters.');
      const flagsRaw = String(ctx.options.flags || 'gm').replace(/[^gimsu]/g, '');
      const flags = flagsRaw.includes('g') ? flagsRaw : `${flagsRaw}g`;
      const re = new RegExp(pattern, flags);
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      const matches: { line: number; match: string; groups: string[] }[] = [];
      lines.forEach((line, idx) => {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line)) !== null) {
          matches.push({ line: idx + 1, match: m[0], groups: m.slice(1) });
          if (m[0].length === 0) break;
          if (matches.length >= 2000) break;
        }
      });
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.json`);
      await fsp.writeFile(
        outPath,
        JSON.stringify({ source: primary.originalName, pattern, flags, matchCount: matches.length, matches }, null, 2),
        'utf8'
      );
      return {
        outputPath: outPath,
        outputFormat: 'json',
        outputFileName: replaceExt(primary.originalName, 'json', '-matches'),
        mimeType: 'application/json',
        warnings,
      };
    }

    // 0b. Validate Structured Data
    if (ctx.operation === 'validate') {
      let valid = true;
      let errorMsg = '';
      let summary: Record<string, unknown> = {};
      try {
        let parsedVal: unknown;
        if (ctx.inputFormat === 'json') parsedVal = JSON.parse(raw);
        else if (ctx.inputFormat === 'yaml') parsedVal = yaml.load(raw);
        else if (ctx.inputFormat === 'xml') parsedVal = new XMLParser({ ignoreAttributes: false }).parse(raw);
        else if (ctx.inputFormat === 'toml') parsedVal = TOML.parse(raw);
        else {
          const wb = XLSX.read(raw, { type: 'string', FS: ctx.inputFormat === 'tsv' ? '\t' : ',' });
          parsedVal = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
        }
        summary = {
          rootType: Array.isArray(parsedVal) ? 'array' : typeof parsedVal,
          itemCount: Array.isArray(parsedVal)
            ? parsedVal.length
            : parsedVal && typeof parsedVal === 'object'
              ? Object.keys(parsedVal as Record<string, unknown>).length
              : 1,
          lineCount: raw.split(/\r?\n/).length,
          byteSize: Buffer.byteLength(raw, 'utf8'),
        };
      } catch (err) {
        valid = false;
        errorMsg = err instanceof Error ? err.message : 'Syntax error detected.';
      }
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.json`);
      await fsp.writeFile(
        outPath,
        JSON.stringify({ file: primary.originalName, format: ctx.inputFormat.toUpperCase(), valid, error: errorMsg || null, summary }, null, 2),
        'utf8'
      );
      return {
        outputPath: outPath,
        outputFormat: 'json',
        outputFileName: replaceExt(primary.originalName, 'json', '-validation'),
        mimeType: 'application/json',
        warnings,
      };
    }

    ctx.onProgress(35, `Processing ${ctx.inputFormat.toUpperCase()} payload`);

    // 1. Format or Minify Developer Formats
    if ((ctx.operation === 'format' || ctx.operation === 'minify' || ctx.inputFormat === ctx.outputFormat) && CODE_FORMATS.includes(ctx.inputFormat)) {
      const targetExt = ctx.inputFormat;
      const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${targetExt}`);
      let transformed = raw;
      if (targetExt === 'sql') {
        transformed =
          mode === 'minify'
            ? raw.replace(/--[^\n]*\n/g, ' ').replace(/\s+/g, ' ').trim()
            : formatSql(raw, { tabWidth: indent || 2 });
      } else if (targetExt === 'html') {
        transformed = mode === 'minify' ? minifyHtml(raw) : beautify.html(raw, { indent_size: indent || 2 });
      } else if (targetExt === 'css') {
        transformed = mode === 'minify' ? minifyCss(raw) : beautify.css(raw, { indent_size: indent || 2 });
      } else if (targetExt === 'js' || targetExt === 'ts') {
        if (mode === 'minify') {
          if (targetExt === 'ts') {
            warnings.push('TypeScript type annotations are preserved as compact whitespace; full transpilation is not performed.');
            transformed = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();
          } else {
            const min = await minifyJs(raw, { compress: true, mangle: true });
            transformed = min.code || raw;
          }
        } else {
          transformed = beautify.js(raw, { indent_size: indent || 2 });
        }
      } else if (targetExt === 'json') {
        const parsed = JSON.parse(raw);
        transformed = mode === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, indent || 2);
      } else if (targetExt === 'xml') {
        const parsed = new XMLParser({ ignoreAttributes: false }).parse(raw);
        const builder = new XMLBuilder({ format: mode !== 'minify', indentBy: ' '.repeat(indent || 2), ignoreAttributes: false });
        transformed = builder.build(parsed);
      } else if (targetExt === 'yaml') {
        const parsed = yaml.load(raw);
        transformed = yaml.dump(parsed, { indent: indent || 2, flowLevel: mode === 'minify' ? 0 : -1 });
      }

      await fsp.writeFile(outPath, transformed, 'utf8');
      await verifyNonEmptyFile(outPath);
      return {
        outputPath: outPath,
        outputFormat: targetExt,
        outputFileName: replaceExt(primary.originalName, targetExt, mode === 'minify' ? '.min' : '.formatted'),
        mimeType: getMimeForFormat(targetExt),
        warnings,
      };
    }

    // 2. Parse Structured Data into intermediate JS value
    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    let parsed: unknown;
    if (ctx.inputFormat === 'json') {
      parsed = JSON.parse(raw);
    } else if (ctx.inputFormat === 'yaml') {
      parsed = yaml.load(raw);
    } else if (ctx.inputFormat === 'xml') {
      const parser = new XMLParser({ ignoreAttributes: false, parseAttributeValue: true });
      parsed = parser.parse(raw);
    } else if (ctx.inputFormat === 'toml') {
      parsed = TOML.parse(raw);
    } else if (ctx.inputFormat === 'csv' || ctx.inputFormat === 'tsv') {
      const wb = XLSX.read(raw, { type: 'string', FS: ctx.inputFormat === 'tsv' ? '\t' : ',' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      parsed = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    } else {
      throw new Error(`Unsupported structured input format: ${ctx.inputFormat}`);
    }

    ctx.onProgress(70, `Serializing to ${ctx.outputFormat.toUpperCase()}`);
    let serialized = '';

    if (ctx.outputFormat === 'json') {
      serialized = JSON.stringify(parsed, null, indent);
    } else if (ctx.outputFormat === 'yaml') {
      serialized = yaml.dump(parsed, { indent: indent || 2, lineWidth: 120 });
    } else if (ctx.outputFormat === 'xml') {
      const builder = new XMLBuilder({
        format: indent > 0,
        indentBy: ' '.repeat(indent || 2),
        ignoreAttributes: false,
      });
      const rootWrapped =
        Array.isArray(parsed)
          ? { root: { item: parsed } }
          : parsed && typeof parsed === 'object' && Object.keys(parsed as Record<string, unknown>).length === 1
            ? parsed
            : { root: parsed };
      serialized = `<?xml version="1.0" encoding="UTF-8"?>\n${builder.build(rootWrapped)}`;
    } else if (ctx.outputFormat === 'toml') {
      const obj =
        Array.isArray(parsed) || typeof parsed !== 'object' || parsed === null
          ? { items: parsed }
          : (parsed as Record<string, unknown>);
      serialized = TOML.stringify(this.stripNullsForToml(obj) as Record<string, unknown>);
    } else if (ctx.outputFormat === 'csv' || ctx.outputFormat === 'tsv') {
      const rows = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : [{ value: parsed }];
      const ws = XLSX.utils.json_to_sheet(rows as Record<string, unknown>[]);
      serialized = XLSX.utils.sheet_to_csv(ws, { FS: ctx.outputFormat === 'tsv' ? '\t' : ',' });
    } else {
      throw new Error(`Unsupported target data format: ${ctx.outputFormat}`);
    }

    await fsp.writeFile(outPath, serialized, 'utf8');
    await verifyNonEmptyFile(outPath);

    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
    };
  }

  private stripNullsForToml(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.filter((v) => v !== null && v !== undefined).map((v) => this.stripNullsForToml(v));
    }
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== null && v !== undefined) {
          out[k] = this.stripNullsForToml(v);
        }
      }
      return out;
    }
    return value;
  }
}
