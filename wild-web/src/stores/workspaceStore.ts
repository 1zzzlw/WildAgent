import { defineStore } from 'pinia'
import { h, ref, watch } from 'vue'
import { ElMessage, ElMessageBox, ElOption, ElRadio, ElRadioGroup, ElSelect } from 'element-plus'
import 'element-plus/es/components/radio/style/css'
import 'element-plus/es/components/radio-group/style/css'
import { agentBridge } from '../agent/agentBridge'
import { useAgentStore } from './agentStore'
import { useSceneStore } from './sceneStore'
import { useHistoryStore } from './historyStore'
import { useSelectionStore } from './selectionStore'
import { deepClone } from '../utils/common'
import type { SessionInfo } from '../types/agent'
import type { Blueprint } from '../types/blueprint'
import { playUISound } from '../utils/uiSound'
import { useAuthStore } from './authStore'
import { listBuildingCategories } from '../services/buildingCategories'

export const useWorkspaceStore = defineStore('workspace', () => {
  const isSaving = ref(false)
  const isImporting = ref(false)
  let sessionLoad: AbortController | null = null
  let pendingImport: { documentId: string; categoryId?: number; baseRevision?: number } | undefined
  watch(() => useAuthStore().user?.id, cancelSessionLoad)

  function cancelSessionLoad() {
    sessionLoad?.abort()
    sessionLoad = null
    const scene = useSceneStore()
    scene.cancelReconstruction()
    scene.isLoading = false
  }

  /** 蓝图优先显示，聊天记录独立恢复；离开会话后取消未完成的加载。 */
  async function openSession(sessionId: string): Promise<boolean> {
    const scene = useSceneStore()
    if (isImporting.value || isSaving.value || scene.isCommitting) return false
    if (scene.document?.dirty && !await saveScene()) return false
    cancelSessionLoad()
    const controller = new AbortController()
    sessionLoad = controller
    scene.isLoading = true
    const agent = useAgentStore()
    const accountId = useAuthStore().user?.id
    const current = () => sessionLoad === controller && !controller.signal.aborted
      && useAuthStore().user?.id === accountId

    void agentBridge.fetchSessionMessages(sessionId, controller.signal).then(messages => {
      if (messages && current()) agent.mergeMessagesForSession(sessionId, messages)
    })
    void agentBridge.fetchSessionTurns(sessionId, controller.signal).then(turns => {
      if (turns && current()) agent.mergeTurnsForSession(sessionId, turns)
    })
    try {
      const blueprint = await agentBridge.loadSessionBlueprint(sessionId, controller.signal)
      if (!current()) return false
      const info = agent.sessions.find(item => item.session_id === sessionId)
      if (!blueprint && info?.status !== 'draft') {
        ElMessage.error('无法读取会话蓝图，请稍后重试')
        return false
      }
      // 蓝图成功读取后才切换，读取失败时继续保留原会话和画布。
      agent.switchToSession(sessionId)
      useHistoryStore().clear()
      useSelectionStore().clearSelection()
      const source = blueprint as unknown as Blueprint | null
      const empty = source ? undefined : scene.createEmptyDocument()
      await scene.loadBlueprint(source || empty!.blueprint, info?.name || empty?.name)
      if (!current()) return false
      scene.markSaved()
      return true
    } finally {
      if (current()) scene.isLoading = false
    }
  }

  async function restoreSessions(refreshOnly = false) {
    const agentStore = useAgentStore()
    const auth = useAuthStore()
    if (!auth.user) return
    // 有正在执行/待审核的任务时，保持当前会话，避免被服务器快照切走。
    const hasActiveTask = agentStore.currentTurns.some(
      turn => turn.status === 'running' || turn.status === 'waiting_review',
    )
    if (hasActiveTask && !refreshOnly) return
    const restoringSessionId = agentStore.currentSessionId
    const restoringAccountId = auth.user?.id
    const serverScenes = await agentBridge.fetchSessionList()
    if (!auth.user || auth.user.id !== restoringAccountId) return
    if (!refreshOnly && agentStore.currentSessionId !== restoringSessionId) return
    if (serverScenes === null) {
      // 后端暂不可用时，从 localStorage 恢复草稿会话
      if (!refreshOnly) restoreFromLocalDrafts()
      return
    }

    const serverSessions = serverScenes.map((scene, index) => {
      const filename = scene.filename || ''
      const basename = filename.split(/[\\/]/).pop()?.replace(/\.wild$/, '') || ''
      const match = basename.match(/^(session_\d+)/)
      const session_id = scene.session_id || (match ? match[1] : basename) || `session_restored_${index}`
      return {
        session_id,
        filename: filename || undefined,
        locked: Boolean(scene.locked),
        name: scene.name,
        created_at: scene.created_at || scene.updated_at,
        updated_at: scene.updated_at,
        elements_count: scene.elements_count,
        components_count: scene.components_count || 0,
        message_count: scene.message_count || 0,
        building_type: scene.building_type,
        category_id: scene.category_id,
        status: agentStore.sessions.find(session => session.session_id === session_id)?.status === 'generating'
          ? 'generating' as const : scene.status === 'draft' ? 'draft' as const : 'saved' as const,
      }
    })
    agentStore.replaceSessions(serverSessions)
    if (refreshOnly) return

    if (serverSessions.length === 0) {
      await newScene()
      return
    }

    // 优先恢复上次使用的会话（localStorage），否则恢复最近更新的
    const lastId = loadLastSessionFromLocal()
    const targetId = lastId && serverSessions.find(s => s.session_id === lastId)
      ? lastId
      : serverSessions[0].session_id

    await openSession(targetId)
  }

  function restoreFromLocalDrafts() {
    const agentStore = useAgentStore()
    const drafts = loadDraftSessionsFromLocal()
    if (drafts.length > 0) {
      agentStore.replaceSessions(drafts)
      agentStore.switchToSession(drafts[0].session_id)
    } else {
      const newId = agentStore.createSession()
      agentStore.switchToSession(newId)
    }
    const sceneStore = useSceneStore()
    const doc = sceneStore.createEmptyDocument()
    sceneStore.loadBlueprint(doc.blueprint, doc.name)
  }

  function loadLastSessionFromLocal(): string | null {
    try { return localStorage.getItem('wild_last_session') } catch { return null }
  }

  function loadDraftSessionsFromLocal(): SessionInfo[] {
    try {
      const raw = localStorage.getItem('wild_draft_sessions')
      return raw ? JSON.parse(raw) : []
    } catch { return [] }
  }

  async function saveScene(baseRevision?: number): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const scene = useSceneStore()
    if (scene.isLocked) { ElMessage.warning('蓝图已锁定，请先由管理员解锁'); return false }
    const agent = useAgentStore()
    const doc = scene.document
    if (!doc || isSaving.value || scene.isCommitting) return false
    if (!agent.currentSessionId) agent.switchToSession(agent.createSession(doc.name))
    const sessionId = agent.currentSessionId
    const revision = doc.revision
    const blueprint = deepClone(doc.blueprint)
    const imported = pendingImport?.documentId === doc.id ? pendingImport : undefined
    const issues = scene.validate(blueprint)
    isSaving.value = true
    try {
      const saved = await agentBridge.syncBlueprintToBackend(
        blueprint as unknown as Record<string, unknown>, {
          sessionId, revision, baseRevision: baseRevision ?? imported?.baseRevision ?? revision,
          operationId: crypto.randomUUID(), label: imported ? '导入蓝图' : '保存蓝图', categoryId: imported?.categoryId,
        },
      )
      if (!saved) {
        if (scene.document === doc) doc.dirty = true
        ElMessage.error('保存失败，当前草稿已保留，请检查连接后重试')
        playUISound('error')
        return false
      }
      const elements = blueprint.geometry.elements?.length || 0
      const components = blueprint.geometry.components?.length || 0
      agent.updateSessionInfo(sessionId, blueprint.meta.name || doc.name, elements + components, components)
      agent.setSessionSaved(sessionId)
      if (imported) {
        const session = agent.sessions.find(item => item.session_id === sessionId)
        if (session && imported.categoryId !== undefined) session.category_id = imported.categoryId || null
        if (pendingImport === imported) pendingImport = undefined
      }
      // 保存期间可能继续编辑或切换文档，只清除与本次快照一致的未保存状态。
      if (scene.document === doc && doc.revision === revision && agent.currentSessionId === sessionId) scene.markSaved()
      const errors = issues.filter(issue => issue.level === 'error').length
      ElMessage.success(errors ? `草稿已保存到服务器，仍有 ${errors} 项校验问题` : '已保存到服务器')
      playUISound('save')
      return true
    } finally {
      isSaving.value = false
    }
  }

  async function newScene(): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    cancelSessionLoad()
    const scene = useSceneStore()
    if (scene.document?.dirty && !await saveScene()) return false
    const agent = useAgentStore()
    agent.switchToSession(agent.createSession())
    useHistoryStore().clear()
    useSelectionStore().clearSelection()
    const empty = scene.createEmptyDocument()
    await scene.loadBlueprint(empty.blueprint, empty.name)
    return true
  }

  async function importFile(file: File): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    if (isImporting.value || isSaving.value) return false
    cancelSessionLoad()
    isImporting.value = true
    try {
      const blueprint = JSON.parse(await file.text()) as Blueprint
      // 检查文件结构，确保包含 meta 和 geometry
      if (!blueprint || !blueprint.meta || typeof blueprint.meta !== 'object' || Array.isArray(blueprint.meta)
        || !blueprint.geometry || typeof blueprint.geometry !== 'object' || Array.isArray(blueprint.geometry)) {
        throw new Error('文件缺少 meta 或 geometry 对象')
      }
      const scene = useSceneStore()
      if (scene.document?.dirty && !await saveScene()) return false
      const [candidates, categories] = await Promise.all([
        agentBridge.findBlueprintImportCandidates(file.name, blueprint), listBuildingCategories(),
      ])
      const available = candidates.find(item => !item.locked)
      const selected = ref((available || candidates[0])?.filename)
      const mode = ref(available ? 'replace' : 'copy')
      const categoryId = ref<number>()
      try {
        await ElMessageBox({
          title: candidates.length ? '已存在同名或匹配的建筑' : '导入 WILD 蓝图',
          customClass: 'blueprint-import-dialog',
          message: () => h('div', [
            h('p', { style: { overflowWrap: 'anywhere' } }, candidates.length
              ? `「${blueprint.meta.name || file.name}」匹配到 ${candidates.length} 份已有蓝图，请选择导入方式。`
              : blueprint.meta.name || file.name),
            candidates.length ? h(ElRadioGroup, {
              modelValue: mode.value,
              'onUpdate:modelValue': (value: unknown) => { mode.value = String(value) },
              style: { display: 'grid', gap: '8px', margin: '16px 0' },
              'aria-label': '导入方式',
            }, () => [
              h(ElRadio, { value: 'replace', disabled: !available }, () => '覆盖已有蓝图'),
              h(ElRadio, { value: 'copy' }, () => '另存为新会话，保留两份'),
            ]) : null,
            mode.value === 'replace' && candidates.length > 1 ? h(ElSelect, {
              modelValue: selected.value,
              'onUpdate:modelValue': (value: unknown) => { selected.value = String(value) },
              style: { width: '100%' },
              'aria-label': '选择要覆盖的蓝图',
              popperClass: 'blueprint-import-options',
            }, () => candidates.map(item => h(ElOption, {
              key: item.filename, label: `${item.filename}${item.locked ? '（已锁定）' : ''}`,
              value: item.filename, disabled: item.locked,
            }))) : null,
            candidates.length ? h('p', { style: { marginTop: '12px', fontSize: '12px' } }, mode.value === 'replace'
              ? '覆盖将替换蓝图内容，保留原会话、聊天记录和创建时间。'
              : available ? '另存会创建一份新蓝图，原蓝图保持不变。' : '已有蓝图均已锁定，可以另存为新会话。') : null,
            h('label', { style: { display: 'grid', gap: '6px', marginTop: '14px' } }, [
              '建筑分类',
              h('select', {
                class: 'building-category-select',
                value: categoryId.value ?? (mode.value === 'replace' ? -1 : 0),
                onChange: (event: Event) => {
                  const value = Number((event.target as HTMLSelectElement).value)
                  categoryId.value = value < 0 ? undefined : value
                },
              }, [
                mode.value === 'replace' ? h('option', { value: -1 }, '保留原分类') : null,
                h('option', { value: 0 }, '未分类'),
                ...categories.map(item => h('option', { value: item.id, key: item.id }, item.name)),
              ]),
            ]),
          ]),
          showCancelButton: true,
          confirmButtonText: '确认导入',
          cancelButtonText: '取消',
          closeOnClickModal: false,
        })
      } catch { return false }
      const target = mode.value === 'replace' ? candidates.find(item => item.filename === selected.value) : undefined
      if (mode.value === 'replace' && !target) return false
      const agent = useAgentStore()
      if (target?.locked) throw new Error('蓝图已锁定，请先由管理员解锁再导入替换')
      let baseRevision: number | undefined
      if (target) {
        const existing = await agentBridge.loadSessionBlueprint(target.session_id, undefined, target.filename) as Blueprint | null
        if (!existing) throw new Error('无法读取待覆盖蓝图，原蓝图保持不变，请稍后重试')
        baseRevision = existing.editor?.revision ?? 1
      }
      const sessionId = target?.session_id || agent.createSession(blueprint.meta.name)
      const originalCreatedAt = agent.sessions.find(item => item.session_id === sessionId)?.created_at
      // 先绑定原会话和文件路径，保存及后续编辑都覆盖同一条数据库记录。
      agent.switchToSession(sessionId)
      if (target) {
        const session = agent.sessions.find(item => item.session_id === sessionId)!
        Object.assign(session, target, { created_at: originalCreatedAt ?? target.created_at })
      }
      useHistoryStore().clear()
      useSelectionStore().clearSelection()
      // 渲染蓝图文件
      const loading = scene.loadBlueprint(blueprint, file.name, baseRevision === undefined ? undefined : baseRevision + 1)
      const imported = scene.document
      if (imported) {
        imported.dirty = true
        pendingImport = { documentId: imported.id, categoryId: categoryId.value, baseRevision }
      }
      await loading
      if (scene.document !== imported || agent.currentSessionId !== sessionId) return false
      const saved = await saveScene(baseRevision)
      if (target) {
        const [messages, turns] = await Promise.all([
          agentBridge.fetchSessionMessages(sessionId), agentBridge.fetchSessionTurns(sessionId),
        ])
        if (messages) agent.mergeMessagesForSession(sessionId, messages)
        if (turns) agent.mergeTurnsForSession(sessionId, turns)
      }
      return saved
    } catch (error) {
      ElMessage.error(`导入失败：${error instanceof Error ? error.message : String(error)}`)
      return false
    } finally {
      isImporting.value = false
    }
  }

  return { isSaving, isImporting, saveScene, newScene, importFile, openSession, restoreSessions }
})
