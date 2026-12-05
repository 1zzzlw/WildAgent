import type { GeometryElement, Vec3 } from '../../../types'
import { assertVec3 } from '../components/attachedToWall'
import { ComponentCompileError } from '../types'

/** XYZ 欧拉角转旋转矩阵，以列向量保存基轴。 */
function basis([x, y, z]: Vec3): [Vec3, Vec3, Vec3] {
  const a = Math.cos(x), b = Math.sin(x)
  const c = Math.cos(y), d = Math.sin(y)
  const e = Math.cos(z), f = Math.sin(z)
  return [
    [c * e, a * f + b * d * e, b * f - a * d * e],
    [-c * f, a * e - b * d * f, b * e + a * d * f],
    [d, -b * c, a * c],
  ]
}

export function applyRecipePose(elements: GeometryElement[], position: Vec3, rotation: Vec3): void {
  const rotated = rotation.some(value => value !== 0)
  const [right, up, forward] = basis(rotation)
  function rotate([x, y, z]: Vec3): Vec3 {
    return [
      x * right[0] + y * up[0] + z * forward[0],
      x * right[1] + y * up[1] + z * forward[1],
      x * right[2] + y * up[2] + z * forward[2],
    ]
  }
  for (const element of elements) {
    if ((element.type !== 'primitive' && element.type !== 'solid') || '_interaction' in element) {
      throw new ComponentCompileError('局部配方需要可整体定位的 primitive 或 solid；光源可用 primitive.lightSource')
    }
    // 布尔结果从已经变换的操作数重建，不能再次变换结果。
    if (element.type === 'solid' && element.kind === 'boolean') continue
    const point = element.position ?? [0, 0, 0]
    assertVec3(point, 'position')
    const [x, y, z] = rotated ? rotate(point) : point
    element.position = [x + position[0], y + position[1], z + position[2]]
    if (!rotated) continue
    const angles = element.rotation ?? [0, 0, 0]
    assertVec3(angles, 'rotation')
    const [localX, localY, localZ] = basis(angles).map(rotate) as [Vec3, Vec3, Vec3]
    const cosY = Math.hypot(localZ[1], localZ[2])
    const yAngle = Math.atan2(localZ[0], cosY)
    element.rotation = cosY > 1e-8
      ? [Math.atan2(-localZ[1], localZ[2]), yAngle, Math.atan2(-localY[0], localX[0])]
      : [Math.atan2(localY[2], localY[1]), yAngle, 0]
  }
}
