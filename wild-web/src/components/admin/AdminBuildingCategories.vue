<template>
  <section class="admin-card building-categories" aria-label="建筑分类标签">
    <h2>建筑分类标签</h2>
    <form class="admin-filters" @submit.prevent="addCategory">
      <label>标签名称<input v-model.trim="name" maxlength="48" required /></label>
      <button type="submit" class="admin-button primary" :disabled="busy || !name">添加标签</button>
    </form>
    <p v-if="error" class="admin-error" role="alert">{{ error }}</p>
    <ul v-if="categories.length" class="category-rows">
      <li v-for="category in categories" :key="category.id">
        <span>{{ category.name }}</span>
        <button type="button" class="admin-link" :disabled="busy" @click="rename(category)">重命名</button>
        <button type="button" class="admin-link danger" :disabled="busy" @click="remove(category)">删除</button>
      </li>
    </ul>
    <p v-else-if="!busy && !error" class="admin-hint">暂无标签</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import { apiRequest } from '../../services/adminApi'
import { listBuildingCategories, type BuildingCategory } from '../../services/buildingCategories'

const name = ref('')
const categories = ref<BuildingCategory[]>([])
const busy = ref(false)
const error = ref('')
const endpoint = '/api/admin/building-categories'

async function run(action: () => Promise<void>) {
  busy.value = true
  error.value = ''
  try { await action() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause) }
  finally { busy.value = false }
}

async function addCategory() {
  await run(async () => {
    const category = await apiRequest<BuildingCategory>(endpoint, 'POST', { name: name.value })
    categories.value.push(category)
    name.value = ''
  })
}

async function rename(category: BuildingCategory) {
  let name: string
  try {
    const result = await ElMessageBox.prompt('请输入标签名称', '重命名标签', {
      inputValue: category.name, inputValidator: value => Boolean(value?.trim()) && value.trim().length <= 48 || '请输入 1–48 个字符',
      confirmButtonText: '保存', cancelButtonText: '取消',
    })
    name = result.value.trim()
  } catch { return }
  if (name === category.name) return
  await run(async () => {
    const saved = await apiRequest<BuildingCategory>(endpoint + '/' + category.id, 'PATCH', { name })
    category.name = saved.name
  })
}

async function remove(category: BuildingCategory) {
  try {
    await ElMessageBox.confirm(`删除标签「${category.name}」？`, '删除标签', {
      confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning',
    })
  } catch { return }
  await run(async () => {
    await apiRequest(endpoint + '/' + category.id, 'DELETE')
    categories.value = categories.value.filter(item => item.id !== category.id)
  })
}

onMounted(() => run(async () => { categories.value = await listBuildingCategories() }))
</script>

<style scoped>
.building-categories { margin-bottom: 16px; }
.building-categories h2 { font-size: 16px; margin-bottom: 12px; }
.category-rows { margin: 12px 0 0; padding: 0; list-style: none; }
.category-rows li { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-top: 1px solid var(--studio-border); }
.category-rows span { flex: 1; overflow-wrap: anywhere; }
</style>
