import type {
  BeamParams,
  GeometryElement,
  PrimitiveParams,
  RailingComponent,
  Vec3,
} from '../../../types'
import { ComponentCompileError } from '../types'
import type { ComponentCompileContext } from '../types'
import {
  assertNonEmptyString,
  assertPositive,
  createBox,
} from './attachedToWall'
import { attachPointsToFloor } from './attachedToSurface'
import { samplePath, validatePath } from './attachedToPath'

const MAX_POSTS = 2000

/** 将路径栏杆展开为等距圆柱立杆和沿路径分段的圆形横杆。 */
export function compileRailing(
  component: RailingComponent,
  context: ComponentCompileContext,
): GeometryElement[] {
  assertNonEmptyString(component.id, 'id')
  const path = component.parentFloor
    ? attachPointsToFloor(component.parentFloor, component.path, context)
    : component.path
  validatePath(path)
  assertPositive(component.height, 'height')

  const postSpacing = component.postSpacing ?? 1.2
  const postRadius = component.postRadius ?? 0.035
  const railRadius = component.railRadius ?? 0.045
  const railLevels = component.railLevels ?? [1]
  assertPositive(postSpacing, 'postSpacing')
  assertPositive(postRadius, 'postRadius')
  assertPositive(railRadius, 'railRadius')
  validateRailLevels(railLevels)

  const elements: GeometryElement[] = []
  const postBases = samplePath(path, postSpacing, MAX_POSTS)

  const fitted = Boolean(component.infillType && component.infillLayout === 'between_posts')
  const closed = postBases[0].every((coordinate, axis) => Math.abs(coordinate - postBases[postBases.length - 1][axis]) < 1e-6)
  const supports = fitted && closed ? postBases.slice(0, -1) : postBases
  supports.forEach((base, index) => {
    const post: PrimitiveParams = {
      type: 'primitive',
      id: `${component.id}__post_${padIndex(index)}`,
      shape: 'cylinder',
      position: [base[0], base[1] + component.height / 2, base[2]],
      radius: postRadius,
      height: component.height,
      segments: 12,
    }
    if (component.material) post.material = component.material
    elements.push(post)
    if (fitted) elements.push({
      ...post,
      id: `${post.id}__base`,
      position: [base[0], base[1] + 0.014, base[2]],
      height: 0.028,
      radius: postRadius + 0.018,
      segments: 24,
    })
  })

  railLevels.forEach((level, levelIndex) => {
    for (let segmentIndex = 0; segmentIndex < path.length - 1; segmentIndex++) {
      const start = path[segmentIndex]
      const end = path[segmentIndex + 1]
      const rail: BeamParams = {
        type: 'beam',
        id: `${component.id}__rail_${padIndex(levelIndex)}_${padIndex(segmentIndex)}`,
        from: [start[0], start[1] + component.height * level, start[2]],
        to: [end[0], end[1] + component.height * level, end[2]],
        crossSection: 'circular',
        width: railRadius * 2,
        height: railRadius * 2,
      }
      if (component.material) rail.material = component.material
      elements.push(rail)
    }
  })

  appendInfillPanels(component, fitted ? postBases : path, elements, postRadius, fitted)

  return elements
}

/** 沿路径布置栏板，倾斜段使用竖直的平行四边形截面。 */
function appendInfillPanels(
  component: RailingComponent,
  path: Vec3[],
  elements: GeometryElement[],
  postRadius: number,
  fitted: boolean,
): void {
  const infillType = component.infillType
  if (!infillType) return
  if (infillType !== 'glass' && infillType !== 'panel') {
    throw new ComponentCompileError(
      `infillType 只能是 "glass" 或 "panel"，收到 ${JSON.stringify(infillType)}`,
      'infillType',
    )
  }
  const infillThickness = component.infillThickness ?? (infillType === 'glass' ? 0.02 : 0.05)
  assertPositive(infillThickness, 'infillThickness')
  const infillTopRatio = component.infillTopRatio ?? 0.92
  if (!Number.isFinite(infillTopRatio) || infillTopRatio <= 0 || infillTopRatio > 1) {
    throw new ComponentCompileError('infillTopRatio 必须位于 (0, 1] 范围', 'infillTopRatio')
  }
  const top = component.height * infillTopRatio
  const bottom = fitted ? Math.min(0.075, top * 0.16) : 0
  const panelHeight = top - bottom
  const inset = fitted ? postRadius + 0.008 : 0
  const infillMaterial = component.infillMaterial ?? component.material

  for (let segmentIndex = 0; segmentIndex < path.length - 1; segmentIndex++) {
    const start = path[segmentIndex]
    const end = path[segmentIndex + 1]
    const dx = end[0] - start[0]
    const dz = end[2] - start[2]
    const segmentLength = Math.hypot(dx, dz)
    const width = segmentLength - 2 * inset
    if (width < 1e-6) continue
    const slope = (end[1] - start[1]) / segmentLength
    const yaw = Math.atan2(-dz, dx)
    const at = (distance: number, elevation: number): Vec3 => [
      start[0] + dx * distance / segmentLength,
      start[1] + slope * distance + elevation,
      start[2] + dz * distance / segmentLength,
    ]
    const id = `${component.id}__infill_${padIndex(segmentIndex)}`
    const rise = slope * width
    if (Math.abs(rise) < 1e-6) {
      elements.push(createBox(id, at(segmentLength / 2, bottom + panelHeight / 2),
        [width, panelHeight, infillThickness], yaw, infillMaterial))
    } else {
      const position = at(inset, bottom)
      position[0] -= Math.sin(yaw) * infillThickness / 2
      position[2] -= Math.cos(yaw) * infillThickness / 2
      elements.push({
        type: 'solid',
        id,
        kind: 'extrude',
        position,
        // 局部 XZ 截面竖起，挤出方向沿栏杆法向。
        rotation: [Math.PI / 2, 0, -yaw],
        vector: [0, infillThickness, 0],
        profile: { outer: [[0, 0], [width, -rise], [width, -rise - panelHeight], [0, -panelHeight]] },
        material: infillMaterial,
      })
    }
    if (fitted) {
      const overlap = Math.min(0.019, width / 4)
      const clipWidth = 0.016 + overlap
      for (const side of ['start', 'end'] as const) {
        const center = inset - 0.016 + clipWidth / 2
        const distance = side === 'start' ? center : segmentLength - center
        for (const [index, ratio] of [0.2, 0.8].entries()) {
          elements.push({
            ...createBox(`${id}__clip_${side}_${index}`, at(distance, bottom + panelHeight * ratio),
              [clipWidth, Math.min(0.045, panelHeight * 0.16), infillThickness + 0.024], yaw, component.material),
            bevel: Math.min(0.004, clipWidth * 0.2, panelHeight * 0.03),
          })
        }
      }
    }
  }
}

function validateRailLevels(levels: number[]): void {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw new ComponentCompileError('railLevels 至少需要一个高度比例', 'railLevels')
  }
  if (levels.length > 8) {
    throw new ComponentCompileError('railLevels 最多允许 8 层横杆', 'railLevels')
  }
  for (const level of levels) {
    if (!Number.isFinite(level) || level <= 0 || level > 1) {
      throw new ComponentCompileError(
        'railLevels 中的值必须位于 (0, 1] 范围',
        'railLevels',
      )
    }
  }
  if (new Set(levels).size !== levels.length) {
    throw new ComponentCompileError('railLevels 不能包含重复值', 'railLevels')
  }
}

function padIndex(index: number): string {
  return String(index + 1).padStart(3, '0')
}
