import assert from 'node:assert/strict'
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
  const hit = (entity, id, origin, direction) => {
    const ray = new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...direction))
    const distances = []
    for (const mesh of entity.meshes.filter(mesh => mesh.elementId === id)) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.geometry, 3))
      if (mesh.indices) geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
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
    if (tool === 'opening') {
      assert.equal(hit(entity, 'host-wall', [3, 1, 1], [0, 0, -1]), Infinity)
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
    } else {
      assert.ok(entity.meshes.some(mesh => mesh.elementId === tool || mesh.elementId.startsWith(`${tool}_`)), tool)
    }
  }
  assert.throws(() => buildToolOperations('arc', [[0, 0], [2, 0], [1, 0]], 'bad', context(source)), /同一直线/)
  console.log(`建模菜单 ${Object.keys(BUILDING_TOOLS).length - 1} 项通过蓝图解析与 Core 重建，墙洞、楼板开孔和壁龛已通过射线验证`)
} finally {
  await server.close()
}
