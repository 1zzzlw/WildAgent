import { createWallCoordinateFrame, getRecipeDefaults } from 'wild-core/compiler'
import { triangulatePolygon } from 'wild-core/primitive'
import type { ArcCurve, CabinetComponent, DoorComponent, ElevatorComponent, MaterialDef, OpeningLeaf, Vec3, WallParams } from 'wild-core/types'
import type { Blueprint, GeometryElement } from '../types/blueprint'
import type { SceneOperation } from '../types/scenePatch'
import { createBlockPlacement } from './blockPlacement'
import { createPlanOpening, createPlanWall, getFloorPlanLevels, planDistance, planRectangle, type FloorPlan, type PlanPoint } from './floorPlan'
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
type ToolSurface = { name: string; color: Vec3; finish?: Partial<Pick<MaterialDef, 'surfaceFamily' | 'surfacePattern' | 'roughness' | 'metallic' | 'uvScale' | 'plantCover'>> }
const SURFACES = {
  plaster: { name: '建模_墙面灰泥', color: [.72, .69, .64], finish: { surfaceFamily: 'masonry', surfacePattern: 'plaster' } },
  floor: { name: '建模_室内地板', color: [.44, .30, .19], finish: { surfaceFamily: 'wood', surfacePattern: 'planks', roughness: .68 } },
  paving: { name: '建模_室外铺地', color: [.45, .44, .39], finish: { surfaceFamily: 'mineral', surfacePattern: 'tiles' } },
  terrace: { name: '建模_露台', color: [.46, .32, .22], finish: { surfaceFamily: 'wood', surfacePattern: 'planks' } },
  ceiling: { name: '建模_白色顶板', color: [.78, .8, .81], finish: { surfaceFamily: 'masonry', surfacePattern: 'plaster' } },
  roof: { name: '建模_屋面', color: [.265, .12, .077], finish: { surfaceFamily: 'mineral', surfacePattern: 'tiles', uvScale: [1.4, 2.1] } },
  structure: { name: '建模_结构混凝土', color: [.53, .55, .56], finish: { surfaceFamily: 'mineral', surfacePattern: 'concrete' } },
  niche: { name: '建模_壁龛衬板', color: [.48, .365, .28], finish: { surfaceFamily: 'wood', roughness: .64 } },
  flue: { name: '建模_烟道砂浆', color: [.52, .49, .43], finish: { surfaceFamily: 'mineral', surfacePattern: 'concrete' } },
  grass: { name: '建模_草坪草叶', color: [.26, .43, .15], finish: { plantCover: { kind: 'blade', size: .085, density: 1250 } } },
  hedge: { name: '建模_绿篱叶片', color: [.235, .415, .13], finish: { plantCover: { kind: 'leaf', size: .096, density: 715 } } },
  soil: { name: '建模_种植土', color: [.29, .18, .1] },
  metal: { name: '建模_设备金属', color: [.39, .43, .46], finish: { surfaceFamily: 'metal', surfacePattern: 'brushed', metallic: .45, roughness: .39 } },
  copper: { name: '建模_铜管', color: [.56, .24, .12], finish: { surfaceFamily: 'metal', metallic: .46, roughness: .38 } },
  shadow: { name: '建模_深色部件', color: [.075, .09, .105] },
  cabinet: { name: '建模_柜体', color: [.37, .52, .49], finish: { surfaceFamily: 'wood', roughness: .51 } },
  worktop: { name: '建模_浅色石材台面', color: [.79, .77, .72], finish: { surfaceFamily: 'mineral', surfacePattern: 'concrete', roughness: .36 } },
  rock: { name: '建模_景石', color: [.34, .345, .32], finish: { surfaceFamily: 'mineral', surfacePattern: 'travertine' } },
} satisfies Record<string, ToolSurface>

const cabinetDefaults = getRecipeDefaults('cabinet') as Required<Pick<CabinetComponent, 'width' | 'depth' | 'height' | 'bays'>>

const DOOR_PRESETS: Partial<Record<PlanTool, {
  width: number
  height: number
  details: Pick<DoorComponent, 'doorStyle' | 'leafRows' | 'frameWidth' | 'leafDepth'>
  frame: ToolSurface
  leaf: ToolSurface
  panel: ToolSurface
  hardware: ToolSurface
}>> = {
  walnutDoor: {
    width: .94, height: 2.16, details: { doorStyle: 'single', leafRows: 2, frameWidth: .056, leafDepth: .045 },
    frame: { name: '建模_深胡桃木门框', color: [.16, .065, .029], finish: { surfaceFamily: 'wood', roughness: .46 } },
    leaf: { name: '建模_胡桃木门板', color: [.30, .135, .061], finish: { surfaceFamily: 'wood', roughness: .42 } },
    panel: { name: '建模_拼花胡桃木门芯', color: [.39, .185, .076], finish: { surfaceFamily: 'wood', roughness: .49 } },
    hardware: { name: '建模_门锁拉丝黄铜', color: [.55, .32, .10], finish: { surfaceFamily: 'metal', surfacePattern: 'brushed', metallic: .76, roughness: .32 } },
  },
  oakDoubleDoor: {
    width: 1.64, height: 2.24, details: { doorStyle: 'double', leafRows: 3, frameWidth: .078, leafDepth: .045 },
    frame: { name: '建模_暖橡木门框', color: [.36, .19, .078], finish: { surfaceFamily: 'wood', roughness: .51 } },
    leaf: { name: '建模_浅橡木门板', color: [.58, .34, .15], finish: { surfaceFamily: 'wood', roughness: .47 } },
    panel: { name: '建模_浅橡木门芯', color: [.71, .47, .24], finish: { surfaceFamily: 'wood', roughness: .51 } },
    hardware: { name: '建模_门锁深色钢', color: [.105, .113, .12], finish: { surfaceFamily: 'metal', surfacePattern: 'brushed', metallic: .69, roughness: .36 } },
  },
}

function buildPanelDoorLeaves(door: DoorComponent, reveal: string, panel: string, hardware: string): OpeningLeaf[] {
  const count = door.doorStyle === 'double' ? 2 : 1
  const frame = door.frameWidth ?? .08
  const width = (door.width - 2 * frame) / count
  const height = door.height - frame
  const depth = door.leafDepth ?? .04
  const rows = door.leafRows ?? 2
  const rail = .091
  const stile = .091
  const bottom = .17
  const top = .105
  const panelHeight = (height - bottom - top - rail * (rows - 1)) / rows
  const panelWidth = width - 2 * stile - .012
  const box = (dimensions: Vec3, position: Vec3, bevel: number, material?: string): OpeningLeaf['parts'][number] => ({
    shape: 'box', dimensions, position, bevel, material,
  })
  return Array.from({ length: count }, (_, index) => {
    const parts: OpeningLeaf['parts'] = [
      box([stile, height - .014, depth], [stile / 2 + .005, height / 2, 0], .006),
      box([stile, height - .014, depth], [width - stile / 2 - .005, height / 2, 0], .006),
      box([panelWidth + .005, bottom - .009, depth], [width / 2, bottom / 2 + .004, 0], .006),
      box([panelWidth + .005, top - .009, depth], [width / 2, height - top / 2 - .004, 0], .006),
    ]
    for (let row = 0; row < rows; row++) {
      const y = bottom + row * (panelHeight + rail)
      parts.push(
        box([panelWidth + .006, panelHeight + .008, depth * .47], [width / 2, y + panelHeight / 2, 0], .003, reveal),
        box([panelWidth - .027, panelHeight - .026, depth * .82], [width / 2, y + panelHeight / 2, 0], .014, panel),
      )
      if (row < rows - 1) parts.push(box([panelWidth + .005, rail, depth], [width / 2, y + panelHeight + rail / 2, 0], .006))
    }
    const edge = stile / 2 + .005
    const handleX = index === 0 ? width - edge : edge
    const handleY = Math.min(1.04, height / 2)
    const leverDirection = index === 0 ? -1 : 1
    for (const side of [-1, 1]) {
      parts.push(
        box([.046, .182, .012], [handleX, handleY - .036, side * (depth / 2 + .006)], .006, hardware),
        { shape: 'cylinder', radius: .013, height: .043, segments: 24,
          position: [handleX, handleY, side * (depth / 2 + .028)], rotation: [Math.PI / 2, 0, 0], material: hardware },
        box([.115, .022, .028], [handleX + leverDirection * .047, handleY, side * (depth / 2 + .049)], .010, hardware),
        { shape: 'cylinder', radius: .009, height: .004, segments: 20,
          position: [handleX, handleY - .076, side * (depth / 2 + .014)], rotation: [Math.PI / 2, 0, 0], material: reveal },
      )
    }
    return { parts }
  })
}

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
      style: tool === 'opening' ? 'arched' : 'rectangular', from: [along, bottom, tool === 'niche' ? -side * recess / 2 : 0],
      ...(tool === 'opening' ? { cutoutOnly: true } : { depth: wall.thickness - recess, material: SURFACES.niche.name }),
    }
    return wallDraft([...surfaceOperations(blueprint, tool === 'niche' ? SURFACES.niche : undefined), add(element)], along, bottom, component.width, component.height)
  }
  const doorPreset = DOOR_PRESETS[tool]
  if (doorPreset && wall.curve) throw new Error('这类门需要无曲线段的直墙')
  const type = doorPreset ? 'door' : tool === 'sill' ? 'canopy' : tool === 'shadedWindow' ? 'window' : tool
  if (type !== 'door' && type !== 'window' && type !== 'bay_window' && type !== 'balcony' && type !== 'canopy') {
    throw new Error('该构件不支持墙面放置')
  }
  const { operations } = createBlockPlacement({ kind: 'component', label: type, type, id }, blueprint,
    world(point, height ?? base + (tool === 'sill' ? .9 : tool === 'balcony' ? 1 : Math.min(context.wallHeight - .17, 2.4))), wallId,
    { useDefaultHeight: height === undefined, levelBase: base, width: doorPreset?.width, height: doorPreset?.height })
  const operation = operations[0]
  if (operation?.op !== 'add_component' || !('from' in operation.component) || !('width' in operation.component)) {
    throw new Error('无法生成此墙面构件')
  }
  const component = operation.component
  if (tool === 'shadedWindow' && component.type === 'window') {
    component.shade = {}
    if (height !== undefined) {
      const center = component.from[0] + component.width / 2
      const origin = frame.pointAt(center, 0, 0)
      const normal = frame.normalAt(center)
      const offset = (point[0] - origin[0]) * normal[0] + (point[1] - origin[2]) * normal[2]
      if (Math.abs(offset) > 1e-4) component.shade.side = offset > 0 ? 1 : -1
    }
    delete component.interaction
  }
  if (doorPreset && component.type === 'door') {
    Object.assign(component, doorPreset.details, {
      leafDepth: Math.min(doorPreset.details.leafDepth ?? .045, wall.thickness),
      frameMaterial: doorPreset.frame.name,
      leafMaterial: doorPreset.leaf.name,
    })
    component.leaves = buildPanelDoorLeaves(component, doorPreset.frame.name, doorPreset.panel.name, doorPreset.hardware.name)
    for (const surface of [doorPreset.frame, doorPreset.leaf, doorPreset.panel, doorPreset.hardware]) {
      operations.push(...surfaceOperations(blueprint, surface))
    }
  }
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
  const wall = (wallId: string, start: PlanPoint, end: PlanPoint) => ({
    ...createPlanWall(wallId, start, end, base, wallHeight, wallThickness), material: SURFACES.plaster.name,
  })
  switch (tool) {
    case 'wall': return [...surfaceOperations(context.blueprint, SURFACES.plaster), add(wall(id, first, last))]
    case 'rectangle': case 'polygonWall':
      return [...surfaceOperations(context.blueprint, SURFACES.plaster),
        ...points.map((point, index) => add(wall(`${id}_${index + 1}`, point, points[(index + 1) % points.length]!)))]
    case 'arc': {
      const { curve, radius } = arcFromThreePoints(first, points[1]!, last, base)
      if (radius <= wallThickness / 2) throw new Error('弧墙半径必须大于墙厚的一半')
      return [...surfaceOperations(context.blueprint, SURFACES.plaster), add({ ...wall(id, first, points[1]!), curve })]
    }
    case 'floor': case 'exterior': case 'ceiling': case 'terrace': case 'lawn': case 'planting': {
      const thickness = { floor: .15, exterior: .12, ceiling: .055, terrace: .2, lawn: .06, planting: .22 }[tool]
      const top = tool === 'ceiling' ? roofBase : base
      const surface = { floor: SURFACES.floor, exterior: SURFACES.paving, ceiling: SURFACES.ceiling,
        terrace: SURFACES.terrace, lawn: SURFACES.grass, planting: SURFACES.soil }[tool]
      const material = surface?.name
      return [...surfaceOperations(context.blueprint, surface), add({ id, type: 'floor', shape: 'polygon',
        from: world(first, top - thickness), thickness, material, polygon: relativePolygon(points, first) })]
    }
    case 'slabHole': return cutSlab(points, context)
    case 'column': case 'post': {
      const surface = tool === 'column' ? SURFACES.structure : SURFACES.metal
      return [...surfaceOperations(context.blueprint, surface), add({ type: 'column', id, base: world(first, base), height: wallHeight,
        bottomRadius: tool === 'post' ? .08 : .18, topRadius: tool === 'post' ? .08 : .163,
        style: tool === 'post' ? 'modern' : 'doric', material: surface.name })]
    }
    case 'hedge': {
      const dx = last[0] - first[0], dz = last[1] - first[1]
      const length = Math.hypot(dx, dz)
      if (length < .05) throw new Error('绿篱的两个端点太近')
      const surface = SURFACES.hedge
      return [...surfaceOperations(context.blueprint, surface), add({
        ...box(id, [(first[0] + last[0]) / 2, base + .55, (first[1] + last[1]) / 2], [length, 1.1, .55], surface, .12),
        rotation: [0, -Math.atan2(dz, dx), 0],
      })]
    }
    case 'beam': case 'duct': case 'pipe': case 'lineset': case 'liquidLine': {
      const sizes = { beam: [.24, .35], duct: [.35, .24], pipe: [.11, .11], lineset: [.07, .07], liquidLine: [.035, .035] }
      const [width, height] = sizes[tool]!
      const y = roofBase - height! / 2
      const crossSection = tool === 'pipe' || tool === 'lineset' || tool === 'liquidLine' ? 'circular' : 'rect'
      const surface = { beam: SURFACES.structure, duct: SURFACES.metal, pipe: SURFACES.ceiling,
        lineset: SURFACES.shadow, liquidLine: SURFACES.copper }[tool]
      const wallThickness = (tool === 'duct' || tool === 'pipe') ? .014 : undefined
      return [...surfaceOperations(context.blueprint, surface),
        add({ type: 'beam', id, from: world(first, y), to: world(last, y), width, height, crossSection, wallThickness, material: surface?.name })]
    }
    case 'stair': return [...surfaceOperations(context.blueprint, SURFACES.structure),
      add({ id, type: 'stair', from: world(first, base), to: world(last, base + rise), width: 1.05,
        stringerDepth: .20, handrailHeight: .9, material: SURFACES.structure.name })]
    case 'roof': {
      const opposite = points[2]!
      const span = Math.abs(first[0] - opposite[0]), depth = Math.abs(first[1] - opposite[1])
      return [...surfaceOperations(context.blueprint, SURFACES.roof),
        add({ id, type: 'roof', roofType: 'gable', position: world([(first[0] + opposite[0]) / 2, (first[1] + opposite[1]) / 2], roofBase),
          span, depth, ridgeAxis: span > depth ? 'x' : 'z', height: Math.min(span, depth) * .23, thickness: .16,
          material: SURFACES.roof.name })]
    }
    case 'chimney': case 'pipeCover': {
      const [x, z] = first
      const y = base + wallHeight / 2
      const smoke = tool === 'chimney'
      const width = smoke ? .58 : .42, thickness = smoke ? .07 : .055
      const edge = (width - thickness) / 2
      const surface = smoke ? SURFACES.flue : SURFACES.ceiling
      const elements = [
        box(`${id}_left`, [x - edge, y, z], [thickness, wallHeight, width], surface, 0),
        box(`${id}_right`, [x + edge, y, z], [thickness, wallHeight, width], surface, 0),
        box(`${id}_front`, [x, y, z + edge], [width - 2 * thickness, wallHeight, thickness], surface, 0),
      ]
      if (smoke) elements.push(box(`${id}_back`, [x, y, z - edge], [width - 2 * thickness, wallHeight, thickness], surface, 0))
      return groupedElements(context.blueprint, id, smoke ? '烟道' : '包管', elements, [surface], base - y)
    }
    case 'shelf': return [...surfaceOperations(context.blueprint, SURFACES.cabinet), add({ id, type: 'furniture', subtype: 'bookshelf',
      position: world(first, base), dimensions: { width: .9, depth: .32, height: 1.8 }, material: SURFACES.cabinet.name })]
    case 'cabinet': {
      return [
        ...[SURFACES.cabinet, SURFACES.worktop, SURFACES.metal].flatMap(surface => surfaceOperations(context.blueprint, surface)),
        { op: 'add_component', component: { ...cabinetDefaults, id, type: 'cabinet', position: world(first, base),
          material: SURFACES.cabinet.name, counterMaterial: SURFACES.worktop.name, hardwareMaterial: SURFACES.metal.name } },
      ]
    }
    case 'elevator': return [{ op: 'add_component', component: elevatorAt(id, first, context) }]
    case 'fence': case 'railing': return [{ op: 'add_component', component: { id, type: 'railing',
      path: [world(first, base), world(last, base)], height: tool === 'fence' ? 1.4 : 1.05,
      ...(tool === 'fence'
        ? { postSpacing: .17, postRadius: .019, railRadius: .025, railLevels: [.25, .83] }
        : { postSpacing: 1.05, postRadius: .024, railRadius: .028, railLevels: [1],
          infillType: 'glass' as const, infillLayout: 'between_posts' as const, infillThickness: .016 }),
    } }]
    case 'ramp': return [{ op: 'add_component', component: { id, type: 'ramp', from: world(first, base),
      to: world(last, base + Math.min(.75, planDistance(first, last) / 12)), width: 1.2, thickness: .12 } }]
    case 'register': {
      const [x, z] = first
      const elements = [box(`${id}_panel`, [x, roofBase - .038, z], [.48, .075, .37], SURFACES.shadow)]
      for (const side of [-1, 1]) {
        elements.push(box(`${id}_rim_x_${side}`, [x + side * .218, roofBase - .074, z], [.044, .03, .37], SURFACES.metal))
        elements.push(box(`${id}_rim_z_${side}`, [x, roofBase - .074, z + side * .162], [.392, .03, .046], SURFACES.metal))
      }
      for (let i = -3; i <= 3; i++) {
        elements.push({ ...box(`${id}_louver_${i + 3}`, [x, roofBase - .082, z + i * .039], [.386, .011, .021], SURFACES.metal, .003), rotation: [.37, 0, 0] })
      }
      return groupedElements(context.blueprint, id, '风口面板', elements, [SURFACES.metal, SURFACES.shadow], .038 - wallHeight)
    }
    case 'hvac': {
      const [x, z] = first
      const fanX = x - .135, fanY = base + .33
      const elements = [box(`${id}_case`, [x, base + .325, z - .025], [.95, .56, .32], SURFACES.ceiling, .025),
        box(`${id}_service`, [x + .27, base + .325, z + .137], [.32, .50, .027], SURFACES.ceiling)]
      function extrudeFace(suffix: string, outer: PlanPoint[], depth: number, front: number, surface: ToolSurface) {
        elements.push({ type: 'solid', id: `${id}_${suffix}`, kind: 'extrude', position: [fanX, fanY, z + front], rotation: [Math.PI / 2, 0, 0],
          vector: [0, depth, 0], profile: { outer }, material: surface.name })
      }
      function ring(suffix: string, inner: number, outer: number, front: number, depth: number) {
        elements.push({ type: 'solid', id: `${id}_${suffix}`, kind: 'revolve', position: [fanX, fanY, z + front], rotation: [Math.PI / 2, 0, 0],
          section: { outer: [[inner, 0], [outer, 0], [outer, depth], [inner, depth]] }, angle: Math.PI * 2, segments: 40, material: SURFACES.metal.name })
      }
      extrudeFace('recess', circle(.224), .026, .12, SURFACES.shadow)
      ring('shroud', .195, .231, .129, .044)
      const blade: PlanPoint[] = [[.03, -.02], [.088, -.035], [.176, -.028], [.184, -.006], [.162, .035], [.108, .041], [.058, .018]]
      for (let i = 0; i < 5; i++) {
        const theta = i * 2 * Math.PI / 5, cos = Math.cos(theta), sin = Math.sin(theta)
        extrudeFace(`blade_${i}`, blade.map(([u, v]) => [u * cos - v * sin, u * sin + v * cos]), .012, .148, SURFACES.metal)
      }
      extrudeFace('hub', circle(.047), .021, .158, SURFACES.shadow)
      for (const radius of [.07, .107, .144, .181]) {
        ring(`guard_${Math.round(radius * 1000)}`, radius - .005, radius, .183, .006)
      }
      elements.push(box(`${id}_guard_v`, [fanX, fanY, z + .186], [.006, .392, .007], SURFACES.metal, .002),
        box(`${id}_guard_h`, [fanX, fanY, z + .186], [.392, .006, .007], SURFACES.metal, .002))
      for (const side of [-1, 1]) elements.push(box(`${id}_foot_${side}`, [x + side * .33, base + .03, z - .025], [.11, .06, .43], SURFACES.metal))
      return groupedElements(context.blueprint, id, '空调设备', elements, [SURFACES.ceiling, SURFACES.shadow, SURFACES.metal], -.325)
    }
    case 'rock': {
      const rock = circle(1, 12).map(([x, z], index) => {
        const variation = 1 + .13 * Math.sin(index * 2.12) + .05 * Math.cos(index * 4.1)
        return [x * .56 * variation, z * .34 * variation] as PlanPoint
      })
      const layers = [[0, .76], [.07, 1], [.24, .97], [.34, .66], [.38, .29]]
      const position = world(first, base)
      return [...surfaceOperations(context.blueprint, SURFACES.rock), add({ type: 'solid', id, kind: 'loft', position, material: SURFACES.rock.name,
        sections: layers.map(([height, scale], index) => ({ height, offset: [.016 * index, -.021 * index],
          profile: { outer: rock.map(([x, z]) => [x * scale, z * scale]) } })) })]
    }
    case 'tree': {
      const [x, z] = first
      const bark = { name: '建模_树皮', color: [.28, .15, .075] } satisfies { name: string; color: Vec3 }
      const foliage = { name: '建模_树冠叶片', color: [.21, .375, .13], finish: { plantCover: { kind: 'leaf', size: .125, density: 330 } } } satisfies ToolSurface
      const elements: GeometryElement[] = [
        { type: 'primitive', id: `${id}_trunk`, shape: 'cylinder', radiusBottom: .14, radiusTop: .07, height: 2.56, position: world(first, base + 1.28), material: bark.name },
      ]
      const clusters = [[0, 2.75, 0, .8], [-.48, 2.25, .05, .66], [.42, 2.39, .21, .61], [.19, 2.45, -.45, .64]] as const
      clusters.forEach(([dx, y, dz, radius], index) => {
        elements.push({ type: 'primitive', id: `${id}_crown_${index}`, shape: 'sphere', position: [x + dx, base + y, z + dz],
          radius, segments: 14, scale: [1, 1.14, 1], material: foliage.name })
      })
      return groupedElements(context.blueprint, id, '树木', elements, [bark, foliage], -1.28)
    }
    default: throw new Error('当前工具无法生成构件')
  }
}

function elevatorAt(id: string, point: PlanPoint, context: ToolGeometryContext): ElevatorComponent {
  const { base, blueprint, wallHeight } = context
  const elevations = getFloorPlanLevels(blueprint).filter(level => level.storey).map(level => level.elevation)
  const stops = [base]
  // Skip low split-level platforms that do not leave enough room for a cab and its doors.
  const above = elevations.filter(level => level > base)
  const below = elevations.filter(level => level < base).reverse()
  for (const elevation of above) if (elevation - stops.at(-1)! >= 2.3) stops.push(elevation)
  for (const elevation of below) if (stops[0]! - elevation >= 2.3) stops.unshift(elevation)
  if (stops.length === 1) stops.push(base + Math.max(2.3, wallHeight))
  const lowest = stops[0]!
  const floorOffsets = stops.map(elevation => elevation - lowest)
  return { id, type: 'elevator', position: world(point, base), shaftStyle: 'panoramic',
    dimensions: { width: 1.8, depth: 1.8, height: 2.5 }, floorHeight: stops[1]! - lowest, floorCount: stops.length,
    initialFloor: stops.indexOf(base), floorOffsets,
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

function circle(radius: number, segments = 32): PlanPoint[] {
  return Array.from({ length: segments }, (_, index) => {
    const angle = index / segments * 2 * Math.PI
    return [radius * Math.cos(angle), radius * Math.sin(angle)]
  })
}

function box(id: string, position: Vec3, dimensions: Vec3, surface: ToolSurface, bevel = .008): GeometryElement {
  return { type: 'primitive', id, shape: 'box', position, dimensions, material: surface.name, ...(bevel ? { bevel } : {}) }
}

function groupedElements(blueprint: Blueprint, id: string, name: string, elements: GeometryElement[], surfaces: ToolSurface[], planeOffset: number): SceneOperation[] {
  return [...surfaces.flatMap(surface => surfaceOperations(blueprint, surface)), ...elements.map(add),
    { op: 'set_editor_meta', changes: { groups: { ...blueprint.editor?.groups, [id]: { kind: 'item', name, elements: elements.map(element => element.id), planeOffset } } } },
  ]
}

function surfaceOperations(blueprint: Blueprint, surface: ToolSurface | undefined): SceneOperation[] {
  if (!surface || blueprint.materials?.[surface.name]) return []
  const { name, color: baseColor, finish } = surface
  return [{ op: 'upsert_material', name, material: { baseColor, roughness: .95, metallic: 0, albedo: 1, lightingCondition: 'D65_noon', ...finish } }]
}

export function pointToolOutline(point: PlanPoint, tool: PlanTool): PlanPoint[] {
  const [width, depth] = ({ elevator: [2.2, 2.25], tree: [2.28, 2.18], rock: [1.17, .765], cabinet: [cabinetDefaults.width, cabinetDefaults.depth],
    hvac: [.95, .43], register: [.48, .37], pipeCover: [.42, .42], chimney: [.58, .58], column: [.36, .36],
    post: [.16, .16], shelf: [.9, .32] } as Partial<Record<PlanTool, PlanPoint>>)[tool] ?? [.55, .55]
  return planRectangle([point[0] - width / 2, point[1] - depth / 2], [point[0] + width / 2, point[1] + depth / 2])
}
