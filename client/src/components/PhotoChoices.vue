<script setup lang="ts">
import { computed } from 'vue'
import type { Photo } from '../../../shared/model'
import Original from './Original.vue'

const { photos, selected, existing, single } = defineProps<{
  photos: Photo[]
  selected: Set<string>
  existing?: Set<string>
  single?: boolean
}>()
const emit = defineEmits<{ select: [ids: string[], add: boolean] }>()
const available = computed(() => photos.filter((p) => !existing?.has(p.id)).map((p) => p.id))
const count = computed(() => available.value.filter((id) => selected.has(id)).length)
const all = computed(() => count.value === available.value.length)
</script>

<template>
  <div v-if="!single" class="selection">
    <span>已选 {{ count }} / {{ available.length }} 张</span>
    <button type="button" :disabled="!available.length" @click="emit('select', available, !all)">
      {{ all && available.length ? '取消全选' : '全选' }}
    </button>
  </div>
  <div class="choiceGrid">
    <button
      v-for="(item, i) in photos"
      :key="item.id"
      type="button"
      :aria-label="'选择第' + (i + 1) + '张照片'"
      :aria-pressed="selected.has(item.id)"
      :disabled="existing?.has(item.id)"
      @click="emit('select', [item.id], !selected.has(item.id))"
    >
      <Original :photo="item" lazy />
      <span v-if="existing?.has(item.id)" class="already">已有</span>
      <span v-else-if="selected.has(item.id)" class="selectedMark">✓</span>
    </button>
  </div>
</template>
