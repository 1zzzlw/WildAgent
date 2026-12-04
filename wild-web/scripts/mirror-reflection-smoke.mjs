import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const server = await createServer({ root, cacheDir: 'node_modules/.vite-mirror-smoke', logLevel: 'error',
  optimizeDeps: { entries: ['scripts/material-mechanism-preview.html'] },
  server: { host: '127.0.0.1', port: 0, watch: null, ws: false },
})
const material = (baseColor, other = {}) => ({ baseColor, roughness: .64, metallic: 0, albedo: 1, lightingCondition: 'D65_noon', ...other })
const box = (id, position, dimensions, material) => ({ id, type: 'primitive', shape: 'box', position, dimensions, material })
const assetDir = new URL('../../wild-server/storage/item_catalog/items/', import.meta.url)
const blueprint = {
  meta: { version: '1.1', type: 'building', name: '镜面、材质与接触阴影' },
  geometry: { elements: [
    box('wall', [0, 1.6, -.14], [8, 3.2, .15], 'plaster'),
    box('floor', [0, -.09, 2], [8, .18, 7], 'wood'),
    box('frame', [0, 1.6, -.043], [2.24, 1.54, .058], 'metal'),
    box('rect', [0, 1.6, 0], [2.12, 1.42, .018], 'mirror'),
    box('marker', [.67, 1.51, 1.8], [.55, .63, .52], 'red'),
    box('dresser', [0, .42, .36], [2.35, .84, .61], 'wood'),
    box('panel', [0, .86, .36], [2.44, .065, .7], 'stone'),
  ], components: [] },
  materials: {
    mirror: material([.965, .975, .985], { roughness: .03, metallic: 1, planarReflection: 'front' }),
    plaster: material([.72, .67, .58], { surfaceFamily: 'masonry', surfacePattern: 'plaster' }),
    wood: material([.6, .4, .23], { surfaceFamily: 'wood', surfacePattern: 'planks' }),
    metal: material([.16, .15, .13], { metallic: .7, surfacePattern: 'brushed' }),
    stone: material([.7, .67, .63], { surfaceFamily: 'mineral', surfacePattern: 'travertine' }),
    red: material([.93, .05, .04], { emissive: [.7, .001, .001], emissiveIntensity: .8 }),
  },
}
const [output, examplePath] = process.argv.slice(2)

try {
  if (output) await mkdir(output, { recursive: true })
  await server.listen()
  const { port } = server.httpServer.address()
  const browser = await launchEditorBrowser(`http://127.0.0.1:${port}/scripts/material-mechanism-preview.html`)
  const p = browser.page
  try {
    await p.resize(1280, 960)
    await p.wait('window.ready === true')
    const view = async (model, settings) => {
      const result = await p.evaluate(`window.viewBlueprint(${JSON.stringify(model)}, ${JSON.stringify(settings)})`)
      assert.deepEqual(result.diagnostics.filter(issue => issue.level === 'error'), [])
      return result
    }
    await view(blueprint, { camera: [-1.52, 1.7, 5.1], target: [0, 1.45, 0], quality: 'high' })
    const result = await p.evaluate(`(() => {
      const { post } = window.renderHarness, runtime = post.reflections;
      const gl = renderer.getContext(), points = new Uint8Array(1280 * 960 * 4);
      const r = new THREE.Raycaster(), p = new THREE.Vector2();
      const plane = new THREE.Plane(new THREE.Vector3(0,0,1), -.009);
      const world = new THREE.Vector3();
      const redPixels = () => {
        gl.readPixels(0,0,1280,960,gl.RGBA,gl.UNSIGNED_BYTE,points);
        let count = 0;
        for(let y = 0; y < 960; y += 4) for(let x = 0; x < 1280; x += 4) {
          const offset = 4*(1280*y+x);
          if(points[offset] < 100 || points[offset]<1.65*points[offset+1] || points[offset]<1.65*points[offset+2]) continue;
          r.setFromCamera(p.set(2*x/1280-1,2*y/960-1),camera);
          if(r.ray.intersectPlane(plane,world) && Math.abs(world.x)<1 && Math.abs(world.y-1.6)<.66) count++;
        }
        return count;
      };
      const withMirror = redPixels(), start = runtime.captureCount;
      window.draw(); const idle = runtime.captureCount;
      group.getObjectByName('marker').position.y += 0.7;
      runtime.invalidate(); window.draw();
      const afterMove = redPixels(), movedCount = runtime.captureCount;
      group.getObjectByName('marker').position.y -= 0.7;
      runtime.setRoot(null); window.draw();
      const withoutMirror = redPixels(), overlaysAfterRemove = scene.children.filter(o=>o.userData.planarReflectionOverlay).length;
      runtime.setRoot(group); window.draw();
      return { withMirror, withoutMirror, afterMove, start, idle, movedCount, overlaysAfterRemove };
    })()`)
    if (output) await p.screenshot(join(output, 'mirror-rect.png'))
    assert.deepEqual(p.errors, [])
    assert.ok(result.withMirror > result.withoutMirror + 60, JSON.stringify(result))
    assert.notEqual(result.withMirror, result.afterMove, JSON.stringify(result))
    assert.equal(result.start, result.idle, '静止镜头复用反射')
    assert.equal(result.movedCount, result.start + 1, '场景变化后更新倒影')
    assert.equal(result.overlaysAfterRemove, 0, '清除场景时释放反射对象')
    console.log('PASS 平面镜实时反射、静止复用与清理', result)

    const occlusion = await p.evaluate(`(() => {
      const runtime = renderHarness.post.reflections;
      camera.position.set(0, 1.6, 6); camera.lookAt(0, 1.6, 0); camera.updateMatrixWorld();
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(10, 8), new THREE.MeshStandardMaterial());
      wall.position.set(-3, .25, 3); group.add(wall);
      const start = runtime.captureCount;
      window.draw();
      const blocked = runtime.captureCount - start;
      wall.position.x = -5;
      window.draw();
      const throughEdge = runtime.captureCount - start;
      wall.position.x = -3;
      wall.material.transparent = true; wall.material.opacity = .25;
      runtime.invalidate(); window.draw();
      const throughGlass = runtime.captureCount - start;
      group.remove(wall); wall.material.dispose(); wall.geometry.dispose();
      return { blocked, throughEdge, throughGlass };
    })()`)
    assert.deepEqual(occlusion, { blocked: 0, throughEdge: 1, throughGlass: 2 })

    const waterScene = structuredClone(blueprint)
    waterScene.geometry.elements = [
      box('main_water', [-1.5, 0, 0], [2, .1, 2], 'water'),
      box('other_water', [1.5, .5, 0], [1, .1, 1], 'water'),
    ]
    waterScene.materials.water = material([.25, .5, .65], { planarReflection: 'top' })
    const waterSettings = { camera: [0, 4, 5], target: [0, 0, 0] }
    const waterState = () => p.evaluate(`(() => ({
      dedicated: renderHarness.reflection.active,
      mirrors: [...renderHarness.post.reflections.mirrors.values()]
        .filter(mirror => mirror.capture?.reflector.visible).map(mirror => mirror.mesh.name).sort(),
    }))()`)
    await view(waterScene, { ...waterSettings, quality: 'high' })
    assert.deepEqual(await waterState(), { dedicated: true, mirrors: ['other_water'] })
    await view(waterScene, { ...waterSettings, quality: 'medium' })
    assert.deepEqual(await waterState(), { dedicated: false, mirrors: ['main_water', 'other_water'] })
    console.log('PASS 完全遮挡的镜面跳过捕获，露出和透视镜面仍捕获，水面保留分档及其他水位回退')

    const round = JSON.parse(await readFile(new URL('mirror_round.wild', assetDir), 'utf8'))
    const roundScene = structuredClone(blueprint)
    roundScene.geometry.elements = roundScene.geometry.elements.filter(element => element.id !== 'rect' && element.id !== 'frame')
    roundScene.geometry.elements.push(...round.geometry.elements.map(element => ({ ...element, id: `round_${element.id}`,
      material: `round_${element.material}`, position: [element.position[0], element.position[1] + 1.34, element.position[2]], scale: [2, 1, 2] })))
    Object.assign(roundScene.materials, Object.fromEntries(Object.entries(round.materials).map(([id, entry]) => [`round_${id}`, entry])))
    roundScene.geometry.elements.find(element => element.id === 'marker').position[0] = .03
    await view(roundScene, { camera: [-.95, 1.66, 4.4], target: [0, 1.4, 0], quality: 'medium' })
    assert.equal(await p.evaluate('scene.children.filter(o=>o.visible && o.userData.planarReflectionOverlay).length'), 1)
    if (output) await p.screenshot(join(output, 'mirror-round.png'))
    console.log('PASS 圆镜保持圆形边界并反射场景')

    const rect = JSON.parse(await readFile(new URL('mirror_rect.wild', assetDir), 'utf8'))
    const room = structuredClone(blueprint)
    room.geometry.elements = [
      { id: 'wall', type: 'wall', from: [-2.4, 0, 0], to: [2.4, 3, 0], thickness: .18, material: 'plaster' },
      box('marker', [-.35, 1.45, -.91], [.22, .42, .22], 'red'),
    ]
    const placed = await p.evaluate(`(async () => {
      const {createBlockPlacement} = await import('/src/wild/blockPlacement.ts');
      const {createPatch,applyPatchToBlueprint} = await import('/src/wild/scenePatch.ts');
      const bp = ${JSON.stringify(room)}, asset = ${JSON.stringify(rect)};
      const choice = {id:'catalog_mirror',kind:'item',label:'方镜',asset:{itemId:'mirror_rect',parts:asset.geometry.elements,materials:asset.materials,assets:{}}};
      const place = (z, plan = false) => createBlockPlacement(choice,bp,[0,plan ? 0 : 1.45,z],'wall',
        plan ? {levelBase:0,wallSide:[0,-.01]} : undefined);
      const apply = draft => applyPatchToBlueprint(bp, createPatch(1,draft.operations,'user',false,'方镜'));
      const mirror = scene => scene.geometry.elements.find(element => element.id === 'catalog_mirror_glass');
      return {front: mirror(apply(place(.09))), reverse: apply(place(-.09)), plan:mirror(apply(place(0,true)))};
    })()`)
    assert.ok(placed.front.position[2] > .09)
    assert.ok(placed.plan.position[2] < -.09 && Math.abs(placed.plan.position[1] - 1.55) < .001)
    const pose = { camera: [1.08, 1.61, -3.15], target: [0, 1.45, 0], quality: 'high' }
    await view(placed.reverse, pose)
    const reflectedCatalogPixels = await p.evaluate(`(() => {
      const runtime = renderHarness.post.reflections;
      const gl = renderer.getContext(), pixels = new Uint8Array(1280 * 960 * 4);
      const countRed = () => {
        gl.readPixels(0, 0, 1280, 960, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let count = 0;
        for (let i=0; i<pixels.length; i+=4) if (pixels[i]>100 && pixels[i]>1.65*pixels[i+1] && pixels[i]>1.65*pixels[i+2]) count++;
        return count;
      };
      const withMirror = countRed();
      runtime.setRoot(null); window.draw();
      const withoutMirror = countRed();
      runtime.setRoot(group); window.draw();
      return withMirror - withoutMirror;
    })()`)
    if (output) await p.screenshot(join(output, 'mirror-catalog-wall.png'))
    assert.ok(reflectedCatalogPixels > 60, `物品库方镜的倒影像素 ${reflectedCatalogPixels}`)

    const legacy = structuredClone(placed.reverse)
    const frame = legacy.geometry.elements.find(element => element.id === 'catalog_mirror_frame')
    const glass = legacy.geometry.elements.find(element => element.id === 'catalog_mirror_glass')
    frame.position = [0, 1.45, -.095]
    glass.position = [0, 1.45, -.073]
    frame.rotation = glass.rotation = [0, 0, 0]
    glass.material = 'item_mirror_rect_glass'
    legacy.materials[glass.material] = rect.materials.glass
    const upgraded = await p.evaluate(`(async () => (await import('/src/wild/catalogMirrorCompatibility.ts')).upgradePlacedCatalogMirrors(${JSON.stringify(legacy)}))()`)
    const upgradedGlass = upgraded.geometry.elements.find(element => element.id === 'catalog_mirror_glass')
    assert.equal(upgraded.materials[upgradedGlass.material].planarReflection, 'front')
    assert.equal(upgraded.materials.item_mirror_rect_glass.materialClass, 'glass')
    assert.ok(upgradedGlass.position[2] < -.09)
    await view(upgraded, pose)
    assert.equal(await p.evaluate('scene.children.filter(o=>o.visible && o.userData.planarReflectionOverlay).length'), 1)
    console.log('PASS 内置方镜贴墙转向、2D 放置、真实反射及旧场景兼容', reflectedCatalogPixels)

    if (output && examplePath) {
      const example = JSON.parse(await readFile(examplePath, 'utf8'))
      assert.ok(example.geometry.elements.some(element => example.materials[element.material]?.planarReflection))
      const result = await view(example, { camera: [36, 19, -33], target: [0, 4.3, 0], quality: 'high' })
      await p.screenshot(join(output, 'villa-lighting.png'))
      console.log(`PASS ${example.meta.name} 精细档渲染，${result.meshes} 个网格`)
    }
    assert.deepEqual(p.errors, [])
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
