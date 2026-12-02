<template>
  <div class="building-tools">
    <nav class="building-tabs" aria-label="建模分类">
      <button type="button" :aria-pressed="tab === 'draw'" @click="tab = 'draw'">画户型</button>
      <button type="button" :aria-pressed="tab === 'layout'" @click="tab = 'layout'">平面布置</button>
    </nav>
    <label v-if="editor.view === '3d' && editor.levels.length > 1" class="datum">
      绘图楼层
      <select :value="editor.baseY" @change="editor.setElevation(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="level in editor.levels" :key="level.elevation" :value="level.elevation">{{ level.label }}</option>
      </select>
    </label>
    <template v-if="tab === 'draw'">
      <details v-for="group in BUILDING_TOOL_GROUPS" :key="group.title" :open="!group.collapsed">
        <summary>{{ group.title }}</summary>
        <div class="tile-grid">
          <button v-for="tool in group.tools" :key="tool" class="tile" type="button"
            :disabled="tool !== 'select' && !scene.canModifyManually" :title="BUILDING_TOOLS[tool].instruction"
            :aria-pressed="editor.tool === tool && !placement.request" @click="editor.activate(tool)">
            <span class="tile-art" aria-hidden="true">
              <img v-if="BUILDING_TOOLS[tool].icon" :src="`${assetBase}building-tools/${BUILDING_TOOLS[tool].icon}`" alt="" width="52" height="52" draggable="false" />
              <el-icon v-else><Pointer /></el-icon>
            </span>
            <span>{{ BUILDING_TOOLS[tool].label }}</span>
          </button>
        </div>
      </details>
      <div v-if="editor.activeTool.walls" class="wall-fields">
        <label>墙高（米）<input v-model.number="editor.wallHeight" type="number" min="0.1" step="0.1" /></label>
        <label>墙厚（米）<input v-model.number="editor.wallThickness" type="number" min="0.02" step="0.01" /></label>
      </div>
      <button v-if="editor.canFinish" class="finish" type="button" @click="editor.finish()">完成{{ editor.activeTool.label }}</button>
    </template>
    <section v-else class="tile-grid" aria-label="家具与属性">
      <button class="tile" type="button" @click="ui.openPanel('library')">
        <span class="tile-art" aria-hidden="true"><el-icon><Box /></el-icon></span><span>物品库</span>
      </button>
      <button class="tile" type="button" @click="ui.openPanel('properties')">
        <span class="tile-art" aria-hidden="true"><el-icon><Setting /></el-icon></span><span>构件属性</span>
      </button>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Box, Pointer, Setting } from '@element-plus/icons-vue'
import { useBlockPlacementStore } from '../../stores/blockPlacementStore'
import { usePlanEditorStore } from '../../stores/planEditorStore'
import { BUILDING_TOOLS, BUILDING_TOOL_GROUPS } from '../../wild/buildingTools'
import { useSceneStore } from '../../stores/sceneStore'
import { useUIStore } from '../../stores/uiStore'

const editor = usePlanEditorStore()
const scene = useSceneStore()
const ui = useUIStore()
const placement = useBlockPlacementStore()
const tab = ref<'draw' | 'layout'>('draw')
const assetBase = import.meta.env.BASE_URL
</script>

<style scoped>
.building-tools { display: grid; gap: 16px; padding: 14px; }
.building-tabs, .wall-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.building-tabs button, .finish, .tile { border: 1px solid var(--studio-border); border-radius: 8px; background: var(--studio-surface); color: var(--studio-text); cursor: pointer; }
.building-tabs button, .finish { min-height: 42px; font-size: 14px; font-weight: 600; }
.building-tabs [aria-pressed='true'], .tile[aria-pressed='true'] { color: var(--studio-accent); border-color: var(--studio-accent); background: var(--studio-hover); }
summary { cursor: pointer; font-size: 14px; font-weight: 650; padding: 4px 0 9px; }
.tile-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.tile { display: grid; place-items: center; align-content: center; gap: 3px; min-height: 86px; padding: 6px 4px; font-size: 13px; }
.tile-art { display: grid; place-items: center; width: 52px; max-width: 100%; height: 52px; }
.tile-art img { display: block; width: 100%; height: 100%; object-fit: contain; }
.tile-art .el-icon { font-size: 24px; }
.tile:not(:disabled):hover { background: var(--studio-hover); }
.tile[aria-pressed='true'] { box-shadow: inset 0 0 0 1px var(--studio-accent); font-weight: 650; }
.tile:disabled { opacity: .45; cursor: not-allowed; }
button:focus-visible, summary:focus-visible { outline: 2px solid var(--studio-accent); outline-offset: 2px; }
.wall-fields label, .datum { display: grid; gap: 6px; min-width: 0; font-size: 12px; color: var(--studio-muted); }
.wall-fields input, .datum select { min-width: 0; width: 100%; padding: 6px 8px; border: 1px solid var(--studio-border); border-radius: 6px; background: var(--studio-surface); color: var(--studio-text); }
</style>
