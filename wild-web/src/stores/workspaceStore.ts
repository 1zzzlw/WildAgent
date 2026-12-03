import { defineStore } from 'pinia'
import { h, ref, toRaw, watch } from 'vue'
import { ElMessage, ElMessageBox, ElOption, ElRadio, ElRadioGroup, ElSelect } from 'element-plus'
import 'element-plus/es/components/radio/style/css'
import 'element-plus/es/components/radio-group/style/css'
import { agentBridge } from '../agent/agentBridge'
import { performanceSession, recordBlueprintTransfer } from '../renderer/performanceSession'
import { useAgentStore } from './agentStore'
import { useSceneStore } from './sceneStore'
import { useHistoryStore } from './historyStore'
import { useSelectionStore } from './selectionStore'
import { deepClone } from '../utils/common'
import type { Blueprint } from '../types/blueprint'
import { playUISound } from '../utils/uiSound'
import { useAuthStore } from './authStore'
import { listBuildingCategories } from '../services/buildingCategories'
import { readLocalSceneDraft, removeLocalSceneDraft, writeLocalSceneDraft } from './localSceneDrafts'

export const useWorkspaceStore = defineStore('workspace', () => {
  const isSaving = ref(false)
  const isImporting = ref(false)
  let sessionLoad: AbortController | null = null
  let pendingImport: { documentId: string; categoryId?: number } | undefined
  watch(() => useAuthStore().user?.id, cancelSessionLoad)

  function draftKey(sessionId: string) {
    return JSON.stringify([useAuthStore().user?.id, sessionId])
  }

  function discardLocalDraft(sessionId: string) {
    return removeLocalSceneDraft(draftKey(sessionId))
  }

  let warnedAboutLocalStorage = false
  function cacheActiveDraft() {
    const doc = useSceneStore().document
    const agent = useAgentStore()
    if (!doc?.dirty || !useAuthStore().canEdit) return
    if (!agent.currentSessionId) agent.switchToSession(agent.createSession(doc.name))
    const { name, revision, savedRevision, savedAt } = doc
    void writeLocalSceneDraft(draftKey(agent.currentSessionId), {
      blueprint: toRaw(doc.blueprint), name, revision, savedRevision, savedAt,
      importCategoryId: pendingImport?.documentId === doc.id ? pendingImport.categoryId : undefined,
    }).then(persisted => {
      if (!persisted && !warnedAboutLocalStorage) {
        warnedAboutLocalStorage = true
        ElMessage.warning('浏览器无法持久缓存草稿，关闭页面前请手动保存')
      }
    })
  }

  watch([() => useSceneStore().document?.id, () => useSceneStore().document?.revision,
    () => useSceneStore().document?.dirty, () => useSceneStore().document?.savedRevision], cacheActiveDraft)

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
    cacheActiveDraft()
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
      const draft = await readLocalSceneDraft(draftKey(sessionId))
      if (!current()) return false
      const blueprint = draft?.blueprint ?? await agentBridge.loadSessionBlueprint(sessionId, controller.signal)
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
      const loading = scene.loadBlueprint(source || empty!.blueprint, draft?.name || info?.name || empty?.name,
        draft?.revision, Boolean(source && !draft))
      const doc = scene.document!
      if (draft) {
        doc.savedRevision = draft.savedRevision
        doc.savedAt = draft.savedAt
        pendingImport = draft.importCategoryId !== undefined
          ? { documentId: doc.id, categoryId: draft.importCategoryId } : undefined
        doc.dirty = true
      } else if (source) {
        doc.savedAt = info?.updated_at
      }
      await loading
      if (!current()) return false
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
    if (serverScenes === null && refreshOnly) return
    const serverSessions = (serverScenes ?? []).map((scene, index) => {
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

    if (agentStore.sessions.length === 0) {
      await newScene()
      return
    }

    // 优先恢复上次使用的会话（localStorage），否则恢复最近更新的
    const lastId = agentStore.getLastSessionId()
    const targetId = lastId && agentStore.sessions.some(s => s.session_id === lastId)
      ? lastId
      : agentStore.sessions[0].session_id

    await openSession(targetId)
  }

  async function saveScene(): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const scene = useSceneStore()
    if (scene.isLocked) { ElMessage.warning('蓝图已锁定，请先由管理员解锁'); return false }
    const agent = useAgentStore()
    const doc = scene.document
    if (!doc || isSaving.value || scene.isCommitting || scene.isLoading) return false
    if (!agent.currentSessionId) agent.switchToSession(agent.createSession(doc.name))
    const sessionId = agent.currentSessionId
    const accountId = useAuthStore().user?.id
    const key = draftKey(sessionId)
    const revision = doc.revision
    const blueprint = deepClone(doc.blueprint)
    const imported = pendingImport?.documentId === doc.id ? pendingImport : undefined
    const issues = scene.validate(blueprint)
    isSaving.value = true
    try {
      const saved = await agentBridge.syncBlueprintToBackend(
        blueprint as unknown as Record<string, unknown>, {
          sessionId, revision, baseRevision: doc.savedRevision ?? 0,
          operationId: crypto.randomUUID(), label: imported ? '导入蓝图' : '保存蓝图', categoryId: imported?.categoryId,
        },
      )
      if (useAuthStore().user?.id !== accountId) return false
      if (!saved) {
        if (scene.document === doc) doc.dirty = true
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
      if (scene.document === doc && agent.currentSessionId === sessionId) {
        if (doc.revision === revision) {
          scene.markSaved()
          await removeLocalSceneDraft(key)
        } else {
          doc.savedRevision = revision
          doc.savedAt = Date.now()
        }
      }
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
    const scene = useSceneStore()
    if (isSaving.value || isImporting.value || scene.isCommitting) return false
    cacheActiveDraft()
    cancelSessionLoad()
    const agent = useAgentStore()
    agent.switchToSession(agent.createSession())
    useHistoryStore().clear()
    useSelectionStore().clearSelection()
    const empty = scene.createEmptyDocument()
    await scene.loadBlueprint(empty.blueprint, empty.name, undefined, false)
    return true
  }

  async function importFile(file: File): Promise<boolean> {
    const auth = useAuthStore()
    if (!auth.canEdit) return false
    const accountId = auth.user?.id
    if (isImporting.value || isSaving.value || useSceneStore().isCommitting) return false
    cacheActiveDraft()
    cancelSessionLoad()
    isImporting.value = true
    try {
      const profileSession = performanceSession.value
      const blueprint = JSON.parse(await file.text()) as Blueprint
      // 检查文件结构，确保包含 meta 和 geometry
      if (!blueprint || !blueprint.meta || typeof blueprint.meta !== 'object' || Array.isArray(blueprint.meta)
        || !blueprint.geometry || typeof blueprint.geometry !== 'object' || Array.isArray(blueprint.geometry)) {
        throw new Error('文件缺少 meta 或 geometry 对象')
      }
      if (profileSession) recordBlueprintTransfer(blueprint, profileSession, {
        source: 'file', rawBytes: file.size, encodedBytes: null, transferBytes: null, encoding: null,
      })
      const scene = useSceneStore()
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
            h('p', { style: { marginTop: '12px', fontSize: '12px' } }, mode.value === 'replace'
              ? '确认后将覆盖服务器上的这份蓝图。'
              : '确认后将保存为服务器上的新蓝图。'),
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
          confirmButtonText: '导入并保存',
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
      if (auth.user?.id !== accountId) return false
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
      const loading = scene.loadBlueprint(blueprint, file.name,
        baseRevision === undefined ? undefined : baseRevision + 1, false)
      const imported = scene.document
      if (imported) {
        imported.savedRevision = baseRevision
        pendingImport = { documentId: imported.id, categoryId: categoryId.value }
        imported.dirty = true
      }
      await loading
      if (scene.document !== imported || agent.currentSessionId !== sessionId || auth.user?.id !== accountId) return false
      cacheActiveDraft()
      const saved = await saveScene()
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

  return { isSaving, isImporting, saveScene, newScene, importFile, openSession, restoreSessions, discardLocalDraft }
})
