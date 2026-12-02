import { createWallCoordinateFrame } from 'wild-core/compiler'
import { triangulatePolygon } from 'wild-core/primitive'
import type { ArcCurve, Vec3, WallParams } from 'wild-core/types'
import type { Blueprint, GeometryElement } from '../types/blueprint'
import type { SceneOperation } from '../types/scenePatch'
import { createBlockPlacement } from './blockPlacement'
import { createPlanOpening, createPlanWall, planDistance, planRectangle, type FloorPlan, type PlanPoint } from './floorPlan'
import type { PlanTool } from './buildingTools'

export interface ToolGeometryContext {
  blueprint: Blueprint
  plan: FloorPlan
  base: number
  wallHeight: number
  wallThickness: number
  upperLevel?: number
  selection: readonly string[]
}

export function arcFromThreePoints(start: PlanPoint, end: PlanPoint, through: PlanPoint, y: number) {
  const x = end[0] - start[0], z = end[1] - start[1]
  const u = through[0] - start[0], v = through[1] - start[1]
  const determinant = 2 * (x * v - z * u)
  if (Math.abs(determinant) < .0025) throw new Error('弧墙的三个点不能在同一直线上')
  const a = x * x + z * z, b = u * u + v * v
  const cx = start[0] + (a * v - b * z) / determinant
  const cz = start[1] + (x * b - u * a) / determinant
  const radius = Math.hypot(start[0] - cx, start[1] - cz)
  const turn = 2 * Math.PI
  const angle = (point: PlanPoint) => Math.atan2(point[1] - cz, point[0] - cx)
  const first = angle(start)
  const counterclockwise = (point: PlanPoint) => (angle(point) - first + turn) % turn
  const arc = counterclockwise(end)
  const sweep = counterclockwise(through) < arc ? arc : arc - turn
  const segments = Math.max(8, Math.ceil(Math.abs(sweep) * 16))
  const curve: ArcCurve = { type: 'arc', center: [cx, y, cz], sweep: sweep * 180 / Math.PI, segments }
  const path: PlanPoint[] = Array.from({ length: segments + 1 }, (_, index) => {
    const radians = first + sweep * index / segments
    return [cx + radius * Math.cos(radians), cz + radius * Math.sin(radians)]
  })
  return { curve, path, radius }
}

const world = ([x, z]: PlanPoint, y: number): Vec3 => [x, y, z]
const add = (element: GeometryElement): SceneOperation => ({ op: 'add_element', element })

export function makeWallToolDraft(tool: PlanTool, point: PlanPoint, wallId: string, height: number | undefined, id: string, context: ToolGeometryContext) {
  const { blueprint, base } = context
  const wall = blueprint.geometry.elements.find(element => element.id === wallId && element.type === 'wall') as unknown as WallParams | undefined
  if (!wall || (Array.isArray(wall.curve) ? wall.curve.some(part => part.type !== 'line') : wall.curve && wall.curve.type !== 'line')) {
    throw new Error('请选择当前楼层的直墙')
  }
  const frame = createWallCoordinateFrame(wall)
  if (tool === 'opening' || tool === 'niche') {
    const { component } = createPlanOpening(blueprint, tool === 'opening' ? 'door' : 'window', wallId, point,
      { id, baseY: base, height, ...(tool === 'niche' ? { width: Math.min(.7, frame.length - .1), openingHeight: .55 } : {}) })
    if (component.type !== 'door' && component.type !== 'window') throw new Error('开口类型无效')
    const [along, bottom] = component.from
    const center = frame.pointAt(along + component.width / 2, bottom, 0)
    const normal = frame.normalAt(along)
    const side = (point[0] - center[0]) * normal[0] + (point[1] - center[2]) * normal[2] < 0 ? -1 : 1
    const recess = Math.min(.16, wall.thickness * .65)
    const element: GeometryElement = { id, type: 'opening', parentWall: wallId, width: component.width, height: component.height,
      style: 'rectangular', from: [along, bottom, tool === 'niche' ? -side * recess / 2 : 0],
      ...(tool === 'opening' ? { cutoutOnly: true } : { depth: wall.thickness - recess, material: wall.material }),
    }
    return wallDraft([add(element)], along, bottom, component.width, component.height)
  }
  if (tool !== 'door' && tool !== 'window' && tool !== 'bay_window' && tool !== 'sill' && tool !== 'balcony' && tool !== 'canopy') {
    throw new Error('该构件不支持墙面放置')
  }
  const type = tool === 'sill' ? 'canopy' : tool
  const { operations } = createBlockPlacement({ kind: 'component', label: type, type, id }, blueprint,
    world(point, height ?? base + (tool === 'sill' ? .9 : tool === 'balcony' ? 1 : Math.min(context.wallHeight - .17, 2.4))), wallId,
    { useDefaultHeight: height === undefined, levelBase: base })
  const operation = operations[0]
  if (operation?.op !== 'add_component' || !('from' in operation.component) || !('width' in operation.component)) {
    throw new Error('无法生成此墙面构件')
  }
  const component = operation.component
  if (tool === 'sill' && component.type === 'canopy') {
    const localCenter = component.from[0] + component.width / 2
    component.width = Math.min(component.width, 1.5)
    component.from[0] = localCenter - component.width / 2
    component.from[1] = Math.max(base + .04, Math.min(Math.max(wall.from[1], wall.to[1]) - .04, height ?? base + .9))
    component.depth = .5
    component.thickness = .08
    component.supportCount = 0
  }
  const [along, bottom] = component.from
  const vertical = 'height' in component ? component.height : 'thickness' in component ? component.thickness : component.slabThickness
  return wallDraft(operations, along, bottom, component.width, vertical || .1)

  function wallDraft(operations: SceneOperation[], along: number, bottom: number, width: number, height: number) {
    const start = frame.pointAt(along, bottom, 0), end = frame.pointAt(along + width, bottom, 0)
    const points: PlanPoint[] = [[start[0], start[2]], [end[0], end[2]]]
    return { operations, points, bottom, height, hostId: wallId }
  }
}

export function buildToolOperations(tool: PlanTool, points: PlanPoint[], id: string, context: ToolGeometryContext): SceneOperation[] {
  const { base, wallHeight, wallThickness, upperLevel } = context
  if (!(wallHeight > 0) || !(wallThickness > 0)) throw new Error('请输入有效的墙高与墙厚')
  const first = points[0]!, last = points.at(-1)!
  const rise = upperLevel !== undefined && upperLevel > base ? upperLevel - base : wallHeight
  const roofBase = base + wallHeight
  switch (tool) {
    case 'wall': return [add(createPlanWall(id, first, last, base, wallHeight, wallThickness))]
    case 'rectangle': case 'polygonWall':
      return points.map((point, index) => add(createPlanWall(`${id}_${index + 1}`, point, points[(index + 1) % points.length]!, base, wallHeight, wallThickness)))
    case 'arc': {
      const { curve, radius } = arcFromThreePoints(first, points[1]!, last, base)
      if (radius <= wallThickness / 2) throw new Error('弧墙半径必须大于墙厚的一半')
      return [add({ ...createPlanWall(id, first, points[1]!, base, wallHeight, wallThickness), curve })]
    }
    case 'floor': case 'exterior': case 'ceiling': case 'terrace': case 'lawn': case 'planting': {
      const thickness = tool === 'floor' || tool === 'planting' ? .15 : .05
      const top = tool === 'ceiling' ? roofBase : base
      const material = tool === 'lawn' ? '建模_草地' : tool === 'planting' ? '建模_种植土' : undefined
      const color: Vec3 = tool === 'lawn' ? [.24, .38, .15] : [.29, .18, .1]
      return [...materialIfMissing(context.blueprint, material, color), add({ id, type: 'floor', shape: 'polygon',
        from: world(first, top - thickness), thickness, material, polygon: relativePolygon(points, first) })]
    }
    case 'slabHole': return cutSlab(points, context)
    case 'column': case 'post': return [add({ type: 'column', id, base: world(first, base), height: wallHeight,
      bottomRadius: tool === 'post' ? .08 : .18, topRadius: tool === 'post' ? .08 : .18, style: 'modern' })]
    case 'beam': case 'duct': case 'pipe': case 'lineset': case 'liquidLine': case 'hedge': {
      const sizes = { beam: [.24, .35], duct: [.35, .24], pipe: [.11, .11], lineset: [.07, .07], liquidLine: [.035, .035], hedge: [.55, 1.1] }
      const [width, height] = sizes[tool]!
      const y = tool === 'hedge' ? base + height! / 2 : roofBase - height! / 2
      const crossSection = tool === 'pipe' || tool === 'lineset' || tool === 'liquidLine' ? 'circular' : 'rect'
      const material = tool === 'hedge' ? '建模_草地' : undefined
      return [...materialIfMissing(context.blueprint, material, [.24, .38, .15]),
        add({ type: 'beam', id, from: world(first, y), to: world(last, y), width, height, crossSection, material })]
    }
    case 'stair': return [add({ id, type: 'stair', from: world(first, base), to: world(last, base + rise), width: 1.05 })]
    case 'roof': {
      const opposite = points[2]!
      return [add({ id, type: 'roof', roofType: 'gable', position: world([(first[0] + opposite[0]) / 2, (first[1] + opposite[1]) / 2], roofBase),
        span: Math.abs(first[0] - opposite[0]), depth: Math.abs(first[1] - opposite[1]), height: 1.2, thickness: .16 })]
    }
    case 'chimney': case 'pipeCover': return [{ op: 'add_component', component: { id, type: 'chimney', position: world(first, base),
      width: tool === 'pipeCover' ? .35 : .58, depth: tool === 'pipeCover' ? .35 : .58, height: wallHeight, wallThickness: .06 } }]
    case 'shelf': return [add({ id, type: 'furniture', subtype: 'bookshelf', position: world(first, base), dimensions: { width: .9, depth: .32, height: 1.8 } })]
    case 'elevator': return [{ op: 'add_component', component: { id, type: 'elevator', position: world(first, base), dimensions: { width: 1.8, depth: 1.8, height: 2.25 }, floorHeight: rise, floorCount: 2 } }]
    case 'fence': case 'railing': return [{ op: 'add_component', component: { id, type: 'railing',
      path: [world(first, base), world(last, base)], height: tool === 'fence' ? 1.4 : 1.05, postSpacing: .85, railLevels: [.4, .8] } }]
    case 'ramp': return [{ op: 'add_component', component: { id, type: 'ramp', from: world(first, base),
      to: world(last, base + Math.min(.75, planDistance(first, last) / 12)), width: 1.2, thickness: .12 } }]
    case 'register': case 'hvac': return [add({ type: 'primitive', id, shape: 'box', position: world(first, tool === 'register' ? roofBase - .04 : base + .28),
      dimensions: tool === 'register' ? [.45, .08, .35] : [.95, .56, .36] })]
    case 'rock': return [...materialIfMissing(context.blueprint, '建模_景石', [.32, .31, .3]),
      add({ type: 'primitive', id, shape: 'sphere', radius: .45, segments: 10, position: world(first, base + .2), scale: [1.3, .58, .85], material: '建模_景石' })]
    case 'tree': {
      const trunk = `${id}_trunk`, crown = `${id}_crown`
      return [
        ...materialIfMissing(context.blueprint, '建模_树干', [.32, .2, .12]),
        ...materialIfMissing(context.blueprint, '建模_草地', [.24, .38, .15]),
        add({ type: 'primitive', id: trunk, shape: 'cylinder', radius: .12, height: 2, position: world(first, base + 1), material: '建模_树干' }),
        add({ type: 'primitive', id: crown, shape: 'sphere', radius: .95, scale: [1, 1.35, 1], position: world(first, base + 2.45), material: '建模_草地' }),
        { op: 'set_editor_meta', changes: { groups: { ...context.blueprint.editor?.groups, [id]: { kind: 'item', name: '树木', elements: [trunk, crown] } } } },
      ]
    }
    default: throw new Error('当前工具无法生成构件')
  }
}

function cutSlab(points: PlanPoint[], context: ToolGeometryContext): SceneOperation[] {
  const center: PlanPoint = [(points[0]![0] + points[2]![0]) / 2, (points[0]![1] + points[2]![1]) / 2]
  const selected = context.plan.floors.filter(floor => context.selection.includes(floor.id))
  const candidates = selected.length ? selected : context.plan.floors
  const valid: SceneOperation[] = []
  for (const floor of candidates) {
    const source = context.blueprint.geometry.elements.find(element => element.id === floor.id)
    if (source?.type !== 'floor' || !Array.isArray(source.from) || !inside(center, floor.points)) continue
    const origin: PlanPoint = [source.from[0], source.from[2]]
    const polygon = relativePolygon(floor.points, origin)
    const holes = [...floor.holes.map(hole => relativePolygon(hole, origin)), relativePolygon(points, origin)]
    try { triangulatePolygon(polygon, holes) } catch { continue }
    valid.push({ op: 'update_element', id: floor.id, changes: { shape: 'polygon', polygon, holes, radius: undefined, segments: undefined } })
  }
  if (valid.length !== 1) throw new Error(valid.length ? '当前位置有多块楼板，请先选中要开洞的楼板' : '洞口必须完整位于一块楼板内，且不能与已有孔洞重叠')
  return valid
}

function inside([x, z]: PlanPoint, ring: PlanPoint[]): boolean {
  let result = false
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i]!, [bx, bz] = ring[(i + 1) % ring.length]!
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) result = !result
  }
  return result
}

function relativePolygon(points: PlanPoint[], [x, z]: PlanPoint): PlanPoint[] {
  return points.map(point => [point[0] - x, point[1] - z])
}

function materialIfMissing(blueprint: Blueprint, name: string | undefined, baseColor: Vec3): SceneOperation[] {
  return name && !blueprint.materials?.[name] ? [{ op: 'upsert_material', name, material: {
    baseColor, roughness: .95, metallic: 0, albedo: 1, lightingCondition: 'D65_noon',
  } }] : []
}

export function pointToolOutline(point: PlanPoint, tool: PlanTool): PlanPoint[] {
  const size = tool === 'elevator' ? 1.8 : tool === 'tree' ? 1.9 : tool === 'rock' ? 1.1 : .55
  return planRectangle([point[0] - size / 2, point[1] - size / 2], [point[0] + size / 2, point[1] + size / 2])
}
