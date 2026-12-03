import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'
import { launchEditorBrowser } from './editor-browser.mjs'

const source = await readFile(new URL('./fixtures/render-upgrade.json', import.meta.url))
const gzip = gzipSync(source)
const etag = '"render-profiler-smoke"'
const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { host: '127.0.0.1', port: 5186, strictPort: true },
  plugins: [{
    name: 'render-profiler-fixture',
    configureServer(server) {
      server.middlewares.use('/api/scenes/profile-fixture.wild', (request, response) => {
        response.setHeader('ETag', etag)
        if (request.headers['if-none-match'] === etag) {
          response.writeHead(304).end()
          return
        }
        response.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'Content-Length': gzip.length,
        }).end(gzip)
      })
    },
  }],
})

let browser
try {
  await server.listen()
  browser = await launchEditorBrowser('http://127.0.0.1:5186/scripts/presentation-preview.html?controls=1')
  const page = browser.page
  await page.wait('window.ready')
  await page.evaluate(`(() => {
    const dock = document.querySelector('.viewport-tool-dock')
    dock.style.setProperty('--tools-top', '12px')
    dock.style.setProperty('--chrome-gap', '12px')
  })()`)
  await page.click('.render-tool')
  await page.click('[aria-label="渲染信息"]')
  await page.wait('document.querySelector(".perf-toggle input") !== null')
  assert.equal(await page.evaluate('document.querySelector(".perf-toggle input").checked'), false)
  await page.click('.perf-toggle input')

  const result = await page.evaluate(`(async () => {
    const { agentBridge } = await import('/src/agent/agentBridge.ts')
    const { getBlueprintTransfer, getScenePerformance } = await import('/src/renderer/performanceSession.ts')
    const { createThreeFrameProfiler } = await import('/src/renderer/threeFrameProfiler.ts')
    const { scene, render } = window.presentationTest
    render.entranceEnabled = false
    const blueprint = await agentBridge.loadSessionBlueprint('fixture', undefined, 'profile-fixture.wild')
    if (!blueprint || !await scene.loadBlueprint(blueprint)) throw Error('蓝图载入失败')
    const entity = scene.reconstructed
    const buffers = new Set()
    for (const mesh of entity.meshes) {
      for (const array of [mesh.geometry, mesh.indices, mesh.normals, mesh.uvs, mesh.vertexColors]) {
        if (array) buffers.add(array.buffer)
      }
    }
    const { reconstruction, assembly } = getScenePerformance(entity)
    const transfer = getBlueprintTransfer(scene.document.blueprint)
    const cached = await agentBridge.loadSessionBlueprint('fixture', undefined, 'profile-fixture.wild')
    const cachedTransfer = getBlueprintTransfer(cached)

    // 模拟单帧卡顿与休眠间隔。仅卡顿应进入最低 FPS。
    const profiler = createThreeFrameProfiler()
    profiler.record(0, false)
    profiler.record(16, true)
    profiler.record(216, true, { waterCaptures: 1, mirrorCaptures: 2, shadowRefreshed: true })
    profiler.pause()
    profiler.record(2000, true)
    const viewport = document.querySelector('.canvas-viewport').__vueParentComponent.setupState
    const frame = profiler.snapshot(viewport.renderer, viewport.renderer.getPixelRatio())
    return {
      reconstruction, assembly, transfer, cachedTransfer, frame,
      meshCount: entity.meshes.length,
      transferBytes: [...buffers].reduce((total, buffer) => total + buffer.byteLength, 0),
    }
  })()`)
  assert.equal(result.reconstruction.mode, 'worker')
  for (const stage of ['components.expand', 'parse.validate', 'geometry']) {
    assert.ok(result.reconstruction.compile.stages[stage] >= 0)
  }
  assert.equal(result.reconstruction.compile.stages.merge, undefined)
  assert.equal(result.reconstruction.compile.meshes, result.meshCount)
  assert.ok(result.reconstruction.compile.bytesPerVertex > 0)
  assert.equal(result.reconstruction.workerOutputBytes, result.transferBytes)
  assert.ok(result.assembly.materials > 0 && result.assembly.batches > 0)
  assert.equal(result.transfer.encoding, 'gzip')
  assert.equal(result.transfer.rawBytes, source.length)
  assert.equal(result.transfer.encodedBytes, gzip.length)
  assert.ok(result.transfer.transferBytes >= gzip.length)
  assert.equal(result.cachedTransfer.source, 'revalidated')
  assert.equal(result.cachedTransfer.encodedBytes, 0)
  assert.equal(result.frame.sampleCount, 2)
  assert.equal(result.frame.frameP95Ms, 200)
  assert.equal(result.frame.minFps, 5)
  assert.equal(result.frame.renderedFrames, 4)
  assert.deepEqual([result.frame.waterCaptures, result.frame.mirrorCaptures, result.frame.shadowRefreshFrames], [1, 2, 1])

  await page.evaluate(`(() => {
    const { render } = window.presentationTest
    render.autoRotate = true
    render.requestPreset({ type: 'quality', value: 'high' })
  })()`)
  await page.wait(`window.presentationTest.render.performanceFrame?.shaderPrograms > 0
    && window.presentationTest.render.performanceFrame?.sampleCount > 0
    && window.presentationTest.render.performanceFrame?.postProcessing?.enabledPasses.includes('GTAO')
    && window.presentationTest.render.performanceFrame?.waterCaptures > 0
    && window.presentationTest.render.performanceFrame?.shadowRefreshFrames > 0`)
  const frame = await page.evaluate('window.presentationTest.render.performanceFrame')
  assert.ok(frame.postProcessing.target.width > 0 && frame.postProcessing.aoTarget.width < frame.postProcessing.target.width)
  assert.equal(frame.postProcessing.target.samples, 4)
  assert.ok(frame.shadowTarget.width > 0 && frame.triangles > 0)
  await page.evaluate('window.presentationTest.scene.reconstruct()')
  await page.wait('document.querySelector(".perf-status").textContent.includes("复用了重建缓存")')
  await page.click('.perf-button')
  await page.wait('document.querySelector(".perf-status").textContent.includes("已采集 Worker 编译")')
  await page.click('.perf-details:first-of-type summary')
  assert.ok(await page.evaluate('document.querySelector(".perf-details").textContent.includes("未执行")'))
  await page.click('.perf-details:last-of-type summary')
  await page.wait('document.querySelector(".perf-pass-list").textContent.includes("GTAO")')
  await page.resize(390, 844)
  assert.equal(await page.evaluate('document.querySelector(".perf").scrollWidth <= document.querySelector(".perf").clientWidth'), true)
  await page.click('.perf-toggle input')
  await page.wait('window.presentationTest.render.performanceFrame === null && !document.querySelector(".perf-grid")')
  await page.click('.perf-toggle input')
  await page.wait('document.querySelector(".perf-status").textContent.includes("等待编译")')
  assert.deepEqual(page.errors, [])
  console.log('PASS: Worker 分段与传输、gzip 与 ETag、Three.js 帧统计、面板启停及重编')
} finally {
  await browser?.close()
  await server.close()
}
