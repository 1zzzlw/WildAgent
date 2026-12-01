<template>
  <div class="session-list-panel">
    <button type="button" class="session-picker" aria-haspopup="dialog"
      :aria-label="`切换会话，当前：${currentName}，${sessionPresenceText(agentStore.currentSessionId)}`" @click="openPicker">
      <span :class="['header-dot', `dot-${currentStatus}`]"></span>
      <span class="session-picker-summary">
        <span class="current-session-name" :title="currentName">{{ currentName }}</span>
        <span class="current-session-presence" :title="sessionPresenceText(agentStore.currentSessionId)">{{ sessionPresenceText(agentStore.currentSessionId) }}</span>
      </span>
      <span class="switch-label">切换会话</span>
      <el-icon><ArrowDown /></el-icon>
    </button>
    <el-button v-if="auth.canEdit" class="new-session-btn" size="small" @click="$emit('new')">
      <el-icon><Plus /></el-icon><span>新建</span>
    </el-button>

    <el-dialog
      v-model="pickerVisible"
      title="切换会话"
      class="session-dialog"
      width="min(680px, calc(100vw - 32px))"
      top="12vh"
      append-to-body
      @opened="searchInput?.focus()"
    >
      <p v-if="scene.document?.dirty" class="session-save-notice" role="status">
        <el-icon><WarningFilled /></el-icon>当前场景有未保存的修改。保存成功后才会切换会话。
      </p>
      <div class="session-picker-tools">
        <el-input ref="searchInput" v-model="searchQuery" placeholder="搜索会话名称或 ID"
          :prefix-icon="Search" clearable aria-label="搜索会话" />
        <el-button v-if="auth.canEdit" type="primary" @click="createSession">
          <el-icon><Plus /></el-icon><span>新建会话</span>
        </el-button>
      </div>
      <div class="session-list-hint">
        <span>{{ filteredSessions.length }} 个会话</span>
        <span>按创建时间排序</span>
      </div>
      <div class="session-cards" aria-label="会话列表">
        <div v-for="session in filteredSessions" :key="session.session_id"
          :class="['session-card', { 'session-active': session.session_id === agentStore.currentSessionId }]">
          <button type="button" class="session-select"
            :aria-current="session.session_id === agentStore.currentSessionId ? 'true' : undefined"
            @click="selectSession(session.session_id)">
            <span :class="['header-dot', `dot-${session.status}`]"></span>
            <span class="session-card-body">
              <span class="session-name-row">
                <span class="session-name" :title="session.name">{{ session.name || '新建筑' }}</span>
                <span v-if="session.session_id === agentStore.currentSessionId" class="current-badge">当前</span>
              </span>
              <span class="session-presence" :class="{ occupied: presence.operatorsBySession[session.session_id]?.length }">
                {{ sessionPresenceText(session.session_id) }}
              </span>
              <span class="session-meta">
                <span>{{ statusLabel(session.status) }}</span>
                <span v-if="session.locked">已锁定</span>
                <span v-if="session.elements_count || session.components_count">{{ session.elements_count || 0 }} 个元素</span>
                <span :title="new Date(session.created_at).toLocaleString('zh-CN')">创建于 {{ formatRelativeTime(session.created_at) }}</span>
              </span>
              <span class="session-id">{{ session.session_id }}</span>
            </span>
          </button>
          <el-dropdown v-if="auth.canEdit" trigger="click" placement="bottom-end" popper-class="session-menu">
            <button type="button" class="menu-trigger" :aria-label="`管理会话：${session.name || '新建筑'}`">···</button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :disabled="session.locked" @click="renameSession(session)">重命名</el-dropdown-item>
                <el-dropdown-item v-if="!session.filename || auth.isAdmin" :disabled="session.locked" @click="$emit('delete', session.session_id)"
                  class="danger-item">删除</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
        <div v-if="filteredSessions.length === 0" class="session-empty">
          {{ searchQuery.trim() ? '没有找到匹配的会话，试试其他名称或 ID' : '暂无会话，可以新建一个会话' }}
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { ElDialog, ElMessageBox, type InputInstance } from 'element-plus'
import 'element-plus/es/components/dialog/style/css'
import { ArrowDown, Plus, Search, WarningFilled } from '@element-plus/icons-vue'
import { useAgentStore, formatRelativeTime } from '../../stores/agentStore'
import type { SessionInfo } from '../../types/agent'
import { useUIStore } from '../../stores/uiStore'
import { useAuthStore } from '../../stores/authStore'
import { useSceneStore } from '../../stores/sceneStore'
import { usePresenceStore } from '../../extensions/presence/store'
const auth = useAuthStore()
const scene = useSceneStore()
const presence = usePresenceStore()

const agentStore = useAgentStore()
const emit = defineEmits<{
  switch: [sessionId: string]
  new: []
  delete: [sessionId: string]
  refresh: []
}>()

const ui = useUIStore()
const pickerVisible = computed({ get: () => ui.sessionPickerVisible, set: value => { ui.sessionPickerVisible = value } })
const searchQuery = ref('')
const searchInput = ref<InputInstance>()
watch(pickerVisible, visible => {
  if (visible) {
    searchQuery.value = ''
    emit('refresh')
  }
})
const currentInfo = computed(() =>
  agentStore.sessions.find(session => session.session_id === agentStore.currentSessionId)
)
const currentName = computed(() => currentInfo.value?.name || '新建筑')
const currentStatus = computed(() => currentInfo.value?.status || 'draft')
const filteredSessions = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  return agentStore.sessions
    .filter(session => !query || session.name.toLowerCase().includes(query) || session.session_id.toLowerCase().includes(query))
    .slice()
    .sort((a, b) => b.created_at - a.created_at || a.session_id.localeCompare(b.session_id))
})

function openPicker() {
  searchQuery.value = ''
  pickerVisible.value = true
}

function selectSession(sessionId: string) {
  emit('switch', sessionId)
  pickerVisible.value = false
}

function createSession() {
  emit('new')
  pickerVisible.value = false
}

async function renameSession(session: SessionInfo) {
  try {
    const { value } = await ElMessageBox.prompt('请输入新的会话名称', '重命名会话', {
      inputValue: session.name,
      customClass: 'session-rename-dialog',
      inputValidator: value => Boolean(value?.trim()) || '会话名称不能为空',
      confirmButtonText: '保存',
      cancelButtonText: '取消',
    })
    const name = value.trim()
    if (name !== session.name) agentStore.renameSession(session.session_id, name)
  } catch {
    // 用户取消
  }
}

function statusLabel(status: SessionInfo['status']) {
  return { saved: '已保存', draft: '草稿', generating: '生成中' }[status]
}

function sessionPresenceText(sessionId: string) {
  if (!presence.isConnected) return '使用状态未连接'
  if (!presence.sessionActivitySupported) return '使用状态暂不可用'
  const operators = presence.operatorsBySession[sessionId] || []
  if (!operators.length) return '空闲 · 无人操作'
  const labels = { active: '操作中', idle: '空闲', generating: '生成中' }
  return operators.map(client => `${client.username || client.display_name} · ${labels[client.activity || 'idle']}`).join('；')
}
</script>

<style scoped>
.session-list-panel,
:global(.session-dialog),
:global(.session-menu),
:global(.blueprint-import-dialog),
:global(.blueprint-import-options),
:global(.session-rename-dialog) {
  --el-color-primary: var(--studio-accent);
  --el-color-primary-light-9: var(--studio-muted);
  --el-bg-color: var(--studio-surface);
  --el-bg-color-overlay: var(--studio-surface);
  --el-fill-color-blank: var(--studio-surface);
  --el-fill-color-light: var(--studio-hover);
  --el-text-color-primary: var(--studio-text);
  --el-text-color-regular: var(--studio-muted);
  --el-text-color-secondary: var(--studio-muted);
  --el-text-color-placeholder: var(--studio-muted);
  --el-border-color: var(--studio-border);
  --el-border-color-light: var(--studio-border);
  --el-border-color-lighter: var(--studio-border);
  color-scheme: dark;
}

.session-list-panel {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--studio-border);
  background: var(--studio-hover);
}

.session-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  min-height: 46px;
  padding: 0 10px;
  border: 1px solid var(--studio-border);
  border-radius: 6px;
  background: var(--studio-hover);
  color: var(--el-text-color-secondary);
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s;
}

.session-picker-summary {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 2px;
  text-align: left;
}

.current-session-presence {
  color: var(--studio-muted);
  font-size: 11px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-presence {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  word-break: keep-all;
  overflow-wrap: anywhere;
  color: var(--studio-muted);
}

.session-presence.occupied { color: var(--studio-accent); }

.session-picker:hover,
.session-card:hover {
  border-color: var(--studio-accent-border);
  background-color: var(--studio-hover);
}

.current-session-name,
.session-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  text-align: left;
  font-size: 13px;
  line-height: 1.5;
  color: var(--el-text-color-primary);
}

.switch-label {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--studio-accent);
}

.new-session-btn {
  height: 32px;
  margin: 0;
  border-color: var(--el-border-color);
  background: transparent;
  color: var(--el-text-color-regular);
}

.header-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dot-saved { background: var(--studio-hover); }
.dot-draft { background: var(--studio-warm); }
.dot-generating { background: var(--studio-hover); }

.session-save-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--studio-warm);
  color: var(--studio-orange);
  line-height: 1.5;
}
.session-save-notice .el-icon { flex: none; }
.session-picker-tools {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
}

.session-picker-tools .el-button {
  margin: 0;
}

.session-list-hint,
.session-name-row,
.session-meta {
  display: flex;
  align-items: center;
  gap: 10px;
}

.session-list-hint {
  justify-content: space-between;
  margin: 16px 0 10px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.session-cards {
  max-height: min(460px, calc(76dvh - 170px));
  padding: 2px 4px 2px 2px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.session-card {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding-right: 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  transition: background-color 0.15s, border-color 0.15s;
}

.session-active {
  border-color: var(--el-color-primary);
  background: var(--studio-hover);
}

.session-select {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  min-width: 0;
  padding: 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font: inherit;
  color: var(--el-text-color-primary);
}

.session-card-body {
  flex: 1;
  min-width: 0;
}

.session-name {
  font-weight: 500;
}

.current-badge {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--el-color-primary);
}

.session-meta {
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.session-id {
  display: block;
  margin-top: 4px;
  overflow-wrap: anywhere;
  font-size: 11px;
  line-height: 1.5;
  color: var(--el-text-color-placeholder);
}

.menu-trigger {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--el-text-color-secondary);
  font-size: 18px;
  cursor: pointer;
}

.menu-trigger:hover {
  background: var(--studio-hover);
}

.danger-item {
  color: var(--el-color-danger);
}

.session-empty {
  padding: 40px 12px;
  text-align: center;
  color: var(--el-text-color-secondary);
}

.session-picker:focus-visible,
.session-select:focus-visible,
.menu-trigger:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}

@media (max-width: 420px) {
  .switch-label {
    display: none;
  }

  .session-picker-tools {
    grid-template-columns: minmax(0, 1fr);
  }

  .session-picker-tools .el-button {
    justify-self: end;
  }
}

@media (prefers-reduced-motion: reduce) {
  .session-picker,
  .session-card {
    transition: none;
  }
}
</style>
