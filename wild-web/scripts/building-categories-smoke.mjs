import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launchEditorBrowser } from './editor-browser.mjs'

const origin = process.env.EDITOR_URL || 'http://127.0.0.1:5178'
const suffix = crypto.randomUUID().slice(0, 8)
const oldName = '旧馆-' + suffix
const oldSession = 'session_old' + suffix
const importName = '新导入住宅-' + suffix
const listUrl = '/api/building-categories'
const adminUrl = '/api/admin/building-categories'

function request(path, method = 'GET', body, cookie, headers = {}) {
  return fetch(origin + path, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function signIn(username) {
  const response = await request('/api/auth/' + (username ? 'login' : 'guest'), 'POST',
    username ? { email: username + '@example.com', password: '123456' } : undefined)
  assert.equal(response.status, 200)
  return response.headers.get('set-cookie').split(';')[0]
}

assert.equal((await request('/api/editor-smoke-storage')).status, 200)
const [admin, member, guest] = await Promise.all([signIn('zlw'), signIn('lxw'), signIn()])
const categories = await request(listUrl, 'GET', undefined, guest).then(response => response.json())
assert.ok(categories.some(category => category.name === '公共建筑'))
const residential = categories.find(category => category.name === '居住建筑')
assert.ok(residential)
for (const cookie of [member, guest]) {
  assert.equal((await request(adminUrl, 'POST', { name: '无权新增' }, cookie)).status, 403)
}

const blueprint = JSON.parse(await readFile(new URL('./fixtures/presentation.json', import.meta.url), 'utf8'))
blueprint.meta.name = oldName
assert.equal((await request('/api/editor-smoke-storage/' + oldSession + '.wild', 'PUT', blueprint, admin)).status, 200)
const sessionPath = '/api/sessions/' + oldSession
const getOldSession = () => request(sessionPath, 'GET', undefined, guest).then(response => response.json())
assert.equal((await getOldSession()).category_id, null)
assert.equal((await request(sessionPath, 'PUT', { category_id: residential.id }, guest)).status, 403)
assert.equal((await request(sessionPath, 'PUT', { category_id: String(residential.id) }, member)).status, 400)
const rejectedSession = 'session_reject' + suffix
assert.equal((await request('/api/scenes/' + rejectedSession + '.wild', 'PUT', blueprint, member,
  { 'X-Building-Category': '2147483647' })).status, 400)
assert.equal((await request('/api/sessions/' + rejectedSession, 'GET', undefined, member)).status, 404)

const browser = await launchEditorBrowser(origin)
const page = browser.page
const dom = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
async function click(selector) {
  const target = dom(selector)
  await page.wait(target + '?.checkVisibility() && !' + target + '.disabled')
  await page.evaluate(target + '.click()')
}
async function fill(selector, value) {
  const target = dom(selector)
  await page.wait(target + '?.checkVisibility()')
  await page.evaluate(`(() => {
    const field = ${target}
    field.value = ${JSON.stringify(value)}
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
}
try {
  const [name, value] = admin.split('=')
  await page.send('Network.setCookie', { name, value, url: origin })
  await page.send('Page.navigate', { url: origin + '/admin/categories' })
  const createdName = '文化场馆-' + suffix
  await page.wait('document.querySelector(".category-rows")?.textContent.includes("公共建筑")')
  await click('.building-categories .admin-card-heading button')
  await fill('.el-message-box input', createdName)
  await click('.el-message-box .el-button--primary')
  await page.wait('document.querySelector(".category-rows")?.textContent.includes(' + JSON.stringify(createdName) + ')')
  const currentCategories = await request(listUrl, 'GET', undefined, admin).then(response => response.json())
  const category = currentCategories.find(item => item.name === createdName)
  assert.ok(category)
  const renamed = '文化建筑-' + suffix
  const categoryPath = adminUrl + '/' + category.id
  assert.equal((await request(categoryPath, 'PATCH', { name: renamed }, admin)).status, 200)

  await page.send('Page.navigate', { url: origin })
  await page.wait('document.querySelector(".document-name")?.textContent === ' + JSON.stringify(oldName))
  await click('button[aria-label="会话列表"]')
  await page.wait('document.querySelector(".dock-content .session-list-panel")?.checkVisibility()')
  assert.equal(await page.evaluate('!!document.querySelector(".session-dialog, .el-drawer")'), false)
  await fill('.session-list-panel input[aria-label="搜索会话"]', oldName)
  await fill('.session-category-filter select', '0')
  const row = '.session-card'
  await page.wait(dom(row + ' .session-category') + '?.textContent === "未分类"')
  await click(row + ' .menu-trigger')
  const action = '[...document.querySelectorAll(".session-menu [role=menuitem]")].find(item=>item.checkVisibility()&&item.textContent.includes("更改分类"))'
  await page.wait('!!' + action)
  await page.evaluate(action + '.click()')
  await fill('.el-message-box .building-category-select', String(category.id))
  await click('.el-message-box .el-button--primary')
  await page.wait('!document.querySelector(".session-card")')
  await fill('.session-category-filter select', String(category.id))
  await page.wait(dom(row + ' .session-category') + '?.textContent === ' + JSON.stringify(renamed))
  assert.equal((await getOldSession()).category_id, category.id)
  assert.equal((await request(categoryPath, 'DELETE', undefined, admin)).status, 409)
  assert.equal((await request(sessionPath, 'PUT', { category_id: null }, member)).status, 200)
  assert.equal((await request(categoryPath, 'DELETE', undefined, admin)).status, 204)

  blueprint.meta.name = importName
  await page.evaluate(`(async () => {
    const { useWorkspaceStore } = await import('/src/stores/workspaceStore.ts')
    const file = new File([${JSON.stringify(JSON.stringify(blueprint))}], 'category-import.wild')
    window.categoryImport = useWorkspaceStore().importFile(file)
  })()`)
  await fill('.blueprint-import-dialog .building-category-select', String(residential.id))
  await click('.blueprint-import-dialog .el-button--primary')
  assert.equal(await page.evaluate('window.categoryImport'), true)
  const all = await request('/api/sessions', 'GET', undefined, admin).then(response => response.json())
  assert.equal(all.find(item => item.name === importName)?.category_id, residential.id)
  assert.deepEqual(page.errors, [])
  console.log('PASS 标签权限、历史蓝图筛选与改类、导入保存、分类写入回滚及在用标签保护')
} finally {
  await browser.close()
}
