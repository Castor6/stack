import { onBeforeUnmount, onMounted, type Ref } from 'vue'

// A mobile keyboard can shrink and pan the visual viewport without changing 100dvh.
export function usePanelViewport(layer: Ref<HTMLElement | undefined>, profile: boolean) {
  const viewport = window.visualViewport
  let frame = 0

  function layout() {
    frame = 0
    const root = layer.value!
    const top = viewport?.offsetTop ?? 0
    const left = viewport?.offsetLeft ?? 0
    const width = viewport?.width ?? document.documentElement.clientWidth
    const height = viewport?.height ?? window.innerHeight
    root.style.top = top + 'px'
    root.style.left = left + 'px'
    root.style.width = width + 'px'
    root.style.height = height + 'px'
    root.style.setProperty('--panel-height', height + 'px')

    if (profile) {
      const anchor = document.getElementById('profileTrigger')?.getBoundingClientRect()
      if (anchor) {
        root.style.setProperty('--anchor-bottom', anchor.bottom - top + 'px')
        root.style.setProperty('--anchor-right', left + width - anchor.right + 'px')
      }
      return
    }

    // Scroll only the form, keeping the album underneath at its previous position.
    const field = document.activeElement
    if (
      !(field instanceof HTMLElement) ||
      !root.contains(field) ||
      !field.matches('input,textarea,select')
    )
      return
    const details = field.closest<HTMLElement>('.details')!
    const scroller =
      getComputedStyle(details).overflowY === 'auto' ? details : field.closest<HTMLElement>('.pop')!
    const bounds = scroller.getBoundingClientRect()
    const rect = field.getBoundingClientRect()
    if (rect.top < bounds.top + 8) scroller.scrollTop += rect.top - bounds.top - 8
    else if (rect.bottom > bounds.bottom - 8) scroller.scrollTop += rect.bottom - bounds.bottom + 8
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout)
  }

  onMounted(() => {
    layout()
    layer.value!.addEventListener('focusin', schedule)
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    if (profile) window.addEventListener('scroll', schedule)
  })
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    layer.value?.removeEventListener('focusin', schedule)
    viewport?.removeEventListener('resize', schedule)
    viewport?.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    window.removeEventListener('scroll', schedule)
  })
}
