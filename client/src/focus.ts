export function trapTab(e: KeyboardEvent, root: HTMLElement) {
  const controls = [
    ...root.querySelectorAll<HTMLElement>(
      'button:enabled,input:enabled,textarea:enabled,select:enabled',
    ),
  ].filter((el) => el.getClientRects().length)
  const first = controls[0],
    last = controls.at(-1)
  if (!first || !last) return
  if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}
