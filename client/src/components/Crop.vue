<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, computed } from 'vue'
import type { Photo } from '../../../shared/model'
import { api, message } from '../api'
import { replacePhoto, libraryChanged } from '../library'
import { atNavigationEdge } from '../ui'
import { trapTab } from '../focus'
import Icon from './Icon.vue'
import Original from './Original.vue'

const { photo } = defineProps<{ photo: Photo }>()
const emit = defineEmits<{ end: [saved: boolean] }>()
const box = ref<HTMLElement>()
const frame = ref<HTMLElement>()
const draft = ref(photo.position)
const vertical = photo.height > photo.width
const ratio = Math.max(photo.width, photo.height) / Math.min(photo.width, photo.height)
const style = computed(() => {
  const shift = -(ratio - 1) * draft.value * 100 + '%'
  return {
    width: vertical ? '100%' : ratio * 100 + '%',
    height: vertical ? ratio * 100 + '%' : '100%',
    left: vertical ? 0 : shift,
    top: vertical ? shift : 0,
  }
})
let drag: { id: number; start: number; initial: number } | undefined
const error = ref('')
const busy = ref(false)
function set(value: number) {
  draft.value = Math.max(0, Math.min(1, value))
}
function begin(e: PointerEvent) {
  if (e.pointerType === 'touch' && atNavigationEdge(e.clientX)) return
  if (busy.value || e.button !== 0 || !e.isPrimary) return
  drag = { id: e.pointerId, start: vertical ? e.clientY : e.clientX, initial: draft.value }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
function slide(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  const difference = (vertical ? e.clientY : e.clientX) - drag.start
  set(drag.initial - difference / Math.max(1, (ratio - 1) * frame.value!.getBoundingClientRect().width))
}
function keydown(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey || busy.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('end', false)
  }
  if (e.key.startsWith('Arrow')) {
    e.preventDefault()
    set(draft.value + (['ArrowDown', 'ArrowRight'].includes(e.key) ? -0.05 : 0.05))
  }
  if (e.key === 'Tab') trapTab(e, box.value!)
}
async function save() {
  busy.value = true
  try {
    const updated = await api.edit(photo, { position: draft.value })
    if (!box.value) return
    replacePhoto(updated)
    libraryChanged()
    emit('end', true)
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = false
  }
}
onMounted(() => {
  box.value?.querySelector('button')?.focus()
  window.addEventListener('keydown', keydown)
})
onBeforeUnmount(() => window.removeEventListener('keydown', keydown))
</script>
<template>
  <section ref="box" class="framing" role="dialog" aria-modal="true" aria-label="调整预览取景">
    <div class="editTop">
      <button class="cancelCrop" :disabled="busy" @click="emit('end', false)">取消</button>
      <h3>调整取景</h3>
      <button class="keep" :disabled="busy" @click="save">保存</button>
    </div>
    <div class="cropPaper">
      <div
        class="cropPad"
        @pointerdown="begin"
        @pointermove="slide"
        @pointerup="drag = undefined"
        @pointercancel="drag = undefined"
        @lostpointercapture="drag = undefined"
      >
        <div class="cropFrame" ref="frame" :data-position="draft">
          <Original full :photo="photo" :style="style" />
        </div>
      </div>
    </div>
    <div class="cropTools">
      <p>{{ vertical ? '上下拖动照片' : '左右拖动照片' }}</p>
      <button class="centerCrop" :disabled="busy" @click="set(0.5)">
        <Icon name="reset" />恢复居中
      </button>
    </div>
    <div v-if="error" class="notice" role="alert">{{ error }}</div>
  </section>
</template>
