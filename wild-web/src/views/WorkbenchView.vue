<template>
  <LoginGate v-if="!auth.user || !editorReady" :checking="!auth.initialized" />
  <div v-else :class="['wild-editor', { 'viewport-focused': ui.viewportFocused, 'reduce-motion': !ui.animationsEnabled }]" @click.capture="handleClickSound">
    <EditorTopBar v-show="!ui.viewportFocused" />
    <div class="editor-main">
      <LeftPanel v-show="sidebarVisible" />
      <main ref="viewportRef" class="viewport-container" aria-label="建筑渲染视口">
        <CanvasViewport />
        <ViewportToolDock v-show="!roaming.active" />
        <button v-if="ui.sidebarHidden && !ui.viewportFocused && !roaming.active && !ui.flightCameraActive" class="restore-sidebar" type="button"
          aria-label="显示侧栏" title="显示侧栏" @click="ui.sidebarHidden = false"><el-icon><DArrowRight /></el-icon></button>
        <CharacterRoamingPanel>
          <button class="flight-camera-toggle" type="button" aria-label="摄像机模式" :aria-pressed="ui.flightCameraActive"
            title="W/A/S/D 移动 · 空格上升 · Shift 下降 · 右键拖动转向 · Esc 退出"
            @click="ui.flightCameraActive = !ui.flightCameraActive">
            <el-icon><VideoCamera /></el-icon><span>摄像机</span>
          </button>
          <button class="viewport-expand" type="button" :aria-label="ui.viewportFocused ? '退出渲染全屏' : '渲染界面全屏'"
            :aria-pressed="ui.viewportFocused" aria-keyshortcuts="Shift+F" :title="ui.viewportFocused ? '退出全屏 · Esc' : '渲染界面全屏 · Shift+F'"
            @click="ui.viewportFocused = !ui.viewportFocused">
            <el-icon><FullScreen /></el-icon><span>{{ ui.viewportFocused ? '退出全屏' : '全屏' }}</span>
          </button>
        </CharacterRoamingPanel>
        <p v-if="ui.flightCameraActive" class="camera-controls" role="status">W/A/S/D 移动 · 空格上升 · Shift 下降 · 右键拖动转向 · Esc 退出</p>
      </main>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue'
import { DArrowRight, FullScreen, VideoCamera } from '@element-plus/icons-vue'
import { agentBridge } from '../agent/agentBridge'
import LoginGate from '../components/auth/LoginGate.vue'
import { useAuthStore } from '../stores/authStore'
import { usePresenceStore } from '../extensions/presence/store'
import { isGuestPanel, useUIStore, PANEL_IDS } from '../stores/uiStore'
import { useSceneStore } from '../stores/sceneStore'
import { useHistoryStore } from '../stores/historyStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { useRenderPanelStore } from '../stores/renderPanelStore'
import { playUISound } from '../utils/uiSound'
import EditorTopBar from '../components/layout/EditorTopBar.vue'
import LeftPanel from '../components/layout/LeftPanel.vue'
import CanvasViewport from '../components/viewport/CanvasViewport.vue'
import ViewportToolDock from '../components/viewport/ViewportToolDock.vue'
import CharacterRoamingPanel from '../extensions/characterRoaming/CharacterRoamingPanel.vue'
import { useCharacterRoamingStore } from '../extensions/characterRoaming/store'
const ui = useUIStore()
defineOptions({ name: 'WorkbenchView' })
let workbenchActive = true
let workbenchDisposed = false
const scene = useSceneStore()
const history = useHistoryStore()
const workspace = useWorkspaceStore()
const render = useRenderPanelStore()
const presence = usePresenceStore()
const auth = useAuthStore()
const roaming = useCharacterRoamingStore()
const sidebarVisible = computed(() => !ui.viewportFocused && !ui.sidebarHidden && !roaming.active && !ui.flightCameraActive)
const editorReady = ref(false)
const viewportRef = ref<HTMLElement>()
let nativeFullscreen = false
function enterEditor() {
  if (editorReady.value || !auth.user) return
  editorReady.value = true
  presence.setVisitorName(auth.user.username)
  if (!auth.canEdit && !isGuestPanel(ui.activePanel)) {
    const wasOpen = ui.panelOpen
    ui.openPanel('sceneTree')
    ui.panelOpen = wasOpen
  }
  scene.document = scene.createEmptyDocument()
  agentBridge.disconnect()
  agentBridge.connect()
  void workspace.restoreSessions()
}
watch(() => auth.user, user => {
  if (user) {
    enterEditor()
  } else if (editorReady.value) {
    editorReady.value = false
    agentBridge.disconnect()
    agentBridge.connect()
  }
}, { flush: 'sync' })
watch(() => ui.viewportFocused, async focused => {
  await nextTick()
  if (focused && viewportRef.value?.requestFullscreen) {
    try { await viewportRef.value.requestFullscreen(); nativeFullscreen = true } catch { /* 保持页面内全屏。 */ }
  } else if (!focused && document.fullscreenElement === viewportRef.value) await document.exitFullscreen()
})
function syncFullscreen() {
  if (nativeFullscreen && !document.fullscreenElement) { nativeFullscreen = false; ui.viewportFocused = false }
}
function handleClickSound(event: MouseEvent) {
  if (ui.soundsEnabled && (event.target as HTMLElement).closest('button')) playUISound()
}
async function handleKeydown(event: KeyboardEvent) {
  if (!editorReady.value || !workbenchActive) return
  const target = event.target as HTMLElement
  const typing = target.matches('input,textarea,select') || target.isContentEditable
  const modifier = event.ctrlKey || event.metaKey
  if (modifier && event.key.toLowerCase() === 's') { event.preventDefault(); if (!workspace.isImporting) await workspace.saveScene(); return }
  if (roaming.active && roaming.locked) return
  if (event.key === 'Escape' && ui.flightCameraActive) { ui.flightCameraActive = false; return }
  if (event.key === 'Escape') { ui.viewportFocused = false; return }
  if (typing) return
  if (modifier && event.key.toLowerCase() === 'b') {
    event.preventDefault()
    if (ui.sidebarHidden) ui.sidebarHidden = false
    else ui.panelOpen = !ui.panelOpen
    return
  }
  if (modifier && ['z', 'y'].includes(event.key.toLowerCase())) {
    event.preventDefault()
    if (!scene.canModifyManually) return
    const redo = event.key.toLowerCase() === 'y' || event.shiftKey
    const previousIndex = history.currentIndex
    const entry = redo ? history.redo() : history.undo()
    if (entry && !await scene.restoreBlueprint(redo ? entry.after : entry.before)) history.currentIndex = previousIndex
    return
  }
  if (event.altKey && /^[1-8]$/.test(event.key)) { event.preventDefault(); ui.openPanel(PANEL_IDS[Number(event.key)-1]!); return }
  if (!modifier && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    if (event.shiftKey) ui.viewportFocused = !ui.viewportFocused
    else render.requestFrameSelection()
  }
  if (event.key === '?') ui.shortcutsVisible = true
}
onMounted(async () => {
  window.addEventListener('keydown', handleKeydown)
  document.addEventListener('fullscreenchange', syncFullscreen)
  await auth.restore()
  if (workbenchDisposed) return
  if (auth.user) enterEditor()
  else agentBridge.connect()
})
onActivated(() => { workbenchActive = true; presence.workspaceActive = true })
onDeactivated(() => {
  workbenchActive = false
  presence.workspaceActive = false
  roaming.stop()
  ui.viewportFocused = false
  if (document.pointerLockElement) document.exitPointerLock()
})
onUnmounted(() => {
  workbenchDisposed = true
  presence.workspaceActive = false
  agentBridge.disconnect()
  window.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('fullscreenchange', syncFullscreen)
})
</script>
<style scoped>
.wild-editor {
  --chrome-gap: 12px;
  --header-height: 54px;
  --tools-top: calc(var(--header-height) + 2 * var(--chrome-gap));
  position: relative; isolation: isolate; display: grid; grid-template-rows: auto minmax(0, 1fr);
  gap: var(--chrome-gap); padding: var(--chrome-gap); width: 100%; height: 100dvh;
  overflow: hidden; color: var(--studio-text); background: var(--studio-bg);
}
.editor-main { grid-row: 2; display: flex; min-height: 0; min-width: 0; pointer-events: none; }
.viewport-container { position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: auto; background: var(--studio-surface); }
.viewport-focused { --tools-top: var(--chrome-gap); }
.viewport-container:fullscreen { width: 100vw; height: 100dvh; }
.restore-sidebar { position: absolute; left: 16px; bottom: 16px; z-index: 45; display: grid; place-items: center; width: 38px; height: 38px; border: 1px solid var(--studio-border); border-radius: 8px; color: var(--studio-text); background: var(--studio-glass); cursor: pointer; }
.restore-sidebar:hover { background: var(--studio-hover); }
.camera-controls { position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); width: max-content; max-width: calc(100% - 24px); padding: 8px 12px; border-radius: 8px; background: var(--studio-glass); color: var(--studio-text); font-size: 12px; text-align: center; pointer-events: none; }
@media (max-width: 800px) { .wild-editor { --header-height: 94px; --chrome-gap: 6px; } }
@media (max-width: 600px) {
  .camera-controls { bottom: 62px; }
}
</style>
