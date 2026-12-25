<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { panel, type Panel } from '../library'
const { subject, variant, editable } = defineProps<{
  subject: Extract<Panel, { type: 'read' }>['subject']
  variant: 'lineNote' | 'photo-note' | 'album-note' | 'memo'
  editable?: boolean
}>()
const label = computed(() => (subject.type === 'album' ? '相册备注' : '照片备注'))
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
const observer = new ResizeObserver(measure)
onMounted(() => {
  observer.observe(preview.value!)
  measure()
})
onBeforeUnmount(() => observer.disconnect())
watch(text, measure, { flush: 'post' })
</script>
<template>
  <span class="notePreview" :class="{ shelfNote: variant === 'lineNote' }">
    <component
      :is="editable ? 'button' : 'span'"
      :class="{ noteButton: editable }"
      :aria-label="editable ? '编辑' + label : undefined"
      @click="editable && (panel = subject)"
    >
      <span ref="preview" :class="['excerpt', variant]">{{ text.slice(0, 800) || '添加' + label }}</span>
    </component>
    <button v-if="more" class="readMore" type="button" @click.stop="panel = { type: 'read', subject }">
      查看更多
    </button>
  </span>
</template>
