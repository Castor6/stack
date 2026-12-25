<script setup lang="ts">
import { nextTick, ref, watch, onMounted } from 'vue'
import type { Photo } from '../../../shared/model'
import { index } from '../library'
import Original from './Original.vue'
const { photos, film } = defineProps<{ photos: Photo[]; film?: boolean }>()
const bar = ref<HTMLElement>()
function reveal() {
  const root = bar.value
  const current = root?.querySelector<HTMLElement>('[aria-current="true"]')
  if (!current || !root) return
  const diff = current.getBoundingClientRect().left - root.getBoundingClientRect().left
  if (diff < 0 || diff + current.offsetWidth > root.clientWidth) {
    root.scrollLeft += diff + (current.offsetWidth - root.clientWidth) / 2
  }
}
onMounted(reveal)
watch(index, () => nextTick(reveal))
</script>
<template>
  <div
    :class="film ? 'strip' : 'frames'"
    :style="{ '--n': Math.min(Math.max(4, photos.length), 6) }"
    role="group"
    aria-label="当前相册缩略图"
  >
    <div class="filmRow" ref="bar">
      <button
        v-for="(p, i) in photos"
        :key="p.id"
        :class="film ? 'thumb' : 'little'"
        :aria-current="i === index"
        :aria-label="'查看第' + (i + 1) + '张，' + p.note.slice(0, 80)"
        @click="index = i"
      >
        <Original lazy :photo="p" />
      </button>
    </div>
  </div>
</template>
