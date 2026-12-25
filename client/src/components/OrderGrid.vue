<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { atNavigationEdge } from '../ui'
import { panel, saveOrder, savingOrder, viewing } from '../library'

const { items } = defineProps<{ items: { id: string }[] }>()
const root = ref<HTMLElement>()
const holdMs = 360
const slop = 8

type Point = { clientX: number; clientY: number }
type Press = {
  id: number
  touch: boolean
  from: number
  x: number
  y: number
  scroll: number
  events: AbortController
}
function measure(el: HTMLElement) {
  return { el, x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight }
}
type Drag = {
  slots: ReturnType<typeof measure>[]
  ids: string[]
  columns: number
  to: number
  x: number
  y: number
  time: number
  limit: number
}

let press: Press | undefined
let drag: Drag | undefined
let timer = 0
let frame = 0
let ignoreClick = false

function cancel() {
  clearTimeout(timer)
  cancelAnimationFrame(frame)
  frame = 0
  press?.events.abort()
  if (drag) {
    ignoreClick = true
    root.value?.classList.remove('sorting')
    if (press) {
      drag.slots[press.from].el.classList.remove('orderLifted')
      const first = Math.min(press.from, drag.to),
        last = Math.max(press.from, drag.to)
      for (let i = first; i <= last; i++) drag.slots[i].el.style.removeProperty('translate')
    }
  }
  press = drag = undefined
}
onBeforeUnmount(cancel)
watch([panel, viewing], cancel)
watch(
  () => items,
  (next, prior) => {
    if (press && (next.length !== prior.length || next.some((item, i) => item.id !== prior[i].id)))
      cancel()
  },
)

function itemIndex(event: Event) {
  const target = event.target as Element
  if (items.length < 2 || savingOrder.value || target.closest('.readMore, .failed')) return -1
  const item = target.closest('.cover, .cell')
  return item && root.value ? Array.prototype.indexOf.call(root.value.children, item) : -1
}
function lift() {
  const el = root.value
  if (!el || !press || savingOrder.value || Math.abs(scrollY - press.scroll) > 1) return cancel()
  const slots = Array.from(el.children, (child) => measure(child as HTMLElement))
  const nextRow = slots.findIndex((slot) => slot.y > slots[0].y)
  drag = {
    slots,
    columns: nextRow < 0 ? slots.length : nextRow,
    ids: items.map((item) => item.id),
    to: press.from,
    x: press.x,
    y: press.y,
    time: performance.now(),
    limit: document.documentElement.scrollHeight - innerHeight,
  }
  el.classList.add('sorting')
  slots[press.from].el.classList.add('orderLifted')
}
function start(event: Event, point: Point, id: number, touch: boolean) {
  const from = itemIndex(event)
  if (from < 0 || press) return
  const events = new AbortController()
  press = { id, touch, from, x: point.clientX, y: point.clientY, scroll: scrollY, events }
  const { signal } = events
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener('pagehide', cancel, { signal })
  window.addEventListener('resize', cancel, { signal })
  document.addEventListener('visibilitychange', cancel, { signal })
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancel()
    },
    { capture: true, signal },
  )
  window.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) cancel()
    },
    { capture: true, passive: true, signal },
  )
  if (touch) {
    timer = window.setTimeout(lift, holdMs)
  } else {
    window.addEventListener('pointermove', mouseMove, { signal })
    window.addEventListener('pointerup', mouseUp, { signal })
    window.addEventListener('pointercancel', cancel, { signal })
  }
}

// Use the original slots, even while other cards are moving. Pick the row before the column
// so an empty cell at the end of an incomplete row still means "move to the end".
function destination({ slots, columns }: Drag, x: number, y: number) {
  let first = 0,
    last = Math.ceil(slots.length / columns) - 1
  while (first < last) {
    const row = Math.floor((first + last) / 2)
    const slot = slots[row * columns],
      below = slots[(row + 1) * columns]
    if (y < (slot.y + slot.height + below.y) / 2) last = row
    else first = row + 1
  }
  let i = first * columns
  const end = Math.min(i + columns, slots.length)
  while (i + 1 < end && x > (slots[i].x + slots[i].width + slots[i + 1].x) / 2) i++
  return i
}

function preview(p: Press, d: Drag) {
  const { left, top } = root.value!.getBoundingClientRect()
  const x = d.x - left,
    y = d.y - top
  const item = d.slots[p.from]
  item.el.style.translate = d.x - p.x + 'px ' + (d.y - p.y + scrollY - p.scroll) + 'px'
  const to = destination(d, x, y)
  if (d.to === to) return
  const first = Math.min(d.to, to),
    last = Math.max(d.to, to)
  for (let i = first; i <= last; i++) {
    if (i === p.from) continue
    const slot = d.slots[i]
    const dest = i > p.from && i <= to ? i - 1 : i < p.from && i >= to ? i + 1 : i
    const next = d.slots[dest]
    slot.el.style.translate = dest === i ? '' : next.x - slot.x + 'px ' + (next.y - slot.y) + 'px'
  }
  d.to = to
}

function follow(time: number) {
  frame = 0
  if (!press || !drag) return
  const band = Math.min(72, innerHeight / 6)
  const edge = drag.y < band ? drag.y - band : Math.max(0, drag.y - innerHeight + band)
  if (edge) {
    const speed = Math.min(1, Math.abs(edge) / band)
    const step = Math.sign(edge) * Math.max(1, speed * Math.min(34, time - drag.time) * 0.78)
    const before = scrollY
    window.scrollTo(0, Math.max(0, Math.min(drag.limit, before + step)))
    if (scrollY !== before) frame = requestAnimationFrame(follow)
  }
  drag.time = time
  preview(press, drag)
}
function move(point: Point) {
  if (!drag) return
  drag.x = point.clientX
  drag.y = point.clientY
  if (!frame) frame = requestAnimationFrame(follow)
}
function finish() {
  if (!press || !drag) return cancel()
  preview(press, drag)
  const { ids, to } = drag
  const { from } = press
  cancel()
  if (from !== to) void saveOrder(ids, from, to)
}
function pointerDown(e: PointerEvent) {
  ignoreClick = false
  if (e.pointerType !== 'touch' && e.button === 0 && e.isPrimary) start(e, e, e.pointerId, false)
}
function mouseMove(e: PointerEvent) {
  if (!press || e.pointerId !== press.id) return
  if (!(e.buttons & 1)) return cancel()
  if (!drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= slop) lift()
  move(e)
}
function mouseUp(e: PointerEvent) {
  if (press?.id === e.pointerId) finish()
}
function touchStart(e: TouchEvent) {
  if (e.touches.length !== 1) return cancel()
  ignoreClick = false
  const point = e.touches[0]
  if (!atNavigationEdge(point.clientX)) start(e, point, point.identifier, true)
}
function slide(e: TouchEvent) {
  if (!press?.touch) return
  const point = e.touches[0]
  if (e.touches.length !== 1 || point.identifier !== press.id) return cancel()
  if (!drag) {
    // A swipe before the hold threshold stays a native, inertial page scroll.
    if (Math.hypot(point.clientX - press.x, point.clientY - press.y) > slop) cancel()
    return
  }
  if (!e.cancelable) return cancel()
  e.preventDefault()
  move(point)
}
function release(e: TouchEvent) {
  if (!press?.touch) return
  if (e.touches.length || e.changedTouches[0]?.identifier !== press.id) return cancel()
  if (drag && e.cancelable) e.preventDefault()
  finish()
}
function click(e: MouseEvent) {
  if (ignoreClick && e.detail) {
    e.preventDefault()
    e.stopPropagation()
  }
  ignoreClick = false
}
function keydown(e: KeyboardEvent) {
  if (press || !e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  const from = itemIndex(e)
  if (from < 0) return
  e.preventDefault()
  const to = from + (e.key === 'ArrowRight' ? 1 : -1)
  if (to < 0 || to >= items.length) return
  const target = e.target as HTMLElement
  void saveOrder(
    items.map((item) => item.id),
    from,
    to,
  )
  void nextTick(() => target.focus())
}
</script>
<template>
  <section
    ref="root"
    class="orderGrid"
    :aria-busy="savingOrder"
    @pointerdown="pointerDown"
    @touchstart.passive="touchStart"
    @touchmove="slide"
    @touchend="release"
    @touchcancel="cancel"
    @dragstart.prevent
    @contextmenu="press?.touch && $event.preventDefault()"
    @click.capture="click"
    @keydown="keydown"
  >
    <slot />
  </section>
</template>
