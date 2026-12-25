<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import type { Photo } from '../../../shared/model'
import { acquire, requiresGrant } from '../originals'

const props = defineProps<{ photo: Photo; lazy?: boolean; full?: boolean; alt?: string }>()
const holder = ref<HTMLElement>()
const visible = ref(!props.lazy)
const url = ref('')
const failed = ref(false)
const attempt = ref(0)
let observer: IntersectionObserver | undefined
onMounted(() => {
  if (!props.lazy) return
  observer = new IntersectionObserver(([entry]) => (visible.value = entry.isIntersecting), {
    rootMargin: '130px 100px',
  })
  observer.observe(holder.value!)
})
onBeforeUnmount(() => observer?.disconnect())
watch(
  [
    visible,
    () => props.photo.id,
    () => props.photo.version,
    () => requiresGrant(props.photo),
    () => props.photo.entryId,
    attempt,
  ],
  ([show], _, cleanup) => {
    url.value = ''
    failed.value = false
    if (!show) return
    let current = true
    const handle = acquire(props.photo)
    handle.pending
      .then((src) => {
        if (current) url.value = src
      })
      .catch(() => {
        if (current) failed.value = true
      })
    cleanup(() => {
      current = false
      handle.release()
    })
  },
  { immediate: true },
)
</script>
<template>
  <span ref="holder" class="image" :class="{ full, loading: visible && !url && !failed }">
    <img
      v-if="url && !failed"
      :src="url"
      draggable="false"
      :alt="alt ?? ''"
      :style="
        full ? undefined : { objectPosition: photo.position * 100 + '% ' + photo.position * 100 + '%' }
      "
      @error="failed = true"
    />
    <span v-if="failed" class="failed" @click.stop="attempt++">加载失败，重试</span>
  </span>
</template>
