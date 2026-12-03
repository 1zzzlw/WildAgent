<template>
  <div class="building-tools">
    <div class="tool-modes" role="group" aria-label="建模方式">
      <button type="button" :aria-pressed="mode === 'draw'" @click="switchMode('draw')">
        <el-icon aria-hidden="true"><EditPen /></el-icon>绘制
      </button>
      <button type="button" :aria-pressed="mode === 'place'" @click="switchMode('place')">
        <el-icon aria-hidden="true"><Box /></el-icon>放置组件
      </button>
    </div>
    <PlanLevelPicker v-if="active && scene.document" class="dock-level-picker" :class="{ 'in-plan': editor.view === '2d' }" />
    <div v-show="mode === 'place'" class="placement-kinds" role="group" aria-label="组件分组">
      <button v-for="kind in placementKinds" :key="kind.id" type="button" :aria-pressed="placementKind === kind.id"
        @click="switchPlacementKind(kind.id)">{{ kind.label }}</button>
    </div>
    <div v-for="section in sections" :key="section.id" v-show="mode === section.id" class="section-body" :data-modeling-section="section.id">
      <template v-if="section.id === 'draw'">
        <div v-if="editor.activeTool.walls" class="wall-fields">
          <label>墙高（米）<input v-model.number="editor.wallHeight" type="number" min="0.1" step="0.1" /></label>
          <label>墙厚（米）<input v-model.number="editor.wallThickness" type="number" min="0.02" step="0.01" /></label>
        </div>
        <button v-if="editor.canFinish" class="finish" type="button" @click="editor.finish()">完成{{ editor.activeTool.label }}</button>
      </template>
      <div v-show="section.id === 'draw' || placementKind === 'structure'" class="tool-groups">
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
      </div>
      <template v-if="section.id === 'place'">
        <div v-show="placementKind === 'presets'" class="tile-grid">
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
        <BuildingCatalog v-if="itemsVisited" v-show="placementKind === 'items'"
          :active="active && mode === 'place' && placementKind === 'items'" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import { Box, EditPen, Pointer } from '@element-plus/icons-vue'
import { useBlockPlacementStore } from '../../stores/blockPlacementStore'
import { usePlanEditorStore } from '../../stores/planEditorStore'
import { BUILDING_TOOLS, BUILDING_TOOL_GROUPS } from '../../wild/buildingTools'
import { useSceneStore } from '../../stores/sceneStore'
import { getModelingPresets } from '../../wild/modelingPresets'
import PlanLevelPicker from '../viewport/PlanLevelPicker.vue'

defineProps<{ active: boolean }>()
const BuildingCatalog = defineAsyncComponent(() => import('./BuildingCatalog.vue'))
const editor = usePlanEditorStore()
const scene = useSceneStore()
const placement = useBlockPlacementStore()
const sections = [
  { id: 'draw', groups: BUILDING_TOOL_GROUPS.filter(group => group.section === 'draw') },
  { id: 'place', groups: BUILDING_TOOL_GROUPS.filter(group => group.section === 'place') },
] as const
const placementKinds = [
  { id: 'items', label: '家具与物品' },
  { id: 'structure', label: '建筑构件' },
  { id: 'presets', label: '专业构件与形体' },
] as const
const mode = ref<(typeof sections)[number]['id']>('draw')
const placementKind = ref<(typeof placementKinds)[number]['id']>('items')
const presets = getModelingPresets()
const itemsVisited = ref(false)
const assetBase = import.meta.env.BASE_URL

watch([mode, placementKind], ([currentMode, kind]) => {
  if (currentMode === 'place' && kind === 'items') itemsVisited.value = true
})
watch(() => editor.tool, tool => {
  if (tool === 'select') return
  const group = BUILDING_TOOL_GROUPS.find(entry => entry.tools.includes(tool))
  if (!group) return
  mode.value = group.section
  if (group.section === 'place') placementKind.value = 'structure'
})

function switchMode(next: typeof mode.value) {
  if (mode.value === next) return
  editor.cancelDraft()
  mode.value = next
}

function switchPlacementKind(next: typeof placementKind.value) {
  if (placementKind.value === next) return
  editor.cancelDraft()
  placementKind.value = next
}
</script>

<style scoped>
.building-tools, .section-body, .tool-groups { display: grid; gap: 12px; }
.building-tools { padding: 12px; }
.tool-modes { position: sticky; top: 0; z-index: 2; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; padding: 4px; background: var(--studio-surface); border: 1px solid var(--studio-border); border-radius: 10px; }
.tool-modes button, .placement-kinds button { border: 1px solid transparent; background: transparent; color: var(--studio-muted); cursor: pointer; font-weight: 600; }
.tool-modes button { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 4px 6px; border-radius: 7px; font-size: 14px; }
.placement-kinds { display: flex; flex-wrap: wrap; gap: 4px 8px; border-bottom: 1px solid var(--studio-border); }
.placement-kinds button { min-height: 36px; padding: 4px 6px; border-bottom-width: 2px; font-size: 13px; }
.tool-modes button:hover, .tool-modes button[aria-pressed='true'] { background: var(--studio-hover); color: var(--studio-text); }
.tool-modes button[aria-pressed='true'] { border-color: var(--studio-accent-border); color: var(--studio-accent); }
.placement-kinds button:hover, .placement-kinds button[aria-pressed='true'] { color: var(--studio-text); }
.placement-kinds button[aria-pressed='true'] { border-bottom-color: var(--studio-accent); }
summary { cursor: pointer; font-weight: 650; }
.modeling-group { border-bottom: 1px solid var(--studio-border); padding-bottom: 9px; }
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
.dock-level-picker.in-plan { display: none; }
.wall-fields label { display: grid; gap: 6px; min-width: 0; font-size: 12px; color: var(--studio-muted); }
.wall-fields input { min-width: 0; width: 100%; padding: 6px 8px; border: 1px solid var(--studio-border); border-radius: 6px; background: var(--studio-surface); color: var(--studio-text); }
@media (max-width: 760px) { .dock-level-picker.in-plan { display: inline-flex; } }
</style>
