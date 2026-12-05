import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import * as THREE from 'three'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false } })
try {
  const { BUILDING_TOOLS, BUILDING_TOOL_GROUPS } = await server.ssrLoadModule('/src/wild/buildingTools.ts')
  const { buildToolOperations, makeWallToolDraft } = await server.ssrLoadModule('/src/wild/buildingToolGeometry.ts')
  const { getFloorPlan, createPlanWall } = await server.ssrLoadModule('/src/wild/floorPlan.ts')
  const { reconstructWildEntity } = await server.ssrLoadModule('/src/renderer/wildCoreAdapter.ts')
  const { applyPatchToBlueprint } = await server.ssrLoadModule('/src/wild/scenePatch.ts')
  const { createBlockPlacement } = await server.ssrLoadModule('/src/wild/blockPlacement.ts')
  const { planGeometryRotation, createGeometryTranslationOperations } = await server.ssrLoadModule('/src/wild/componentDrag.ts')
  const { compileBlueprintComponents, createWallCoordinateFrame, getRecipe } = await server.ssrLoadModule('../wild-core/src/compiler/index.ts')
  const { compileRecipe } = await server.ssrLoadModule('../wild-core/src/compiler/declarative/interpreter.ts')
  const { parseBlueprint } = await server.ssrLoadModule('../wild-core/src/primitive/index.ts')
  const points = [[0, 0], [6, 0], [6, 4], [0, 4]]
  const source = { meta: { version: '1.1', type: 'building', name: '建模构件回归' }, materials: {}, geometry: { elements: [
    createPlanWall('host-wall', [0, 0], [6, 0], 0, 3, .2),
    { id: 'host-slab', type: 'floor', from: [0, -.2, 0], to: [6, -.2, 4], thickness: .2 },
  ], components: [] } }
  const context = blueprint => ({ blueprint, plan: getFloorPlan(blueprint, 0), base: 0, wallHeight: 3,
    wallThickness: .2, upperLevel: 3, selection: [],
  })
  const apply = (blueprint, operations) => applyPatchToBlueprint(blueprint, { operations })
  const hit = (entity, id, origin, direction, side = THREE.DoubleSide) => {
    const ray = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction))
    const distances = []
    for (const mesh of entity.meshes.filter(mesh => mesh.elementId === id)) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.geometry, 3))
      if (mesh.indices) geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
      const material = new THREE.MeshBasicMaterial({ side })
      const object = new THREE.Mesh(geometry, material)
      object.position.fromArray(mesh.transform.position)
      object.rotation.set(...mesh.transform.rotation)
      object.scale.fromArray(mesh.transform.scale)
      object.updateMatrixWorld()
      distances.push(...ray.intersectObject(object).map(intersection => intersection.distance))
      geometry.dispose()
      material.dispose()
    }
    return Math.min(...distances)
  }
  assert.equal(new Set(BUILDING_TOOL_GROUPS.flatMap(group => group.tools)).size, Object.keys(BUILDING_TOOLS).length)
  for (const [tool, { mode }] of Object.entries(BUILDING_TOOLS)) {
    if (mode === 'select') continue
    const path = mode === 'point' ? [[3, 2]] : mode === 'segment' ? [[1, 2], [5, 2]] : mode === 'arc' ? [[1, 2], [5, 2], [3, 3]]
      : tool === 'slabHole' ? [[2, 1], [4, 1], [4, 3], [2, 3]] : points
    const mounted = mode === 'wall' ? makeWallToolDraft(tool, [3, .05], 'host-wall', undefined, tool, context(source)) : null
    const operations = mounted?.operations ?? buildToolOperations(tool, path, tool, context(source))
    assert.ok(operations.length, tool)
    const blueprint = apply(source, operations)
    assert.doesNotThrow(() => parseBlueprint(JSON.stringify(blueprint)), tool)
    const entity = await reconstructWildEntity(blueprint)
    assert.deepEqual(entity.diagnostics.filter(issue => issue.level === 'error'), [], tool)
    if (tool === 'walnutDoor' || tool === 'oakDoubleDoor') {
      const door = blueprint.geometry.components[0]
      const doubleDoor = tool === 'oakDoubleDoor'
      assert.equal(door.parentWall, 'host-wall')
      assert.equal(door.doorStyle, doubleDoor ? 'double' : 'single')
      assert.equal(door.leafRows, doubleDoor ? 3 : 2)
      assert.ok(blueprint.materials[door.frameMaterial] && blueprint.materials[door.leafMaterial])
      assert.equal(hit(entity, 'host-wall', [3, 1, 1], [0, 0, -1]), Infinity)
      assert.equal(door.leaves.length, doubleDoor ? 2 : 1)
      const leafMeshes = entity.meshes.filter(mesh => mesh.elementId?.startsWith(`${tool}__leaf_`))
      assert.ok(leafMeshes.some(mesh => mesh.interaction?.kind === 'opening' && mesh.interaction.groupId === tool))
      assert.ok(leafMeshes.some(mesh => blueprint.materials[mesh.materialRef]?.metallic >= .65))
      assert.throws(() => makeWallToolDraft(tool, [3, 0], 'host-wall', undefined, 'overlap', context(blueprint)), /重叠/)
    } else if (tool === 'opening') {
      assert.equal(hit(entity, 'host-wall', [3, 1, 1], [0, 0, -1]), Infinity)
      assert.equal(hit(entity, 'host-wall', [3, mounted.height - .06, 1], [0, 0, -1]), Infinity)
      assert.ok(Number.isFinite(hit(entity, 'host-wall', [3.3, mounted.bottom + mounted.height - .03, 1], [0, 0, -1])))
      assert.equal(entity.meshes.some(mesh => mesh.elementId === tool), false)
      assert.ok(entity.hiddenElementIds.includes(tool))
    } else if (tool === 'niche') {
      const y = mounted.bottom + mounted.height / 2
      assert.equal(hit(entity, 'host-wall', [3, y, 1], [0, 0, -1]), Infinity)
      const front = hit(entity, tool, [3, y, 1], [0, 0, -1])
      const back = hit(entity, tool, [3, y, -1], [0, 0, 1])
      assert.ok(front > .98 && Math.abs(back - .9) < 1e-6)
    } else if (tool === 'slabHole') {
      assert.equal(hit(entity, 'host-slab', [3, 1, 2], [0, -1, 0]), Infinity)
      assert.ok(Number.isFinite(hit(entity, 'host-slab', [1, 1, 2], [0, -1, 0])))
      assert.throws(() => buildToolOperations(tool, path, tool, context(blueprint)), /不能与已有孔洞重叠/)
    } else if (tool === 'chimney' || tool === 'pipeCover') {
      assert.equal(hit(entity, tool + '_front', [3, 4, 2], [0, -1, 0]), Infinity)
      assert.ok(Number.isFinite(hit(entity, tool + '_front', [3, 1, 3], [0, 0, -1])))
      assert.equal(Number.isFinite(hit(entity, tool + '_back', [3, 1, 1], [0, 0, 1])), tool === 'chimney')
    } else if (tool === 'duct' || tool === 'pipe') {
      const y = 3 - (tool === 'duct' ? .24 : .11) / 2
      assert.equal(hit(entity, tool, [.5, y, 2], [1, 0, 0]), Infinity, `${tool} 截面必须贯通`)
      assert.ok(Number.isFinite(hit(entity, tool, [.5, y, 2 + (tool === 'duct' ? .17 : .05)], [1, 0, 0], THREE.FrontSide)))
    } else if (tool === 'stair') {
      assert.ok(Number.isFinite(hit(entity, tool, [3, 4, 2.46], [0, -1, 0])), '楼梯净宽内有扶手')
      assert.equal(hit(entity, tool, [3, 4, 2], [0, -1, 0]) > 2, true, '楼梯中心保留通行净空')
    } else {
      assert.ok(entity.meshes.some(mesh => mesh.elementId === tool || mesh.elementId.startsWith(`${tool}_`)), tool)
    }
  }

  const compile = blueprint => {
    const result = compileBlueprintComponents(blueprint)
    assert.deepEqual(result.diagnostics, [])
    return result.blueprint.geometry.elements
  }
  const update = (blueprint, id, changes) => apply(blueprint, [{ op: 'update_component', id, changes }])
  const diagonal = createPlanWall('diagonal', [1, -2], [6, 3], 0, 3, .24)
  const wallScene = { ...source, geometry: { elements: [diagonal], components: [] } }
  const frame = createWallCoordinateFrame(diagonal)
  const center = frame.length / 2
  const normal = frame.normalAt(center)
  const centerPoint = frame.pointAt(center, 1.5, 0)
  const distanceToWall = p => (p[0] - centerPoint[0]) * normal[0] + (p[2] - centerPoint[2]) * normal[2]
  const mountedAt = frame.pointAt(center, 1.5, .12)
  const shadeScene = apply(wallScene, makeWallToolDraft('shadedWindow', [mountedAt[0], mountedAt[2]], diagonal.id,
    1.5, 'shade', context(wallScene)).operations)
  const shade = shadeScene.geometry.components[0]
  assert.deepEqual(shade.shade, { side: 1 })
  const exteriorParts = compile(shadeScene).filter(part => part.id.startsWith('shade__shade'))
  assert.equal(exteriorParts.filter(part => part.id.includes('__slat_')).length, 24)
  for (const part of exteriorParts) {
    const axes = new THREE.Euler(...(part.rotation ?? [0, 0, 0]))
    const [width, height, depth] = part.dimensions
    for (const x of [-width / 2, width / 2]) for (const y of [-height / 2, height / 2]) for (const z of [-depth / 2, depth / 2]) {
      const vertex = new THREE.Vector3(x, y, z).applyEuler(axes).add(new THREE.Vector3(...part.position))
      assert.ok(distanceToWall(vertex.toArray()) >= .12 - 1e-8, part.id)
    }
  }
  const windowMesh = await reconstructWildEntity(shadeScene)
  assert.equal(hit(windowMesh, diagonal.id, mountedAt, normal.map(value => -value)), Infinity, '带百叶的窗仍然切穿宿主墙')
  assert.ok(windowMesh.meshes.some(mesh => mesh.interaction?.mode === 'slide' && mesh.elementId.startsWith('shade__sash_')))
  const finish = { baseColor: [.24, .18, .15], roughness: .55, metallic: 0, albedo: 1, lightingCondition: 'D65_noon' }
  const adjusted = update({ ...shadeScene, materials: { finish } }, shade.id, {
    width: 1.65, height: 1.28, shade: { side: -1, panels: 3, slatCount: 14, slatAngle: 42, clearance: .09, material: 'finish' },
  })
  const parsed = parseBlueprint(JSON.stringify(adjusted))
  assert.deepEqual(parsed.geometry.components[0].shade, adjusted.geometry.components[0].shade)
  const slats = compile(parsed).filter(part => part.id.includes('__slat_'))
  assert.equal(slats.length, 42)
  assert.ok(slats.every(part => part.material === 'finish' && distanceToWall(part.position) < -.12))
  assert.ok(slats.some(part => part.id === exteriorParts.find(item => item.id.includes('__slat_')).id), '缩放保留原有零件 ID')
  assert.throws(() => parseBlueprint(JSON.stringify(update(shadeScene, shade.id, { interaction: { mode: 'swing' } }))), /schema|Schema|互斥/i)
  assert.throws(() => parseBlueprint(JSON.stringify(update(shadeScene, shade.id, { shade: { panels: 1.5 } }))), /panels/)
  assert.match(compileBlueprintComponents(update(shadeScene, shade.id, { from: [.02, .9, 0] })).diagnostics[0].message, /窗垛/)
  assert.match(compileBlueprintComponents(update(shadeScene, shade.id, { from: [1, .9, .03], shade: { side: 1, clearance: .03 } })).diagnostics[0].message, /离墙净距/)
  const auto = update(shadeScene, shade.id, { shade: {} })
  for (const sign of [-1, 1]) {
    const another = createPlanWall('context', [1 - sign * 4 * normal[0], -2 - sign * 4 * normal[2]],
      [6 - sign * 4 * normal[0], 3 - sign * 4 * normal[2]], 0, 3, .24)
    const movedContext = { ...auto, geometry: { ...auto.geometry, elements: [diagonal, another] } }
    const plate = compile(movedContext).find(part => part.id === 'shade__shade__plate_0')
    assert.equal(Math.sign(distanceToWall(plate.position)), sign, '自动外侧依据其余墙体更新缓存')
  }

  const withCabinet = apply(source, buildToolOperations('cabinet', [[2, 2]], 'base-cabinet', context(source)))
  const cabinet = withCabinet.geometry.components[0]
  assert.equal(cabinet.type, 'cabinet')
  assert.deepEqual(withCabinet.geometry.elements, source.geometry.elements)
  assert.deepEqual(getFloorPlan(withCabinet, 0).items.find(item => item.id === cabinet.id).selectionIds, [cabinet.id])
  const expandedCabinet = update(withCabinet, cabinet.id, { width: 1.8, bays: 4, frontMaterial: cabinet.counterMaterial })
  const rotatedCabinet = apply(expandedCabinet, planGeometryRotation(expandedCabinet, [cabinet.id]).operations)
  const movedCabinet = apply(rotatedCabinet, createGeometryTranslationOperations(rotatedCabinet, [cabinet.id], [1, 0, .5]))
  const cabinetParts = compile(parseBlueprint(JSON.stringify(movedCabinet)))
  const counter = cabinetParts.find(part => part.id === 'base-cabinet__counter')
  assert.deepEqual(counter.position, [3, .9, 2.5])
  assert.ok(Math.abs(counter.rotation[1] - Math.PI / 2) < 1e-9)
  const fronts = cabinetParts.filter(part => /^base-cabinet__bay_\d+__door$/.test(part.id))
  assert.equal(fronts.length, 4)
  assert.ok(fronts.every(part => part.material === cabinet.counterMaterial && part.position[0] > counter.position[0]))
  assert.ok(cabinetParts.some(part => part.id === 'base-cabinet__bay_3__pull_mount_3' && part.material === cabinet.hardwareMaterial))
  assert.throws(() => parseBlueprint(JSON.stringify(update(withCabinet, cabinet.id, { bays: 13 }))), /bays/)
  assert.match(compileBlueprintComponents(update(withCabinet, cabinet.id, { width: .3, bays: 2 })).diagnostics[0].message, /净宽/)
  const schema = JSON.parse(await readFile(new URL('../../wild-core/schema.json', import.meta.url), 'utf8'))
  const cabinetParams = getRecipe('cabinet').params
  for (const field of ['width', 'depth', 'height', 'bays']) {
    const contract = schema.$defs.cabinetComponent.properties[field]
    const { type, min, max, default: defaultValue } = cabinetParams[field]
    assert.deepEqual([contract.type, contract.minimum, contract.maximum, contract.default], [type, min, max, defaultValue])
  }

  const rail = { type: 'railing', id: 'sloped', path: [[0, 0, 0], [3, 1, 4]], height: 1.05, postSpacing: 2,
    infillType: 'glass', infillLayout: 'between_posts', infillThickness: .016 }
  const railScene = { ...source, geometry: { elements: [], components: [rail] } }
  const railParts = compile(railScene)
  const panels = railParts.filter(part => part.type === 'solid')
  assert.equal(panels.length, 3)
  assert.equal(railParts.filter(part => part.id.includes('__clip_')).length, 12)
  const railMesh = await reconstructWildEntity(railScene)
  assert.deepEqual(railMesh.diagnostics.filter(issue => issue.level === 'error'), [])
  assert.ok(Number.isFinite(hit(railMesh, panels[0].id, [.2 - .8, .19, .2 * 4 / 3 + .6], [.8, 0, -.6])))
  assert.equal(hit(railMesh, panels[0].id, [.8 - .8, .19, .8 * 4 / 3 + .6], [.8, 0, -.6]), Infinity)
  assert.match(compileBlueprintComponents(update(railScene, rail.id, { postSpacing: 1e-12 })).diagnostics[0].message, /超过上限/)

  const leafRecipe = { type: 'leaf', host: 'position', coordinates: 'local', elements: [
    { type: 'primitive', id: '{id}__box', shape: 'box', position: [.3, .5, -.4], rotation: [.4, .2, -.3], dimensions: [1, 1, 1] },
  ] }
  const child = { type: 'component', recipe: 'leaf', id: '{id}__{i}', position: [.4, .2, .1], rotation: [.1, -.3, .2],
    repeat: { kind: 'linear', count: '2', step: ['0.5', '0', '0'] } }
  const parentRecipe = { type: 'parent', host: 'position', coordinates: 'local', elements: [child] }
  const instance = { id: 'assembly', type: 'parent', position: [1, 2, 3], rotation: [.2, Math.PI / 2, .1] }
  const [first, second] = compileRecipe(parentRecipe, instance, name => name === 'leaf' ? leafRecipe : parentRecipe)
  assert.deepEqual([first.id, second.id], ['assembly__0__box', 'assembly__1__box'])
  const quaternion = rotation => new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation))
  const parentRotation = quaternion(instance.rotation)
  const childRotation = quaternion(child.rotation)
  const expectedRotation = parentRotation.clone().multiply(childRotation).multiply(quaternion(leafRecipe.elements[0].rotation))
  assert.ok(Math.abs(quaternion(first.rotation).dot(expectedRotation)) > 1 - 1e-9)
  const expectedPosition = new THREE.Vector3(...leafRecipe.elements[0].position).applyQuaternion(childRotation)
    .add(new THREE.Vector3(...child.position)).applyQuaternion(parentRotation).add(new THREE.Vector3(...instance.position))
  assert.ok(new THREE.Vector3(...first.position).distanceTo(expectedPosition) < 1e-9)
  assert.throws(() => compileRecipe(parentRecipe, instance, () => parentRecipe), /循环/)
  const repeated = { ...child, repeat: { kind: 'linear', count: '512' } }
  const hugeLeaf = { ...leafRecipe, elements: [{ ...leafRecipe.elements[0], id: '{id}__{i}', repeat: { kind: 'linear', count: '8' } }] }
  assert.throws(() => compileRecipe({ ...parentRecipe, elements: [repeated] }, instance, () => hugeLeaf), /4096/)

  assert.throws(() => buildToolOperations('arc', [[0, 0], [2, 0], [1, 0]], 'bad', context(source)), /同一直线/)
  for (const sign of [-1, 1]) {
    const blueprint = apply(source, buildToolOperations('arc', [[-2, 5], [2, 5], [0, 5 + sign]], 'curve', context(source)))
    const entity = await reconstructWildEntity(blueprint)
    assert.ok(Math.abs(hit(entity, 'curve', [0, 4, 5 + sign], [0, -1, 0], THREE.FrontSide) - 1) < 1e-6)
    assert.ok(Number.isFinite(hit(entity, 'curve', [-2, 1.5, 5 - sign * .6], [0, 0, sign], THREE.FrontSide)))
  }
  const storeys = apply(source, [2.85, 6.4].map(y => ({ op: 'add_element', element: createPlanWall(`wall-${y}`, [0, 0], [6, 0], y, 3, .2) })))
  const at = (blueprint, base) => ({ ...context(blueprint), plan: getFloorPlan(blueprint, base), base })
  const withLift = apply(storeys, buildToolOperations('elevator', [[2, 2]], 'lift', at(storeys, 2.85)))
  assert.deepEqual(withLift.geometry.components.find(component => component.id === 'lift').floorOffsets, [0, 2.85, 6.4])
  for (const y of [0, 2.85, 6.4]) assert.ok(getFloorPlan(withLift, y).items.some(item => item.id === 'lift'))
  const withGrille = apply(storeys, buildToolOperations('register', [[2, 2]], 'grille', at(storeys, 0)))
  const grilleParts = withGrille.geometry.elements.filter(element => element.id.startsWith('grille_'))
  assert.ok(grilleParts.some(element => element.id.startsWith('grille_louver_')))
  assert.deepEqual(getFloorPlan(withGrille, 0).items.find(item => item.id === 'grille')?.selectionIds, grilleParts.map(element => element.id))
  assert.ok(!getFloorPlan(withGrille, 2.85).items.some(item => item.id === 'grille' || item.id.startsWith('grille_')))
  const withRock = apply(storeys, buildToolOperations('rock', [[2, 2]], 'rock', at(storeys, 0)))
  assert.ok(getFloorPlan(withRock, 0).items.some(item => item.id === 'rock'))
  const rockMesh = (await reconstructWildEntity(withRock)).meshes.find(mesh => mesh.elementId === 'rock')
  const smoothRock = apply(withRock, [{ op: 'update_element', id: 'rock', changes: { smoothAngle: .55 } }])
  assert.doesNotThrow(() => parseBlueprint(JSON.stringify(smoothRock)))
  const smoothRockMesh = (await reconstructWildEntity(smoothRock)).meshes.find(mesh => mesh.elementId === 'rock')
  assert.deepEqual(smoothRockMesh.geometry, rockMesh.geometry, '法线平滑不能改变实体尺寸或位置')
  assert.notDeepEqual(smoothRockMesh.normals, rockMesh.normals)
  const bare = { ...source, geometry: { elements: [], components: [] } }
  const lawnPath = [[0, 0], [24, 0], [24, 12], [12, 12], [12, 24], [0, 24]]
  const lawn = apply(bare, buildToolOperations('lawn', lawnPath, 'lawn', context(bare)))
  const garden = apply(lawn, [{ op: 'update_element', id: 'lawn', changes: { holes: [[[3, 3], [7, 3], [7, 7], [3, 7]]] } }])
  const gardenEntity = await reconstructWildEntity(garden)
  assert.deepEqual(gardenEntity.diagnostics.filter(issue => issue.level === 'error'), [])
  const lawnCover = gardenEntity.meshes.find(mesh => mesh.visualOnly && mesh.elementId === 'lawn')
  assert.equal(lawnCover.geometry.length / 3, 43200, '大片草地使用固定顶点预算')
  assert.equal(lawnCover.geometry.length, lawnCover.vertexColors.length)
  assert.ok(lawnCover.vertexColors.every(channel => channel >= 0 && channel <= 1), '草叶的顶点色必须是有效的 RGB')
  assert.equal(gardenEntity.materialParams[gardenEntity.meshes.indexOf(lawnCover)].side, 'double')
  assert.equal(hit(gardenEntity, 'lawn', [5, 1, 5], [0, -1, 0]), Infinity, '草叶不能填入楼板孔洞')
  assert.equal(hit(gardenEntity, 'lawn', [18, 1, 18], [0, -1, 0]), Infinity, '草叶不能填入凹多边形缺口')
  assert.deepEqual((await reconstructWildEntity(garden)).meshes.find(mesh => mesh.visualOnly).geometry, lawnCover.geometry)
  const hedge = apply(bare, buildToolOperations('hedge', [[0, 0], [3, 4]], 'hedge', context(bare)))
  const hedgeOutline = getFloorPlan(hedge, 0).items.find(item => item.id === 'hedge').points
  assert.ok(Math.abs(Math.hypot(hedgeOutline[1][0] - hedgeOutline[0][0], hedgeOutline[1][1] - hedgeOutline[0][1]) - 5) < 1e-6)
  assert.ok((await reconstructWildEntity(hedge)).meshes.some(mesh => mesh.visualOnly && mesh.elementId === 'hedge'))
  for (const itemId of ['bush', 'cactus']) {
    const item = JSON.parse(await readFile(new URL(`../../wild-server/storage/item_catalog/items/${itemId}.wild`, import.meta.url), 'utf8'))
    const placement = createBlockPlacement({ kind: 'item', id: `placed_${itemId}`, label: item.meta.name,
      asset: { itemId, parts: item.geometry.elements, materials: item.materials, assets: item.assets ?? {} } }, bare, [3, 0, 2])
    const placed = apply(bare, placement.operations)
    assert.doesNotThrow(() => parseBlueprint(JSON.stringify(placed)), itemId)
    const placedEntity = await reconstructWildEntity(placed)
    assert.deepEqual(placedEntity.diagnostics.filter(issue => issue.level === 'error'), [], itemId)
    assert.deepEqual(getFloorPlan(placed, 0).items.find(item => item.id === `placed_${itemId}`)?.selectionIds, placement.selectionIds)
    if (itemId === 'bush') assert.equal(placedEntity.meshes.filter(mesh => mesh.visualOnly).length, 5)
    else assert.ok(placedEntity.meshes.some(mesh => mesh.elementId.endsWith('_spine')))
  }
  const upholstered = ['table', 'chair', 'sofa', 'bookshelf', 'bed', 'wardrobe', 'nightstand', 'tv_cabinet', 'lamp', 'tile']
  const geometry = { elements: upholstered.map((subtype, index) => ({ type: 'furniture', id: subtype, subtype,
    dimensions: { width: 1.5, height: .9, depth: 1.9 }, position: [index * 3, 0, 0], rotation: [0, .33, 0] })), components: [] }
  geometry.elements.push({ type: 'primitive', id: 'cloth', shape: 'surface', position: [1, 1, 2], controlGrid: [
    [[0, 0, 0], [.5, .12, 0], [1, 0, 0]], [[0, 0, 1], [.5, .15, 1], [1, 0, 1]],
  ] })
  const clothScene = { ...source, geometry }
  assert.doesNotThrow(() => parseBlueprint(JSON.stringify(clothScene)))
  const furniture = await reconstructWildEntity(clothScene)
  assert.deepEqual(furniture.diagnostics.filter(issue => issue.level === 'error'), [])
  for (const subtype of upholstered) assert.ok(furniture.meshes.some(mesh => mesh.elementId === subtype))
  const cloth = furniture.meshes.find(mesh => mesh.elementId === 'cloth')
  assert.ok(cloth.uvs?.length && cloth.normals?.length && cloth.geometry.some((value, index) => index % 3 === 1 && value > .1))
  assert.ok(Number.isFinite(hit(furniture, 'cloth', [1.5, 2, 2.5], [0, -1, 0], THREE.FrontSide)))
  const badCloth = { ...clothScene, geometry: { elements: [{ ...geometry.elements.at(-1), controlGrid: [[[0, 0, 0], [1, 0, 0]]] }] } }
  assert.throws(() => parseBlueprint(JSON.stringify(badCloth)), /controlGrid|schema/i)
  console.log(`建模菜单 ${Object.keys(BUILDING_TOOLS).length - 1} 项通过解析与重建。外百叶、地柜、斜栏板及子配方通过空间、往返、参数边界和展开预算回归`)
} finally {
  await server.close()
}
