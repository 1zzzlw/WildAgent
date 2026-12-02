<template>
  <div class="building-catalog">
      <div class="catalog-actions">
        <input v-model="keyword" type="search" class="search" aria-label="搜索物品" placeholder="搜索物品…" spellcheck="false" />
        <button type="button" class="action" :disabled="catalog.loading" @click="catalog.load(true)">刷新</button>
        <button type="button" class="action" :disabled="importing || !scene.canModifyManually" @click="fileInput?.click()">
          {{ importing ? '导入中' : '导入' }}
        </button>
        <input ref="fileInput" type="file" accept=".wild" hidden @change="onImport" />
      </div>
      <nav class="sources" aria-label="物品来源">
        <button v-for="source in sourceOptions" :key="source.key" type="button" class="source-filter"
          :aria-pressed="activeSource === source.key" @click="selectSource(source.key)">{{ source.label }}</button>
      </nav>
      <div v-if="categoryList.length" class="categories" role="group" aria-label="物品分类">
        <button v-for="entry in categoryList" :key="entry.key" type="button" class="category-filter"
          :aria-pressed="activeCategory === entry.key" @click="activeCategory = activeCategory === entry.key ? '' : entry.key">
          {{ entry.label }} <span>{{ entry.count }}</span>
        </button>
      </div>

      <div v-if="visibleItems.length" class="item-grid" :aria-busy="catalog.loading">
        <article v-for="item in visibleItems" :key="item.id" v-imported-preview="item" class="item-card" :class="{ review: item.needsReview }">
          <button type="button" class="item-choice" :disabled="!scene.canModifyManually"
            :aria-pressed="placement.request?.kind === 'item' && placement.request.asset.itemId === item.id"
            :aria-busy="pendingItemId === item.id" :title="cardTitle(item)" @click="placeItem(item)">
            <span class="item-preview" aria-hidden="true">
              <img v-if="!failedThumbnails.has(item.id) && thumbnailOf(item)" :src="thumbnailOf(item)"
                alt="" width="144" height="144" loading="lazy" decoding="async" @error="failedThumbnails.add(item.id)" />
              <el-icon v-else><Picture /></el-icon>
            </span>
            <span class="item-name">{{ item.name }}</span>
            <span class="item-meta">{{ pendingItemId === item.id ? '加载中…' : formatSize(item) }}<span v-if="item.needsReview"> · 待检查</span></span>
          </button>
          <button v-if="item.source === 'imported'" type="button" class="remove-item"
            :disabled="!scene.canModifyManually" :aria-label="`删除${item.name}`" title="删除导入物品" @click="removeItem(item)">
            <el-icon aria-hidden="true"><Close /></el-icon>
          </button>
        </article>
      </div>
      <p v-else class="empty" role="status">{{ catalog.loading ? '正在读取物品…' : catalog.error ? `读取失败：${catalog.error}` : '没有匹配的物品' }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type ObjectDirective } from 'vue'
import { Close, Picture } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useSceneStore } from '../../stores/sceneStore'
import { useBlockPlacementStore } from '../../stores/blockPlacementStore'
import { usePlanEditorStore } from '../../stores/planEditorStore'
import { useItemCatalogStore, type CatalogEntry } from '../../stores/itemCatalogStore'

const props = defineProps<{ active: boolean }>()
const scene = useSceneStore()
const placement = useBlockPlacementStore()
const editor = usePlanEditorStore()
const catalog = useItemCatalogStore()
const assetBase = import.meta.env.BASE_URL

const keyword = ref('')
const activeCategory = ref('')
const activeSource = ref<'all' | 'builtin' | 'imported'>('all')
const pendingItemId = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const importing = ref(false)
const failedThumbnails = ref(new Set<string>())
const importedThumbnails = ref(new Map<string, string>())
const previewItems = new Map<Element, CatalogEntry>()
let previewObserver: IntersectionObserver | undefined
let previewQueue = Promise.resolve()
let itemRequest = 0

const vImportedPreview: ObjectDirective<HTMLElement, CatalogEntry> = {
  mounted(element, { value: item }) {
    if (item.source !== 'imported' || importedThumbnails.value.has(item.id)) return
    previewItems.set(element, item)
    previewObserver ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        const visibleItem = previewItems.get(entry.target)
        if (!entry.isIntersecting || !visibleItem) continue
        previewObserver?.unobserve(entry.target)
        queueImportedPreview(entry.target, visibleItem)
      }
    }, { rootMargin: '100px' })
    previewObserver.observe(element)
  },
  unmounted(element) {
    previewObserver?.unobserve(element)
    previewItems.delete(element)
  },
}

const sourceOptions = [
  { key: 'all', label: '全部' },
  { key: 'builtin', label: '内置' },
  { key: 'imported', label: '我的导入' },
] as const
const sourceItems = computed(() => catalog.items.filter(item => activeSource.value === 'all' || (item.source ?? 'builtin') === activeSource.value))
const categoryList = computed(() => {
  const counts = new Map<string, number>()
  for (const item of sourceItems.value) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
  return [...counts].map(([key, count]) => ({ key, count, label: catalog.categoryLabels[key] ?? key })).sort((a, b) => b.count - a.count)
})
const visibleItems = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return sourceItems.value.filter(item => {
    if (activeCategory.value && item.category !== activeCategory.value) return false
    return !query || [item.name, item.id, ...(item.tags ?? [])].some(text => text.toLowerCase().includes(query))
  })
})

watch(() => props.active, active => {
  if (active) void catalog.load()
  else cancelItemRead()
}, { immediate: true })
onBeforeUnmount(() => {
  cancelItemRead()
  previewObserver?.disconnect()
  previewItems.clear()
})

function thumbnailOf(item: CatalogEntry) {
  return item.source === 'imported' ? importedThumbnails.value.get(item.id)
    : `${assetBase}building-tools/items/${encodeURIComponent(item.id)}.webp`
}

function queueImportedPreview(element: Element, item: CatalogEntry) {
  previewQueue = previewQueue.then(async () => {
    if (!previewItems.has(element) || importedThumbnails.value.has(item.id)) return
    const asset = await catalog.assetOf(item.id)
    if (!previewItems.has(element)) return
    const { createModelThumbnailRenderer } = await import('../../renderer/modelThumbnail')
    const renderer = createModelThumbnailRenderer()
    try {
      const image = await renderer.render({
        meta: { version: '1.1', type: 'asset', name: item.name }, geometry: { elements: asset.parts },
        materials: asset.materials, assets: asset.assets,
      })
      if (previewItems.has(element)) importedThumbnails.value.set(item.id, image)
    } finally {
      renderer.dispose()
    }
  }).catch(() => { failedThumbnails.value.add(item.id) })
}

function cancelItemRead() {
  itemRequest++
  pendingItemId.value = ''
}

function selectSource(source: typeof activeSource.value) {
  activeSource.value = source
  activeCategory.value = ''
}

function formatSize(item: CatalogEntry) {
  const size = item.footprint
  return size?.length === 3 && size.every(value => Number.isFinite(value) && value > 0)
    ? size.map(value => value.toFixed(2)).join(' × ') + ' m'
    : ''
}

function cardTitle(item: CatalogEntry) {
  return [item.name, formatSize(item), ...(item.issues ?? []).slice(0, 3)].filter(Boolean).join('\n')
}

async function placeItem(item: CatalogEntry) {
  const document = scene.document
  if (!document || !scene.canModifyManually || pendingItemId.value === item.id) return
  editor.activate('select')
  const request = ++itemRequest
  pendingItemId.value = item.id
  try {
    const asset = await catalog.assetOf(item.id)
    if (request === itemRequest && scene.document?.id === document.id && scene.canModifyManually && editor.tool === 'select' && !placement.request) {
      placement.begin({ kind: 'item', label: item.name, asset })
    }
  } catch (cause) {
    if (request === itemRequest) ElMessage.error(cause instanceof Error ? cause.message : '物品读取失败')
  } finally {
    if (request === itemRequest) pendingItemId.value = ''
  }
}

async function onImport(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || importing.value) return
  importing.value = true
  try {
    const result = await catalog.importFile(file)
    keyword.value = ''
    selectSource('imported')
    if (result.ok) ElMessage.success(`已导入「${result.name}」`)
    else ElMessage.warning(`「${result.name}」未通过校验：${result.issues[0] || '请检查文件'}`)
  } catch (cause) {
    ElMessage.error(cause instanceof Error ? cause.message : '导入失败')
  } finally {
    importing.value = false
  }
}

async function removeItem(item: CatalogEntry) {
  try {
    await ElMessageBox.confirm(`确定从物品目录删除「${item.name}」？已经放入场景的实例会保留。`, '删除导入物品', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消',
    })
    await catalog.removeImported(item.id)
    importedThumbnails.value.delete(item.id)
    failedThumbnails.value.delete(item.id)
    if (pendingItemId.value === item.id) cancelItemRead()
    if (placement.request?.kind === 'item' && placement.request.asset.itemId === item.id) placement.cancel()
    ElMessage.success(`已删除「${item.name}」`)
  } catch (cause) {
    if (cause !== 'cancel' && cause !== 'close') ElMessage.error(cause instanceof Error ? cause.message : '删除失败')
  }
}
</script>

<style scoped>
.building-catalog { display: grid; gap: 12px; min-width: 0; }
.empty { margin: 0; color: var(--studio-muted); font-size: 12px; line-height: 1.6; }
.item-choice { width: 100%; min-width: 0; color: var(--studio-text); border: 1px solid var(--studio-border); border-radius: 8px; background: var(--studio-surface); cursor: pointer; }
.catalog-actions { display: flex; gap: 6px; }
.search { flex: 1; min-width: 0; padding: 7px 8px; color: var(--studio-text); background: var(--studio-surface); border: 1px solid var(--studio-border); border-radius: 6px; font-size: 13px; }
.sources, .categories { display: flex; flex-wrap: wrap; gap: 6px; }
.action, .source-filter, .category-filter { min-height: 28px; padding: 3px 8px; color: var(--studio-muted); background: transparent; border: 1px solid var(--studio-border); border-radius: 6px; font-size: 12px; white-space: nowrap; cursor: pointer; }
.category-filter { border-radius: 20px; }
.category-filter span { opacity: .8; font-variant-numeric: tabular-nums; }
.item-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(112px, 100%), 1fr)); gap: 8px; }
.item-card { position: relative; min-width: 0; }
.item-choice { display: grid; grid-template-rows: auto 1fr auto; justify-items: start; gap: 2px; height: 100%; padding: 6px 8px 8px; text-align: left; }
.item-preview { display: grid; place-items: center; width: 100%; height: clamp(78px, 13vw, 104px); color: var(--studio-muted); font-size: 27px; }
.item-preview img { display: block; width: 100%; height: 100%; max-width: 126px; object-fit: contain; }
.item-name { font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
.item-meta { color: var(--studio-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.review .item-choice { border-style: dashed; }
.remove-item { position: absolute; top: 5px; right: 5px; display: grid; place-items: center; width: 26px; height: 26px; padding: 0; border: 1px solid var(--studio-border); border-radius: 6px; background: var(--studio-surface); color: var(--studio-muted); cursor: pointer; }
.remove-item:not(:disabled):hover { color: var(--studio-danger); }
button:not(:disabled):hover { background: var(--studio-hover); }
button[aria-pressed='true'] { color: var(--studio-accent); border-color: var(--studio-accent); background: var(--studio-hover); }
button:disabled { opacity: .55; cursor: not-allowed; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--studio-accent); outline-offset: 2px; }
</style>
