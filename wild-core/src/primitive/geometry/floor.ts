import type { FloorParams, MeshData } from '../types';
import { generateArchitecturalSurfaceAttributes, indexTriList } from './mesh-helper';
import { triangulatePolygon } from './polygon';
import { createBoxGeometry } from './wall';
import { subdivideBoxShared } from './face-surface';

export function buildFloor(params: FloorParams): MeshData[] {
  const { from, to, thickness, material } = params;
  const shape = (params as any).shape;

  if (shape === 'polygon') return buildPolygonFloor(params, params.polygon || [], params.holes);
  if (params.polygon?.length || params.holes?.length) throw new Error('floor polygon/holes requires shape="polygon"');

  // 圆形地板
  if (shape === 'circle') {
    return buildCircularFloor(params);
  }
  if (!to) {
    throw new Error('floor.to is required when shape is rect');
  }

  const surfaces = (params as any).surfaces;
  if (surfaces) {
    const patMap: Record<string, number> = { front:0, back:1, top:2, bottom:3, right:4, left:5 };
    const pat: any[] = [];
    for (let i = 0; i < 6; i++) pat[i] = null;
    for (const [name, p] of Object.entries(surfaces)) {
      const idx = patMap[name];
      if (idx !== undefined) pat[idx] = p;
    }
    const w = Math.abs(to[0] - from[0]), d = Math.abs(to[2] - from[2]), t = thickness || 0;
    if (t > 0.01) {
      const sb = subdivideBoxShared(w, t, d, pat);
      const midX = (from[0] + to[0]) / 2, midZ = (from[2] + to[2]) / 2;
      return [{ geometry: sb.geometry, indices: sb.indices, vertexColors: sb.vertexColors,
        transform: { position: [midX, from[1] + t/2, midZ], rotation: [0,0,0], scale: [1,1,1] },
        materialRef: material || 'default', patternMortarColor: sb.mortarColor }];
    }
  }

  const width = Math.abs(to[0] - from[0]);
  const depth = Math.abs(to[2] - from[2]);
  const effectiveThick = thickness || 0;
  const isSolid = effectiveThick > 0.01;
  const raw = isSolid ? createBoxGeometry(width, effectiveThick, depth) : createPlaneGeometry(width, depth);
  const { geometry, indices } = indexTriList(raw);
  const midX = (from[0] + to[0]) / 2;
  const midZ = (from[2] + to[2]) / 2;
  return [{
    geometry, indices: new Uint32Array(indices), ...generateArchitecturalSurfaceAttributes(geometry),
    transform: { position: [midX, isSolid ? from[1] + effectiveThick/2 : from[1], midZ], rotation: [0,0,0], scale: [1,1,1] },
    materialRef: material || 'default'
  }];
}

/** 圆形地板：生成 segments 边形近似  */
function buildCircularFloor(params: FloorParams): MeshData[] {
  const radius = params.radius ?? 0;
  if (!Number.isFinite(radius) || radius <= 0) throw new Error('floor.radius must be positive');
  const seg = Math.max(3, Math.min(256, Math.round(params.segments || 32)));
  return buildPolygonFloor(params, Array.from({ length: seg }, (_, i) => {
    const angle = i / seg * Math.PI * 2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  }));
}

function buildPolygonFloor(params: FloorParams, polygon: Array<[number, number]>, holes: Array<Array<[number, number]>> = []): MeshData[] {
  const { rings, points, triangles } = triangulatePolygon(polygon, holes);
  const thickness = params.thickness || 0;
  if (!Number.isFinite(thickness) || thickness < 0) throw new Error('floor.thickness must be non-negative');
  const hasBottom = thickness > 0;
  // 顶面和底面各复用整圈顶点；每段侧壁单独保留四个顶点，维持硬边法线和逐面 UV。
  const vertexCount = points.length * (hasBottom ? 6 : 1);
  const geometry = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(triangles.length * (hasBottom ? 2 : 1) + (hasBottom ? points.length * 6 : 0));
  let vertex = 0;
  let corner = 0;
  const appendVertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) => {
    const p = vertex * 3;
    geometry[p] = x;
    geometry[p + 1] = y;
    geometry[p + 2] = z;
    normals[p] = nx;
    normals[p + 1] = ny;
    normals[p + 2] = nz;
    uvs[vertex * 2] = u;
    uvs[vertex * 2 + 1] = v;
    vertex++;
  };
  const appendTriangle = (a: number, b: number, c: number) => {
    indices[corner++] = a;
    indices[corner++] = b;
    indices[corner++] = c;
  };

  for (const [x, z] of points) appendVertex(x, thickness, z, 0, 1, 0, x, z);
  if (hasBottom) {
    for (const [x, z] of points) appendVertex(x, 0, z, 0, -1, 0, x, z);
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    appendTriangle(a, c, b);
    if (hasBottom) appendTriangle(a + points.length, b + points.length, c + points.length);
  }
  if (hasBottom) {
    let ringStart = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = (ringStart + i) * 3;
        const b = (ringStart + (i + 1) % ring.length) * 3;
        const ax = geometry[a], az = geometry[a + 2];
        const bx = geometry[b], bz = geometry[b + 2];
        const dx = bx - ax, dz = bz - az;
        const length = Math.hypot(dx, dz) || 1;
        const nx = dz / length, nz = -dx / length;
        const useZ = Math.abs(dz) >= Math.abs(dx);
        const uA = useZ ? az : ax, uB = useZ ? bz : bx;
        const side = vertex;
        appendVertex(ax, 0, az, nx, 0, nz, uA, 0);
        appendVertex(ax, thickness, az, nx, 0, nz, uA, thickness);
        appendVertex(bx, thickness, bz, nx, 0, nz, uB, thickness);
        appendVertex(bx, 0, bz, nx, 0, nz, uB, 0);
        appendTriangle(side, side + 1, side + 2);
        appendTriangle(side, side + 2, side + 3);
      }
      ringStart += ring.length;
    }
  }
  return [{
    geometry, indices, normals, uvs,
    transform: { position: [...params.from], rotation: [0,0,0], scale: [1,1,1] },
    materialRef: params.material || 'default'
  }];
}

function createPlaneGeometry(w: number, d: number): Float32Array {
  const hw = w / 2, hd = d / 2;
  return new Float32Array([hw,0,-hd,-hw,0,-hd,hw,0,hd,-hw,0,hd,hw,0,hd,-hw,0,-hd]);
}
