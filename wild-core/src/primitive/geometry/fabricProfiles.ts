import type { PrimitiveParams, Vec3 } from '../types';

/** WILD 曲面的控制点沿床品长边展开，外侧轮廓向下垂落。 */
export function drapedCover(id: string, position: Vec3, width: number, length: number, drop: number, material: string, drapeFoot = true): PrimitiveParams {
  const columns = [-1, -.94, -.86, -.72, -.48, -.24, 0, .24, .48, .72, .86, .94, 1];
  const rows = [0, .14, .32, .52, .72, .87, .95, 1];
  const controlGrid = rows.map(v => columns.map((u): Vec3 => {
    const sideDrape = smoothStep((Math.abs(u) - .88) / .12);
    const endDrape = drapeFoot ? smoothStep((v - .91) / .09) : 0;
    const pleat = Math.sin(u * 16 + v * 7) * Math.sin(v * 2.3 + .65);
    const wrinkle = Math.sin(v * 22 + u * 3) * .17;
    return [
      width * (u / 2 + .009 * Math.sin(v * 11 + u) * Math.abs(u) ** 4),
      drop * (.18 + .12 * pleat + .08 * wrinkle - Math.max(sideDrape, endDrape * .8)),
      length * (v - .5 + .009 * Math.sin(u * 12 + v) * v ** 3),
    ];
  }));
  return { type: 'primitive', id, shape: 'surface', position, controlGrid, segments: 44, material };
}

function smoothStep(t: number): number {
  const value = Math.max(0, Math.min(1, t));
  return value * value * (3 - 2 * value);
}
