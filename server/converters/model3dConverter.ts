import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  replaceExt,
  verifyNonEmptyFile,
  type ConversionContext,
  type ConversionOutput,
  type ConverterAdapter,
} from './base.ts';
import { getMimeForFormat } from '../security/fileDetector.ts';

type Vec3 = [number, number, number];

interface TriangleMesh {
  name: string;
  vertices: Vec3[];
  faces: [number, number, number][];
}

function computeNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function parseObj(text: string, fallbackName: string): TriangleMesh {
  const vertices: Vec3[] = [];
  const faces: [number, number, number][] = [];
  let name = fallbackName;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'o' || parts[0] === 'g') {
      name = parts.slice(1).join('_') || name;
    } else if (parts[0] === 'v' && parts.length >= 4) {
      vertices.push([parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])]);
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const idx = parts.slice(1).map((tok) => {
        const rawIdx = parseInt(tok.split('/')[0], 10);
        return rawIdx < 0 ? vertices.length + rawIdx : rawIdx - 1;
      });
      // Fan-triangulate polygons with >3 vertices
      for (let i = 1; i < idx.length - 1; i++) {
        faces.push([idx[0], idx[i], idx[i + 1]]);
      }
    }
  }
  if (vertices.length === 0 || faces.length === 0) {
    throw new Error('OBJ file contains no valid vertices or faces.');
  }
  return { name, vertices, faces };
}

function parseAsciiStl(text: string, fallbackName: string): TriangleMesh {
  const vertices: Vec3[] = [];
  const vertMap = new Map<string, number>();
  const faces: [number, number, number][] = [];
  let name = fallbackName;
  const currentTri: number[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('solid ')) {
      name = line.slice(6).trim() || name;
    } else if (line.startsWith('vertex ')) {
      const parts = line.split(/\s+/);
      if (parts.length >= 4) {
        const v: Vec3 = [parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])];
        const key = `${v[0].toFixed(6)},${v[1].toFixed(6)},${v[2].toFixed(6)}`;
        let idx = vertMap.get(key);
        if (idx === undefined) {
          idx = vertices.length;
          vertices.push(v);
          vertMap.set(key, idx);
        }
        currentTri.push(idx);
        if (currentTri.length === 3) {
          faces.push([currentTri[0], currentTri[1], currentTri[2]]);
          currentTri.length = 0;
        }
      }
    }
  }
  if (faces.length === 0) {
    throw new Error('STL file contains no valid ASCII triangle facets.');
  }
  return { name, vertices, faces };
}

function parseAsciiPly(text: string, fallbackName: string): TriangleMesh {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let vertexCount = 0;
  let faceCount = 0;
  let headerEnd = -1;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('element vertex ')) vertexCount = parseInt(lines[i].split(/\s+/)[2], 10);
    if (lines[i].startsWith('element face ')) faceCount = parseInt(lines[i].split(/\s+/)[2], 10);
    if (lines[i] === 'end_header') {
      headerEnd = i;
      break;
    }
  }
  if (headerEnd < 0 || vertexCount <= 0) {
    throw new Error('Invalid ASCII PLY header.');
  }

  const vertices: Vec3[] = [];
  for (let i = 0; i < vertexCount; i++) {
    const p = lines[headerEnd + 1 + i].split(/\s+/);
    vertices.push([parseFloat(p[0]), parseFloat(p[1]), parseFloat(p[2])]);
  }
  const faces: [number, number, number][] = [];
  for (let i = 0; i < faceCount; i++) {
    const p = lines[headerEnd + 1 + vertexCount + i].split(/\s+/).map((n) => parseInt(n, 10));
    const count = p[0];
    const indices = p.slice(1, 1 + count);
    for (let k = 1; k < indices.length - 1; k++) {
      faces.push([indices[0], indices[k], indices[k + 1]]);
    }
  }
  return { name: fallbackName, vertices, faces };
}

function writeObj(mesh: TriangleMesh): string {
  const lines: string[] = [`# Exported by Kestrel 3D Engine`, `o ${mesh.name}`];
  for (const v of mesh.vertices) lines.push(`v ${v[0]} ${v[1]} ${v[2]}`);
  for (const f of mesh.faces) lines.push(`f ${f[0] + 1} ${f[1] + 1} ${f[2] + 1}`);
  return lines.join('\n') + '\n';
}

function writeAsciiStl(mesh: TriangleMesh): string {
  const safeName = mesh.name.replace(/\s+/g, '_') || 'mesh';
  const lines: string[] = [`solid ${safeName}`];
  for (const [i0, i1, i2] of mesh.faces) {
    const a = mesh.vertices[i0];
    const b = mesh.vertices[i1];
    const c = mesh.vertices[i2];
    if (!a || !b || !c) continue;
    const n = computeNormal(a, b, c);
    lines.push(`  facet normal ${n[0].toFixed(6)} ${n[1].toFixed(6)} ${n[2].toFixed(6)}`);
    lines.push(`    outer loop`);
    lines.push(`      vertex ${a[0]} ${a[1]} ${a[2]}`);
    lines.push(`      vertex ${b[0]} ${b[1]} ${b[2]}`);
    lines.push(`      vertex ${c[0]} ${c[1]} ${c[2]}`);
    lines.push(`    endloop`);
    lines.push(`  endfacet`);
  }
  lines.push(`endsolid ${safeName}`);
  return lines.join('\n') + '\n';
}

function writeAsciiPly(mesh: TriangleMesh): string {
  const lines: string[] = [
    'ply',
    'format ascii 1.0',
    `element vertex ${mesh.vertices.length}`,
    'property float x',
    'property float y',
    'property float z',
    `element face ${mesh.faces.length}`,
    'property list uchar int vertex_indices',
    'end_header',
  ];
  for (const v of mesh.vertices) lines.push(`${v[0]} ${v[1]} ${v[2]}`);
  for (const f of mesh.faces) lines.push(`3 ${f[0]} ${f[1]} ${f[2]}`);
  return lines.join('\n') + '\n';
}

export class Model3dConverter implements ConverterAdapter {
  name = 'Model3dConverter';
  engine = 'Kestrel 3D Geometry Engine';
  inputFormats = ['obj', 'stl', 'ply'];
  outputFormats = ['obj', 'stl', 'ply'];

  supports(inputFormat: string, outputFormat: string, operation: string): boolean {
    if (operation !== 'convert') return false;
    return this.inputFormats.includes(inputFormat) && this.outputFormats.includes(outputFormat);
  }

  async validate(ctx: ConversionContext): Promise<string | null> {
    if (ctx.inputs.length === 0) return 'A 3D mesh file (OBJ, ASCII STL, or ASCII PLY) is required.';
    return null;
  }

  async convert(ctx: ConversionContext): Promise<ConversionOutput> {
    const primary = ctx.inputs[0];
    const warnings: string[] = [];
    const baseName = path.basename(primary.originalName, path.extname(primary.originalName));
    const text = await fsp.readFile(primary.diskPath, 'utf8');

    ctx.onProgress(35, `Parsing ${ctx.inputFormat.toUpperCase()} mesh geometry`);
    let mesh: TriangleMesh;
    if (ctx.inputFormat === 'obj') mesh = parseObj(text, baseName);
    else if (ctx.inputFormat === 'stl') mesh = parseAsciiStl(text, baseName);
    else if (ctx.inputFormat === 'ply') mesh = parseAsciiPly(text, baseName);
    else throw new Error(`Unsupported 3D input format: ${ctx.inputFormat}`);

    if (ctx.inputFormat === 'obj' && ctx.outputFormat === 'stl') {
      warnings.push('STL exports pure triangulated geometry; UV texture coordinates and .mtl materials are not stored in STL.');
    }

    ctx.onProgress(70, `Writing ${ctx.outputFormat.toUpperCase()} (${mesh.vertices.length} vertices, ${mesh.faces.length} triangles)`);
    let outText = '';
    if (ctx.outputFormat === 'obj') outText = writeObj(mesh);
    else if (ctx.outputFormat === 'stl') outText = writeAsciiStl(mesh);
    else if (ctx.outputFormat === 'ply') outText = writeAsciiPly(mesh);

    const outPath = path.join(ctx.outputDir, `${ctx.jobId}.${ctx.outputFormat}`);
    await fsp.writeFile(outPath, outText, 'utf8');
    await verifyNonEmptyFile(outPath);

    return {
      outputPath: outPath,
      outputFormat: ctx.outputFormat,
      outputFileName: replaceExt(primary.originalName, ctx.outputFormat),
      mimeType: getMimeForFormat(ctx.outputFormat),
      warnings,
      metadata: {
        vertexCount: mesh.vertices.length,
        triangleCount: mesh.faces.length,
      },
    };
  }
}
