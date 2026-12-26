<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { TRASH_DAYS, type TrashItem } from '../../../shared/model'
import { albums, panel, libraryChanged, refresh, unlocked } from '../library'
import { api, message } from '../api'
import { date } from '../ui'
import Original from './Original.vue'

const busy = defineModel<boolean>('busy', { required: true })
const entries = ref<TrashItem[]>([])
const loading = ref(true)
const error = ref('')
const feedback = ref('')
const selected = ref(new Set<string>())
const privateOnly = ref(false)
const targetId = ref('')
const confirm = ref(false)
const cancelDelete = ref<HTMLButtonElement>()
const now = ref(Date.now())
const live = computed(() => entries.value.filter((item) => item.expiresAt > now.value))
const hasPrivate = computed(() => unlocked.value && live.value.some((item) => item.isPrivate))
const rows = computed(() => live.value.filter((item) => item.isPrivate === privateOnly.value))
const targets = computed(() => albums.value.filter((a) => a.isPrivate === privateOnly.value))
const chosen = computed(() => rows.value.filter((item) => selected.value.has(item.entryId)))
const all = computed(() => rows.value.length === chosen.value.length)
let timer: number | undefined
function clear() {
  feedback.value = ''
  selected.value.clear()
  targetId.value = ''
  confirm.value = false
}
watch(privateOnly, clear)
watch(live, () => {
  if (!hasPrivate.value) privateOnly.value = false
  if (chosen.value.length !== selected.value.size) clear()
  clearTimeout(timer)
  const next = live.value.reduce((time, item) => Math.min(time, item.expiresAt), Infinity)
  if (Number.isFinite(next))
    timer = window.setTimeout(
      () => (now.value = Date.now()),
      Math.min(60000, Math.max(1, next - Date.now())),
    )
})
onUnmounted(() => clearTimeout(timer))

let revision = 0
async function load(background = false) {
  const rev = ++revision
  if (!background) loading.value = true
  error.value = ''
  try {
    const items = await api.trash()
    if (rev !== revision || busy.value) return
    if (
      background &&
      items.length === entries.value.length &&
      items.every((item, i) => item.entryId === entries.value[i].entryId)
    )
      return
    entries.value = items
    now.value = Date.now()
    clear()
    if (!rows.value.length) privateOnly.value = hasPrivate.value
  } catch (e) {
    if (rev === revision) error.value = message(e)
  } finally {
    if (rev === revision) loading.value = false
  }
}
onMounted(() => load())
watch(albums, () => {
  if (!loading.value && !busy.value) void load(true)
})
function toggleAll() {
  feedback.value = ''
  selected.value = all.value ? new Set() : new Set(rows.value.map((item) => item.entryId))
  confirm.value = false
}
function toggle(id: string) {
  feedback.value = ''
  confirm.value = false
  if (selected.value.has(id)) selected.value.delete(id)
  else selected.value.add(id)
}
function expires(item: TrashItem) {
  const days = Math.ceil((item.expiresAt - now.value) / 86400000)
  return days <= 1 ? '不足 1 天' : '剩 ' + days + ' 天'
}
async function apply(purge: boolean) {
  if (busy.value || !chosen.value.length) return
  if (purge && !confirm.value) {
    confirm.value = true
    void nextTick(() => cancelDelete.value?.focus())
    return
  }
  const scope = panel.value
  const items = chosen.value
  const ids = items.map((item) => item.entryId)
  busy.value = true
  error.value = ''
  try {
    if (purge) await api.purge(ids)
    else await api.restore(ids, targetId.value || undefined)
    if (panel.value !== scope) return
    libraryChanged(purge ? items : [])
    const handled = new Set(ids)
    entries.value = entries.value.filter((item) => !handled.has(item.entryId))
    clear()
    void refresh()
    feedback.value = (purge ? '已彻底删除 ' : '已还原 ') + ids.length + ' 张照片'
  } catch (e) {
    error.value = message(e)
    confirm.value = false
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="organizer recent" :class="{ deletePrompt: confirm }">
    <p>照片在这里保留 {{ TRASH_DAYS }} 天，到期后将自动删除原图。</p>
    <p v-if="feedback" role="status" class="recentStatus">{{ feedback }}</p>
    <p v-if="loading" role="status">正在加载…</p>
    <fieldset v-else :disabled="busy">
      <div class="typeSwitch" v-if="hasPrivate" role="group" aria-label="来源相册类型">
        <button aria-label="普通" :aria-pressed="!privateOnly" @click="privateOnly = false">普通</button>
        <button aria-label="私密" :aria-pressed="privateOnly" @click="privateOnly = true">私密</button>
      </div>
      <template v-if="rows.length">
        <div class="selection">
          <span>已选 {{ chosen.length }} / {{ rows.length }} 张</span>
          <button @click="toggleAll">
            {{ all ? '取消全选' : '全选' }}
          </button>
        </div>
        <div class="recentList">
          <button
            v-for="item in rows"
            :key="item.entryId"
            :aria-pressed="selected.has(item.entryId)"
            @click="toggle(item.entryId)"
          >
            <Original :photo="item" lazy />
            <span class="recentInfo">
              <strong>{{ item.name }}</strong>
              <span>来自「{{ item.albumName }}」</span>
              <small>{{ date(item.deletedAt) }} 移除 · {{ expires(item) }}</small>
            </span>
            <span aria-hidden="true" class="recentCheck">{{
              selected.has(item.entryId) ? '✓' : ''
            }}</span>
          </button>
        </div>
        <template v-if="confirm">
          <div role="alert" class="confirmText">
            彻底删除 {{ chosen.length }} 张原图和备注？此操作无法撤销。
          </div>
          <div class="recentActions">
            <button ref="cancelDelete" class="secondary" @click="confirm = false">取消</button>
            <button class="primary" @click="apply(true)">确认彻底删除</button>
          </div>
        </template>
        <template v-else>
          <label class="fieldName"
            >还原位置
            <select v-model="targetId" class="noteField credential">
              <option value="">原相册（已删除或类型不同时重建）</option>
              <option v-for="a in targets" :key="a.id" :value="a.id">
                {{ a.name }} · {{ a.count }} 张
              </option>
            </select>
          </label>
          <div class="recentActions">
            <button class="secondary" :disabled="!chosen.length" @click="apply(true)">彻底删除</button>
            <button class="primary" :disabled="!chosen.length" @click="apply(false)">
              还原{{ chosen.length ? ' ' + chosen.length + ' 张' : '' }}
            </button>
          </div>
        </template>
      </template>
      <p class="emptyRecent" v-else-if="!error">暂无最近删除的照片</p>
      <p v-if="error" class="error" role="alert">
        {{ error }} <button class="readMore" @click="load()">重新加载</button>
      </p>
    </fieldset>
  </div>
</template>
