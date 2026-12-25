import { ref } from 'vue'
const narrow = matchMedia('(max-width: 740px), (max-height: 540px) and (pointer: coarse)')
export const mobile = ref(narrow.matches)
narrow.addEventListener('change', () => {
  mobile.value = narrow.matches
})
export const reduced = matchMedia('(prefers-reduced-motion:reduce)')
export const wrap = (index: number, count: number) => (index + count) % count
export const clamp = (value: number, max: number) => Math.max(-max, Math.min(value, max))
export function date(time: number) {
  const d = new Date(time)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('.')
}
export function size(bytes: number) {
  return bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? Math.ceil(bytes / 1024) + ' kB'
      : (bytes / 1048576).toFixed(1) + ' MB'
}

// Leave edge swipes to the browser on touch devices, including standalone web apps.
export function atNavigationEdge(x: number) {
  return x <= 20 || x >= innerWidth - 20
}
