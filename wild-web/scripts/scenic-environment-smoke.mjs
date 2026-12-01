import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

const output = process.argv[2] || '../.workbuddy/scenic-environment'
const blueprint = JSON.parse(await readFile(process.env.SCENIC_BLUEPRINT || 'scripts/fixtures/presentation.json','utf8'))
const server = await createServer({root:fileURLToPath(new URL('..',import.meta.url)),
  server:{host:'127.0.0.1',port:5190,strictPort:true},logLevel:'error'})
let browser
try {
  await mkdir(output,{recursive:true})
  await server.listen()
  browser = await launchEditorBrowser('http://127.0.0.1:5190/scripts/presentation-preview.html')
  const p = browser.page
  await p.wait('window.ready')
  await p.evaluate(`(async()=>{
    const {updateWorldEffectState}=await import('/src/renderer/worldEffectRuntime.ts');
    const {updateWorldEnvironmentState,updateWorldRenderingState}=await import('/src/renderer/worldEnvironmentRuntime.ts');
    updateWorldEffectState({clouds:false,ripples:false});updateWorldRenderingState({weatherEnabled:false});updateWorldEnvironmentState({timeOfDay:12});
    window.presentationTest.render.entranceEnabled=false;
    await window.presentationTest.scene.loadBlueprint(${JSON.stringify(blueprint)});
    const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
    s.finishEntrance();s.cameraPresetId='corner';s.qualityLevel='high';s.timeOfDay='day';
    s.frameCameraToBounds(s.sceneBoundsCenter,s.sceneBoundsSize);s.applyQualityPreset();s.applyTimePreset(true);
    await s.environmentRuntime.waitForPhotographicSky();s.environmentRuntime.flush();
  })()`)
  const rows = []
  for (const preset of ['meadow','desert','alpine','autumn']) {
    const row = await p.evaluate(`(async()=>{
      const {nextTick}=await import('/node_modules/.vite/deps/vue.js');
      const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
      const start=performance.now();s.environmentPresetId=${JSON.stringify(preset)};s.rebuildBuiltInEnvironment();const rebuildMs=performance.now()-start;
      s.applyTimePreset(true);s.applyViewMode();await nextTick();
      await s.environmentRuntime.waitForPhotographicSky();s.environmentRuntime.flush();
      const children=[...s.builtInEnvironment.children];s.rebuildBuiltInEnvironment();
      const reused=children.every((child,i)=>child===s.builtInEnvironment.children[i]);
      s.scene.updateMatrixWorld(true);s.markShadowsDirty();s.postProcessing.render();s.postProcessing.render();
      const samples=[],gl=s.renderer.getContext(),pixel=new Uint8Array(4);
      for(let i=0;i<12;i++){
        s.renderer.info.reset();const start=performance.now();s.postProcessing.render();const submit=performance.now()-start;
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        samples.push({submitMs:submit,completeMs:performance.now()-start,calls:s.renderer.info.render.calls,triangles:s.renderer.info.render.triangles});
      }
      return {preset:${JSON.stringify(preset)},rebuildMs,objects:children.length,reused,samples,memory:{...s.renderer.info.memory},
        ratio:s.renderer.getPixelRatio(),samplesMsaa:s.postProcessing.composer.renderTarget1.samples,
        skyReady:s.environmentRuntime.photographicSkyHighResolutionReady,programs:s.renderer.info.programs.length};
    })()`)
    await p.screenshot(output+'/'+preset+'.png')
    await p.evaluate(`(async()=>{
      const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
      s.cameraPresetId='human';s.frameCameraToBounds(s.sceneBoundsCenter,s.sceneBoundsSize);s.markShadowsDirty();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    })()`)
    await p.screenshot(output+'/'+preset+'-human.png')
    await p.evaluate(`(()=>{const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
      s.cameraPresetId='corner';s.frameCameraToBounds(s.sceneBoundsCenter,s.sceneBoundsSize)})()`)
    rows.push(row)
  }
  const contracts = await p.evaluate(`(async()=>{
    const T=await import('/node_modules/.vite/deps/three.js');
    const {populateScenicEnvironment}=await import('/src/renderer/scenicEnvironment.ts');
    const check=(ok,message)=>{if(!ok)throw Error(message)},ray=new T.Raycaster(),matrix=new T.Matrix4(),origin=new T.Vector3();
    let groups=0,surfaceContacts=0;
    const signatures=[];
    for(const extent of [4,16,64])for(const preset of ['meadow','desert','alpine','autumn']){
      const group=new T.Group();populateScenicEnvironment(group,preset,extent);group.updateMatrixWorld(true);groups++;
      const terrain=group.getObjectByName('ScenicTerrain');check(!!terrain,'缺少连续地形');
      group.traverse(object=>{if(!object.isMesh)return;
        for(const attr of Object.values(object.geometry.attributes))check(attr.array.every(Number.isFinite),'生成了非有限几何数据');
        if(object.isInstancedMesh)check(object.instanceMatrix.array.every(Number.isFinite),'实例变换非法');
      });
      const grass=group.getObjectByName('ScenicGrass');
      if(grass)for(const index of [0,100,500,1000]){
        grass.getMatrixAt(index,matrix);origin.setFromMatrixPosition(matrix);const expectedY=origin.y;
        origin.y+=1000;ray.set(origin,new T.Vector3(0,-1,0));const hit=ray.intersectObject(terrain)[0];
        check(!!hit&&Math.abs(expectedY-hit.point.y-.003)<.003,'草簇未落到实际地形三角面');surfaceContacts++;
      }
      if(extent===16&&preset==='meadow'){
        const another=new T.Group();populateScenicEnvironment(another,preset,extent);
        for(let i=0;i<group.children.length;i++){
          const a=group.children[i],b=another.children[i];
          for(const key of ['position','normal','color']){
            const first=a.geometry.getAttribute(key)?.array,second=b.geometry.getAttribute(key)?.array;
            if(first)check(first.length===second.length&&first.every((v,j)=>v===second[j]),'重建后的几何或颜色不稳定');
          }
          if(a.isInstancedMesh)check(a.instanceMatrix.array.every((v,j)=>v===b.instanceMatrix.array[j]),'重建后的布局不稳定');
        }
        signatures.push('geometry/colors/instances exact');
        another.traverse(o=>{if(o.isMesh){if(o.isInstancedMesh)o.dispose();o.geometry.dispose();o.material.dispose()}});
      }
      group.traverse(o=>{if(o.isMesh){if(o.isInstancedMesh)o.dispose();o.geometry.dispose();o.material.dispose()}});
    }
    return {groups,surfaceContacts,deterministic:signatures};
  })()`)
  const weather = await p.evaluate(`(async()=>{
    const {updateWorldEffectState}=await import('/src/renderer/worldEffectRuntime.ts');
    const {updateWorldEnvironmentState,updateWorldRenderingState}=await import('/src/renderer/worldEnvironmentRuntime.ts');
    const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
    s.environmentPresetId='meadow';s.rebuildBuiltInEnvironment();updateWorldRenderingState({weatherEnabled:true});
    updateWorldEnvironmentState({timeOfDay:0,rain:.8,wetness:1});updateWorldEffectState({puddles:true,ripples:true,reflections:true});
    s.timeOfDay='night';s.applyTimePreset(true);s.applyViewMode();await s.environmentRuntime.waitForPhotographicSky();s.environmentRuntime.flush();
    s.markShadowsDirty();s.postProcessing.render();s.postProcessing.render();
    return {biome:s.presentationGround.material.userData.wildGroundBiome.value,groundReceivesShadow:s.presentationGround.receiveShadow,
      overlayHidden:!s.shadowGround.visible};
  })()`)
  await p.screenshot(output+'/night-rain.png')
  assert.ok(weather.groundReceivesShadow&&weather.overlayHidden)
  const lifecycle = await p.evaluate(`(()=>{
    const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
    const geometries=new Set(),materials=new Set(),instances=[];
    s.builtInEnvironment.traverse(o=>{if(!o.isMesh)return;geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);if(o.isInstancedMesh)instances.push(o)});
    let geometryDisposals=0,materialDisposals=0,instanceDisposals=0;
    geometries.forEach(g=>g.addEventListener('dispose',()=>geometryDisposals++));materials.forEach(m=>m.addEventListener('dispose',()=>materialDisposals++));
    instances.forEach(o=>o.addEventListener('dispose',()=>instanceDisposals++));
    const oldY=s.environmentGroundY,children=[...s.builtInEnvironment.children];s.environmentGroundY+=1;s.rebuildBuiltInEnvironment();
    const moved=s.builtInEnvironment.position.y===oldY+1&&children.every((c,i)=>c===s.builtInEnvironment.children[i]);
    s.environmentGroundY=oldY;s.environmentPresetId='minimal';s.rebuildBuiltInEnvironment();s.applyTimePreset(true);s.applyViewMode();
    const result={moved,cleared:s.builtInEnvironment.children.length===0&&!s.builtInEnvironment.visible,
      minimalRestored:s.presentationGround.material.transparent&&!s.presentationGround.material.depthWrite&&!s.presentationGround.receiveShadow&&s.shadowGround.visible,
      geometries:geometries.size,geometryDisposals,materials:materials.size,materialDisposals,instances:instances.length,instanceDisposals};
    window.presentationTest.app.unmount();return result;
  })()`)
  const report={rows,contracts,weather,lifecycle,errors:p.errors}
  await writeFile(output+'/report.json',JSON.stringify(report,null,2))
  assert.deepEqual(p.errors,[])
  assert.ok(rows.every(row=>row.reused&&row.samplesMsaa===4))
  assert.ok(lifecycle.moved&&lifecycle.cleared&&lifecycle.minimalRestored)
  assert.equal(lifecycle.geometryDisposals,lifecycle.geometries)
  assert.equal(lifecycle.materialDisposals,lifecycle.materials)
  assert.equal(lifecycle.instanceDisposals,lifecycle.instances,'实例缓冲也必须释放')
  console.log(JSON.stringify({status:'PASS',rows:rows.map(({samples,...row})=>row),contracts,weather,lifecycle}))
}finally{await browser?.close();await server.close()}
