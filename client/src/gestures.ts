import { ref, watch, onMounted, onBeforeUnmount, type Ref } from 'vue'
import { atNavigationEdge, clamp, reduced } from './ui'
import { index } from './library'

type Point = { x: number; y: number }
type Mode = 'pending' | 'pinch' | 'pan' | 'slide' | 'dismiss'
interface Gesture {
  mode: Mode
  at: number
  start: Point
  distance: number
  shift: Point
  scale: number
  stage: boolean
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const scaleFor = (scale: number) => Math.max(1, Math.min(4, scale))
const translate = (x: number, y: number) => `translate3d(${x}px,${y}px,0)`

export function useGestures(
  stage: Ref<HTMLElement | undefined>,
  sheet: Ref<HTMLElement | undefined>,
  select: (d: number) => void,
  close: () => void,
) {
  const scale = ref(1)
  const offset = ref({ x: 0, y: 0 })
  const slide = ref(0),
    down = ref(0)
  const moving = ref(false)
  let tap: (Point & { time: number }) | undefined
  const fingers = new Map<number, Point>()
  let gesture: Gesture | undefined
  function picture() {
    return stage.value?.querySelector<HTMLElement>('.current .image')
  }
  function mid() {
    const [a, b] = fingers.values()
    return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, d: Math.max(1, distance(a, b)) }
  }
  function relative(p: Point) {
    const rect = stage.value!.getBoundingClientRect()
    return { x: p.x - rect.left - rect.width / 2, y: p.y - rect.top - rect.height / 2 }
  }
  function rescale(z: number, x: number, y: number) {
    const image = picture()
    if (!image || !stage.value) return
    const maxX = Math.max(0, (image.offsetWidth * z - stage.value.clientWidth) / 2)
    const maxY = Math.max(0, (image.offsetHeight * z - stage.value.clientHeight) / 2)
    scale.value = z
    offset.value = { x: clamp(x, maxX), y: clamp(y, maxY) }
  }
  function about(p: Point, z: number) {
    const factor = z / scale.value
    rescale(z, p.x - (p.x - offset.value.x) * factor, p.y - (p.y - offset.value.y) * factor)
  }
  function onWheel(e: WheelEvent) {
    if (
      !(e.target instanceof HTMLImageElement) ||
      fingers.size ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.altKey ||
      !e.deltaY ||
      !e.cancelable
    )
      return
    e.preventDefault()
    const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.value!.clientHeight : 1
    const z = scaleFor(scale.value * Math.exp(-e.deltaY * units * 0.0024))
    about(relative({ x: e.clientX, y: e.clientY }), z)
  }
  function cancel() {
    fingers.clear()
    gesture = tap = undefined
    moving.value = false
    down.value = slide.value = 0
  }
  function reset() {
    cancel()
    scale.value = 1
    offset.value = { x: 0, y: 0 }
  }
  function start(e: PointerEvent) {
    if (!fingers.size && e.pointerType === 'touch' && atNavigationEdge(e.clientX)) return
    const target = e.target as HTMLElement
    if (!stage.value || e.button !== 0 || fingers.size >= 2 || target.closest('button,.strip,.failed'))
      return
    const p = { x: e.clientX, y: e.clientY }
    const inStage = stage.value.contains(target)
    if (!inStage && !target.closest('.tray-top')) return
    fingers.set(e.pointerId, p)
    target.setPointerCapture(e.pointerId)
    gesture = {
      at: performance.now(),
      mode: 'pending',
      start: p,
      distance: 1,
      shift: offset.value,
      scale: scale.value,
      stage: inStage,
    }
    if (fingers.size === 2) {
      const center = mid()
      gesture.mode = 'pinch'
      gesture.start = relative(center)
      gesture.distance = center.d
      tap = undefined
      slide.value = down.value = 0
      moving.value = true
    }
  }
  function move(e: PointerEvent) {
    const g = gesture
    if (!g || !fingers.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY }
    fingers.set(e.pointerId, p)
    if (g.mode === 'pinch') {
      const center = mid(),
        cursor = relative(center)
      const z = scaleFor((g.scale * center.d) / g.distance)
      rescale(
        z,
        cursor.x - ((g.start.x - g.shift.x) * z) / g.scale,
        cursor.y - ((g.start.y - g.shift.y) * z) / g.scale,
      )
      return
    }
    const dx = p.x - g.start.x,
      dy = p.y - g.start.y
    if (g.mode === 'pending') {
      if (Math.hypot(dx, dy) < 7) return
      tap = undefined
      moving.value = true
      g.mode = scale.value > 1 ? 'pan' : g.stage && Math.abs(dx) > Math.abs(dy) ? 'slide' : 'dismiss'
    }
    if (g.mode === 'pan') rescale(scale.value, g.shift.x + dx, g.shift.y + dy)
    if (g.mode === 'slide') slide.value = clamp(dx, stage.value!.clientWidth)
    if (g.mode === 'dismiss') down.value = Math.max(0, dy)
  }
  function end(e: PointerEvent) {
    const g = gesture
    if (!g || !fingers.delete(e.pointerId)) return
    if (fingers.size) {
      gesture = { ...g, mode: 'pan', start: [...fingers.values()][0], shift: offset.value }
      return
    }
    gesture = undefined
    moving.value = false
    const dt = Math.max(1, performance.now() - g.at)
    if (e.type !== 'pointerup') {
      cancel()
      return
    }
    if (g.mode === 'slide') {
      const dx = Math.abs(slide.value)
      if (dx > stage.value!.clientWidth * 0.15 || (dx > 22 && dx / dt > 0.48)) {
        const direction = slide.value < 0 ? 1 : -1
        const from = slide.value + direction * stage.value!.clientWidth
        select(direction)
        if (!reduced.matches)
          stage.value
            ?.querySelector('.ribbon')
            ?.animate([{ transform: translate(from, 0) }, { transform: translate(0, 0) }], {
              duration: 225,
              easing: 'cubic-bezier(.2,.75,.27,1)',
            })
      }
      slide.value = 0
    } else if (g.mode === 'dismiss') {
      if (down.value > sheet.value!.clientHeight * 0.15 || (down.value > 36 && down.value / dt > 0.48))
        close()
      else down.value = 0
    } else if (g.mode === 'pending' && g.stage && dt < 400) {
      const p = relative({ x: e.clientX, y: e.clientY })
      if (tap && performance.now() - tap.time < 350 && distance(p, tap) < 34) {
        tap = undefined
        about(p, scale.value > 1 ? 1 : 2.5)
      } else tap = { ...p, time: performance.now() }
    }
  }
  watch(index, reset, { flush: 'sync' })
  let observer: ResizeObserver
  onMounted(() => {
    observer = new ResizeObserver(() => rescale(scale.value, offset.value.x, offset.value.y))
    observer.observe(stage.value!)
  })
  onBeforeUnmount(() => observer?.disconnect())
  return { scale, slide, down, moving, offset, onWheel, start, move, end, cancel, reset }
}
