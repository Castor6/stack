<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, computed } from 'vue'
import { MAX_FILE_BYTES, type Album } from '../../../shared/model'
import { api, message } from '../api'
import { refresh, panel, albums, libraryChanged } from '../library'
import { mobile } from '../ui'
import Icon from './Icon.vue'

const { album, initial } = defineProps<{ album: Album; initial?: File[] }>()
const emit = defineEmits<{ close: [] }>()
const expanded = ref(false)
const clipped = computed(() => album.note.length > 60 || album.note.includes('\n'))
const chooser = ref<HTMLInputElement>()
interface Job {
  file: File
  id: string
  state: 'waiting' | 'done' | 'failed'
  reason?: string
}
const jobs = ref<Job[]>([])
const pending = ref(false)
const completed = computed(() => jobs.value.filter((job) => job.state === 'done').length)
const failed = computed(() => jobs.value.filter((job) => job.state === 'failed'))
const controller = new AbortController()
const dragging = ref(false)

async function run() {
  if (pending.value) return
  pending.value = true
  for (const job of jobs.value) {
    if (controller.signal.aborted) return
    if (job.state === 'done') continue
    job.state = 'waiting'
    if (job.file.size > MAX_FILE_BYTES) {
      job.state = 'failed'
      job.reason = '超过 64 MB'
      continue
    }
    try {
      await api.upload(album.id, job.file, job.id, controller.signal)
      job.state = 'done'
    } catch (error) {
      job.state = 'failed'
      job.reason = message(error)
    }
  }
  if (!controller.signal.aborted) {
    pending.value = false
    libraryChanged()
    await refresh()
  }
}
function choose(files?: FileList | File[] | null) {
  dragging.value = false
  if (!files?.length || pending.value) return
  jobs.value = Array.from(files, (file) => ({ file, id: crypto.randomUUID(), state: 'waiting' }))
  if (chooser.value) chooser.value.value = ''
  void run()
}
onMounted(() => choose(initial))
onBeforeUnmount(() => {
  controller.abort()
  if (pending.value) void refresh()
})
</script>
<template>
  <h3>上传到{{ album.isPrivate ? '私密相册' : '' }}「{{ album.name }}」</h3>
  <template v-if="!album.count">
    <p v-if="album.note" class="small uploadNote" :class="{ expanded }">
      {{ expanded ? album.note : album.note.slice(0, 60) }}
    </p>
    <div class="emptyActions">
      <button v-if="clipped" class="readMore" @click="expanded = !expanded">
        {{ expanded ? '收起' : '查看更多' }}
      </button>
      <button v-if="!jobs.length" class="readMore editEmpty" @click="panel = { type: 'album', album }">
        编辑相册备注
      </button>
      <button
        v-if="!jobs.length"
        class="readMore editEmpty"
        @click="panel = { type: 'organize', album: { ...album, photos: [] } }"
      >
        整理相册
      </button>
    </div>
  </template>
  <button
    class="dropzone"
    :class="{ dragging }"
    :disabled="pending"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.stop.prevent="choose($event.dataTransfer?.files)"
    @click="chooser?.click()"
  >
    <Icon :name="mobile ? 'upload' : 'film'" />{{
      mobile ? '从手机相册多选照片' : '拖入照片或从电脑选择'
    }}
  </button>
  <input
    ref="chooser"
    type="file"
    multiple
    hidden
    aria-label="选择照片"
    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
    @change="choose(chooser?.files)"
  />
  <template v-if="!jobs.length">
    <p class="small">JPEG、PNG、WebP、HEIC · 每张最多 64 MB</p>
    <button
      v-if="albums.some((a) => a.id !== album.id && a.count)"
      class="secondary pickExisting"
      @click="panel = { type: 'existing', album }"
    >
      <Icon name="stack" /> 从其他相册选择
    </button>
  </template>
  <template v-else>
    <p role="status">
      {{ pending ? '上传中' : '已上传' }} {{ completed }} / {{ jobs.length }} 张{{
        failed.length ? '，' + failed.length + ' 张失败' : ''
      }}
    </p>
    <progress v-if="pending" :value="completed + failed.length" :max="jobs.length" />
    <ul v-if="failed.length" class="failures">
      <li v-for="job in failed" :key="job.id">{{ job.file.name }} · {{ job.reason }}</li>
    </ul>
    <button v-if="pending" class="primary" @click="emit('close')">取消上传</button>
    <button v-else-if="failed.length" class="primary" @click="run">
      重试失败的 {{ failed.length }} 张
    </button>
    <button v-else class="primary" @click="emit('close')">完成</button>
  </template>
</template>
