<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Album, Photo } from '../../../shared/model'
import { albums, libraryChanged, notify, panel, refresh } from '../library'
import { api, message } from '../api'
import PhotoChoices from './PhotoChoices.vue'

const { album } = defineProps<{ album: Album }>()
const busy = defineModel<boolean>('busy', { required: true })
const sources = computed(() => albums.value.filter((a) => a.id !== album.id && a.count))
const sourceId = ref(sources.value[0]?.id)
const photos = ref<Photo[]>([])
const existing = ref(new Set<string>())
const selection = ref(new Map<string, string>())
const selected = computed(() => new Set(selection.value.keys()))
const groups = computed(() => {
  const byAlbum = new Map<string, string[]>()
  for (const [photoId, albumId] of selection.value) {
    const ids = byAlbum.get(albumId) ?? []
    ids.push(photoId)
    byAlbum.set(albumId, ids)
  }
  return Array.from(byAlbum, ([albumId, photoIds]) => ({ albumId, photoIds }))
})
const exposing = computed(
  () =>
    !album.isPrivate &&
    groups.value.some((group) => sources.value.some((a) => a.id === group.albumId && a.isPrivate)),
)
const loading = ref(false)
const error = ref('')
const confirm = ref(false)
const retry = ref(0)
watch(
  [sourceId, retry, albums],
  async ([id], _, onCleanup) => {
    let current = true
    onCleanup(() => (current = false))
    photos.value = []
    error.value = ''
    confirm.value = false
    const available = new Set(sources.value.map((a) => a.id))
    for (const [photoId, from] of selection.value)
      if (!available.has(from)) selection.value.delete(photoId)
    if (!available.has(id)) {
      sourceId.value = sources.value[0]?.id
      loading.value = false
      return
    }
    loading.value = true
    try {
      const [source, target] = await Promise.all([api.album(id), api.album(album.id)])
      if (!current) return
      photos.value = source.photos
      existing.value = new Set(target.photos.map((p) => p.id))
      const sourcePhotos = new Set(photos.value.map((p) => p.id))
      for (const [photoId, from] of selection.value)
        if (from === id && !sourcePhotos.has(photoId)) selection.value.delete(photoId)
      for (const id of existing.value) selection.value.delete(id)
    } catch (e) {
      if (current) error.value = message(e)
    } finally {
      if (current) loading.value = false
    }
  },
  { immediate: true },
)
function select(ids: string[], add: boolean) {
  confirm.value = false
  for (const id of ids) {
    if (!add) selection.value.delete(id)
    else if (!selection.value.has(id)) selection.value.set(id, sourceId.value)
  }
}
async function save() {
  if (busy.value || loading.value || !selected.value.size) return
  if (exposing.value && !confirm.value) {
    confirm.value = true
    return
  }
  const scope = panel.value
  busy.value = true
  error.value = ''
  try {
    const { added } = await api.existing(album.id, groups.value, exposing.value && confirm.value)
    if (scope !== panel.value) return
    libraryChanged()
    panel.value = undefined
    await refresh()
    notify(added ? '已添加 ' + added + ' 张照片到「' + album.name + '」' : '所选照片已在相册中')
  } catch (e) {
    error.value = message(e)
    confirm.value = false
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="organizer">
    <h3>添加到「{{ album.name }}」</h3>
    <fieldset :disabled="busy">
      <label class="fieldName"
        >从相册选择
        <select class="noteField credential" v-model="sourceId">
          <option v-for="a in sources" :key="a.id" :value="a.id">
            {{ a.name }} · {{ a.count }} 张{{ a.isPrivate ? ' · 私密' : '' }}
          </option>
        </select>
      </label>
      <p v-if="loading" role="status">正在加载照片…</p>
      <PhotoChoices
        v-else-if="photos.length"
        :key="sourceId"
        :photos="photos"
        :selected="selected"
        :existing="existing"
        @select="select"
      />
      <p v-else-if="!error">本相册暂无可选照片。</p>
      <p>切换相册可继续选择，同一张照片只添加一次。原相册保留，备注和取景可独立编辑。</p>
      <p v-if="exposing" class="warning">
        选中了私密相册中的照片。添加后无需四位码即可查看原图，不复制私密备注。
      </p>
      <p v-else-if="album.isPrivate" class="warning">仍在普通相册中的照片，隐藏私密相册后依然可见。</p>
      <p v-if="error" class="error" role="alert">
        {{ error }} <button class="readMore" @click="retry++">重新加载</button>
      </p>
      <div v-if="confirm" role="status" class="confirmText">
        确认将所选照片添加到普通相册「{{ album.name }}」？
      </div>
      <button class="primary" :disabled="loading || !selected.size || !photos.length" @click="save">
        {{ busy ? '添加中…' : (confirm ? '确认' : '') + '添加 ' + selected.size + ' 张照片' }}
      </button>
      <button class="textAction" @click="panel = { type: 'upload', album }">返回上传</button>
    </fieldset>
  </div>
</template>
