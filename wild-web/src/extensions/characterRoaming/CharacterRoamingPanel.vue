<template>
  <div class="character-roaming">
    <nav class="viewport-operations" aria-label="漫游与全屏">
      <button class="roaming-launch" type="button" :aria-pressed="roaming.active" aria-label="人物漫游"
        :title="roaming.active ? '退出漫游' : '进入人物漫游'" @click="roaming.active ? roaming.stop() : roaming.start()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="4" r="2.3" /><path d="M12 7v7m-5-4 5-2 5 2m-5 4-4 7m4-7 4 7" /></svg>
        <span>{{ roaming.active ? '漫游中' : '漫游' }}</span>
      </button>
      <slot />
    </nav>
    <section v-if="roaming.active" class="roaming-panel" aria-label="人物漫游控制">
      <div class="roaming-heading"><strong>行旅者漫游</strong><span>{{ roaming.flying ? '飞行中' : '步行' }} · {{ roaming.view === 'first' ? '第一视角' : '第三视角' }}</span></div>
      <p>W A S D 移动 · {{ roaming.flying ? '空格上升 · Shift 下降' : '空格跳跃' }} · 鼠标转向</p>
      <p>双击空格{{ roaming.flying ? '取消飞行' : '进入飞行' }} · 飞行时仍会碰撞建筑</p>
      <p>F5 切换视角 · 右键交互 · Esc 释放鼠标</p>
      <div class="roaming-actions">
        <button v-if="!roaming.locked" type="button" @click="roaming.capture()">继续漫游</button>
        <button type="button" @click="roaming.toggleView()">切换视角</button>
        <button type="button" @click="roaming.stop()">退出漫游</button>
      </div>
      <p v-if="!roaming.locked" class="roaming-hint">点击画面进入控制，释放鼠标后可操作面板。</p>
      <p v-if="roaming.message" class="roaming-message" role="status">{{ roaming.message }}</p>
    </section>
  </div>
  <div v-if="roaming.active && roaming.locked" class="roaming-crosshair" :class="{ interactable: roaming.interactionLabel }" aria-hidden="true"></div>
  <div v-if="roaming.active && roaming.locked && roaming.interactionLabel" class="roaming-target" role="status">{{ roaming.interactionLabel }}</div>
</template>

<script setup lang="ts">
import { useCharacterRoamingStore } from './store'
const roaming = useCharacterRoamingStore()
</script>

<style scoped>
.character-roaming { position: absolute; right: var(--chrome-gap); bottom: var(--chrome-gap); z-index: 44; display: flex; flex-direction: column-reverse; align-items: flex-end; gap: 8px; pointer-events: none; color: var(--studio-text); font-size: 12px; }
.viewport-operations, .roaming-panel { pointer-events: auto; border: 1px solid var(--studio-border); background: var(--studio-glass); backdrop-filter: var(--glass-filter); box-shadow: var(--studio-glass-shadow); border-radius: 12px; }
.viewport-operations { display: flex; align-items: center; gap: 3px; padding: 4px; }
.roaming-launch, .viewport-operations :slotted(button) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 9px; border: 0; border-radius: 6px; background: transparent; color: var(--studio-text); font: inherit; cursor: pointer; white-space: nowrap; }
.roaming-launch:hover, .viewport-operations :slotted(button:hover) { background: var(--studio-hover); }
.roaming-launch[aria-pressed="true"], .viewport-operations :slotted(button[aria-pressed="true"]) { background: var(--studio-hover); color: var(--studio-accent); }
.roaming-launch svg { width: 16px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.roaming-panel{padding:13px 15px;max-width:320px}
.roaming-heading{display:flex;align-items:center;justify-content:space-between;gap:24px}.roaming-heading span{color:var(--studio-accent);font-size:11px}
.roaming-panel p{margin:9px 0 0;line-height:1.6;font-size:11px;color:var(--studio-muted)}
.roaming-actions{display:flex;gap:8px;margin-top:12px}.roaming-actions button{border:1px solid var(--studio-border);border-radius:7px;background:var(--studio-hover);color:inherit;padding:7px 10px;font:inherit;cursor:pointer}.roaming-actions button:hover{background:var(--studio-hover)}
.roaming-panel .roaming-hint{color:var(--studio-accent)}.roaming-panel .roaming-message{color:var(--studio-orange)}
.roaming-crosshair{position:absolute;left:50%;top:50%;width:5px;height:5px;transform:translate(-50%,-50%);border:1px solid var(--studio-border);border-radius:50%;box-shadow:0 0 3px rgba(41, 76, 61, 0.12);pointer-events:none;z-index:46}
.roaming-crosshair.interactable{width:11px;height:11px;border-color:var(--studio-accent-border);box-shadow:0 0 8px rgba(41, 76, 61, 0.12)}
.roaming-target{position:absolute;left:50%;top:calc(50% + 25px);transform:translateX(-50%);padding:7px 12px;border-radius:8px;color:var(--studio-text);background:var(--studio-hover);font-size:12px;pointer-events:none;z-index:46;white-space:nowrap}
@media(max-width:760px){.roaming-panel{max-width:245px;padding:11px}.roaming-actions{gap:5px}.roaming-actions button{padding:7px}}
@media (max-width: 480px) {
  .roaming-launch, .viewport-operations :slotted(button) { min-width: 34px; padding: 0 6px; }
  .roaming-launch span, .viewport-operations :deep(button > span:not(.el-icon)) { display: none; }
}
</style>
