<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, nextTick } from 'vue'
import { index, photo, panel, viewing, editing } from '../library'
import { date, size, mobile, reduced, wrap } from '../ui'
import { trapTab } from '../focus'
import { useGestures } from '../gestures'
import type { AlbumView } from '../../../shared/model'
import NotePreview from './NotePreview.vue'
import Original from './Original.vue'
import Icon from './Icon.vue'
import Film from './Film.vue'
import Crop from './Crop.vue'

const { album } = defineProps<{ album: AlbumView }>()
const sheet = ref<HTMLElement>()
const stage = ref<HTMLElement>()
const info = ref(false)
const notice = ref('')
const closing = ref(false)
let timer: number
const lanes = computed(() =>
  [-1, 0, 1].map((d) => album.photos[wrap(index.value + d, album.photos.length)]),
)
function select(d: number) {
  if (!closing.value) index.value = wrap(index.value + d, album.photos.length)
}
const { scale, slide, down, moving, offset, onWheel, start, move, end, cancel, reset } = useGestures(
  stage,
  sheet,
  select,
  close,
)
async function close() {
  if (closing.value) return
  closing.value = true
  if (!reduced.matches && sheet.value) {
    const animation = sheet.value.animate(
      [{ transform: `translateY(${down.value}px)` }, { transform: 'translateY(105%)' }],
      { duration: 218, easing: 'cubic-bezier(.2,.75,.27,1)', fill: 'forwards' },
    )
    await animation.finished.catch(() => {})
  }
  if (sheet.value) viewing.value = false
}
function edit() {
  const p = photo.value!
  if (p.width === p.height) {
    notice.value = '这张照片本身就是正方形'
    clearTimeout(timer)
    timer = window.setTimeout(() => (notice.value = ''), 2050)
  } else {
    cancel()
    editing.value = true
  }
}
function returnFromCrop(saved: boolean) {
  editing.value = false
  if (saved) {
    reset()
    void close()
  } else void nextTick(() => sheet.value?.querySelector<HTMLButtonElement>('.reframe')?.focus())
}
function keydown(e: KeyboardEvent) {
  if (editing.value || panel.value || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape') {
    e.preventDefault()
    void close()
  }
  if (e.key === 'Tab') trapTab(e, sheet.value!)
  if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault()
    select(e.key === 'ArrowRight' ? 1 : -1)
  }
}
onMounted(() => {
  sheet.value?.querySelector('button')?.focus({ preventScroll: true })
  window.addEventListener('keydown', keydown)
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  window.removeEventListener('keydown', keydown)
})
</script>
<template>
  <div class="viewer" v-if="photo">
    <div
      class="veil"
      @click.self="!editing && close()"
      :style="{ opacity: closing ? 0 : Math.max(0.1, 1 - down / 500) }"
    ></div>
    <section
      class="sheet"
      ref="sheet"
      v-show="!editing"
      role="dialog"
      aria-modal="true"
      aria-label="照片预览"
      :style="{ transform: 'translateY(' + down + 'px)' }"
      :class="{ moving, closing }"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @contextmenu="cancel"
    >
      <div class="tray-top">
        <button class="fold" aria-label="收起大图" @click="close"><Icon name="fold" />收起</button>
        <span class="sheet-count" aria-live="polite">{{ index + 1 }} / {{ album.count }}</span>
      </div>
      <div class="sideTitle">{{ album.name }}</div>
      <div class="light-print">
        <div
          class="window"
          ref="stage"
          role="group"
          aria-label="整张照片"
          :data-zoomed="scale > 1"
          @wheel="onWheel"
        >
          <div class="ribbon" :style="{ transform: 'translateX(' + slide + 'px)' }">
            <div
              v-for="(item, k) in lanes"
              :key="k"
              :class="['pane', { current: k === 1 }]"
              :aria-hidden="k !== 1"
            >
              <Original
                :photo="item"
                :alt="item.note.slice(0, 100) || item.name"
                full
                :style="{
                  '--ratio': item.width / item.height,
                  transform:
                    k === 1
                      ? 'translate3d(' + offset.x + 'px,' + offset.y + 'px,0) scale(' + scale + ')'
                      : 'none',
                }"
              />
            </div>
          </div>
        </div>
        <div class="inscription" v-if="!info">
          <NotePreview variant="memo" :subject="{ type: 'photo', photo }" editable />
          <div class="noteStamp">
            <time class="datestamp">{{ date(photo.createdAt) }}</time>
            <button
              class="noteEdit"
              aria-label="编辑照片备注"
              :title="mobile ? undefined : photo.note ? '编辑照片备注' : '添加照片备注'"
              aria-haspopup="dialog"
              @click="panel = { type: 'photo', photo }"
            >
              <Icon name="pen" />
            </button>
          </div>
        </div>
        <div v-else class="properties">
          <span class="filename">{{ photo.name }}</span>
          <div class="metadata">
            <span>{{ photo.format }}</span><span>{{ photo.width }} × {{ photo.height }} px</span
            ><span>{{ size(photo.bytes) }}</span>
          </div>
        </div>
      </div>
      <div class="photo-tools">
        <button class="reframe" @click="edit"><Icon name="crop" />调整取景</button>
        <button
          class="info"
          :aria-pressed="info"
          :aria-label="info ? '显示照片备注' : '查看文件信息'"
          @click="info = !info"
        >
          <Icon name="info" />{{ info ? '备注' : '信息' }}
        </button>
      </div>
      <Film :photos="album.photos" film />
      <div class="notice" v-if="notice" role="status">{{ notice }}</div>
    </section>
    <Crop v-if="editing" :photo="photo" @end="returnFromCrop" />
  </div>
</template>
