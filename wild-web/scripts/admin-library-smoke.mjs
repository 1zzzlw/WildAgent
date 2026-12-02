// 清空日志只在 editor_smoke_server 的一次性业务库中验证。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launchEditorBrowser } from './editor-browser.mjs'

const origin = 'http://127.0.0.1:5178'
const fixture = '/api/editor-smoke-storage/'
assert.equal((await fetch(origin + '/api/editor-smoke-info').then(r => r.json())).redis, 'fakeredis')
assert.equal((await fetch(origin + fixture.slice(0, -1))).status, 200)
const api = (path, method = 'GET', data, cookie, headers = {}) => fetch(origin + path, {
  method, headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }), ...headers },
  body: data === undefined ? undefined : JSON.stringify(data),
})
async function login(name) {
  const response = await api('/api/auth/login', 'POST', { email: name + '@example.com', password: '123456' })
  assert.equal(response.status, 200)
  return response.headers.get('set-cookie').split(';')[0]
}
const admin = await login('zlw'), member = await login('lxw')
const library = '/api/admin/blueprints', logs = '/api/admin/logs'
const token = crypto.randomUUID().slice(0, 8)
const sid = 'session_' + token
const filenames = [sid + '_a.wild', sid + '_b.wild', token + '.wild']
const model = JSON.parse(await readFile(new URL('./fixtures/presentation.json', import.meta.url)))
for (const [index, filename] of filenames.entries()) {
  model.meta.name = ['中庭住宅', '庭院扩建', '独立展馆'][index] + ' ' + token
  assert.equal((await api(fixture + filename, 'PUT', model, admin)).status, 200)
}
const category = (await api('/api/building-categories', 'GET', undefined, admin).then(r => r.json()))[0]
const classify = (names, id, cookie = admin) => api(library + '/classify', 'POST', { filenames: names, category_id: id }, cookie)
const remove = (names, cookie = admin) => api(library + '/delete', 'POST', { filenames: names }, cookie)
const query = async (filter = '') => (await api(library + '?query=' + token + filter, 'GET', undefined, admin).then(r => r.json())).items
assert.equal((await classify(filenames, category.id, member)).status, 403)
assert.equal((await remove(filenames, member)).status, 403)
assert.equal((await api(logs, 'DELETE', undefined, member)).status, 403)
assert.equal((await api(library + '/' + filenames[1], 'PATCH', { locked: true }, admin)).status, 200)
assert.equal((await remove(filenames)).status, 423)
assert.equal((await classify(filenames, category.id)).status, 423)
assert.equal((await query('&category_id=0')).length, 3)
assert.equal((await classify([filenames[0]], category.id)).status, 200)
assert.equal((await classify([filenames[0]], null)).status, 200)
assert.equal((await api(library + '/' + filenames[1], 'PATCH', { locked: false }, admin)).status, 200)
assert.equal((await remove([filenames[0], 'gone.wild'])).status, 404)
assert.equal((await classify(filenames, 2147483647)).status, 400)

const browser = await launchEditorBrowser(origin + '/admin/categories')
const p = browser.page
const [name, value] = admin.split('=')
const dom = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const click = async selector => { await p.wait(dom(selector) + '?.checkVisibility() && !' + dom(selector) + '.disabled'); await p.click(selector) }
async function fill(selector, value) {
  await p.wait(dom(selector) + '?.checkVisibility()')
  await p.evaluate(`(() => {const el=${dom(selector)};el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
}
try {
  await p.send('Network.setCookie', { name, value, url: origin })
  await p.send('Page.navigate', { url: origin + '/admin/categories' })
  await fill('.building-categories input[type=search]', category.name)
  await p.wait('document.querySelectorAll(".category-rows li").length===1')
  await click('.category-rows a')
  await p.wait('location.search.includes("category_id=") && !!document.querySelector(".admin-selection")')
  await p.send('Page.navigate', { url: origin + '/admin/blueprints' })
  const section = 'section[aria-label="蓝图列表"]'
  await fill(section + ' input[type=search]', token)
  await click(section + ' form .primary')
  await p.wait('document.querySelectorAll(".blueprint-title").length===3')
  await click('.admin-selection input')
  // 取消一份同会话蓝图，验证修改的粒度确实是单个文件。
  await click('input[type=checkbox][value="' + filenames[1] + '"]')
  await click('.admin-selection .admin-link')
  await fill('.el-dialog .admin-form select', String(category.id))
  await click('.el-dialog button.primary')
  await p.wait(`[...document.querySelectorAll('td[data-label="分类"]')].filter(cell => cell.textContent.trim() === ${JSON.stringify(category.name)}).length === 2`)
  assert.deepEqual((await query('&category_id=' + category.id)).map(item => item.filename).sort(), [filenames[0], filenames[2]].sort())
  await p.wait('!document.querySelector(".el-message") && !document.querySelector(".el-overlay")?.checkVisibility()')
  await p.screenshot('../.workbuddy/admin-library/蓝图管理.png')
  await p.resize(390, 844)
  await p.wait('document.querySelector(".admin-main").getBoundingClientRect().right <= innerWidth')
  await p.screenshot('../.workbuddy/admin-library/蓝图管理-手机.png')
  await p.resize(1440, 1000)
  await click('.admin-selection input')
  await click('.admin-selection .danger')
  await click('.el-message-box .el-button--primary')
  await p.wait('document.querySelectorAll(".blueprint-title").length===0')
  assert.equal((await query()).length, 0)

  const pageNames = Array.from({ length: 21 }, (_, index) => token + '-page-' + index + '.wild')
  for (const filename of pageNames) {
    assert.equal((await api(fixture + filename, 'PUT', model, admin)).status, 200)
  }
  await fill(section + ' select', '0')
  await click(section + ' form .primary')
  await p.wait('document.querySelector(".admin-pagination").textContent.includes("共 21 条")')
  await click('.admin-pagination button:last-child')
  await p.wait('document.querySelector(".admin-pagination").textContent.includes("第 2 / 2 页")')
  await click('.admin-selection input')
  await click('.admin-selection .admin-link')
  await fill('.el-dialog .admin-form select', String(category.id))
  await click('.el-dialog button.primary')
  await p.wait('document.querySelector(".admin-pagination").textContent.includes("共 20 条 · 第 1 / 1 页")')

  const replayFile = '/api/scenes/session_' + token + '_replay.wild'
  const operationId = { 'X-Operation-Id': token }
  const save = data => api(replayFile, 'PUT', data, member, operationId)
  assert.equal((await save(model)).status, 200)
  const accountUsage = async () => (await api('/api/auth/session', 'GET', undefined, member).then(r => r.json())).usage.operations
  const beforeClear = await accountUsage()
  await p.send('Page.navigate', { url: origin + '/admin/logs' })
  await click('.admin-row-actions .danger')
  await click('.el-message-box .el-button--primary')
  await p.wait('[...document.querySelectorAll(".el-message")].some(el=>el.textContent.includes("已删除这条记录"))')
  await click('.admin-card-heading .danger')
  await click('.el-message-box .el-button--primary')
  await p.wait('document.querySelector(".admin-empty")?.textContent.includes("暂无")')
  assert.equal((await api(logs, 'GET', undefined, admin).then(r => r.json())).total, 0)
  assert.equal((await save(model)).status, 200)
  assert.equal((await save({ ...model, meta: { ...model.meta, name: '冲突版本' } })).status, 409)
  assert.deepEqual(await accountUsage(), beforeClear)
  assert.deepEqual(p.errors, [])
  console.log('PASS 分类查询、同会话和独立蓝图逐文件分类、批量删除回滚、日志删除和清空、权限及桌面/手机后台')
} finally { await browser.close() }
