import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

// 使用真实组件、Store 和 Worker；仅将编辑持久化替换为离线成功应答。
const server = await createServer({
  root:fileURLToPath(new URL('..',import.meta.url)),
  server:{host:'127.0.0.1',port:5187,strictPort:true},
})
let browser
try {
  await server.listen()
  browser = await launchEditorBrowser('http://127.0.0.1:5187/scripts/presentation-preview.html')
  const p = browser.page
  await p.wait('window.ready')
  const result = await p.evaluate(`(async()=>{
    const {createApp,nextTick}=await import('/node_modules/.vite/deps/vue.js');
    const {agentBridge}=await import('/src/agent/agentBridge.ts');
    const {useAuthStore}=await import('/src/stores/authStore.ts');
    const {useHistoryStore}=await import('/src/stores/historyStore.ts');
    const {reconstructWildEntity}=await import('/src/renderer/wildCoreAdapter.ts');
    const {clearReconstructionCache}=await import('/src/renderer/reconstructionClient.ts');
    const check=(ok,message)=>{if(!ok)throw Error(message)};
    const {scene:store,pinia}=window.presentationTest;
    useAuthStore(pinia).user.identity=2;
    agentBridge.syncBlueprintToBackend=async()=>true;
    agentBridge.fetchSessionList=async()=>({items:[],next_cursor:null});
    const source=await fetch('/scripts/fixtures/presentation.json').then(r=>r.json());
    check(await store.loadBlueprint(source),'导入失败');await nextTick();
    const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;
    const base=s.sceneGroup.getObjectByName('base');
    const compare=async()=>{
      const actual=store.reconstructed,expected=await reconstructWildEntity(store.document.blueprint);
      check(actual.meshes.length===expected.meshes.length,'Worker 网格数量改变');
      for(let i=0;i<actual.meshes.length;i++){
        const a=actual.meshes[i],b=expected.meshes[i];
        for(const field of ['geometry','indices','normals','uvs','vertexColors']){
          check(!!a[field]===!!b[field],'缺少属性 '+field);
          if(a[field])check(a[field].length===b[field].length&&a[field].every((v,j)=>Object.is(v,b[field][j])),'属性不一致 '+field);
        }
        for(const field of ['transform','materialRef','interaction'])check(JSON.stringify(a[field])===JSON.stringify(b[field]),'元信息不一致 '+field);
      }
      for(const field of ['materialParams','diagnostics','validationIssues','boundingBox'])check(JSON.stringify(actual[field])===JSON.stringify(expected[field]),'结果不一致 '+field);
    };
    await compare();
    const patch=async operations=>{
      check(await store.applyPatch({type:'scene_patch',patch_id:crypto.randomUUID(),base_revision:store.document.revision,
        source:'user',mode:'apply',requires_confirmation:false,operations}),'编辑失败');await nextTick();await compare();
    };
    await patch([{op:'update_component',id:'window',changes:{width:.8}}]);
    check(base&&s.sceneGroup.getObjectByName('base')===base,'无关网格未保留');
    await patch([{op:'update_element',id:'wall',changes:{to:[3,3,0]}}]);
    await patch([{op:'upsert_material',name:'cream',material:{...source.materials.cream,baseColor:[.3,.4,.5],roughness:.3}}]);
    const history=useHistoryStore(pinia),edited=JSON.stringify(store.document.blueprint);
    check(await store.restoreBlueprint(history.undo().before),'撤销失败');await compare();
    check(await store.restoreBlueprint(history.redo().after),'重做失败');await compare();
    check(JSON.stringify(store.document.blueprint)===edited,'重做未恢复编辑结果');
    clearReconstructionCache();check(await store.reconstruct(),'清空缓存后重建失败');await compare();

    const {default:AIChatPanel}=await import('/src/components/panels/AIChatPanel.vue');
    const {default:ElementPlus}=await import('/node_modules/.vite/deps/element-plus.js');
    const host=document.createElement('div');document.body.append(host);
    const app=createApp(AIChatPanel);app.use(pinia);app.use(ElementPlus);app.mount(host);await nextTick();
    const chat=host.querySelector('.ai-chat-panel').__vueParentComponent.setupState;
    await nextTick();chat.agentStore.session.messages=[];chat.clearMarkdownCache();
    let parses=0;const render=chat.md.render.bind(chat.md);
    chat.md.render=(...args)=>{parses++;return render(...args)};
    chat.agentStore.session.messages=Array.from({length:350},(_,i)=>({id:'m'+i,role:'agent',timestamp:Date.now(),
      content:'历史消息 '+i+' **加粗**\\n\\n'+String.fromCharCode(96).repeat(3)+'json\\n{"n":'+i+'}\\n'+String.fromCharCode(96).repeat(3)}));
    await nextTick();check(parses===350,'历史消息首次解析次数不符');
    const last=chat.agentStore.session.messages[349];
    for(let i=0;i<20;i++){last.content+=' 新内容';await nextTick()}
    check(parses===370,'流式追加重新解析了未变的历史消息');
    const streamingParses=parses;
    const html=host.querySelectorAll('.message-content')[349].innerHTML;
    const expected=document.createElement('div');expected.innerHTML=render(last.content);
    check(html===expected.innerHTML,'Markdown 输出改变');
    const unsafe={content:'<img src=x onerror=alert(1)>'};
    check(chat.renderMarkdown(unsafe)===render(unsafe.content)&&!chat.renderMarkdown(unsafe).includes('<img'),'HTML 转义改变');
    check(chat.markdownCache.get(last).content===last.content,'流式消息缓存没有替换为当前版本');
    chat.agentStore.session.messages=[];await nextTick();
    chat.agentStore.currentSessionId='cache-cleanup-test';await nextTick();
    check(!chat.markdownCache.has(last)&&!chat.markdownCache.has(unsafe),'切换会话未清空 Markdown');
    chat.renderMarkdown(last);app.unmount();check(!chat.markdownCache.has(last),'卸载未清空 Markdown');host.remove();
    window.presentationTest.app.unmount();
    return {workerEditCases:7,unrelatedMeshRetained:true,undoRedo:true,workerCacheCleared:true,
      markdown:{historyMessages:350,streamUpdates:20,parses:streamingParses,uncachedEquivalentParses:7350,htmlExact:true,currentVersionOnly:true,sessionCleanup:true,unmountCleanup:true}};
  })()`)
  await p.send('Page.navigate', {url:'http://127.0.0.1:5187/scripts/material-mechanism-preview.html'})
  await p.wait('window.ready')
  result.shadow = await p.evaluate(`(async()=>{
    const check=(ok,message)=>{if(!ok)throw Error(message)};
    const T=window.THREE;
    const elements=[{type:'primitive',id:'ground',shape:'box',position:[10,-.2,0],dimensions:[34,.4,12],material:'stone'}];
    for(const x of [0,20]){
      elements.push({type:'primitive',id:'cube'+x,shape:'box',position:[x,.6,0],dimensions:[1,1.2,1],material:'stone'});
      elements.push({type:'primitive',id:'lamp'+x,shape:'box',position:[x,3,0],dimensions:[.1,.1,.1],material:'stone',lightSource:{intensity:30,distance:5}});
    }
    await window.viewBlueprint({meta:{version:'1.0',type:'scene',name:'阴影缓存'},geometry:{elements},materials:{stone:{baseColor:[.6,.5,.4],roughness:.8,metallic:0,albedo:1,lightingCondition:'D65_noon'}}},
      {quality:'low',time:'night',camera:[0,2,5],target:[0,1,0]});
    const {renderer,camera,group,renderHarness:{fixtures}}=window;
    const lights=[];group.traverse(o=>{if(o instanceof T.PointLight)lights.push(o)});
    const first=lights[0].shadow.map;check(!!first,'没有实际分配阴影贴图');
    const move=x=>{camera.position.set(x,2,5);camera.lookAt(x,1,0);camera.updateMatrixWorld();window.draw()};
    move(20);check(!lights[0].castShadow&&lights[0].shadow.map===first,'离屏贴图未保留');
    move(0);check(lights[0].castShadow&&lights[0].shadow.map===first,'重新看到灯时未复用贴图');
    const gl=renderer.getContext(),pixels=()=>{const a=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};
    const reused=pixels();fixtures.invalidateShadows();renderer.shadowMap.needsUpdate=true;window.draw();const refreshed=pixels();
    let changedPixels=0;for(let i=0;i<reused.length;i+=4)if(reused[i]!==refreshed[i]||reused[i+1]!==refreshed[i+1]||reused[i+2]!==refreshed[i+2])changedPixels++;
    check(changedPixels===0,'复用阴影与重新绘制的画面不一致');
    fixtures.dispose();check(lights.every(l=>!l.shadow.map&&!l.shadow.mapPass),'实际阴影资源未释放');
    return {realRenderTargetReused:true,changedPixels,disposed:true};
  })()`)
  assert.deepEqual(p.errors, [])
  await mkdir('../.workbuddy/frontend-20261130', { recursive:true })
  await writeFile('../.workbuddy/frontend-20261130/browser.json', JSON.stringify({status:'PASS',...result},null,2))
  console.log(JSON.stringify({status:'PASS',...result},null,2))
} finally {
  await browser?.close()
  await server.close()
}
