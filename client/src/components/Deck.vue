<script setup lang="ts">
import { computed, ref, shallowRef, nextTick, onMounted, onBeforeUnmount } from 'vue'
import type { AlbumView } from '../../../shared/model'
import { index, viewing, panel } from '../library'
import { atNavigationEdge, clamp, mobile, reduced, wrap } from '../ui'
import Original from './Original.vue'

const { album } = defineProps<{ album: AlbumView }>()
const emit = defineEmits<{ open: [] }>()
const deck = ref<HTMLButtonElement>()
const shift = ref(0),
  dy = ref(0)
const flying = shallowRef<HTMLElement>()
let drag: { id: number; x: number; y: number; at: number; active: boolean } | undefined
let busy = false
let mounted = true
let queued = 0
const cards = computed(() => {
  const offsets = shift.value > 0 ? [0, -1, 1] : [0, 1, 2]
  return offsets
    .slice(0, album.photos.length)
    .map((n) => album.photos[wrap(index.value + n, album.photos.length)])
})
function pose(rank: number) {
  const depth = mobile.value ? 13 : 15
  return `translate3d(0,${-Math.min(2, rank) * depth}px,0) rotate(${[0, -2.2, 2.5, 2.5][rank]}deg) scale(${[1, 0.978, 0.945, 0.932][rank]})`
}
function held(x: number, y: number) {
  return `translate3d(${x}px,${y}px,0) rotate(${(x / (deck.value?.clientWidth || 1)) * (mobile.value ? 11 : 10)}deg)`
}
async function animate(el: HTMLElement, from: string, to: string, duration: number) {
  if (reduced.matches) return
  await el
    .animate([{ transform: from }, { transform: to }], {
      duration,
      easing: 'cubic-bezier(.23,.72,.23,1)',
    })
    .finished.catch(() => {})
}
async function step(direction: number) {
  if (!mounted || !deck.value || drag || viewing.value || panel.value || album.photos.length <= 1) return
  if (busy) {
    queued = direction
    return
  }
  busy = true
  const root = deck.value
  const original = index.value
  const top = root.querySelector<HTMLElement>('.print')!
  const start = held(shift.value, dy.value)
  if (!direction) {
    await animate(top, start, pose(0), 155)
    shift.value = dy.value = 0
  } else {
    const distance = -direction * root.clientWidth * 1.12
    const out = held(distance, -11)
    const speed = Math.max(80, 225 * (1 - Math.abs(shift.value / distance)))
    if (direction < 0 && !shift.value) shift.value = 0.01
    await nextTick()
    const next = root.querySelectorAll<HTMLElement>('.print')[1]
    if (next) void animate(next, pose(1), pose(0), speed + 55)
    await animate(top, start, out, speed)
    if (!mounted) return
    if (index.value === original && !viewing.value) {
      flying.value = top
      shift.value = dy.value = 0
      index.value = wrap(index.value + direction, album.photos.length)
      await nextTick()
      const returning = root.querySelector<HTMLElement>(
        '[data-photo="' + album.photos[original].id + '"]',
      )
      if (returning) {
        await animate(
          returning,
          out,
          pose(direction === 1 ? Math.min(album.photos.length - 1, 3) : 1),
          285,
        )
      }
      flying.value = undefined
    } else shift.value = dy.value = 0
  }
  busy = false
  if (queued) {
    const d = queued
    queued = 0
    void step(d)
  }
}

function down(e: PointerEvent) {
  if (e.pointerType === 'touch' && atNavigationEdge(e.clientX)) return
  if (busy || !e.isPrimary || e.button !== 0) return
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), active: false }
  deck.value?.setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  const dx = e.clientX - drag.x,
    delta = e.clientY - drag.y
  if (!drag.active) {
    if (Math.max(Math.abs(dx), Math.abs(delta)) < 6) return
    if (Math.abs(dx) < Math.abs(delta)) {
      drag = undefined
      return
    }
    drag.active = true
  }
  if (album.photos.length > 1) {
    shift.value = clamp(dx, deck.value!.clientWidth * 0.98)
    dy.value = clamp(delta * 0.25, 14)
  }
}
function up(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  const start = drag
  drag = undefined
  if (
    e.type === 'pointerup' &&
    !start.active &&
    Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7
  ) {
    emit('open')
    return
  }
  const distance = Math.abs(shift.value),
    elapsed = Math.max(1, performance.now() - start.at)
  const turn =
    e.type === 'pointerup' &&
    start.active &&
    (distance > deck.value!.clientWidth * 0.15 || (distance > 22 && distance / elapsed > 0.45))
  void step(turn ? (shift.value < 0 ? 1 : -1) : 0)
}
function keyboard(e: KeyboardEvent) {
  if (panel.value || viewing.value || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey) return
  if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault()
    void step(e.key === 'ArrowRight' ? 1 : -1)
  }
}
onMounted(() => window.addEventListener('keydown', keyboard))
onBeforeUnmount(() => {
  mounted = false
  window.removeEventListener('keydown', keyboard)
})
</script>
<template>
  <button
    class="deck"
    ref="deck"
    :aria-label="
      album.name + '，第' + (index + 1) + '张，共' + album.count + '张。点击查看大图，左右滑动翻页'
    "
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="up"
    @lostpointercapture="up"
    @touchend.prevent
    @click="!$event.detail && !busy && emit('open')"
  >
    <span
      v-for="(item, rank) in cards"
      :key="item.id"
      :data-photo="item.id"
      class="print"
      aria-hidden="true"
      :style="{
        transform: rank === 0 && shift && !reduced.matches ? held(shift, dy) : pose(rank),
        zIndex: 8 - rank,
      }"
    >
      <Original :photo="item" />
    </span>
    <span
      v-if="flying && !cards.some((p) => p.id === flying?.dataset.photo)"
      class="print"
      :data-photo="flying.dataset.photo"
      aria-hidden="true"
      :style="{ transform: pose(3), zIndex: 1 }"
    >
      <Original :photo="album.photos.find((p) => p.id === flying?.dataset.photo)!" />
    </span>
  </button>
</template>
