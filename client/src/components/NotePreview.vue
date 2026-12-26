<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { panel, type Panel } from '../library'
const { subject, variant, editable } = defineProps<{
  subject: Extract<Panel, { type: 'read' }>['subject']
  variant: 'lineNote' | 'photo-note' | 'album-note' | 'memo'
  editable?: boolean
}>()
const text = computed(() => (subject.type === 'album' ? subject.album.note : subject.photo.note))
const preview = ref<HTMLElement>()
const more = ref(false)
function measure() {
  const el = preview.value
  if (el)
    more.value =
      text.value.length > 800 ||
      el.scrollHeight > el.clientHeight + 1 ||
      el.scrollWidth > el.clientWidth + 1
}
watch(
  preview,
  (el, _, onCleanup) => {
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    onCleanup(() => observer.disconnect())
    measure()
  },
  { flush: 'post' },
)
watch(text, measure, { flush: 'post' })
</script>
<template>
  <span v-if="text.trim()" class="notePreview" :class="{ shelfNote: variant === 'lineNote' }">
    <component
      :is="editable ? 'button' : 'span'"
      :class="{ noteButton: editable }"
      @click="editable && (panel = subject)"
    >
      <span ref="preview" :class="['excerpt', variant]">{{ text.slice(0, 800) }}</span>
    </component>
    <button v-if="more" class="readMore" type="button" @click.stop="panel = { type: 'read', subject }">
      查看更多
    </button>
  </span>
</template>
