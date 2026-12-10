import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
let browser
try {
  await server.listen()
  browser = await launchEditorBrowser(server.resolvedUrls.local[0] + 'scripts/material-mechanism-preview.html')
  const page = browser.page
  await page.wait('window.ready')
  const result = await page.evaluate(`(async () => {
    const T = window.THREE
    const { reconstructWildEntity } = await import('/src/renderer/wildCoreAdapter.ts')
    const { createSceneGroupFromEntity, clearSceneObjectResources } = await import('/src/renderer/renderEntity.ts')
    const materials = {
      grass: { baseColor: [.24, .4, .12], plantCover: { kind: 'blade', size: .085, density: 180 } },
      hedge: { baseColor: [.19, .39, .13], plantCover: { kind: 'leaf', size: .1, density: 70 } }
    }
    const entity = await reconstructWildEntity({
      meta: { version: '1.1', type: 'building', name: 'plant-cover-lod' },
      geometry: { elements: [-3, 0, 3, 6].map((x, i) => ({
        type: 'primitive', id: 'plant-' + i, shape: 'box', dimensions: [2, .3, 2],
        position: [x, 0, 0], material: i < 3 ? 'grass' : 'hedge'
      })) },
      materials
    })
    const plantMeshes = entity.meshes.filter(mesh => mesh.visualOnly)
    const scene = new T.Scene()
    const group = createSceneGroupFromEntity(entity)
    scene.add(group, new T.HemisphereLight(0xffffff, 0x666666, 2))
    const renderer = window.renderer
    const camera = new T.PerspectiveCamera(45, 1280 / 960, .05, 500)
    const foliage = group.children.filter(object => object.userData.visualOnly)
    const render = (distance, fov = 45) => {
      camera.fov = fov
      camera.updateProjectionMatrix()
      camera.position.set(1.5, distance / 4, distance)
      camera.lookAt(1.5, 0, 0)
      renderer.info.reset()
      renderer.render(scene, camera)
      return { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }
    }
    const near = render(16)
    const far = render(160)
    const zoom = render(160, 8)
    const restored = render(16)
    const reset = foliage.every(mesh => mesh.geometry.drawRange.count === Infinity)
    for (const mesh of foliage) mesh.onBeforeRender = () => {}
    const fullFar = render(160)
    const lod = plantMeshes.map(mesh => [mesh.plantCoverLod?.indexCount, mesh.indices.length])
    const instanced = foliage.filter(mesh => mesh.isInstancedMesh).map(mesh => mesh.count)
    clearSceneObjectResources(group)
    return { near, far, zoom, restored, fullFar, reset, lod, instanced }
  })()`)
  assert.equal(result.lod.length, 4)
  for (const [reduced, full] of result.lod) assert.ok(reduced > 0 && reduced < full && reduced % 3 === 0)
  assert.deepEqual(result.instanced, [3])
  assert.deepEqual(result.near, result.restored, '返回近景后恢复完整几何')
  assert.deepEqual(result.zoom, result.fullFar, '远处放大叶片后切回完整几何')
  assert.equal(result.near.triangles, result.fullFar.triangles)
  assert.equal(result.far.triangles, result.fullFar.triangles - result.lod.reduce((total, [reduced, full]) => total + (full - reduced) / 3, 0))
  assert.equal(result.far.calls, result.fullFar.calls)
  assert.equal(result.reset, true, '每次绘制后恢复完整索引范围')
  assert.deepEqual(page.errors, [])
  console.log('PLANT_COVER_LOD_PASS', JSON.stringify(result))
} finally {
  await browser?.close()
  await server.close()
}
