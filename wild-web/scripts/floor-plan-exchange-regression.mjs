import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({ root, server: { middlewareMode: true, watch: null, ws: false } })

try {
  const {
    exportFloorPlanPdf, exportFloorPlanDxf, parseFloorPlanDxf, createDxfImportOperations,
  } = await server.ssrLoadModule('/src/wild/floorPlanExchange.ts')
  const { createPlanLevelElevations, createPlanOpening, createPlanWall, getFloorPlan, getFloorPlanLevels,
    suggestNextPlanElevation } = await server.ssrLoadModule('/src/wild/floorPlan.ts')
  const { applyPatchToBlueprint } = await server.ssrLoadModule('/src/wild/scenePatch.ts')
  const { createGeometryTranslationOperations } = await server.ssrLoadModule('/src/wild/componentDrag.ts')
  const { compileBlueprintComponents } = await server.ssrLoadModule('../wild-core/src/compiler/index.ts')
  const { parseBlueprint, reconstructEntity } = await server.ssrLoadModule('../wild-core/src/primitive/index.ts')
  const empty = { meta: { version: '1.1', type: 'building', name: '平面图交换' }, materials: {}, geometry: { elements: [], components: [] } }
  const source = {
    ...empty,
    geometry: {
      elements: [
        createPlanWall('wall1', [0, 0], [6, 0], 0, 2.8, 0.2),
        createPlanWall('wall2', [6, 0], [6, 4], 0, 2.8, 0.2),
        createPlanWall('other-floor', [0, 5], [6, 5], 3, 2.8, 0.2),
        { id: 'floor1', type: 'floor', from: [0, -0.15, 0], to: [6, -0.15, 4], thickness: 0.15 },
      ],
      components: [
        { id: 'door1', type: 'door', parentWall: 'wall1', from: [0.7, 0, 0], width: 0.9, height: 2.1 },
        { id: 'window1', type: 'window', parentWall: 'wall2', from: [1.5, 1, 0], width: 1.2, height: 1.2 },
      ],
    },
  }

  const slab = (id, top) => ({ id, type: 'floor', from: [0, top - .2, 0], to: [6, top - .2, 4], thickness: .2 })
  const multiStorey = {
    ...empty,
    geometry: {
      elements: [
        createPlanWall('basement', [0, 0], [0, 4], -3, 2.8, .2),
        createPlanWall('ground', [0, 0], [0, 4], .06, 3.2, .2),
        createPlanWall('second', [6, 0], [6, 4], 3.6, 2.8, .2),
        createPlanWall('continuous', [0, 0], [6, 0], .06, 6.34, .2),
        slab('ground-slab', 0), slab('second-slab', 3.55), slab('roof-slab', 6.6), slab('landing', 1.5),
        { id: 'ground-chair', type: 'furniture', subtype: 'chair', position: [2, 0, 1], dimensions: { width: .5, depth: .5, height: 1 } },
      ],
      components: [
        { id: 'low-door', type: 'door', parentWall: 'continuous', width: .9, height: 2.1, from: [1, .06, 0] },
        { id: 'high-window', type: 'window', parentWall: 'continuous', width: 1.2, height: 1.2, from: [3, 4.5, 0] },
      ],
    },
  }
  const levels = getFloorPlanLevels(multiStorey)
  assert.deepEqual(levels.filter(level => level.storey).map(level => level.elevation), [-3, .06, 3.6])
  assert.deepEqual(levels.filter(level => !level.storey).map(level => level.elevation), [1.5, 6.6])
  const groundPlan = getFloorPlan(multiStorey, .06)
  const upperPlan = getFloorPlan(multiStorey, 3.6)
  assert.deepEqual(groundPlan.walls.map(wall => wall.id), ['ground', 'continuous'])
  assert.deepEqual(upperPlan.walls.map(wall => wall.id), ['second', 'continuous'])
  assert.deepEqual(groundPlan.openings.map(opening => opening.id), ['low-door'])
  assert.deepEqual(upperPlan.openings.map(opening => opening.id), ['high-window'])
  assert.deepEqual(groundPlan.floors.map(floor => floor.id), ['ground-slab'])
  assert.deepEqual(upperPlan.floors.map(floor => floor.id), ['second-slab'])
  assert.deepEqual(groundPlan.items.map(item => item.id), ['ground-chair'])
  assert.equal(upperPlan.items.length, 0)
  assert.equal(createPlanOpening(multiStorey, 'door', 'continuous', [4.8, 0], { baseY: 3.6 }).component.from[1], 3.6)
  const upperDxf = parseFloorPlanDxf(await exportFloorPlanDxf(multiStorey, 3.6).text())
  assert.ok(upperDxf.layers.includes('WINDOW') && !upperDxf.layers.includes('DOOR'))
  const slabOnly = { ...empty, geometry: { elements: [slab('first', 0), slab('second', 3)] } }
  assert.deepEqual(getFloorPlanLevels(slabOnly).map(level => level.elevation), [0, 3])

  assert.equal(suggestNextPlanElevation(empty, 2.8), 2.8)
  const existingSlab = { ...empty, geometry: { elements: [
    createPlanWall('base-wall', [0, 0], [6, 0], 0, 3.2, .2), slab('upper-slab', 3.26),
  ] } }
  assert.equal(suggestNextPlanElevation(existingSlab, 2.8), 3.26)
  const addFloor = (blueprint, elevation) => applyPatchToBlueprint(blueprint, { operations: [
    { op: 'set_editor_meta', changes: { levelElevations: createPlanLevelElevations(blueprint, elevation) } },
  ] })
  const promoted = addFloor(existingSlab, 3.26)
  assert.deepEqual(getFloorPlanLevels(promoted).filter(level => level.storey).map(level => level.elevation), [0, 3.26])
  assert.deepEqual(getFloorPlan(promoted, 3.26).floors.map(floor => floor.id), ['upper-slab'])
  assert.throws(() => addFloor(promoted, 3.3), /已有楼层/)
  const upperOnly = addFloor(empty, 3.05)
  const reloaded = parseBlueprint(JSON.stringify(upperOnly))
  assert.deepEqual(getFloorPlanLevels(reloaded).map(level => level.elevation), [0, 3.05])
  assert.deepEqual(getFloorPlan(reloaded, 3.05).walls, [])
  reloaded.geometry.elements.push(createPlanWall('upper-wall', [0, 0], [6, 0], 3.05, 2.8, .2))
  assert.deepEqual(getFloorPlanLevels(reloaded).map(level => level.elevation), [0, 3.05])
  assert.deepEqual(getFloorPlan(reloaded, 0).walls, [])
  assert.deepEqual(getFloorPlan(reloaded, 3.05).walls.map(wall => wall.id), ['upper-wall'])
  assert.deepEqual(createPlanLevelElevations(reloaded, -2.6), [-2.6, 0, 3.05])

  const pdf = await exportFloorPlanPdf(source, 0).text()
  assert.ok(pdf.startsWith('%PDF-1.4'))
  assert.match(pdf, /\n[\d. -]+ l\n/)
  assert.match(pdf, /\n[\d. -]+ c\n/)
  assert.match(pdf, /Scale 1:\d+/)
  assert.doesNotMatch(pdf, /\/Subtype \/Image/)
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1])
  assert.equal(pdf.slice(xref, xref + 4), 'xref')
  const offsets = pdf.slice(xref).split('\n').slice(3, 8)
  for (const [index, entry] of offsets.entries()) {
    const offset = Number(entry.slice(0, 10))
    assert.ok(pdf.startsWith(`${index + 1} 0 obj`, offset))
  }

  const dxf = await exportFloorPlanDxf(source, 0).text()
  assert.match(dxf, /\$INSUNITS\r\n70\r\n4/)
  const exported = parseFloorPlanDxf(dxf)
  assert.equal(exported.unit, 'mm')
  assert.deepEqual(exported.layers, ['DIMENSIONS', 'DOOR', 'FLOOR', 'WALL', 'WINDOW'])
  assert.ok(exported.paths.flatMap(path => path.points).every(([, z]) => z < 5))
  const recovered = createDxfImportOperations(exported, empty, 0)
  const restored = { ...empty, geometry: {
    elements: recovered.operations.filter(op => op.op === 'add_element').map(op => op.element),
    components: recovered.operations.filter(op => op.op === 'add_component').map(op => op.component),
  } }
  const plan = getFloorPlan(restored, 0)
  assert.equal(plan.walls.length, 2)
  assert.equal(plan.openings.length, 2)
  assert.ok(plan.walls.some(wall => Math.abs(wall.end[0] - wall.start[0]) === 6))
  for (const component of restored.geometry.components) {
    assert.ok(plan.walls.some(wall => wall.id === component.parentWall))
    const original = source.geometry.components.find(item => item.type === component.type)
    assert.ok(Math.abs(component.width - original.width) < 1e-6)
    assert.ok(Math.abs(component.from[0] - original.from[0]) < 1e-6)
  }
  const compiled = compileBlueprintComponents(restored)
  assert.deepEqual(compiled.diagnostics, [])
  const reconstructed = await reconstructEntity(compiled.blueprint)
  assert.deepEqual(reconstructed.diagnostics.filter(issue => issue.level === 'error'), [])
  for (const component of restored.geometry.components) {
    const ids = compiled.mapping.generatedElementIdsByComponentId[component.id]
    assert.ok(reconstructed.meshes.some(mesh => ids.includes(mesh.elementId)))
  }

  const fixtures = (entities, blocks = [], unit) => [
    0, 'SECTION', 2, 'HEADER', ...(unit ? [9, '$INSUNITS', 70, unit] : []), 0, 'ENDSEC',
    0, 'SECTION', 2, 'BLOCKS', ...blocks, 0, 'ENDSEC',
    0, 'SECTION', 2, 'ENTITIES', ...entities, 0, 'ENDSEC', 0, 'EOF',
  ].join('\n')
  const line = ([x1, y1], [x2, y2], layer = 'A-WALL') => [0, 'LINE', 8, layer, 10, x1, 20, y1, 11, x2, 21, y2]
  const external = fixtures([
    ...line([0, 0], [600, 0]), ...line([0, 20], [600, 20]),
    0, 'INSERT', 2, 'D', 8, 'A-DOOR', 10, 200, 20, 10, 50, 90, 41, 3, 42, 2,
    0, 'LWPOLYLINE', 8, 'ARC_DETAIL', 70, 0, 10, 0, 20, 0, 42, 1, 10, 200, 20, 0,
    0, 'LINE', 8, 'PAPER', 67, 1, 10, 0, 20, 0, 11, 100, 21, 100,
    0, 'LINE', 8, 'PAPER2', 410, 'Layout2', 10, 0, 20, 0, 11, 100, 21, 100,
  ], [0, 'BLOCK', 2, 'D', 10, 1, 20, 2, ...line([1, 2], [101, 2], '0'), 0, 'ENDBLK'])
  const unscaled = parseFloorPlanDxf(external)
  assert.equal(unscaled.unit, null)
  assert.throws(() => createDxfImportOperations(unscaled, empty, 0), /单位/)
  const scaled = parseFloorPlanDxf(external, 'cm')
  assert.ok(!scaled.layers.includes('PAPER'))
  assert.ok(!scaled.layers.includes('PAPER2'))
  assert.equal(scaled.paths[0].points[1][0], 6)
  const placed = scaled.paths.find(path => path.layer === 'A-DOOR')
  assert.deepEqual(placed.points[0], [2, -0.1])
  assert.ok(Math.abs(placed.points[1][0] - 2) < 1e-8 && Math.abs(placed.points[1][1] + 3.1) < 1e-8)
  const arc = scaled.paths.find(path => path.layer === 'ARC_DETAIL')
  assert.ok(arc.points.some(([, z]) => z > 0.99))
  const pairs = createDxfImportOperations(scaled, empty, 0)
  assert.ok(pairs.operations.some(op => op.op === 'add_element' && Math.abs(op.element.thickness - 0.2) < 1e-8))
  assert.throws(() => parseFloorPlanDxf('AutoCAD Binary DXF\r\n'), /ASCII DXF/)
  assert.throws(() => parseFloorPlanDxf('0\nSECTION\n2\nENTITIES'), /结束记录/)
  assert.throws(() => exportFloorPlanPdf(empty, 0), /可导出/)

  const translated = structuredClone(source)
  translated.geometry.components[0].from[2] = 0.03
  translated.geometry.components.push({
    id: 'shared-wall-window', type: 'window', parentWall: 'wall1', from: [2.4, 1, 0], width: 1.2, height: 1.2,
  })
  const fromAfterMove = (id, delta) => {
    const operations = createGeometryTranslationOperations(translated, [id], delta)
    assert.equal(operations.length, 1)
    assert.equal(operations[0].op, 'update_component')
    return operations[0].changes.from
  }
  const movedDoor = fromAfterMove('door1', [0.2, 0, 1])
  assert.ok(Math.abs(movedDoor[0] - 0.9) < 1e-9)
  assert.equal(movedDoor[2], 0.03)
  assert.deepEqual(fromAfterMove('door1', [-20, -20, 3]), [0, 0, 0.03])
  const clamped = fromAfterMove('door1', [20, 20, -3])
  assert.ok(Math.abs(clamped[0] - 5.1) < 1e-9 && Math.abs(clamped[1] - 0.7) < 1e-9)
  assert.equal(clamped[2], 0.03)
  assert.throws(() => fromAfterMove('door1', [1.7, 0, 0]), /已有开口重叠/)
  assert.deepEqual(translated.geometry.components[0].from, [0.7, 0, 0.03], '移动规划不能改写原输入')

  console.log('PDF 矢量结构、DXF 墙门窗回读、单位、块参照、底图解析和门窗拖移通过')
} finally {
  await server.close()
}
