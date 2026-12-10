import type { MaterialDef, MeshData, Vec3 } from '../types';
import { add, cross, length, mix, mul, sub, unit } from './solidMath';

type Cover = NonNullable<MaterialDef['plantCover']>;
type Face = { a: Vec3; b: Vec3; c: Vec3; normal: Vec3; cumulativeArea: number };
const MAX_VERTICES = 43200;

/** 在已经三角化的表面上按面积采样。原网格保留为支撑和拾取表面。 */
export function buildPlantCover(source: MeshData, material: MaterialDef): MeshData | undefined {
  const cover = material.plantCover;
  if (!cover || (cover.kind !== 'leaf' && cover.kind !== 'blade')
    || !Number.isFinite(cover.size) || !Number.isFinite(cover.density)
    || cover.size < .008 || cover.size > .45 || cover.density < 1 || cover.density > 2400) return;

  const blades = cover.kind === 'blade';
  const faces = sampleableFaces(source, blades);
  const area = faces.at(-1)?.cumulativeArea ?? 0;
  const count = Math.min(MAX_VERTICES / (blades ? 5 : 8), Math.round(area * cover.density));
  if (!count) return;

  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  const farIndices: number[] = [];
  // MeshData 顶点色采用 sRGB，渲染端负责转换到线性空间。
  const [red, green, blue] = material.baseColor;
  // 同样的局部几何共用确定性的采样结果，移动、重载和实例化时不抖动。
  let seed = 194531;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let faceIndex = 0;
  for (let index = 0; index < count; index++) {
    const target = ((index + random()) / count) * area;
    while (target > faces[faceIndex].cumulativeArea) faceIndex++;
    const { a, b, c, normal } = faces[faceIndex];
    const root = mix(a, mix(b, c, random()), Math.sqrt(random()));
    const size = cover.size * (.65 + random() * .68);
    const angle = random() * Math.PI * 2;
    const { points, triangles, tint } = blades ? grassBlade(root, size, angle, random())
      : broadLeaf(root, normal, size, angle, random());
    const first = positions.length / 3;
    const variation = .76 + random() * .46;
    const young = random() * .58;
    for (let i = 0; i < points.length; i++) {
      positions.push(...points[i]);
      colors.push(Math.min(1, red * variation * tint[i] * (1 + .72 * young)),
        Math.min(1, green * variation * tint[i]), Math.min(1, blue * variation * tint[i] * (1 - .34 * young)));
    }
    // 按表面积的采样顺序均匀保留整片叶子。两个档位共用完整的顶点与颜色。
    const targetIndices = count >= 24 && index % 3 === 1 ? farIndices : indices;
    for (const vertex of triangles) targetIndices.push(first + vertex);
  }

  const fullIndices = new Uint32Array(farIndices.length + indices.length);
  fullIndices.set(farIndices);
  fullIndices.set(indices, farIndices.length);
  const plantCoverLod = farIndices.length
    ? { indexCount: farIndices.length, leafSize: cover.size * (blades ? 1.8 : 1.5) }
    : undefined;
  return { geometry: new Float32Array(positions), indices: fullIndices, vertexColors: new Float32Array(colors), plantCoverLod,
    transform: source.transform, elementId: source.elementId, materialRef: source.materialRef, visualOnly: true };
}

function sampleableFaces(source: MeshData, blades: boolean): Face[] {
  const { geometry, indices } = source;
  const faces: Face[] = [];
  let cumulativeArea = 0;
  const point = (offset: number): Vec3 => {
    const index = (indices ? indices[offset] : offset) * 3;
    return [geometry[index], geometry[index + 1], geometry[index + 2]];
  };
  for (let i = 0, count = indices?.length ?? geometry.length / 3; i + 2 < count; i += 3) {
    const a = point(i), b = point(i + 1), c = point(i + 2);
    const face = cross(sub(b, a), sub(c, a));
    const twiceArea = length(face);
    if (twiceArea <= 1e-8) continue;
    const normal = mul(face, 1 / twiceArea);
    if (normal[1] < (blades ? .6 : -.38)) continue;
    cumulativeArea += twiceArea / 2;
    faces.push({ a, b, c, normal, cumulativeArea });
  }
  return faces;
}

function grassBlade(root: Vec3, size: number, angle: number, bend: number) {
  const across: Vec3 = [Math.cos(angle), 0, Math.sin(angle)];
  const leaning: Vec3 = [-across[2], 0, across[0]];
  const width = size * (.06 + .064 * bend);
  const waist = add(root, add([0, size * .67, 0], mul(leaning, size * .16 * bend)));
  const tip = add(root, add([0, size * .92, 0], mul(leaning, size * (.18 + .68 * bend))));
  return { points: [add(root, mul(across, -width)), add(root, mul(across, width)),
    add(waist, mul(across, -width * .62)), add(waist, mul(across, width * .62)), tip],
    triangles: [0, 1, 3, 0, 3, 2, 2, 3, 4], tint: [.57, .60, .92, .99, 1.19] };
}

function broadLeaf(root: Vec3, normal: Vec3, size: number, angle: number, lift: number) {
  const axis: Vec3 = Math.abs(normal[1]) > .94 ? [1, 0, 0] : [0, 1, 0];
  const tangent = unit(cross(normal, axis));
  const perpendicular = cross(normal, tangent);
  const along = add(mul(tangent, Math.cos(angle)), mul(perpendicular, Math.sin(angle)));
  const across = cross(normal, along);
  const petiole = add(root, mul(normal, size * (.09 + .35 * lift)));
  const shoulder = add(petiole, mul(along, size * .32));
  const middle = add(petiole, mul(along, size * .48));
  const end = add(petiole, mul(along, size * .70));
  const tip = add(petiole, add(mul(along, size), mul(normal, -size * .05)));
  const width = size * (.18 + .12 * lift);
  return { points: [root, petiole, add(shoulder, mul(across, -width)),
    add(middle, mul(normal, size * .075)), add(shoulder, mul(across, width)),
    add(end, mul(across, -width * .73)), add(end, mul(across, width * .73)), tip],
    triangles: [0, 2, 1, 0, 1, 4, 1, 2, 3, 1, 3, 4, 2, 5, 3, 3, 6, 4, 5, 7, 3, 3, 7, 6],
    tint: [.54, .83, .90, 1.14, 1, .98, 1.08, 1.14] };
}
