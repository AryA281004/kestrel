import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_ORDER, TOOL_DIRECTORY } from './catalog.ts';
import {
  getContextualToolsForFormat,
  getGroupedToolsByCategory,
  searchTools,
} from './toolSearch.ts';
import { converterRegistry } from '../server/converters/registry.ts';

test('Natural-language search matches user workflow intents cleanly', () => {
  const cases: { query: string; expectedIds: string[] }[] = [
    { query: 'Convert everything to PDF', expectedIds: ['word-to-pdf', 'excel-to-pdf', 'jpg-to-pdf'] },
    { query: 'Compress my video', expectedIds: ['video-compress'] },
    { query: 'Make this image transparent', expectedIds: ['image-transparent'] },
    { query: 'Extract tables from Excel', expectedIds: ['xlsx-to-csv', 'xlsx-to-json', 'excel-split-sheets'] },
    { query: 'Convert PDF into editable Word', expectedIds: ['pdf-to-docx'] },
    { query: 'Remove duplicate rows', expectedIds: ['excel-remove-duplicates'] },
    { query: 'Extract audio from video', expectedIds: ['video-to-audio'] },
  ];

  for (const c of cases) {
    const res = searchTools(c.query);
    assert.ok(res.results.length > 0, `Expected search results for "${c.query}"`);
    const topIds = res.results.slice(0, 6).map((r) => r.tool.id);
    const hasMatch = c.expectedIds.some((id) => topIds.includes(id));
    assert.ok(
      hasMatch,
      `Expected "${c.query}" top results [${topIds.join(', ')}] to include one of [${c.expectedIds.join(', ')}]`
    );
  }
});

test('getContextualToolsForFormat returns grouped production tools for major formats', () => {
  const formats = ['xlsx', 'mp4', 'docx', 'pdf', 'png', 'csv', 'json', 'epub', 'zip'];
  for (const fmt of formats) {
    const groups = getContextualToolsForFormat(fmt);
    assert.ok(groups.length >= 1, `Expected at least 1 tool group for .${fmt}`);
    for (const g of groups) {
      assert.ok(g.tools.length > 0, `Group "${g.group}" for .${fmt} should not be empty`);
      for (const t of g.tools) {
        assert.equal(t.supportLevel, 'production', `Contextual tool ${t.id} must be production-supported`);
      }
    }
  }
});

test('getGroupedToolsByCategory covers all 12 categories with non-empty purpose groups', () => {
  assert.equal(CATEGORY_ORDER.length, 12);
  for (const cat of CATEGORY_ORDER) {
    const groups = getGroupedToolsByCategory(cat);
    assert.ok(groups.length >= 1, `Category "${cat}" should have at least 1 purpose group`);
    const total = groups.reduce((acc, g) => acc + g.tools.length, 0);
    assert.ok(total >= 1, `Category "${cat}" should have at least 1 tool`);
  }
});

test('Registry integrity: 100% of production tools resolve to a real backend adapter and unsupported tools resolve to null', () => {
  const unresolvedProduction: string[] = [];
  const unexpectedlyResolvedUnsupported: string[] = [];

  for (const tool of TOOL_DIRECTORY) {
    const sampleInput = tool.inputFormats[0] === '*' ? 'txt' : tool.inputFormats[0];
    const sampleOutput = tool.outputFormat === '*' ? sampleInput : tool.outputFormat;
    const op = tool.operation || 'convert';
    const adapter = converterRegistry.resolve(sampleInput, sampleOutput, op);

    if (tool.supportLevel === 'production') {
      if (!adapter) {
        unresolvedProduction.push(`${tool.id} (${sampleInput} -> ${sampleOutput}, op=${op})`);
      }
    } else if (tool.supportLevel === 'unsupported') {
      if (adapter) {
        unexpectedlyResolvedUnsupported.push(`${tool.id} resolved to ${adapter.name}`);
      }
    }
  }

  assert.deepEqual(
    unresolvedProduction,
    [],
    `Production tools missing real backend adapter:\n${unresolvedProduction.join('\n')}`
  );
  assert.deepEqual(
    unexpectedlyResolvedUnsupported,
    [],
    `Unsupported tools unexpectedly resolved to an adapter:\n${unexpectedlyResolvedUnsupported.join('\n')}`
  );
});

test('image-compress tool preserves original format instead of forcing webp', () => {
  const compressTool = TOOL_DIRECTORY.find((t) => t.id === 'image-compress');
  assert.ok(compressTool);
  assert.equal(compressTool.outputFormat, '*');
  assert.equal(compressTool.operation, 'compress');
  assert.ok(compressTool.inputFormats.includes('jpg'));
  assert.ok(converterRegistry.resolve('jpg', 'jpg', 'compress'));
});
