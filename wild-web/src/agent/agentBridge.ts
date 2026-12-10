/**
 * Agent WebSocket 通信桥接
 *
 * 管理前后端 WebSocket 连接和消息收发：
 *
 * 核心功能：
 * - connect(): 连接到 Agent WebSocket 服务
 * - disconnect(): 断开连接
 * - sendUserMessage(): 发送用户消息 + 场景上下文
 * - handleMessage(): 处理后端返回的消息
 *
 * 重连机制：
 * - 指数退避（1s → 2s → 4s → 8s → 16s → 30s 上限）
 * - ±25% 随机抖动避免惊群效应
 * - 最大重试 10 次，超出后停止
 * - 连接成功后重置重试计数
 *
 * 心跳机制：
 * - 每 15 秒发送 ping
 * - 30 秒内未收到任何服务端消息则判定连接断开
 * - 主动关闭并触发重连
 * - 监听页面可见性变化：恢复可见时立即检测连接状态并补发心跳，避免浏览器后台节流导致误断连
 *
 * 连接状态：
 * - connecting / connected / disconnected / reconnecting
 * - 通过 agentStore 暴露给 UI 层
 *
 * 消息处理：
 * - agent_step: 更新执行步骤显示
 * - thinking_delta / thinking_status: 追加模型真实思考内容并更新状态
 * - patch_proposal: 设置待确认 Patch
 * - agent_reply: 添加 Agent 回复消息
 * - error: 显示错误信息
 * - network_error: 后端心跳超时通知 → 显示网络错误提示
 *
 * 用于：
 * - AI 对话面板的实时通信
 * - Agent 流式响应显示
 * - Patch 提案推送
 * 
 */

import { useAgentStore } from '../stores/agentStore'
import { ElMessage } from 'element-plus'
import { compactSceneName, useSceneStore } from '../stores/sceneStore'
import { useSelectionStore } from '../stores/selectionStore'
import { useAuthStore } from '../stores/authStore'
import { performanceSession, readHttpTransfer, recordBlueprintTransfer } from '../renderer/performanceSession'
import { usePresenceStore } from '../extensions/presence/store'
import { trackSessionActivity } from '../extensions/presence/activity'
import { PRESENCE_VISITOR_NAME_CHANGED_EVENT } from '../extensions/presence/types'
import { generateSceneSummary } from '../wild/sceneSummary'
import { AGENT_PROTOCOL_VERSION, createUserMessageRequest } from './protocol'
import type { AgentMessage, AgentReplyResponse, AgentTurn, BlueprintGeneratedResponse, ChatMessage, SessionInfo, SessionPage, StopGenerationRequest } from '../types/agent'
import type { Blueprint } from '../types/blueprint'

type BlueprintImportTarget = SessionInfo & { filename: string }

/** 重连配置 */
const RECONNECT_CONFIG = {
  initialDelay: 1000,    // 初始重连延迟 1s
  maxDelay: 30000,       // 最大重连延迟 30s
  factor: 2,             // 指数退避因子
  jitter: 0.25,          // ±25% 随机抖动
  maxAttempts: 10        // 最大重试次数
} as const

/** 心跳配置 */
const HEARTBEAT_CONFIG = {
  interval: 15000,       // ping 间隔 15s
  timeout: 30000         // 后端长计算期间允许最多 30s 响应延迟
} as const

/**
 * 将 meta.name 转换为安全的文件名片段（与后端 _safe_name_slug 对齐）。
 * 保留中文、字母、数字，其余替换为 _，最长 40 字符。
 */
function safeNameSlug(name: string): string {
  return name
    .replace(/[^\w\u4e00-\u9fff]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40)
}

/**
 * 构建蓝图保存的相对路径：YYYY-MM-DD/{sessionId}_{nameSlug}.wild
 * 格式与后端存储结构对应，方便按日期浏览文件。
 *
 * 注意：日期必须使用浏览器本地时间（与后端 datetime.date.today() 对齐）。
 * 用 toISOString() 取的是 UTC 日期，在 UTC+8 凌晨 0-8 点会落到前一天，
 * 导致前端 PUT 与后端 GET/DELETE 的路径日期目录不一致。
 */
function buildSceneRelPath(sessionId: string, blueprint: Record<string, unknown>): string {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`  // 本地 YYYY-MM-DD
  const meta = blueprint.meta as Record<string, unknown> | undefined
  const name = typeof meta?.name === 'string' ? meta.name : ''
  const slug = safeNameSlug(name)
  const filename = slug ? `${sessionId}_${slug}.wild` : `${sessionId}.wild`
  return `${today}/${filename}`
}

export class AgentBridge {
  private ws: WebSocket | null = null
  private url: string

  // 重连状态
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay: number = RECONNECT_CONFIG.initialDelay
  private reconnectAttempts: number = 0

  // 心跳状态
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private pongTimeoutTimer: ReturnType<typeof setTimeout> | null = null

  // 标记是否为主动断开（不触发重连）
  private manualDisconnect: boolean = false

  // 页面可见性变化处理（解决浏览器后台标签页节流 setInterval 导致心跳中断的问题）
  private visibilityChangeHandler: (() => void) | null = null
  private lastHiddenTime: number = 0
  private visitorNameChangeHandler: EventListener | null = null
  private activityTracker: ReturnType<typeof trackSessionActivity> | null = null
  /** 将迟到事件路由回发起请求的会话，避免切换会话后串消息。 */
  private requestContexts = new Map<string, {
    sessionId: string
    turnId: string
    durable: boolean
    submission?: { payload?: string; accountId: string; checkedAt: number }
  }>()
  /** 每个持久化请求最后处理的关键事件序号，用于补发去重。 */
  private lastEventSequences = new Map<string, number>()
  /** 产物加载与正式回复可能紧邻到达；回复必须等产物处理完再落盘。 */
  private artifactTasks = new Map<string, Promise<boolean>>()
  /** 同一会话的 Turn 快照必须串行提交，避免旧的 running 覆盖新的 completed。 */
  private turnSyncQueues = new Map<string, Promise<boolean>>()
  private messageSyncQueues = new Map<string, Promise<boolean>>()
  private blueprintCache = new Map<string, { etag: string; text: string }>()
  private blueprintCacheAccount = ''


  constructor(url?: string) {
    this.url = url ?? this.buildDefaultUrl()
  }

  /** 根据当前页面地址生成 WebSocket URL，通过 nginx /ws/ 代理 */
  private buildDefaultUrl(): string {
    if (typeof window === 'undefined') return 'ws://localhost/ws/agent'
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${wsProtocol}//${window.location.host}/ws/agent`
  }

  /** Presence 展示名只作为连接参数，不参与 Agent 请求。 */
  private buildConnectionUrl(visitorName: string): string {
    if (!visitorName) return this.url
    const separator = this.url.includes('?') ? '&' : '?'
    return `${this.url}${separator}visitor_name=${encodeURIComponent(visitorName)}`
  }

  /** 初始化连接 */
  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) return
    const agentStore = useAgentStore()
    const presenceStore = usePresenceStore()

    this.manualDisconnect = false
    presenceStore.setConnectionStatus('connecting')
    agentStore.setConnectionStatus('connecting')

    try {
      this.setupVisitorNameListener()
      this.ws = new WebSocket(this.buildConnectionUrl(presenceStore.visitorName))
      const connection = this.ws

      this.ws.onopen = () => {
        if (this.ws !== connection) return
        console.log('[AgentBridge] WebSocket 已连接')
        presenceStore.setConnectionStatus('connected')
        agentStore.setConnectionStatus('connected')
        agentStore.clearNetworkError()

        // 重置重连计数器
        this.reconnectAttempts = 0
        this.reconnectDelay = RECONNECT_CONFIG.initialDelay

        // 启动心跳 + 页面可见性监听
        this.startHeartbeat()
        this.setupVisibilityListener()
        this.activityTracker?.dispose()
        this.activityTracker = trackSessionActivity(state => {
          if (this.ws === connection && connection.readyState === WebSocket.OPEN) connection.send(JSON.stringify({
            protocol_version: AGENT_PROTOCOL_VERSION, type: 'presence_activity', ...state,
          }))
        })
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer)
          this.reconnectTimer = null
        }
        this.resumeActiveGenerations()
      }

      this.ws.onmessage = (event) => {
        if (this.ws !== connection) return
        try {
          const message: AgentMessage = JSON.parse(event.data)

          // 任意服务端消息都证明连接仍存活，不应只依赖 pong 清理超时。
          this.handleSocketActivity()

          if (message.protocol_version !== AGENT_PROTOCOL_VERSION) {
            agentStore.addSystemMessage(
              `Agent 协议版本不兼容：收到 ${message.protocol_version || 'unknown'}，当前为 ${AGENT_PROTOCOL_VERSION}`,
            )
            return
          }

          // 优先处理心跳响应（不进入业务逻辑）
          if (message.type === 'pong') {
            this.handlePong(message.timestamp)
            return
          }

          if (message.type === 'network_error') {
            this.handleNetworkError(message.error)
            return
          }

          if (
            'request_id' in message
            && typeof message.request_id === 'string'
            && 'event_seq' in message
            && typeof message.event_seq === 'number'
          ) {
            const lastSequence = this.lastEventSequences.get(message.request_id) || 0
            if (message.event_seq <= lastSequence) return
            this.lastEventSequences.set(message.request_id, message.event_seq)
          }

          this.handleMessage(message)
        } catch (error) {
          console.error('[AgentBridge] 解析消息失败', error)
        }
      }

      this.ws.onerror = () => {
        console.error('[AgentBridge] WebSocket 错误')
      }

      this.ws.onclose = () => {
        if (this.ws !== connection) return
        this.ws = null
        console.log('[AgentBridge] WebSocket 已断开')
        this.activityTracker?.dispose()
        this.activityTracker = null
        this.stopHeartbeat()
        presenceStore.setConnectionStatus(
          this.manualDisconnect ? 'disconnected' : 'reconnecting',
        )
        this.interruptNonDurableTurns('Agent 连接中断，请重新发送请求')

        if (!this.manualDisconnect) {
          // 不在此处设 disconnected，交给 scheduleReconnect 统一管理状态
          this.scheduleReconnect()
        } else {
          agentStore.setConnectionStatus('disconnected')
        }
      }
    } catch (error) {
      console.error('[AgentBridge] 连接失败', error)
      if (!this.manualDisconnect) {
        this.scheduleReconnect()
      } else {
        agentStore.setConnectionStatus('disconnected')
      }
    }
  }

  /** 监听页面可见性变化 —— 解决浏览器后台标签页节流 setInterval 导致心跳中断 */
  private setupVisibilityListener() {
    this.removeVisibilityListener()

    this.visibilityChangeHandler = () => {
      if (document.hidden) {
        this.lastHiddenTime = Date.now()
        console.log('[AgentBridge] 页面隐藏，记录时间')
      } else {
        const hiddenDuration = Date.now() - this.lastHiddenTime
        console.log(`[AgentBridge] 页面恢复可见，隐藏时长: ${hiddenDuration}ms`)

        // 如果隐藏时间超过心跳间隔，立即检测连接状态
        if (hiddenDuration > HEARTBEAT_CONFIG.interval) {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            // 连接看起来还在，发一个 ping 确认
            this.sendPing()
            // 重置心跳定时器，避免旧定时器干扰
            this.stopHeartbeat()
            this.startHeartbeat()
            console.log('[AgentBridge] 页面恢复后已重置心跳')
          } else if (!this.manualDisconnect) {
            // 连接已断开，立即重连（不等定时器）
            console.log('[AgentBridge] 页面恢复后发现连接断开，立即重连')
            this.reconnectAttempts = 0
            this.reconnectDelay = RECONNECT_CONFIG.initialDelay
            this.connect()
          }
        }
      }
    }

    document.addEventListener('visibilitychange', this.visibilityChangeHandler)
  }

  /** 移除页面可见性监听 */
  private removeVisibilityListener() {
    if (this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler)
      this.visibilityChangeHandler = null
    }
  }

  /** 名称修改后只更新 Presence 快照，不重建 Agent 会话。 */
  private setupVisitorNameListener() {
    this.removeVisitorNameListener()
    this.visitorNameChangeHandler = (event: Event) => {
      const visitorName = (event as CustomEvent<unknown>).detail
      if (
        typeof visitorName !== 'string'
        || !this.ws
        || this.ws.readyState !== WebSocket.OPEN
      ) return
      this.ws.send(JSON.stringify({
        protocol_version: AGENT_PROTOCOL_VERSION,
        type: 'presence_identify',
        display_name: visitorName,
      }))
    }
    window.addEventListener(
      PRESENCE_VISITOR_NAME_CHANGED_EVENT,
      this.visitorNameChangeHandler,
    )
  }

  private removeVisitorNameListener() {
    if (!this.visitorNameChangeHandler) return
    window.removeEventListener(
      PRESENCE_VISITOR_NAME_CHANGED_EVENT,
      this.visitorNameChangeHandler,
    )
    this.visitorNameChangeHandler = null
  }

  /** 断开连接（主动，不触发重连） */
  disconnect() {
    this.manualDisconnect = true

    // 清除所有定时器 + 页面可见性监听
    this.clearAllTimers()
    this.removeVisibilityListener()
    this.removeVisitorNameListener()

    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    for (const context of this.requestContexts.values()) delete context.submission

    const agentStore = useAgentStore()
    const presenceStore = usePresenceStore()
    agentStore.setConnectionStatus('disconnected')
    presenceStore.setConnectionStatus('disconnected')
    agentStore.clearNetworkError()
  }

  /** 发送用户消息 */
  sendUserMessage(message: string): string | null {
    const authStore = useAuthStore()
    const accountId = authStore.user?.id
    if (!authStore.canEdit || !accountId) return null
    if (!authStore.hasQuota('ai')) {
      ElMessage.warning('今日 AI 次数已用完，明日北京时间零点恢复')
      return null
    }
    const agentStore = useAgentStore()
    const sceneStore = useSceneStore()
    const selectionStore = useSelectionStore()

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      agentStore.addSystemMessage('未连接到 Agent 服务')
      return null
    }

    if (!sceneStore.document) {
      agentStore.addSystemMessage('无场景文档')
      return null
    }

    const sceneSummary = generateSceneSummary(sceneStore.document.blueprint)
    const selection = [...selectionStore.selectedIds]
    const recentMessages: Array<{ role: 'user' | 'assistant'; content: string }> = agentStore
      .getMessagesForSession(agentStore.session.session_id)
      .filter(item => item.role === 'user' || item.role === 'agent')
      .slice(-4)
      .map(item => ({
        role: item.role === 'agent' ? 'assistant' : 'user',
        content: item.content.slice(0, 500),
      }))

    const request = createUserMessageRequest(
      message,
      agentStore.session.session_id,
      sceneStore.document.id,
      sceneStore.document.revision,
      sceneSummary,
      selection,
      sceneStore.document.blueprint as Record<string, unknown>,
      agentStore.proceduralMaterialsEnabled,
      recentMessages,
      agentStore.detailLevel,
      agentStore.thinkingMode,
    )

    let payload: string
    try {
      payload = JSON.stringify(request)
      // 先发送请求。创建 Turn 会同步触发在线状态上报。
      this.ws.send(payload)
    } catch (error) {
      console.error('[AgentBridge] 发送 Agent 请求失败', error)
      agentStore.addSystemMessage('Agent 请求发送失败，请重新发送。')
      return null
    }

    agentStore.clearPipelineSteps()
    agentStore.clearThinkingState()
    agentStore.clearExecutionState()
    this.requestContexts.set(request.request_id, {
      sessionId: request.session_id,
      turnId: request.request_id,
      // 服务端持久图托管任务，断线后恢复执行状态。
      durable: true,
      submission: { payload, accountId, checkedAt: Date.now() },
    })
    this.lastEventSequences.set(request.request_id, 0)
    agentStore.startTurn(
      request.request_id,
      request.session_id,
      message,
    )
    void this.syncTurnsToServer(
      request.session_id,
      agentStore.getTurnsForSession(request.session_id),
    )
    agentStore.setProcessing(true, '正在提交 Agent 请求…')
    return request.request_id
  }

  stopCurrentGeneration(): boolean {
    if (!useAuthStore().canEdit) return false
    const agentStore = useAgentStore()
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    const turn = [...agentStore.currentTurns].reverse().find(item => item.status === 'running')
    if (!turn || turn.stop_requested) return false
    const request: StopGenerationRequest = {
      protocol_version: AGENT_PROTOCOL_VERSION, type: 'stop_generation',
      request_id: turn.request_id, session_id: turn.session_id,
    }
    const context = this.requestContexts.get(turn.request_id)
    if (context) delete context.submission
    agentStore.setTurnStopRequested(turn.session_id, turn.request_id, true)
    this.ws.send(JSON.stringify(request))
    void this.syncConversationState(turn.session_id)
    return true
  }

  /** 从 WebSocket URL 提取 HTTP Base URL */
  private get httpBaseUrl(): string {
    return this.url
      .replace(/\/ws\/agent$/, '')
      .replace(/^ws:\/\//, 'http://')
      .replace(/^wss:\/\//, 'https://')
  }

  /** 处理后端返回的业务消息 */
  private handleMessage(message: AgentMessage) {
    const agentStore = useAgentStore()
    const presenceStore = usePresenceStore()
    if ('request_id' in message && message.request_id
      && !(message.type === 'error' && message.code === 'generation_not_found')) {
      const context = this.requestContexts.get(message.request_id)
      if (context) delete context.submission
    }
    if (['agent_reply', 'error', 'blueprint_generated', 'patch_proposal'].includes(message.type)) {
      void useAuthStore().refresh().catch(() => {})
    }

    switch (message.type) {
      case 'generation_accepted': {
        const turn = agentStore.getTurnsForSession(message.session_id)
          .find(item => item.request_id === message.request_id)
        if (turn?.status === 'running' && turn.steps.length === 0
          && message.session_id === agentStore.currentSessionId) {
          agentStore.setProcessing(true, 'Agent 已接收，正在准备执行…')
        }
        break
      }

      case 'generation_resumed':
        this.requestContexts.set(message.request_id, {
          sessionId: message.session_id,
          turnId: message.request_id,
          durable: true,
        })
        if (
          message.status === 'running'
          && message.session_id === agentStore.currentSessionId
        ) {
          agentStore.setProcessing(true, '正在恢复后台生成任务...')
        }
        if (message.status === 'stopped') {
          agentStore.completeTurn(message.session_id, message.request_id, 'stopped', '用户停止')
          if (message.session_id === agentStore.currentSessionId) agentStore.setProcessing(false)
          this.requestContexts.delete(message.request_id)
        }
        break

      case 'generation_stopped':
        {
          const turn = agentStore.getTurnsForSession(message.session_id).find(t => t.request_id === message.request_id)
          const status = message.status === 'failed' ? 'error' : message.status
          if (turn?.status !== status) {
            agentStore.addSystemMessageForTurn(message.session_id, message.request_id, message.content)
          }
          agentStore.completeTurn(message.session_id, message.request_id, status,
            message.status === 'stopped' ? '用户停止' : undefined)
          if (message.session_id === agentStore.currentSessionId) agentStore.setProcessing(false)
          void this.syncConversationState(message.session_id)
          this.requestContexts.delete(message.request_id)
        }
        break

      case 'agent_step':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        if (sessionId === agentStore.currentSessionId) agentStore.setProcessing(true, message.content)
        const nodeName = message.node || message.step_id || message.stage
        const nodeStatus = message.status || (message.stage === 'finished' ? 'done' : 'running')
        const detail = message.detail || message.content
        const label = message.label || this.stageLabel(message.stage)

        // callback 后会再次进入 final_validate；每轮以最新完整结果替换上一轮，
        // 避免把 18 步重复累计成 36/54/72 步和多个相同错误。
        if (message.stage === 'generating' && nodeName === 'final_validate') {
          agentStore.clearPipelineSteps()
          agentStore.clearTurnValidationSteps(sessionId, message.request_id)
        }

        // validating 阶段的步骤单独存入流水线列表。
        if (message.stage === 'validating') {
          const validationStatus = nodeStatus === 'error' ? 'error'
            : nodeStatus === 'skipped' ? 'skip'
              : detail.startsWith('警告') || detail.includes('⚠️') ? 'warn'
                : 'ok'
          agentStore.addPipelineStep(`${label}: ${detail}`, validationStatus)
          agentStore.addTurnValidationStep(
            sessionId,
            message.request_id,
            `${label}: ${detail}`,
            validationStatus,
          )
        }

        if (message.stage === 'generating') {
          agentStore.updateGeneratingNode(nodeName, nodeStatus, detail, label)
          if (nodeStatus !== 'running') agentStore.completeNodeThinking(nodeName)
        }
        agentStore.updateTurnStep(sessionId, message.request_id, {
          node: nodeName,
          label,
          stage: message.stage,
          status: nodeStatus,
          detail,
        })
        if (message.stage === 'finished') {
          agentStore.completeTurn(
            sessionId,
            message.request_id,
            message.status === 'error' ? 'error' : 'completed',
          )
          if (sessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
          void this.syncTurnsToServer(
            sessionId,
            agentStore.getTurnsForSession(sessionId),
          )
        }
        break
        }

      case 'debug_log':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        if (message.category === 'session_metrics') {
          agentStore.setSessionMetrics(message.data as any)
          agentStore.setTurnMetrics(sessionId, message.request_id, message.data as any)
        } else {
          agentStore.addDebugLog(message.category, message.data)
          if (message.category === 'node') {
            agentStore.setTurnDiagnostic(sessionId, message.request_id, message.data as any)
          }
        }
        break
        }

      // plan 不进审核：后端每个产出 plan 的节点都会推一次全量计划，这里整份替换，
      // 所以 replanner 追加的条目也能到齐；plan_item_updated 只是状态变化的增量提示。
      case 'plan_ready':
        agentStore.setTurnPlan(message.session_id, message.request_id, message.plan)
        break

      case 'plan_item_updated':
        agentStore.applyPlanItemUpdate(message.session_id, message.request_id, message.item)
        break

      case 'thinking_delta':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        agentStore.appendThinkingContent(message.delta, message.node)
        agentStore.appendTurnThinking(
          sessionId,
          message.request_id,
          message.node || 'reasoning',
          message.delta,
          message.channel || 'reasoning',
        )
        break
        }

      case 'thinking_status':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        agentStore.setThinkingStatus(message.status, message.content || '')
        agentStore.setTurnThinkingStatus(
          sessionId,
          message.request_id,
          message.status,
          message.content || '',
        )
        if (message.status === 'completed') {
          agentStore.completeAllGeneratingNodes()
        }
        if (message.status === 'error' || message.status === 'unsupported') {
          agentStore.setProcessing(false)
        }
        break
        }

      case 'patch_proposal':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        agentStore.addAgentMessageForTurn(
          sessionId,
          message.request_id,
          message.patch.summary || 'AI 提出了修改建议',
          message.patch
        )
        if (sessionId === agentStore.currentSessionId) {
          agentStore.setPendingPatch(message.patch)
          agentStore.setProcessing(false)
        }
        agentStore.completeTurn(sessionId, message.request_id)
        void this.syncConversationState(sessionId)
        this.requestContexts.delete(message.request_id)
        break
        }

      case 'blueprint_generated':
        {
          const task = this.handleBlueprintGenerated(message)
          this.artifactTasks.set(message.request_id, task)
        }
        break

      case 'agent_reply':
        void this.handleAgentReply(message)
        break

      case 'presence_update':
        presenceStore.updatePresence(message.online_count, message.clients, message.session_activity_supported)
        break

      case 'error':
        {
        const context = this.requestContexts.get(message.request_id)
        const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
        if (message.code === 'generation_stop_rejected') {
          agentStore.setTurnStopRequested(sessionId, message.request_id, false)
          agentStore.addSystemMessageForTurn(sessionId, message.request_id, `停止未成功：${message.error}`)
          void this.syncConversationState(sessionId)
          break
        }
        if (message.code === 'generation_not_found') {
          const turn = agentStore.getTurnsForSession(sessionId).find(item => item.request_id === message.request_id)
          const submission = context?.submission
          if (context?.sessionId === sessionId && turn?.status === 'running' && !turn.stop_requested
            && submission?.payload && submission.accountId === useAuthStore().user?.id
            && this.ws?.readyState === WebSocket.OPEN) {
            // 服务端确认没有任务后，用原 request_id 重发一次。
            const payload = submission.payload
            delete submission.payload
            submission.checkedAt = Date.now()
            this.ws.send(payload)
            if (sessionId === agentStore.currentSessionId) {
              agentStore.setProcessing(true, '正在重新提交 Agent 请求…')
            }
            break
          }
          if (turn?.status !== 'running' && turn?.status !== 'waiting_review') {
            this.requestContexts.delete(message.request_id)
            break
          }
        }
        if (message.code === 'model_service_error') {
          agentStore.addSystemMessageForTurn(
            sessionId,
            message.request_id,
            `模型调用失败：${message.error}`,
          )
          agentStore.completeTurn(sessionId, message.request_id, 'error')
          if (sessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
          void this.syncConversationState(sessionId)
          this.requestContexts.delete(message.request_id)
          break
        }
        agentStore.addSystemMessageForTurn(sessionId, message.request_id, `错误: ${message.error}`)
        agentStore.completeTurn(sessionId, message.request_id, 'error', message.error)
        if (sessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
        void this.syncConversationState(sessionId)
        this.requestContexts.delete(message.request_id)
        break
        }
    }
  }

  private stageLabel(stage: string): string {
    return ({
      analyzing: '理解需求',
      generating: '生成方案',
      validating: '校验结果',
      saving: '保存蓝图',
      finished: '处理完成',
    } as Record<string, string>)[stage] || stage
  }

  private interruptNonDurableTurns(reason: string) {
    if (this.requestContexts.size === 0) return
    const agentStore = useAgentStore()
    const affectedSessions = new Set<string>()
    for (const [requestId, context] of this.requestContexts) {
      if (context.durable) continue
      agentStore.addSystemMessageForTurn(context.sessionId, requestId, `错误: ${reason}`)
      agentStore.completeTurn(context.sessionId, requestId, 'error', reason)
      affectedSessions.add(context.sessionId)
      this.requestContexts.delete(requestId)
      this.artifactTasks.delete(requestId)
    }
    if (![...this.requestContexts.values()].some(context => context.durable)) {
      agentStore.setProcessing(false)
    }
    for (const sessionId of affectedSessions) void this.syncConversationState(sessionId)
  }

  /** 重连后重新附着后台任务，并从最后已处理序号继续补发关键事件。 */
  private resumeActiveGenerations() {
    if (!useAuthStore().canEdit) return
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return

    const agentStore = useAgentStore()
    const targets = new Map<string, { requestId?: string; lastEventSeq: number }>()
    for (const [requestId, context] of this.requestContexts) {
      if (!context.durable) continue
      targets.set(context.sessionId, {
        requestId,
        lastEventSeq: this.lastEventSequences.get(requestId) || 0,
      })
    }
    if (!targets.has(agentStore.currentSessionId)) {
      // 页面刷新后从持久化 Turn 找回 request_id；即使服务端已经完成，也能精确补发。
      const runningTurn = [...agentStore.getTurnsForSession(agentStore.currentSessionId)]
        .reverse()
        .find(turn => turn.status === 'running' || turn.status === 'waiting_review')
      targets.set(agentStore.currentSessionId, {
        requestId: runningTurn?.request_id,
        lastEventSeq: 0,
      })
    }

    for (const [sessionId, target] of targets) {
      if (!sessionId) continue
      this.requestGenerationState(sessionId, target.requestId, target.lastEventSeq)
      const turn = agentStore.getTurnsForSession(sessionId).find(t => t.request_id === target.requestId)
      if (turn?.stop_requested) {
        this.ws.send(JSON.stringify({
          protocol_version: AGENT_PROTOCOL_VERSION, type: 'stop_generation',
          request_id: turn.request_id, session_id: sessionId,
        } satisfies StopGenerationRequest))
      }
    }
  }

  private requestGenerationState(sessionId: string, requestId?: string, lastEventSeq = 0) {
    if (this.ws?.readyState !== WebSocket.OPEN) return
    this.ws.send(JSON.stringify({
      protocol_version: AGENT_PROTOCOL_VERSION,
      type: 'resume_generation',
      request_id: requestId,
      session_id: sessionId,
      last_event_seq: lastEventSeq,
    }))
  }

  /** 处理后端推送的网络错误（心跳超时等） */
  private handleNetworkError(error: string) {
    console.warn('[AgentBridge] 收到网络错误:', error)
    const agentStore = useAgentStore()
    const presenceStore = usePresenceStore()
    agentStore.setNetworkError(error)
    presenceStore.setConnectionStatus('disconnected')
    agentStore.addSystemMessage(`⚠️ 网络异常: ${error}`)
  }

  /** 处理 AI 正式回复；Blueprint/ScenePatch 只通过独立产物事件处理。 */
  private async handleAgentReply(message: AgentReplyResponse) {
    const agentStore = useAgentStore()
    const context = this.requestContexts.get(message.request_id)
    const sessionId = message.session_id || context?.sessionId || agentStore.currentSessionId
    const artifactSucceeded = await (this.artifactTasks.get(message.request_id) || Promise.resolve(true))
    agentStore.addAgentMessageForTurn(
      sessionId,
      message.request_id,
      message.content,
      undefined,
      {
        cited_chunk_ids: message.cited_chunk_ids,
        evidence_status: message.evidence_status,
      },
    )
    agentStore.completeTurn(sessionId, message.request_id,
      artifactSucceeded && message.validation_passed !== false ? 'completed' : 'error')
    if (sessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
    await this.syncConversationState(sessionId)
    this.artifactTasks.delete(message.request_id)
    this.requestContexts.delete(message.request_id)
  }

  /** 处理 AI 生成的 Blueprint：绕过缓存读取服务端文件并等待重建完成。 */
  private async handleBlueprintGenerated(message: BlueprintGeneratedResponse): Promise<boolean> {
    const sceneStore = useSceneStore()
    const agentStore = useAgentStore()
    const { filename, file_url: fileUrl } = message
    // session_id 优先取消息里的字段，回退时从 filename basename 里精确提取
    const basename = filename.split('/').pop()?.replace(/\.wild$/, '') ?? ''
    const match = basename.match(/^(session_\d+)/)
    const targetSessionId = message.session_id || (match ? match[1] : basename)

    if (!fileUrl) {
      agentStore.addSystemMessageForTurn(targetSessionId, message.request_id, '错误: 未收到蓝图文件地址')
      if (targetSessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
      return false
    }

    let fileLoaded = false
    try {
      // 禁用缓存，避免同名会话文件从空 Blueprint 更新后仍返回旧内容。
      const separator = fileUrl.includes('?') ? '&' : '?'
      const response = await fetch(
        `${this.httpBaseUrl}${fileUrl}${separator}request_id=${encodeURIComponent(message.request_id)}`,
        { cache: 'no-store' },
      )
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const blueprint = await response.json()

      if (!blueprint || typeof blueprint !== 'object' || Array.isArray(blueprint)) {
        throw new Error('响应不是蓝图 JSON 对象')
      }
      fileLoaded = true

      const typedBlueprint = blueprint as unknown as Blueprint
      const name = typeof typedBlueprint.meta?.name === 'string'
        ? `AI 生成 - ${typedBlueprint.meta.name}`
        : 'AI 生成'

      // 更新会话信息（含组件数和建筑类型）
      const elementsCount = (typedBlueprint.geometry?.elements?.length || 0)
      const componentsCount = (typedBlueprint.geometry?.components?.length || 0)
      const displayName = typeof typedBlueprint.meta?.name === 'string' ? typedBlueprint.meta.name : '未命名建筑'
      agentStore.updateSessionInfo(targetSessionId, displayName, elementsCount + componentsCount, componentsCount)
      agentStore.setSessionSaved(targetSessionId)
      const sessionInfo = agentStore.sessions.find(session => session.session_id === targetSessionId)
      if (sessionInfo) sessionInfo.filename = filename

      // 用户在生成期间切换了会话时，不允许迟到结果覆盖当前画布。
      if (targetSessionId !== agentStore.currentSessionId) {
        agentStore.addSystemMessageForTurn(
          targetSessionId,
          message.request_id,
          `${message.validation_passed === false ? '⚠️' : '✅'} ${displayName} 已生成${message.validation_passed === false ? '，校验未通过' : ''}；切换到该会话后查看`,
        )
        return true
      }

      agentStore.setBlueprintLoaded(filename)
      if (sceneStore.document?.dirty || sceneStore.isCommitting) {
        agentStore.addSystemMessageForTurn(
          targetSessionId, message.request_id, 'AI 蓝图已生成，当前画布保留你的本地草稿。',
        )
        return true
      }
      const reconstructed = await sceneStore.loadBlueprint(
        typedBlueprint, name)
      if (!reconstructed) {
        const entity = sceneStore.reconstructed
        const reconstructionErrors = entity?.diagnostics.filter(item => item.level === 'error') || []
        if (entity?.meshes.length && reconstructionErrors.length) {
          const details = reconstructionErrors
            .map(item => item.elementId ? `${item.elementId}: ${item.message}` : item.message)
            .join('；')
          agentStore.addSystemMessageForTurn(
            targetSessionId,
            message.request_id,
            `⚠️ Blueprint 已部分加载：${reconstructionErrors.length} 个构件重建失败（${details}）`,
          )
          agentStore.setBlueprintLoaded(filename)
          return true
        }
        throw new Error('Blueprint 已读取，但场景重建失败')
      }

      agentStore.addSystemMessageForTurn(
        targetSessionId,
        message.request_id,
        `${message.validation_passed === false ? '⚠️ 已加载现有建筑，校验未通过' : '✅ Blueprint 已加载'}（${filename}）`,
      )
      agentStore.setBlueprintLoaded(filename)
      return true
    } catch (err) {
      console.error('[AgentBridge] 拉取蓝图失败:', err)
      agentStore.addSystemMessageForTurn(
        targetSessionId,
        message.request_id,
        fileLoaded ? `⚠️ 蓝图文件已保留，可继续编辑；显示失败：${String(err)}（${filename}）`
          : `❌ 加载蓝图失败: ${filename}`,
      )
      return false
    } finally {
      if (targetSessionId === agentStore.currentSessionId) agentStore.setProcessing(false)
    }
  }

  /** 按文件、原会话或实际保存的建筑名查找候选，覆盖与另存由用户决定。 */
  async findBlueprintImportCandidates(filename: string, blueprint: Blueprint): Promise<BlueprintImportTarget[]> {
    const response = await fetch(`${this.httpBaseUrl}/api/scenes`, { cache: 'no-store' })
    if (!response.ok) throw new Error('无法查询已有蓝图，请检查连接后重试')
    const scenes = await response.json() as BlueprintImportTarget[]
    const sourceSessionId = filename.match(/^(session_[^_]+)(?:_|\.)/)?.[1]
    const name = blueprint.meta.name ? compactSceneName(blueprint.meta.name) : ''
    const matches = scenes.filter(item => item.filename?.split('/').pop() === filename
      || Boolean(sourceSessionId && item.session_id === sourceSessionId)
      || Boolean(name && compactSceneName(item.name) === name))
    if (matches.some(item => !item.session_id)) throw new Error('已有蓝图缺少关联会话，请先修复该记录')
    return matches.map(item => ({ ...item, status: 'saved' as const }))
  }

  /** 同步当前 Blueprint 到后端（PUT 覆盖写入，日期子目录格式） */
  async syncBlueprintToBackend(
    blueprint: Record<string, unknown>,
    target?: { sessionId: string; revision: number; operationId?: string; label?: string; baseRevision?: number; categoryId?: number },
  ): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const accountId = useAuthStore().user?.id
    const agentStore = useAgentStore()
    const sceneStore = useSceneStore()
    const sessionId = target?.sessionId || agentStore.currentSessionId
    if (!sessionId) return false

    try {
      // 写入当前 revision 到 editor 元数据，重新加载会话时恢复版本连续性
      const payload = { ...blueprint } as Record<string, unknown>
      const editor = (payload.editor && typeof payload.editor === 'object')
        ? { ...(payload.editor as Record<string, unknown>) }
        : {}
      editor.revision = target?.revision ?? sceneStore.document?.revision ?? 1
      payload.editor = editor

      const baseUrl = this.httpBaseUrl
      const session = agentStore.sessions.find(item => item.session_id === sessionId)
      const relPath = session?.filename || buildSceneRelPath(sessionId, payload)
      const response = await fetch(`${baseUrl}/api/scenes/${relPath}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(target?.operationId ? { 'X-Operation-Id': target.operationId } : {}),
          ...(target?.label ? { 'X-Operation-Label': encodeURIComponent(target.label.slice(0, 200)) } : {}),
          ...(target?.baseRevision !== undefined ? { 'X-Base-Revision': String(target.baseRevision) } : {}),
          ...(target?.categoryId !== undefined ? { 'X-Building-Category': String(target.categoryId) } : {}),
        },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}))
        ElMessage.error({ offset: 72, message: response.status === 409 ? '服务器蓝图已更新，当前草稿仍保留在本地'
          : typeof failure.detail === 'string' ? failure.detail : '保存失败，当前草稿仍保留在本地' })
        if (response.status === 423 && session) session.locked = true
        void useAuthStore().refresh().catch(() => {})
        return false
      }
      if (session) session.filename = relPath
      const saved = await response.json()
      if (accountId && saved.usage) useAuthStore().updateUsage(accountId, saved.usage)
      else void useAuthStore().refresh().catch(() => {})
      return true
    } catch (err) {
      console.error('[AgentBridge] 同步蓝图异常:', err)
      ElMessage.error({ offset: 72, message: '无法连接服务器，当前草稿仍保留在本地' })
      return false
    }
  }

  /** 从后端加载会话对应的蓝图 */
  async loadSessionBlueprint(sessionId: string, signal?: AbortSignal, filename?: string): Promise<Record<string, unknown> | null> {
    const profileSession = performanceSession.value
    try {
      const baseUrl = this.httpBaseUrl
      const account = useAuthStore().user?.id || 'guest'
      if (account !== this.blueprintCacheAccount) {
        this.blueprintCache.clear()
        this.blueprintCacheAccount = account
      }
      // 优先从 sessions 列表找已知的带日期路径 filename，兼容旧格式
      const agentStore = useAgentStore()
      const session = agentStore.sessions.find(s => s.session_id === sessionId)
      let relPath = filename || session?.filename
      // 草稿/失败会话本来就没有场景文件，不应请求一个猜测路径制造 404。
      if (!relPath && session?.status === 'draft') return null
      if (!relPath) {
        const info = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`, {
          cache: 'no-store', signal,
        })
        if (!info.ok) return null
        const sessionInfo = await info.json()
        relPath = sessionInfo?.filename || undefined
      }
      if (!relPath) return null
      const cacheKey = `${baseUrl}/${relPath}`
      const cached = this.blueprintCache.get(cacheKey)
      const path = relPath.split('/').map(encodeURIComponent).join('/')
      const url = `${baseUrl}/api/scenes/${path}`
      const startedAt = profileSession ? performance.now() : 0
      const response = await fetch(url, {
        cache: 'no-store', signal,
        headers: cached ? { 'If-None-Match': cached.etag } : undefined,
      })
      if (signal?.aborted || (useAuthStore().user?.id || 'guest') !== account) return null
      if (response.status === 304 && cached) {
        this.blueprintCache.delete(cacheKey)
        this.blueprintCache.set(cacheKey, cached)
        const blueprint = JSON.parse(cached.text)
        if (profileSession && profileSession === performanceSession.value && blueprint && typeof blueprint === 'object') {
          recordBlueprintTransfer(blueprint, profileSession, {
            ...readHttpTransfer(url, response, startedAt),
            rawBytes: new TextEncoder().encode(cached.text).byteLength,
          })
        }
        return blueprint
      }
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) this.blueprintCache.delete(cacheKey)
        return null
      }
      const text = await response.text()
      if (signal?.aborted || (useAuthStore().user?.id || 'guest') !== account) return null
      const blueprint = JSON.parse(text)
      if (profileSession && profileSession === performanceSession.value && blueprint && typeof blueprint === 'object') {
        recordBlueprintTransfer(blueprint, profileSession, readHttpTransfer(url, response, startedAt))
      }
      const etag = response.headers.get('ETag')
      this.blueprintCache.delete(cacheKey)
      // 仅保留三份近期蓝图；大文件仍正常加载，但不常驻文本缓存。
      if (etag && text.length <= 2 * 1024 * 1024) {
        this.blueprintCache.set(cacheKey, { etag, text })
        if (this.blueprintCache.size > 3) {
          this.blueprintCache.delete(this.blueprintCache.keys().next().value!)
        }
      }
      return blueprint
    } catch (err) {
      if (!signal?.aborted) console.error('[AgentBridge] 加载会话蓝图失败:', err)
      return null
    }
  }

  /** 删除会话记录、设计与关联蓝图；未保存的草稿同样使用会话接口。 */
  async deleteSession(sessionId: string): Promise<{ ok: boolean; error?: string }> {
    if (!useAuthStore().canEdit) return { ok: false, error: '请使用账号密码登录后操作' }
    const target = useAgentStore().sessions.find(item => item.session_id === sessionId)
    if (target?.locked) return { ok: false, error: '蓝图已锁定，请先由管理员解锁' }
    if (target?.filename && !useAuthStore().isAdmin) return { ok: false, error: '删除蓝图需要管理员权限' }
    try {
      // 完成已有持久化请求后再删除，避免迟到的 Turn 写入重新创建会话。
      await Promise.all([this.turnSyncQueues.get(sessionId), this.messageSyncQueues.get(sessionId)])
      const response = await fetch(
        `${this.httpBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: 'DELETE',
        },
      )
      if (response.ok || response.status === 404) return { ok: true }
      const body = await response.json().catch(() => ({}))
      return { ok: false, error: typeof body.detail === 'string'
        ? body.detail : '删除失败，请稍后重试' }
    } catch (err) {
      console.error('[AgentBridge] 删除会话失败:', err)
      return { ok: false, error: '无法连接服务器，会话仍然保留' }
    }
  }

  /** 获取当前账号可访问的一页会话摘要。 */
  async fetchSessionList(
    options: { cursor?: string; search: string; category: number; resume?: string },
    signal: AbortSignal,
  ): Promise<SessionPage | null> {
    try {
      const query = new URLSearchParams({ limit: '20' })
      if (options.cursor) query.set('cursor', options.cursor)
      if (options.search) query.set('search', options.search)
      if (options.category >= 0) query.set('category_id', String(options.category))
      if (options.resume !== undefined) query.set('resume', options.resume)
      const response = await fetch(`${this.httpBaseUrl}/api/sessions?${query}`, { cache: 'no-store', signal })
      if (!response.ok) return null
      const page = await response.json()
      return Array.isArray(page.items) ? page : null
    } catch (err) {
      if (!signal.aborted) console.error('[AgentBridge] 获取会话列表失败:', err)
      return null
    }
  }

  /** 从服务端恢复会话消息；本地未同步消息由 Store 按 id 合并。 */
  async fetchSessionMessages(sessionId: string, signal?: AbortSignal): Promise<ChatMessage[] | null> {
    try {
      const response = await fetch(
        `${this.httpBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/messages`,
        { cache: 'no-store', signal },
      )
      if (!response.ok) return null
      return await response.json()
    } catch (err) {
      if (!signal?.aborted) console.error('[AgentBridge] 获取会话消息失败:', err)
      return null
    }
  }

  /**
   * 将用户对 RAG 回答的评价写入对应 RAGTrace。
   * 回复事件与 Trace 文件落盘时间非常接近，因此 404 时做两次短暂重试。
   */
  async submitRagFeedback(
    sessionId: string,
    requestId: string,
    rating: 'up' | 'down',
  ): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const retryDelays = [0, 150, 400]
    for (const delay of retryDelays) {
      if (delay > 0) await new Promise(resolve => window.setTimeout(resolve, delay))
      try {
        const response = await fetch(`${this.httpBaseUrl}/api/rag/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sessionId,
            request_id: requestId,
            rating,
          }),
        })
        if (response.ok) return true
        if (response.status !== 404) return false
      } catch (err) {
        console.error('[AgentBridge] 提交 RAG 反馈失败:', err)
        return false
      }
    }
    return false
  }

  /** 从服务端恢复按请求归档的 Agent Turn。 */
  async fetchSessionTurns(sessionId: string, signal?: AbortSignal): Promise<AgentTurn[] | null> {
    try {
      const response = await fetch(
        `${this.httpBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/turns`,
        { cache: 'no-store', signal },
      )
      if (!response.ok) return null
      return await response.json()
    } catch (err) {
      if (!signal?.aborted) console.error('[AgentBridge] 获取 Agent Turn 失败:', err)
      return null
    }
  }

  /** 同步消息到后端 */
  async syncMessagesToServer(sessionId: string, messages: Array<{ id: string; role: string; content: string; timestamp: number }>): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const body = JSON.stringify(messages)
    const previous = this.messageSyncQueues.get(sessionId) || Promise.resolve(true)
    const current = previous.catch(() => false).then(async () => {
      if (!useAuthStore().canEdit) return false
      try {
        const response = await fetch(`${this.httpBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        })
        return response.ok
      } catch (err) {
        console.error('[AgentBridge] 同步消息失败:', err)
        return false
      }
    })
    this.messageSyncQueues.set(sessionId, current)
    try { return await current } finally {
      if (this.messageSyncQueues.get(sessionId) === current) this.messageSyncQueues.delete(sessionId)
    }
  }

  /** 按请求合并服务端 Turn 历史，保留其他账号已同步的请求。 */
  async syncTurnsToServer(sessionId: string, turns: AgentTurn[]): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    const body = JSON.stringify({ turns })
    const previous = this.turnSyncQueues.get(sessionId) || Promise.resolve(true)
    const current = previous.catch(() => false).then(async () => {
      if (!useAuthStore().canEdit) return false
      try {
        const response = await fetch(
          `${this.httpBaseUrl}/api/sessions/${encodeURIComponent(sessionId)}/turns`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body,
          },
        )
        return response.ok
      } catch (err) {
        console.error('[AgentBridge] 同步 Agent Turn 失败:', err)
        return false
      }
    })
    this.turnSyncQueues.set(sessionId, current)
    try {
      return await current
    } finally {
      if (this.turnSyncQueues.get(sessionId) === current) {
        this.turnSyncQueues.delete(sessionId)
      }
    }
  }

  private async syncConversationState(sessionId: string): Promise<void> {
    const agentStore = useAgentStore()
    await Promise.all([
      this.syncMessagesToServer(sessionId, agentStore.getMessagesForSession(sessionId)),
      this.syncTurnsToServer(sessionId, agentStore.getTurnsForSession(sessionId)),
    ])
  }

  /** 更新会话元数据（名称等） */
  async updateSessionMeta(sessionId: string, updates: { name?: string; building_type?: string; category_id?: number | null }): Promise<boolean> {
    if (!useAuthStore().canEdit) return false
    try {
      const baseUrl = this.httpBaseUrl
      const response = await fetch(`${baseUrl}/api/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      })
      if (!response.ok && 'category_id' in updates) {
        const failure = await response.json().catch(() => ({}))
        ElMessage.error(typeof failure.detail === 'string' ? failure.detail : '分类保存失败，请稍后重试')
      }
      return response.ok
    } catch (err) {
      console.error('[AgentBridge] 更新会话元数据失败:', err)
      return false
    }
  }

  /** 启动心跳 */
  private startHeartbeat() {
    this.stopHeartbeat()

    this.heartbeatTimer = setInterval(() => {
      // 上一次探测仍在等待时不叠加新的 timeout，保持单一在途心跳。
      if (this.pongTimeoutTimer) return
      this.sendPing()

      // 设置 pong 超时
      this.pongTimeoutTimer = setTimeout(() => {
        console.warn('[AgentBridge] 心跳超时，未收到 pong 响应')
        this.onHeartbeatTimeout()
      }, HEARTBEAT_CONFIG.timeout)
    }, HEARTBEAT_CONFIG.interval)
  }

  /** 停止心跳 */
  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer)
      this.pongTimeoutTimer = null
    }
  }

  /** 发送 ping */
  private sendPing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return

    const pingMsg = {
      protocol_version: AGENT_PROTOCOL_VERSION,
      type: 'ping' as const,
      timestamp: Date.now()
    }
    this.ws.send(JSON.stringify(pingMsg))
    this.activityTracker?.publish()
  }

  /** 处理 pong 响应 */
  private handlePong(_timestamp: number) {
    this.handleSocketActivity()
    const now = Date.now()
    const accountId = useAuthStore().user?.id
    for (const [requestId, context] of this.requestContexts) {
      const submission = context.submission
      if (!submission || submission.accountId !== accountId
        || now - submission.checkedAt < HEARTBEAT_CONFIG.timeout) continue
      submission.checkedAt = now
      this.requestGenerationState(context.sessionId, requestId)
    }
  }

  /** 收到任意服务端消息都表示当前连接仍然活跃。 */
  private handleSocketActivity() {
    // 清除 pong 超时定时器
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer)
      this.pongTimeoutTimer = null
    }
  }

  /** 心跳超时处理 */
  private onHeartbeatTimeout() {
    this.activityTracker?.dispose()
    this.activityTracker = null
    // 判定连接已死，强制关闭并重连
    this.ws?.close()
    this.stopHeartbeat()

    const agentStore = useAgentStore()
    agentStore.setNetworkError('连接超时，正在重新连接...')
  }

  /** 调度自动重连 */
  private scheduleReconnect() {
    if (this.manualDisconnect) return
    if (this.reconnectTimer) return

    if (this.reconnectAttempts >= RECONNECT_CONFIG.maxAttempts) {
      console.warn('[AgentBridge] 已达最大重试次数，停止重连')
      const agentStore = useAgentStore()
      const presenceStore = usePresenceStore()
      agentStore.setConnectionStatus('disconnected')
      presenceStore.setConnectionStatus('disconnected')
      agentStore.setNetworkError('无法连接到服务器，请检查网络后手动重连')
      return
    }

    const agentStore = useAgentStore()
    const presenceStore = usePresenceStore()
    agentStore.setConnectionStatus('reconnecting')
    presenceStore.setConnectionStatus('reconnecting')

    // 指数退避 + 抖动
    const delay = Math.min(
      this.reconnectDelay,
      RECONNECT_CONFIG.maxDelay
    )
    const jitter = delay * RECONNECT_CONFIG.jitter * (Math.random() * 2 - 1)
    const actualDelay = Math.round(delay + jitter)

    console.log(
      `[AgentBridge] 将在 ${actualDelay}ms 后尝试第 ${this.reconnectAttempts + 1} 次重连...`
    )

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.reconnectAttempts++
      this.reconnectDelay *= RECONNECT_CONFIG.factor
      this.connect()
    }, actualDelay)
  }

  /** 清除所有定时器 */
  private clearAllTimers() {
    this.activityTracker?.dispose()
    this.activityTracker = null
    this.stopHeartbeat()
    this.removeVisibilityListener()

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }
}

/** 全局单例 */
export const agentBridge = new AgentBridge()
