import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

// 挂载真实工作台，通过隔离的 HTTP 数据验证界面和会话切换。
const output = process.argv[2] || '../.workbuddy/editor-ui-20261201'
const sample = JSON.parse(await readFile('scripts/fixtures/presentation.json', 'utf8'))
const target = { ...sample, meta: { ...sample.meta, name: '切换目标' } }
const olderBlueprint = { ...sample, meta: { ...sample.meta, name: '跨页蓝图' } }
const primary = process.env.UI_BLUEPRINT ? JSON.parse(await readFile(process.env.UI_BLUEPRINT, 'utf8')) : sample
const sessions = [primary, target].map((blueprint, index) => ({
  session_id: `layout-${index}`, filename: `layout-${index}.wild`,
  name: blueprint.meta.name, status: 'saved', category_id: index === 0 ? 2 : 1,
  created_at: Date.now() - index * 3600000, updated_at: Date.now() - index,
}))
const olderSessions = Array.from({ length: 21 }, (_, index) => ({
  session_id: `older-${index}`, name: `历史草稿 ${index}`, status: 'draft', category_id: null,
  created_at: sessions[1].created_at - index - 1, updated_at: sessions[1].created_at - index - 1,
  elements_count: 0,
}))
Object.assign(olderSessions[20], { filename: 'older-20.wild', name: olderBlueprint.meta.name, status: 'saved' })
const allSessions = [...sessions, ...olderSessions]
let allowSave = true
let writes = 0
let guest = false
let holdLayoutTarget = false
const server = await createServer({
  logLevel: 'error', server: { host: '127.0.0.1', port: 5192, strictPort: true },
  plugins: [{ name: 'workbench-fixture', configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const { pathname: path, searchParams } = new URL(request.url, 'http://localhost')
      if (!path.startsWith('/api/')) return next()
      let payload = {}
      if (path === '/api/auth/session') payload = { id: 'layout-check', username: guest ? '访客' : 'zlw', role: guest ? 'guest' : 'editor', identity: guest ? 1 : 2 }
      else if (path === '/api/sessions') {
        const resume = searchParams.get('resume')
        const search = searchParams.get('search') || ''
        const category = searchParams.get('category_id')
        const limit = Number(searchParams.get('limit'))
        const filtered = allSessions.filter(item =>
          (item.name.includes(search) || item.session_id.includes(search))
          && (category === null || Number(category) === (item.category_id ?? 0)))
        const start = filtered.findIndex(item => item.session_id === searchParams.get('cursor')) + 1
        const items = filtered.slice(start, start + limit)
        payload = { items, next_cursor: start + limit < filtered.length ? items.at(-1).session_id : null }
        if (resume !== null) payload.resume_session = allSessions.find(session => session.session_id === resume) || sessions[0]
      }
      else if (path === '/api/building-categories') payload = [{ id: 1, name: '公共建筑' }, { id: 2, name: '居住建筑' }]
      else if (path.startsWith('/api/scenes/') && request.method === 'PUT') {
        writes++
        if (!allowSave) { response.statusCode = 503; payload = { detail: '保存失败回归' } }
      } else if (path === '/api/scenes/layout-0.wild') payload = primary
      else if (path === '/api/scenes/layout-1.wild') {
        if (holdLayoutTarget) {
          response.once('close', () => { holdLayoutTarget = false })
          return
        }
        payload = target
      }
      else if (path === '/api/scenes/older-20.wild') payload = olderBlueprint
      else if (path.endsWith('/messages') || path.endsWith('/turns')) payload = []
      else if (path.startsWith('/api/sessions/')) payload = sessions.find(session => path.endsWith(session.session_id)) || {}
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify(payload))
    })
  } }],
})

let browser
try {
  await mkdir(output, { recursive: true })
  await server.listen()
  browser = await launchEditorBrowser('http://127.0.0.1:5192/')
  const p = browser.page
  const shown = selector => `document.querySelector(${JSON.stringify(selector)})?.checkVisibility()`
  const click = async selector => {
    await p.wait(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el?.checkVisibility())return false;
      const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`)
    await p.click(selector)
  }
  const canvas = code => p.evaluate(`(async()=>{const s=document.querySelector('.canvas-viewport').__vueParentComponent.setupState;${code}})()`)
  const screenshot = async name => {
    await p.evaluate('Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).map(a=>a.finished))')
    await p.screenshot(`${output}/${name}.png`)
  }
  const exportButton = 'button[aria-label="导出"]'
  const glb = '[role="menuitem"][aria-label="导出 GLB"]'
  const wild = '[role="menuitem"][aria-label="导出 WILD"]'
  const account = 'button[aria-label$="账号菜单"]'
  const appearance = 'button[aria-label="外观设置"]'
  const appearancePanel = '.appearance-panel'
  const waitAppearance = () => p.wait(`(() => {
    const popper = document.querySelector('.appearance-popover')
    return popper?.checkVisibility() && getComputedStyle(popper).opacity === '1' && !popper.className.includes('enter-')
  })()`)
  const downloadProbe = () => p.evaluate(`(() => {
    const original = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (this.download.endsWith('.wild') || this.download.endsWith('.glb')) window.lastExport = this.download
      else original.call(this)
    }
  })()`)
  const sessionPicker = '.editor-dock button[aria-label="会话列表"]'
  const sessionList = '.dock-content .session-list-panel'
  await p.wait('document.querySelector(".save-state")?.textContent.includes("已保存")')

  await click(sessionPicker)
  await p.wait('document.querySelectorAll(".session-card").length === 20')
  await p.evaluate('document.querySelector(".dock-content").scrollTop = document.querySelector(".dock-content").scrollHeight')
  await p.wait('document.querySelectorAll(".session-card").length === 23')
  assert.equal(await p.evaluate('new Set([...document.querySelectorAll(".session-id")].map(item => item.title)).size'), 23)
  const setSearch = value => p.evaluate(`(() => {
    const input = document.querySelector('input[aria-label="搜索会话"]')
    input.value = ${JSON.stringify(value)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await setSearch('切换目标')
  await p.wait('document.querySelectorAll(".session-card").length === 1 && document.querySelector(".session-id").title === "layout-1"')
  holdLayoutTarget = true
  await click('.session-select')
  await p.wait('document.querySelector(".save-state")?.textContent === "读取会话中…"')
  await setSearch('older-20')
  await p.wait('document.querySelectorAll(".session-card").length === 1 && document.querySelector(".session-id").title === "older-20"')
  await click('.session-select')
  await p.wait('document.querySelector(".document-name")?.textContent === "跨页蓝图"')
  assert.equal(holdLayoutTarget, false, '切换会话应取消上一次蓝图下载')
  await p.evaluate('window.beforePaginationReload = true')
  await p.send('Page.reload', {})
  await p.wait('!window.beforePaginationReload && document.querySelector(".document-name")?.textContent === "跨页蓝图"')
  assert.equal(await p.evaluate('document.querySelector(".wild-editor").__vueParentComponent.setupState.workspace.openSession("layout-0")'), true)
  if (await p.evaluate(shown(sessionList))) await click('button[aria-label="场景树"]')
  console.log('PASS session pagination, cross-page search and restore outside the first page')

  const boxFixture = {
    meta: { version: '1.0', type: 'building', name: '框选回归' },
    geometry: {
      elements: [
        { id: 'ground', type: 'floor', from: [-8, -.2, -5], to: [8, 0, 5], thickness: .2, material: 'paint' },
        ...[['part-a', -.9], ['part-b', .9], ['bench', -2.6], ['far', 4]].map(([id, x]) => ({
          id, type: 'primitive', shape: 'box', dimensions: [.6, .8, .7], position: [x, .4, .8], material: 'paint',
        })),
      ],
    },
    materials: { paint: { baseColor: [.7, .45, .25], roughness: .65, metallic: 0, albedo: 1 } },
    editor: { groups: { item: { kind: 'item', name: '组合物品', sourceItemId: 'test-item', elements: ['part-a', 'part-b'] } } },
  }
  assert.equal(await canvas(`return s.sceneStore.loadBlueprint(${JSON.stringify(boxFixture)})`), true)
  await canvas(`s.finishEntrance();
    s.controls.target.set(0, 0, 0);
    s.camera.position.set(0, 9, 15);
    s.controls.update();
    s.camera.updateMatrixWorld();`)
  const mouse = (type, point, modifiers = 0) => p.send('Input.dispatchMouseEvent', {
    type, ...point, modifiers,
    ...(type === 'mouseMoved' ? { buttons: modifiers ? 1 : 0 }
      : { button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 }),
  })
  const marquee = '.viewport-selection-box'
  const gesture = async (start, end, cancel = false) => {
    // 右下往左上拖，途中松开 Alt 后仍应完成在 Alt 下发起的框选。
    await mouse('mouseMoved', start)
    assert.ok(await p.evaluate(`!!document.elementFromPoint(${start.x}, ${start.y})?.closest('.canvas-viewport canvas,.plan-canvas')`),
      `框选起点被其他界面覆盖 ${JSON.stringify(start)}`)
    await mouse('mousePressed', start, 1)
    await mouse('mouseMoved', end, 1)
    await p.wait(shown(marquee))
    if (cancel) {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', modifiers: 1 })
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', modifiers: 1 })
      await p.wait(`!(${shown(marquee)})`)
    }
    await mouse('mouseReleased', end)
    await p.wait(`!(${shown(marquee)})`)
  }
  const selected = () => canvas('return [...s.selectionStore.selectedIds].sort()')
  const threeBounds = await canvas(`
    const viewport = s.renderer.domElement.getBoundingClientRect();
    const corners = [];
    for (const id of ['part-a','bench']) {
      const bounds = s.collectElementBounds(new Set([id]));
      for (const x of [bounds.min.x,bounds.max.x]) for (const y of [bounds.min.y,bounds.max.y]) for (const z of [bounds.min.z,bounds.max.z]) {
        const point = s.sceneBoundsCenter.clone().set(x,y,z).project(s.camera);
        corners.push([viewport.left +(point.x+1)*viewport.width/2,viewport.top+(1-point.y)*viewport.height/2]);
      }
    }
    return { start: { x:Math.max(...corners.map(point=>point[0]))+10, y:Math.max(...corners.map(point=>point[1]))+10 },
      end: { x:Math.min(...corners.map(point=>point[0]))-10, y:Math.min(...corners.map(point=>point[1]))-10 } };
  `)
  const cameraBefore = await canvas('return s.camera.position.toArray()')
  await gesture(threeBounds.start, threeBounds.end)
  assert.deepEqual(await selected(), ['bench', 'part-a', 'part-b'])
  assert.deepEqual(await canvas('return s.camera.position.toArray()'), cameraBefore)
  const farPoint = await canvas(`
    const bounds = s.collectElementBounds(new Set(['far']));
    const point = bounds.getCenter(s.sceneBoundsCenter.clone()).project(s.camera);
    const r = s.renderer.domElement.getBoundingClientRect();
    return { x:r.left+(point.x+1)*r.width/2, y:r.top+(1-point.y)*r.height/2 };
  `)
  await mouse('mousePressed', farPoint)
  await mouse('mouseReleased', farPoint)
  assert.deepEqual(await selected(), ['far'])
  await gesture(threeBounds.start, threeBounds.end, true)
  assert.deepEqual(await selected(), ['far'])

  await click('button[aria-label="2D 平面图"]')
  await p.wait(shown('.plan-items [data-plan-id="part-a"]'))
  const twoBounds = await p.evaluate(`(() => {
    const bounds = ['part-a','bench'].map(id => document.querySelector('[data-plan-id="'+id+'"]').getBoundingClientRect());
    return { start:{x:Math.max(...bounds.map(r=>r.right))+10,y:Math.max(...bounds.map(r=>r.bottom))+10},
      end:{x:Math.min(...bounds.map(r=>r.left))-10,y:Math.min(...bounds.map(r=>r.top))-10} };
  })()`)
  await gesture(twoBounds.start, twoBounds.end)
  assert.deepEqual(await selected(), ['bench', 'part-a', 'part-b'])
  assert.equal(writes, 0)
  await click('button[aria-label="快捷键帮助"]')
  await p.wait('[...document.querySelectorAll(".shortcut-list dt")].some(item => item.textContent === "Alt + 左键拖动")')
  await p.click('.el-dialog__headerbtn')
  await p.wait('!document.querySelector(".shortcut-list")?.checkVisibility()')
  await click('button[aria-label="3D 模型"]')
  assert.equal(await p.evaluate('document.querySelector(".wild-editor").__vueParentComponent.setupState.workspace.openSession("layout-0")'), true)
  await click('button[aria-label="场景树"]')
  console.log('PASS Alt+left drag in 2D and 3D, grouped selection, cancellation and shortcuts help')

  await canvas("s.finishEntrance();s.applyTimePreset(true);s.renderPanel.requestPreset({type:'camera',value:'corner'})")
  await canvas("s.renderPanel.requestPreset({type:'environment',value:'desert'})")
  await canvas('await s.environmentRuntime.waitForPhotographicSky();s.environmentRuntime.flush()')
  assert.equal(await p.evaluate('document.documentElement.dataset.theme'), 'dark')
  assert.equal(await p.evaluate('document.querySelectorAll(".rail-group").length'), 3)
  assert.ok(await p.evaluate(shown('.rail-stats')))
  await p.wait('!document.querySelector(".el-notification")')
  await screenshot('desktop')

  await downloadProbe()
  await click(exportButton)
  await p.wait(`${shown(wild)} && document.querySelector(${JSON.stringify(exportButton)}).getAttribute('aria-expanded') === 'true'`)
  await click(wild)
  await p.wait('window.lastExport?.endsWith(".wild")')
  await p.wait(`!(${shown(glb)})`)
  console.log('PASS file menu and WILD export')
  await click(account)
  await p.wait('[...document.querySelectorAll("[role=menuitem]")].some(el => el.checkVisibility() && el.textContent.includes("管理后台"))')
  await screenshot('account')
  await click(account)
  await click(sessionPicker)
  await p.wait('!document.querySelector(".el-message")')
  await click(appearance)
  await waitAppearance()
  await screenshot('appearance-dark')
  const modeButton = index => '.appearance-panel .modes button:nth-child(' + index + ')'
  await click(modeButton(1))
  assert.equal(await p.evaluate('document.documentElement.dataset.theme'), 'light')
  await screenshot('appearance-light')
  await click(modeButton(3))
  const emulate = value => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] })
  await emulate('dark')
  await p.wait('document.documentElement.dataset.theme === "dark"')
  await emulate('light')
  await p.wait('document.documentElement.dataset.theme === "light"')
  await click('button[aria-label="强调色 #91D2B2"]')
  await p.evaluate(`(() => {
    for (const [label, value] of [['面板不透明度','97'],['背景模糊','0'],['自选强调色','#224477']]) {
      const input = document.querySelector('input[aria-label="' + label + '"]')
      input.value = value; input.dispatchEvent(new Event('input', { bubbles:true }))
    }
  })()`)
  await p.send('Page.reload')
  await p.wait(shown(appearance))
  await click(appearance)
  await p.wait(shown(appearancePanel))
  assert.deepEqual(await p.evaluate(`[document.documentElement.dataset.theme,document.querySelector('.custom-color .hex').value,
    ...Array.from(document.querySelectorAll('.adjustment output'), el=>el.textContent),getComputedStyle(document.querySelector('.editor-dock')).backdropFilter]`),
    ['light', '#224477', '97%', '0 px', 'none'])
  await p.evaluate(`(() => {
    const hex = document.querySelector('.custom-color .hex')
    hex.value = '8e64bb'
    hex.dispatchEvent(new Event('change'))
    if (hex.value !== '#8E64BB') throw Error('有效色值未生效')
    hex.value = 'zzz'
    hex.dispatchEvent(new Event('change'))
    if (hex.value !== '#8E64BB') throw Error('无效色值没有回退')
  })()`)
  await click('.appearance-panel .reset')
  await p.wait('document.documentElement.dataset.theme === "dark"')
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await p.wait(`!(${shown(appearancePanel)}) && document.activeElement.matches('${appearance}')`)
  await downloadProbe()
  await click('button[aria-label="场景树"]')
  await p.wait('!document.querySelector(".el-message")')
  await click('button[aria-label="保存到服务器"]')
  await p.wait('[...document.querySelectorAll(".el-message--success")].some(el=>el.textContent.includes("已保存到服务器"))')
  assert.ok(writes > 0)

  const sessionOption = '.session-select:not([aria-current="true"])'
  await click('button[aria-label="2D 平面图"]')
  await canvas(`const {createPatch} = await import('/src/wild/scenePatch.ts');
    return s.sceneStore.applyPatch(createPatch(s.sceneStore.document.revision,
      [{op:'add_element',element:{id:'draft-reload-probe',type:'primitive',shape:'box',position:[0,s.planEditor.baseY,0],dimensions:[1,1,1]}}],
      'user',false,'本地草稿回归'))`)
  assert.ok(await p.evaluate(shown('[data-plan-id="draft-reload-probe"]')))
  if (!await p.evaluate(shown(sessionList))) await click(sessionPicker)
  await p.wait(shown(sessionList))
  assert.equal(await p.evaluate('document.querySelector(".dock-header h1").textContent.trim()'), '会话列表')
  assert.ok(!await p.evaluate(shown('.scene-tree')))
  assert.equal(await p.evaluate('document.querySelector(".session-list-panel").closest("[role=dialog]") === null'), true)
  allowSave = false
  await p.wait(shown('.session-save-notice'))
  await screenshot('session')
  const writesBeforeSwitch = writes
  await click(sessionOption)
  await p.wait('document.querySelector(".document-name").textContent==="切换目标"')
  await p.wait('document.querySelector(".session-active .session-name")?.textContent === "切换目标"')
  assert.equal(writes, writesBeforeSwitch)
  await click(sessionOption)
  await p.wait('document.querySelector(".save-state")?.textContent === "本地草稿"')
  await p.evaluate('window.beforeDraftReload = true')
  await p.send('Page.reload')
  await p.wait('!window.beforeDraftReload && document.querySelector(".save-state")?.textContent === "本地草稿"')
  await downloadProbe()
  assert.equal(await canvas('return s.sceneStore.document.blueprint.geometry.elements.some(item=>item.id==="draft-reload-probe")'), true)
  await click('button[aria-label="保存到服务器"]')
  await p.wait('!!document.querySelector(".el-message--error")')
  assert.equal(await canvas('return s.sceneStore.document.dirty'), true)
  allowSave = true
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 's', code: 'KeyS', modifiers: 2 })
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', modifiers: 2 })
  await p.wait('document.querySelector(".save-state")?.textContent === "已保存"')
  if (!await p.evaluate(shown(sessionList))) await click(sessionPicker)
  await p.wait(shown(sessionList))
  await click(sessionOption)
  await p.wait('document.querySelector(".document-name").textContent==="切换目标"')
  await click('button[aria-label="场景树"]')
  await p.wait(`!(${shown(sessionList)})`)
  await p.wait('!document.querySelector(".el-message")')
  await click(exportButton)
  await p.wait(shown(glb))
  await screenshot('export')
  await click(glb)
  await p.wait('window.lastExport?.endsWith(".glb")', 60000)
  console.log('PASS theme, local draft recovery, manual save and GLB export')

  await click('button[aria-label="隐藏侧栏"]')
  assert.equal(await p.evaluate(shown('.editor-dock')), false)
  await click('button[aria-label="显示侧栏"]')
  await click('button[aria-label="视口"]')
  await click('button[aria-label="场景环境"]')
  await click('button[aria-label="场景环境：雪山"]')
  await p.wait('document.querySelector("button[aria-label=\'场景环境：雪山\']").getAttribute("aria-pressed")==="true"')
  await screenshot('viewport')
  await click('button[aria-label="收起视口工具"]')
  await click('button[aria-label="剖切预览"]')
  await click('button[aria-label="切换水平剖切"]')
  assert.equal(await canvas('return s.renderPanel.sectionEnabled'), true)
  await click('button[aria-label="切换水平剖切"]')
  await click('button[aria-label="渲染面板"]')
  await click('button[aria-label="渲染信息"]')
  assert.ok(await p.evaluate(shown('.render-control-root')))
  const flightToggle = 'button[aria-label="摄像机模式"]'
  await click(flightToggle)
  assert.equal(await canvas('return s.uiStore.flightCameraActive && !s.controls.enabled'), true)
  assert.equal(await p.evaluate(shown('.editor-dock')), false)
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' })
  await p.wait(`${shown('.editor-dock')} && document.querySelector(${JSON.stringify(flightToggle)}).getAttribute('aria-pressed')==='false'`)
  assert.equal(await canvas('return s.controls.enabled'), true)
  await click('button[aria-label="人物漫游"]')
  await p.wait('document.querySelector(".roaming-launch")?.getAttribute("aria-pressed")==="true"')
  assert.equal(await p.evaluate(shown('.editor-dock')), false)
  await canvas('if(document.pointerLockElement)document.exitPointerLock()')
  await p.wait('!document.pointerLockElement')
  await click('button[aria-label="人物漫游"]')
  assert.ok(await p.evaluate(shown('.editor-dock')))
  await click('button[aria-label="渲染界面全屏"]')
  await p.wait('!!document.querySelector(".viewport-focused")')
  assert.equal(await p.evaluate(shown('.editor-header')), false)
  await click('button[aria-label="退出渲染全屏"]')
  await p.wait('!document.querySelector(".viewport-focused")')

  await p.resize(375, 812)
  assert.ok(await p.evaluate(`document.querySelector('.viewport-tools').getBoundingClientRect().top >= document.querySelector('.editor-header').getBoundingClientRect().bottom`))
  await click(appearance)
  await p.wait(shown(appearancePanel))
  assert.ok(await p.evaluate('document.querySelector(".appearance-panel").getBoundingClientRect().right <= innerWidth'))
  await waitAppearance()
  await screenshot('appearance-mobile')
  await click(appearance)
  const collapse = 'button[aria-label="收起左侧面板"]'
  if (await p.evaluate(shown(collapse))) await click(collapse)
  await click('button[aria-label="视口"]')
  await click('button[aria-label="场景环境"]')
  assert.ok(await p.evaluate(`[...document.querySelectorAll('.editor-header button,.tool-panel button,.viewport-operations button')]
    .filter(el=>el.checkVisibility()).every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1})`))
  assert.ok(await p.evaluate(`[...document.querySelectorAll('.viewport-operations button')].every(el=>{
    const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})`), '窄屏的设置面板不能遮挡漫游与全屏')
  await screenshot('mobile')
  await click(sessionPicker)
  await p.wait(shown(sessionList))
  assert.equal(await p.evaluate(`(() => {
    const panel = document.querySelector('.dock-panel').getBoundingClientRect()
    return panel.left >= 0 && panel.right <= innerWidth
  })()`), true)
  await click('button[aria-label="收起当前面板"]')
  await p.wait(`!(${shown(sessionList)})`)
  await p.send('Page.navigate', { url: 'http://127.0.0.1:5192/admin/settings' })
  await p.wait(shown('.admin-layout .appearance-trigger'))
  await p.evaluate('document.querySelector(".appearance-trigger").focus()')
  const pressKey = async key => {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key })
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key })
  }
  await pressKey('Enter')
  await waitAppearance()
  await p.wait('document.activeElement.closest(".appearance-panel") !== null')
  await click(modeButton(1))
  await pressKey('Escape')
  await p.wait(`!(${shown(appearancePanel)}) && document.activeElement.matches('${appearance}')`)
  guest = true
  await p.send('Page.navigate', { url: 'http://127.0.0.1:5192/' })
  await p.wait(shown('.editor-header'))
  assert.equal(await p.evaluate('document.documentElement.dataset.theme'), 'light')
  assert.ok(!await p.evaluate(shown('button[aria-label="保存到服务器"]')))
  assert.ok(await p.evaluate(shown(sessionPicker)))
  await click(exportButton)
  await p.wait(shown(glb))
  assert.ok(!await p.evaluate(shown(wild)))
  assert.deepEqual(p.errors, [])
  const report = { status: 'PASS', writes, desktop: true, mobileWidth: 375, guest: true, appearance: true, adminKeyboard: true, errors: p.errors }
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} catch (error) {
  if (browser) {
    await browser.page.screenshot(`${output}/failure.png`)
    console.error('请求次数', writes, await browser.page.evaluate('document.querySelector(".save-state")?.textContent'), browser.page.errors)
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}
