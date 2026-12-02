import type { Vec3 } from '../types';
import { cross, length, sub } from './solidMath';

interface ProfileBuffers {
  geometry: Float32Array;
  indices: Uint32Array;
  normals: Float32Array;
  uvs: Float32Array;
}

export function buildBeveledBox(dimensions: Vec3, bevel: number, metricUVs: boolean): ProfileBuffers {
  const half = dimensions.map(value => value / 2);
  const radius = Math.min(bevel, Math.min(...half) * .999);
  const flat = half.map(value => value - radius);
  const edgeSegments = bevel >= Math.min(...half) * .55 ? 4 : 2;
  const coordinates = (extent: number) => [
    ...Array.from({ length: edgeSegments + 1 }, (_, i) => -extent + radius * i / edgeSegments),
    ...Array.from({ length: edgeSegments + 1 }, (_, i) => extent - radius * (edgeSegments - i) / edgeSegments),
  ];
  const vertices: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const us = coordinates(half[u]), vs = coordinates(half[v]);
    for (const sign of [-1, 1]) {
      const first = vertices.length / 3;
      for (const b of vs) for (const a of us) {
        const point: Vec3 = [0, 0, 0];
        point[axis] = half[axis] * sign;
        point[u] = a;
        point[v] = b;
        const inner = point.map((value, i) => Math.min(flat[i], Math.max(-flat[i], value))) as Vec3;
        const delta = sub(point, inner);
        const magnitude = length(delta);
        const normal = delta.map(value => value / magnitude);
        vertices.push(...inner.map((value, i) => value + normal[i] * radius));
        normals.push(...normal);
        uvs.push(metricUVs ? a : .5 + a / dimensions[u], metricUVs ? b : .5 + b / dimensions[v]);
      }
      addGridFaces(indices, first, us.length, vs.length, sign < 0);
    }
  }
  return { geometry: new Float32Array(vertices), indices: new Uint32Array(indices), normals: new Float32Array(normals), uvs: new Float32Array(uvs) };
}

/** 插值曲面保留控制点，使用连续顶点法线。控制网格不要求平行于某个坐标平面。 */
export function buildSmoothSurface(grid: Vec3[][] | undefined, segments: number, metricUVs: boolean): ProfileBuffers {
  const columns = grid?.[0]?.length ?? 0;
  if (!grid || grid.length < 2 || grid.length > 24 || columns < 2 || columns > 24 ||
    grid.some(row => row.length !== columns || row.some(point => point.length !== 3 || !point.every(Number.isFinite)))) {
    throw new Error('surface.controlGrid 必须是 2～24 行、2～24 列的三维控制点矩阵');
  }
  const division = Math.min(96, Math.max(segments, (Math.max(grid.length, columns) - 1) * 3, 4));
  const width = division + 1;
  const sampledRows = grid.map(row => Array.from({ length: width }, (_, i) => sampleCurve(row, i / division)));
  const sampledColumns = Array.from({ length: width }, (_, i) => sampledRows.map(row => row[i]));
  const points: Vec3[] = [];
  const uvs: number[] = [], indices: number[] = [];
  const [sizeU, sizeV] = metricUVs ? [curveLength(grid[0]), curveLength(grid.map(row => row[0]))] : [1, 1];
  for (let v = 0; v < width; v++) for (let u = 0; u < width; u++) {
    points.push(sampleCurve(sampledColumns[u], v / division));
    uvs.push(u / division * sizeU, v / division * sizeV);
  }
  const normals: number[] = [];
  for (let v = 0; v < width; v++) for (let u = 0; u < width; u++) {
    const tangentU = sub(points[v * width + Math.min(division, u + 1)], points[v * width + Math.max(0, u - 1)]);
    const tangentV = sub(points[Math.min(division, v + 1) * width + u], points[Math.max(0, v - 1) * width + u]);
    const normal = cross(tangentV, tangentU);
    const magnitude = length(normal);
    if (magnitude < 1e-12) throw new Error('surface.controlGrid 生成了退化曲面');
    normals.push(...normal.map(value => value / magnitude));
  }
  addGridFaces(indices, 0, width, width, true);
  return { geometry: new Float32Array(points.flat()), indices: new Uint32Array(indices), normals: new Float32Array(normals), uvs: new Float32Array(uvs) };
}

function sampleCurve(points: Vec3[], parameter: number): Vec3 {
  const span = parameter * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(span));
  const t = span - index;
  const from = points[index], to = points[index + 1];
  const prev = points[index - 1] ?? from;
  const next = points[index + 2] ?? to;
  return from.map((a, axis) => {
    const b = to[axis];
    const m0 = index === 0 ? b - a : (b - prev[axis]) / 2;
    const m1 = index === points.length - 2 ? b - a : (next[axis] - a) / 2;
    return a + t * (m0 + t * (3 * (b - a) - 2 * m0 - m1 + t * (2 * (a - b) + m0 + m1)));
  }) as Vec3;
}

function curveLength(points: Vec3[]): number {
  return points.slice(1).reduce((total, point, i) => total + length(sub(point, points[i])), 0);
}

function addGridFaces(indices: number[], first: number, width: number, height: number, reverse: boolean): void {
  for (let v = 0; v < height - 1; v++) for (let u = 0; u < width - 1; u++) {
    const a = first + v * width + u, b = a + 1, c = a + width, d = c + 1;
    if (reverse) indices.push(a, c, b, b, c, d);
    else indices.push(a, b, c, b, d, c);
  }
}
