import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import * as THREE from 'three'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
try {
  const { ElementGeometryCache } = await vite.ssrLoadModule('../wild-core/src/primitive/index.ts')
  const { reconstructWildEntity } = await vite.ssrLoadModule('/src/renderer/wildCoreAdapter.ts')
  const { FixtureLightingRuntime } = await vite.ssrLoadModule('/src/renderer/fixtureLightingRuntime.ts')
  const fixture = JSON.parse(await readFile('scripts/fixtures/presentation.json', 'utf8'))
  const cache = new ElementGeometryCache()
  const compare = async source => {
    const before = structuredClone(source)
    const cached = await reconstructWildEntity(source, cache)
    assert.deepEqual(cached, await reconstructWildEntity(source), '缓存不能改变网格、材质或诊断')
    assert.deepEqual(source, before, '不能修改源 WILD')
    return cached
  }
  await compare(fixture)
  const edits = [
    bp => { bp.materials.cream.roughness = .2; bp.materials.cream.baseColor = [.3,.5,.7] },
    bp => { bp.geometry.components[0].width = .8 },
    bp => { bp.geometry.elements[1].to[0] += 1 },
    bp => { bp.geometry.instances[1].position[0] += 2 },
    bp => { bp.materials.cream.surfacePattern = 'wood' },
    bp => { bp.geometry.components[0].interaction = { initiallyOpen:true } },
  ]
  for (const edit of edits) {
    const source = structuredClone(fixture)
    edit(source)
    await compare(source)
  }
  const isolated = await compare(fixture)
  isolated.meshes[0].geometry.fill(123)
  await compare(fixture)
  // 模拟 Worker 转移所有权后，缓存仍必须能再次返回未脱离的完整缓冲区。
  const transferred = await compare(fixture)
  structuredClone(transferred, { transfer: [...new Set(transferred.meshes.flatMap(mesh =>
    [mesh.geometry, mesh.indices, mesh.normals, mesh.uvs, mesh.vertexColors].filter(Boolean).map(array => array.buffer)))] })
  await compare(fixture)
  const booleanFixture = { meta:fixture.meta, materials:fixture.materials, geometry:{elements:[
    {type:'primitive',id:'body',shape:'box',dimensions:[3,3,3],material:'cream'},
    {type:'primitive',id:'cut',shape:'box',dimensions:[1,4,1],position:[0,0,0],material:'blue'},
    {type:'solid',id:'result',kind:'boolean',operation:'difference',operands:['body','cut'],material:'cream'},
  ]}}
  await compare(booleanFixture)
  booleanFixture.geometry.elements[1].position[0] = .6
  await compare(booleanFixture)
  cache.clear()
  assert.deepEqual(cache.stats, { hits:0, builds:0 })

  const bounded = new ElementGeometryCache()
  const builder = element => [{geometry:Float32Array.of(element.value),indices:new Uint32Array(),materialRef:'cream'}]
  for (let value=0; value<4097; value++) bounded.build({value},false,builder)
  bounded.build({value:4096},false,builder)
  assert.equal(bounded.stats.hits,1,'最近使用的条目必须保留')
  const builds = bounded.stats.builds
  bounded.build({value:0},false,builder)
  assert.equal(bounded.stats.builds,builds+1,'超过上限后必须淘汰旧条目')
  bounded.build({value:4096},true,builder)
  const replacement = () => [{geometry:Float32Array.of(99),indices:new Uint32Array(),materialRef:'cream'}]
  assert.equal(bounded.build({value:4096},false,replacement)[0].geometry[0],99,'替换注册的 builder 后必须失效')

  const material = fixture.materials.cream
  const many = { meta:fixture.meta, materials:{cream:material}, geometry:{elements:[]} }
  for (let i=0; i<320; i++) many.geometry.elements.push({type:'primitive', id:'p'+i, shape:'sphere',
    radius:.4, segments:24, heightSegments:16, position:[i%40,Math.floor(i/40),0], material:'cream'})
  const timedCache = new ElementGeometryCache()
  await reconstructWildEntity(many, timedCache)
  const times = {full:[], cached:[]}
  for (let i=0; i<6; i++) {
    many.materials.cream.roughness = .3 + i*.01
    for (const mode of i%2 ? ['cached','full'] : ['full','cached']) {
      const start = performance.now()
      await reconstructWildEntity(many, mode==='cached' ? timedCache : undefined)
      times[mode].push(performance.now()-start)
    }
  }
  assert.ok(timedCache.stats.hits >= 1920)

  const root = new THREE.Group(), lights = []
  for (let i=0; i<6; i++) {
    const light = new THREE.PointLight(0xffffff, 30, 3)
    light.position.set(i*20,2,0); light.userData.fixtureLight = true
    lights.push(light); root.add(light)
  }
  const runtime = new FixtureLightingRuntime(), camera = new THREE.PerspectiveCamera(45,1,.05,100)
  runtime.setRoot(root)
  let allocations = 0
  const draw = x => {
    camera.position.set(x,2,4); camera.lookAt(x,2,0); camera.updateMatrixWorld()
    runtime.update(camera,'low')
    for (const light of lights) if (light.castShadow) {
      if (!light.shadow.map) { light.shadow.map = new THREE.WebGLRenderTarget(4,4); allocations++ }
      light.shadow.needsUpdate = false
    }
    assert.ok(lights.filter(light=>light.shadow.map).length <= runtime.activeCount+2, '离屏缓存必须有界')
  }
  draw(0); const first = lights[0].shadow.map
  draw(20); draw(0)
  assert.equal(lights[0].shadow.map, first, '转头回来复用同一张阴影贴图')
  assert.equal(allocations, 2)
  for (const light of lights) light.shadow.needsUpdate = false
  runtime.invalidateShadows(new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1)))
  assert.equal(lights[0].shadow.needsUpdate, true, '人物经过的灯光需要更新阴影')
  assert.ok(lights.slice(1).every(light => !light.shadow.needsUpdate), '远处灯光应保留原有阴影')
  runtime.invalidateShadows(); runtime.update(camera,'low')
  assert.equal(lights[0].shadow.needsUpdate,true,'缓存不能掩盖几何修改')
  for (const x of [40,60,80,100]) draw(x)
  assert.equal(lights[0].shadow.map,null,'较早的离屏缓存必须被释放')
  runtime.update(camera,'high')
  assert.ok(lights.every(light=>!light.shadow.map),'质量变化必须释放包括离屏灯在内的旧尺寸贴图')
  draw(100)
  runtime.dispose()
  assert.ok(lights.every(light=>light.shadow.map===null && light.shadow.mapPass===null))
  const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]
  const report = {status:'PASS', equalityCases:edits.length+7, workerTransferIsolation:true,geometryCacheBounded:true,
    geometry:{times,fullMedianMs:median(times.full),cachedMedianMs:median(times.cached),...timedCache.stats},
    shadowRevisitAllocations:2,shadowCacheBounded:true,shadowInvalidation:true,shadowDisposal:true}
  await mkdir('../.workbuddy/frontend-20261130',{recursive:true})
  await writeFile('../.workbuddy/frontend-20261130/contracts.json',JSON.stringify(report,null,2))
  console.log(JSON.stringify(report,null,2))
} finally { await vite.close() }
