<template>
  <div class="perf">
    <label class="perf-toggle">
      <span>性能检测</span>
      <input type="checkbox" :checked="Boolean(performanceSession)" @change="togglePerformance" />
    </label>

    <template v-if="performanceSession">
      <p class="perf-status" role="status">{{ compileStatus }}</p>
      <button type="button" class="perf-button" :disabled="!canRecompile" @click="scene.reconstruct(true)">
        重新编译当前场景
      </button>

      <dl class="perf-grid">
        <dt>编译总耗时</dt><dd>{{ ms(compile?.totalMs) }}</dd>
        <dt>网格 → 批次</dt><dd>{{ count(compile?.meshes) }} → {{ count(assembly?.batches) }}</dd>
        <dt>去重材质 / 批次缩减</dt><dd>{{ count(assembly?.materials) }} / {{ reduction }}</dd>
        <dt>顶点 / 三角面</dt><dd>{{ count(compile?.vertices) }} / {{ count(compile?.triangles) }}</dd>
        <dt>每顶点属性</dt><dd>{{ compile?.bytesPerVertex != null ? `${compile.bytesPerVertex.toFixed(1)} B` : '—' }}</dd>
        <dt>HTTP / 编码载荷</dt><dd>{{ bytes(transfer?.transferBytes) }} / {{ bytes(transfer?.encodedBytes) }}</dd>
        <dt>FPS P95 / 最低</dt><dd>{{ decimal(frame?.fpsP95) }} / {{ decimal(frame?.minFps) }}</dd>
        <dt>帧间隔 P95</dt><dd>{{ ms(frame?.frameP95Ms) }}</dd>
        <dt>Draw call</dt><dd>{{ count(frame?.drawCalls) }}</dd>
        <dt>分辨率缩放</dt><dd>{{ frame ? `${percent(frame.resolutionScale)} · DPR ${frame.pixelRatio.toFixed(2)}` : '—' }}</dd>
        <dt>Shader 程序</dt><dd>{{ count(frame?.shaderPrograms) }}</dd>
      </dl>

      <details class="perf-details">
        <summary>编译与传输明细</summary>
        <dl class="perf-grid">
          <dt>构件展开</dt><dd>{{ ms(compile?.stages['components.expand']) }}</dd>
          <dt>解析与校验</dt><dd>{{ ms(compile?.stages['parse.validate']) }}</dd>
          <dt>几何重建</dt><dd>{{ ms(compile?.stages.geometry) }}</dd>
          <dt>Core 网格合并</dt><dd>{{ compile && compile.stages.merge === undefined ? '未执行' : ms(compile?.stages.merge) }}</dd>
          <dt>视口装配</dt><dd>{{ ms(assembly?.durationMs) }}</dd>
          <dt>源元素 / 构件</dt><dd>{{ count(compile?.elements?.sourceElements) }} / {{ count(compile?.elements?.sourceComponents) }}</dd>
          <dt>构件展开后元素</dt><dd>{{ count(compile?.elements?.expandedElements) }}</dd>
          <dt>Core 材质引用</dt><dd>{{ count(compile?.materialReferences) }}</dd>
          <dt>索引缓冲区</dt><dd>{{ bytes(compile?.indexBytes) }}</dd>
          <dt>蓝图来源</dt><dd>{{ transfer ? sources[transfer.source] : '—' }}</dd>
          <dt>原始蓝图</dt><dd>{{ bytes(transfer?.rawBytes) }}</dd>
          <dt>HTTP 编码</dt><dd>{{ transfer?.encoding ?? '—' }}</dd>
          <dt>Worker 入参 · UTF-8</dt><dd>{{ bytes(reconstruction?.workerInputBytes) }}</dd>
          <dt>Worker 回传缓冲区</dt><dd>{{ bytes(reconstruction?.workerOutputBytes) }}</dd>
        </dl>
      </details>

      <details class="perf-details">
        <summary>渲染开销明细</summary>
        <dl class="perf-grid">
          <dt>合成缓冲 / MSAA</dt>
          <dd>{{ frame?.postProcessing ? `${resolution(frame.postProcessing.target)} / ${frame.postProcessing.target.samples}×` : '—' }}</dd>
          <dt class="perf-row">启用的后期 pass</dt>
          <dd class="perf-row perf-pass-list">{{ frame?.postProcessing?.enabledPasses.join(' · ') || '—' }}</dd>
          <dt>AO 缓冲</dt><dd>{{ resolution(frame?.postProcessing?.aoTarget) }}</dd>
          <dt>主光源阴影缓冲</dt><dd>{{ resolution(frame?.shadowTarget) }}</dd>
          <dt>每帧提交三角面</dt><dd>{{ count(frame?.triangles) }}</dd>
          <dt>本轮绘制帧</dt><dd>{{ count(frame?.renderedFrames) }}</dd>
          <dt>水面 / 镜面捕获</dt><dd>{{ count(frame?.waterCaptures) }} / {{ count(frame?.mirrorCaptures) }}</dd>
          <dt>阴影刷新帧</dt><dd>{{ count(frame?.shadowRefreshFrames) }}</dd>
          <dt>活动帧间隔样本</dt><dd>{{ count(frame?.sampleCount) }}</dd>
        </dl>
      </details>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getBlueprintTransfer, getScenePerformance, performanceSession } from '../../renderer/performanceSession'
import { useRenderPanelStore } from '../../stores/renderPanelStore'
import { useSceneStore } from '../../stores/sceneStore'

const scene = useSceneStore()
const render = useRenderPanelStore()
const profile = computed(() => scene.isReconstructing ? undefined : getScenePerformance(scene.reconstructed))
const transfer = computed(() => scene.document && getBlueprintTransfer(scene.document.blueprint))
const reconstruction = computed(() => profile.value?.reconstruction)
const assembly = computed(() => profile.value?.assembly)
const compile = computed(() => reconstruction.value?.compile)
const frame = computed(() => scene.isReconstructing ? null : render.performanceFrame)
const canRecompile = computed(() => scene.document && !scene.isReconstructing && !scene.isLoading && !scene.isCommitting)

const sources = { file: '本地文件', http: 'HTTP', revalidated: 'ETag 缓存复用', 'browser-cache': '浏览器缓存' }
const compileStatus = computed(() => {
  if (scene.isReconstructing) return '正在编译…'
  if (reconstruction.value?.mode === 'cache') return '复用了重建缓存'
  if (reconstruction.value?.mode === 'worker') return '已采集 Worker 编译'
  if (reconstruction.value?.mode === 'main') return '已采集主线程编译'
  return '等待编译'
})

const reduction = computed(() => {
  const batches = assembly.value?.batches
  const meshes = compile.value?.meshes
  return meshes && batches !== undefined ? percent(1 - batches / meshes) : '—'
})

const number = new Intl.NumberFormat('zh-CN')
function togglePerformance(event: Event) {
  performanceSession.value = (event.target as HTMLInputElement).checked ? {} : null
}
function count(value?: number | null) { return value == null ? '—' : number.format(value) }
function decimal(value?: number | null) { return value == null ? '—' : value.toFixed(1) }
function ms(value?: number | null) { return value == null ? '—' : `${value.toFixed(2)} ms` }
function percent(value: number) { return `${(value * 100).toFixed(1)}%` }
function resolution(target?: { width: number; height: number } | null) {
  return target ? `${target.width} × ${target.height}` : '—'
}
function bytes(value?: number | null) {
  if (value == null) return '—'
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(2)} MiB`
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KiB`
  return `${value} B`
}
</script>

<style scoped>
.perf-toggle { display: flex; justify-content: space-between; align-items: center; min-height: 26px; cursor: pointer; font-weight: 600; }
.perf-toggle input { accent-color: var(--studio-accent); }
.perf-status { margin: 4px 0 8px; }
.perf-button { font: inherit; color: inherit; width: 100%; padding: 5px 8px; background: var(--studio-hover); border: 1px solid var(--studio-border); border-radius: 6px; cursor: pointer; }
.perf-button:disabled { opacity: 0.55; cursor: default; }
.perf-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 5px 8px; margin: 10px 0; }
.perf-grid dd { margin: 0; font-variant-numeric: tabular-nums; text-align: right; }
.perf-row { grid-column: 1 / -1; }
.perf-grid .perf-pass-list { text-align: left; }
.perf-details summary { cursor: pointer; padding: 4px 0; }
</style>
