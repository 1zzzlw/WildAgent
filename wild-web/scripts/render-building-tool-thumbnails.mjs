import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const endpoint = '/__building-tool-thumbnails'
const catalogOnly = process.argv.includes('--catalog-only')
const selectedItems = process.argv.filter(argument => argument.startsWith('--item=')).map(argument => argument.slice(7))
const selectedTools = process.argv.filter(argument => argument.startsWith('--tool=')).map(argument => argument.slice(7))
const server = await createServer({
  root, logLevel: 'error', server: { host: '127.0.0.1', port: 0, ws: false, watch: null },
  cacheDir: 'node_modules/.vite-building-tool-thumbnails',
  optimizeDeps: { entries: ['scripts/building-tool-thumbnail-scene.mjs'] },
  plugins: [{ name: 'building-tool-thumbnail-page', configureServer(vite) {
    vite.middlewares.use(endpoint, async (_request, response, next) => {
      try {
        const html = await vite.transformIndexHtml(endpoint, `<!doctype html><html lang="zh"><meta charset="utf-8">
          <title>建模工具缩略图</title><body><script type="module" src="/scripts/building-tool-thumbnail-scene.mjs"></script></body></html>`)
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.end(html)
      } catch (error) { next(error) }
    })
  } }],
})
try {
  await server.listen()
  const { port } = server.httpServer.address()
  const browser = await launchEditorBrowser(`http://127.0.0.1:${port}${endpoint}`)
  try {
    const { page } = browser
    await page.evaluate('import("/scripts/building-tool-thumbnail-scene.mjs").then(() => true)')
    const writePreviews = async (previews, directory) => {
      assert.deepEqual(page.errors, [])
      await mkdir(directory, { recursive: true })
      for (const [id, preview] of Object.entries(previews)) {
        assert.match(id, /^[a-zA-Z0-9_]+$/)
        assert.match(preview, /^data:image\/webp;base64,/)
        await writeFile(new URL(`${id}.webp`, directory), Buffer.from(preview.split(',')[1], 'base64'))
      }
    }
    if (!catalogOnly && (selectedTools.length || !selectedItems.length)) {
      const previews = await page.evaluate(`window.renderBuildingToolThumbnails(${JSON.stringify(selectedTools)})`)
      assert.ok(!selectedTools.length || Object.keys(previews).length === new Set(selectedTools).size, '建模工具中没有找到指定 ID')
      await writePreviews(previews, new URL('../public/building-tools/previews/', import.meta.url))
      if (process.env.TOOL_THUMBNAIL_CONTACT_SHEET) {
        if (selectedTools.length) await page.evaluate(`window.renderBuildingToolThumbnails(${JSON.stringify(selectedTools)}, 320)`)
        await page.resize(selectedTools.length ? 1000 : 950, selectedTools.length ? Math.ceil(selectedTools.length / 3) * 335 + 24 : 780)
        await page.evaluate('Promise.all([...document.images].map(img => img.decode())).then(() => true)')
        await page.screenshot(process.env.TOOL_THUMBNAIL_CONTACT_SHEET)
      }
      console.log(`已渲染 ${Object.keys(previews).length} 张建模工具缩略图`)
    }
    if (!selectedTools.length && !selectedItems.length) {
      const presets = await page.evaluate('window.renderModelingPresetThumbnails()')
      await writePreviews(presets, new URL('../public/building-tools/presets/', import.meta.url))
      console.log(`已生成 ${Object.keys(presets).length} 张专业构件与形体缩略图`)
    }
    const catalog = new URL('../../wild-server/storage/item_catalog/', import.meta.url)
    const { items: catalogItems } = JSON.parse(await readFile(new URL('manifest.json', catalog), 'utf8'))
    const itemsById = new Map(catalogItems.map(item => [item.id, item]))
    const loadAssets = ids => Promise.all(ids.map(async id => {
      const item = itemsById.get(id)
      const direction = item.mount?.surface === 'ceiling' ? [1.45, -.95, 2.5]
        : id === 'double_bed' ? [2.6, 2.15, 2.7] : undefined
      return { id, direction, blueprint: JSON.parse(await readFile(new URL(item.file, catalog), 'utf8')) }
    }))
    const renderAssets = async (ids, size, width, height, output) => {
      const assets = await loadAssets(ids)
      const samples = await page.evaluate(`window.renderCatalogPreviews(${JSON.stringify(assets)}, ${size})`)
      assert.equal(Object.keys(samples).length, ids.length)
      assert.deepEqual(page.errors, [])
      await page.resize(width, height)
      await page.evaluate('Promise.all([...document.images].map(img => img.decode())).then(() => true)')
      await page.screenshot(output)
    }
    if (process.env.WILD_CATALOG_CONTACT_SHEET) {
      const ids = selectedItems.length ? selectedItems
        : ['double_bed', 'bunk_bed', 'sofa_three', 'armchair', 'dining_chair', 'kitchen_cabinet', 'ac_outdoor', 'toilet', 'car_sedan']
      await renderAssets(ids, 320, 1000, Math.ceil(ids.length / 3) * 335 + 24, process.env.WILD_CATALOG_CONTACT_SHEET)
      console.log(`已渲染 ${ids.length} 个近景物品样本`)
    }
    const items = selectedItems.length ? catalogItems.filter(item => selectedItems.includes(item.id)) : selectedTools.length ? [] : catalogItems
    assert.ok(!selectedItems.length || items.length === new Set(selectedItems).size, '物品目录中没有找到指定 ID')
    const itemDirectory = new URL('../public/building-tools/items/', import.meta.url)
    const batchSize = 24
    for (let index = 0; index < items.length; index += batchSize) {
      const ids = items.slice(index, index + batchSize).map(item => item.id)
      const assets = await loadAssets(ids)
      const previews = await page.evaluate(`window.renderCatalogPreviews(${JSON.stringify(assets)}, 144)`)
      assert.equal(Object.keys(previews).length, ids.length)
      await writePreviews(previews, itemDirectory)
    }
    if (items.length) console.log(`已生成 ${items.length} 张物品缩略图`)
    if (process.env.WILD_CATALOG_ALL_SHEETS) {
      await mkdir(process.env.WILD_CATALOG_ALL_SHEETS, { recursive: true })
      const perPage = 28
      for (let index = 0; index < items.length; index += perPage) {
        const ids = items.slice(index, index + perPage).map(item => item.id)
        await renderAssets(ids, 168, 950, 535, join(process.env.WILD_CATALOG_ALL_SHEETS, `catalog-${index / perPage + 1}.png`))
      }
      console.log(`已渲染 ${items.length} 个内置物品`)
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
