<template>
  <div class="building-tools">
    <label v-if="editor.view === '3d' && editor.levels.length > 1" class="datum">
      绘图楼层
      <select :value="editor.baseY" @change="editor.setElevation(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="level in editor.levels" :key="level.elevation" :value="level.elevation">{{ level.label }}</option>
      </select>
    </label>
    <details v-for="section in sections" :key="section.id" open class="modeling-section" :data-modeling-section="section.id"
      @toggle="section.id === 'place' && (placeOpen = ($event.target as HTMLDetailsElement).open)">
      <summary>{{ section.label }}</summary>
      <div class="section-body">
        <template v-if="section.id === 'draw'">
          <div v-if="editor.activeTool.walls" class="wall-fields">
            <label>墙高（米）<input v-model.number="editor.wallHeight" type="number" min="0.1" step="0.1" /></label>
            <label>墙厚（米）<input v-model.number="editor.wallThickness" type="number" min="0.02" step="0.01" /></label>
          </div>
          <button v-if="editor.canFinish" class="finish" type="button" @click="editor.finish()">完成{{ editor.activeTool.label }}</button>
        </template>
        <details v-for="group in section.groups" :key="group.title" :open="!group.collapsed" class="modeling-group">
          <summary>{{ group.title }}</summary>
          <div class="tile-grid">
            <button v-for="tool in group.tools" :key="tool" class="tile" type="button" :data-modeling-tool="tool"
              :disabled="tool !== 'select' && !scene.canModifyManually" :title="BUILDING_TOOLS[tool].instruction"
              :aria-pressed="editor.tool === tool && !placement.request" @click="editor.activate(tool)">
              <span class="tile-art" aria-hidden="true">
                <img v-if="tool !== 'select'" :src="`${assetBase}building-tools/previews/${tool}.webp`" alt=""
                  width="60" height="60" loading="lazy" decoding="async" draggable="false" />
                <el-icon v-else><Pointer /></el-icon>
              </span>
              <span>{{ BUILDING_TOOLS[tool].label }}</span>
            </button>
          </div>
        </details>
        <template v-if="section.id === 'place'">
          <details class="modeling-group">
            <summary>专业构件与通用形体</summary>
            <div class="tile-grid">
              <button v-for="preset in presets" :key="preset.id" type="button" class="tile" :data-modeling-preset="preset.id"
                :disabled="!scene.canModifyManually" :title="preset.description"
                :aria-pressed="placement.request?.label === preset.choice.label && placement.request.kind === preset.choice.kind"
                @click="placement.begin(preset.choice)">
                <span class="tile-art" aria-hidden="true">
                  <img :src="`${assetBase}building-tools/presets/${preset.id}.webp`" alt="" width="60" height="60"
                    loading="lazy" decoding="async" draggable="false" />
                </span>
                <span>{{ preset.choice.label }}</span>
              </button>
            </div>
          </details>
          <details class="modeling-group" @toggle="toggleItems">
            <summary>家具与物品</summary>
            <BuildingCatalog v-if="itemsVisited" :active="active && placeOpen && itemsOpen" />
          </details>
        </template>
      </div>
    </details>
  </div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import { Pointer } from '@element-plus/icons-vue'
import { useBlockPlacementStore } from '../../stores/blockPlacementStore'
import { usePlanEditorStore } from '../../stores/planEditorStore'
import { BUILDING_TOOLS, BUILDING_TOOL_GROUPS } from '../../wild/buildingTools'
import { useSceneStore } from '../../stores/sceneStore'
import { getModelingPresets } from '../../wild/modelingPresets'

defineProps<{ active: boolean }>()
const BuildingCatalog = defineAsyncComponent(() => import('./BuildingCatalog.vue'))
const editor = usePlanEditorStore()
const scene = useSceneStore()
const placement = useBlockPlacementStore()
const sections = [
  { id: 'draw', label: '绘制', groups: BUILDING_TOOL_GROUPS.filter(group => group.section === 'draw') },
  { id: 'place', label: '放置', groups: BUILDING_TOOL_GROUPS.filter(group => group.section === 'place') },
]
const presets = getModelingPresets()
const placeOpen = ref(true)
const itemsOpen = ref(false)
const itemsVisited = ref(false)
const assetBase = import.meta.env.BASE_URL

function toggleItems(event: Event) {
  itemsOpen.value = (event.target as HTMLDetailsElement).open
  if (itemsOpen.value) itemsVisited.value = true
}
</script>

<style scoped>
.building-tools, .section-body { display: grid; gap: 12px; }
.building-tools { padding: 12px; }
.modeling-section { border: 1px solid var(--studio-border); border-radius: 9px; }
.modeling-section > summary { padding: 9px 11px; font-size: 15px; }
.section-body { padding: 0 9px 10px; }
summary { cursor: pointer; font-weight: 650; }
.modeling-group > summary { padding: 5px 1px 8px; color: var(--studio-text); font-size: 13px; }
.wall-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.finish, .tile { border: 1px solid var(--studio-border); border-radius: 8px; background: var(--studio-surface); color: var(--studio-text); cursor: pointer; }
.finish { min-height: 40px; font-size: 14px; font-weight: 600; }
.tile-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.tile { display: grid; place-items: center; align-content: center; gap: 3px; min-height: 86px; padding: 6px 4px; font-size: 13px; }
.tile-art { display: grid; place-items: center; width: 60px; max-width: 100%; height: 60px; }
.tile-art img { display: block; width: 100%; height: 100%; object-fit: contain; }
.tile-art .el-icon { font-size: 24px; }
.tile:not(:disabled):hover { background: var(--studio-hover); }
.tile[aria-pressed='true'] { color: var(--studio-accent); border-color: var(--studio-accent); background: var(--studio-hover); font-weight: 650; }
.tile:disabled { opacity: .45; cursor: not-allowed; }
button:focus-visible, summary:focus-visible { outline: 2px solid var(--studio-accent); outline-offset: 2px; }
.wall-fields label, .datum { display: grid; gap: 6px; min-width: 0; font-size: 12px; color: var(--studio-muted); }
.wall-fields input, .datum select { min-width: 0; width: 100%; padding: 6px 8px; border: 1px solid var(--studio-border); border-radius: 6px; background: var(--studio-surface); color: var(--studio-text); }
</style>
