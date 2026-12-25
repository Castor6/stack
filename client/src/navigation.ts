import { nextTick, ref, watch } from 'vue'
import type { Album } from '../../shared/model'
import {
  ready,
  current,
  albums,
  photo,
  index,
  panel,
  panelBusy,
  isProfileChild,
  editing,
  grid,
  viewing,
  profile,
  unlocked,
  loadAlbum,
  home,
  notify,
  problem,
  type Panel,
} from './library'

// Store identifiers and presentation state only. A restored entry always needs fresh authorization.
type Page = {
  album?: string
  selected?: string
  grid?: boolean
  viewer?: boolean
  crop?: boolean
  dialog?: Panel['type'] | 'settingsPin'
  y: number
}
type Entry = { stack: 1; page: Page; parents: Page[] }
const fresh = (): Page => ({ y: 0 })
let restoring = false
export const openingLink = ref(false)
let traversal = 0
let pendingUnlock: Entry | undefined
let returning = false
let active: Entry = { stack: 1, page: fresh(), parents: [] }

function url(page: Page) {
  if (page.dialog === 'settings' || page.dialog === 'settingsPin') return '/settings'
  if (!page.album) return '/'
  let path = '/album/' + page.album
  if (page.viewer && page.selected) path += '/photo/' + page.selected
  return path + (page.grid ? '?view=grid' : '')
}
function readEntry(): Entry {
  const stored = history.state as Entry | null
  if (stored?.stack === 1 && url(stored.page) === location.pathname + location.search) return stored
  const page = fresh()
  const match = /^\/album\/([\da-f-]{36})(?:\/photo\/([\da-f-]{36}))?\/?$/i.exec(location.pathname)
  if (match) {
    page.album = match[1]
    page.selected = match[2]
    page.viewer = !!match[2]
    page.grid = new URLSearchParams(location.search).get('view') === 'grid'
  } else if (location.pathname === '/settings') page.dialog = 'settings'
  return { stack: 1, page, parents: [] }
}
function capture(): Page {
  if (!current.value && panel.value?.type === 'upload' && panel.value.fromCover)
    return { album: panel.value.album.id, y: scrollY }
  return {
    album: current.value?.id,
    selected: photo.value?.id,
    grid: grid.value,
    viewer: viewing.value,
    crop: editing.value,
    dialog: panel.value?.type === 'pin' && unlocked.value ? 'settingsPin' : panel.value?.type,
    y: scrollY,
  }
}
function level(page: Page) {
  if (page.dialog === 'settingsPin') return 6
  if (isProfileChild(page.dialog)) return 5
  return page.dialog ? 4 : page.crop ? 3 : page.viewer ? 2 : page.album ? 1 : 0
}
function write(page: Page, push = false) {
  const parents = push ? [...active.parents, active.page] : active.parents
  const entry: Entry = { stack: 1, page, parents }
  if (push) history.pushState(entry, '', url(page))
  else history.replaceState(entry, '', url(page))
  active = entry
}
function enter(page: Page) {
  write({ ...active.page, y: scrollY })
  write(page, true)
}

// Explicit close buttons consume the same entry as Back. Further UI changes are
// reconciled after the browser finishes its asynchronous history traversal.
function sync() {
  if (!ready.value || restoring || returning) return
  if (pendingUnlock) {
    if (panel.value) return
    const target = pendingUnlock
    pendingUnlock = undefined
    if (unlocked.value) {
      void restore(target)
      return
    }
  }
  const page = capture()
  const old = active.page
  const from = level(old),
    to = level(page)
  if (to < from || (old.album && !page.album)) {
    const ancestor = active.parents.findLastIndex((p) => p.album === page.album && level(p) <= to)
    if (ancestor >= 0) {
      returning = true
      history.go(ancestor - active.parents.length)
      return
    }
  }
  if (to > from) {
    if (page.viewer && !old.viewer) active.page.selected = page.selected
    // A protection change can remove the private album underneath both dialogs.
    if (isProfileChild(page.dialog) && !old.dialog) enter({ ...page, dialog: 'profile' })
    enter(page)
  } else write(page)
}

// Push while the tap is still active, before the network request, so native swipe
// navigation treats this as a user-initiated history entry.
export function openAlbum(album: Album) {
  if (!ready.value || panel.value) return
  if (returning) {
    window.addEventListener(
      'popstate',
      () => {
        if (!current.value && albums.value.some((a) => a.id === album.id)) openAlbum(album)
      },
      { once: true },
    )
    return
  }
  if (restoring) write({ album: album.id, y: 0 })
  else enter({ album: album.id, y: 0 })
  void restore(active)
}

function restoreDialog(type?: Page['dialog']): Panel | undefined {
  switch (type) {
    case 'settings':
    case 'settingsPin':
      if (!unlocked.value) return { type: 'profile' }
      return { type: type === 'settingsPin' ? 'pin' : 'settings' }
    case 'profile':
    case 'account':
    case 'trash':
    case 'logout':
    case 'create':
    case 'pick':
      return { type }
    case 'organize':
    case 'album':
      if (current.value) return { type, album: current.value }
      break
    case 'photo':
      if (photo.value) return { type, photo: photo.value }
      break
    case 'unlock':
    case 'lock':
    case 'pin':
      if (!profile.value.protection) return
      if (type === 'lock' && unlocked.value) return { type: 'lock' }
      if (!unlocked.value) return { type: profile.value.hasPin ? 'unlock' : 'pin' }
  }
}

async function restore(entry: Entry, initial = false) {
  const seq = ++traversal
  openingLink.value = false
  const previousLoad = restoring
  restoring = true
  pendingUnlock = undefined
  active = entry
  const page = entry.page
  if (
    (isProfileChild(page.dialog) || page.dialog === 'settingsPin' || page.dialog === 'profile') &&
    page.album &&
    !albums.value.some((a) => a.id === page.album)
  ) {
    page.album = page.selected = undefined
    page.grid = page.viewer = page.crop = false
  }
  const sameAlbum = !!page.album && current.value?.id === page.album
  const leavingViewer = sameAlbum && viewing.value && !page.viewer
  const selected = leavingViewer ? photo.value?.id : page.selected
  panel.value = undefined
  try {
    if (!page.album) {
      if (current.value || previousLoad) home()
    } else if (!sameAlbum) {
      const album = albums.value.find((a) => a.id === page.album)
      if (!album) {
        if (current.value || previousLoad) home()
        if (!unlocked.value && profile.value.hasPin && profile.value.protection && !problem.value) {
          pendingUnlock = entry
          panel.value = { type: 'unlock' }
        } else if (!problem.value) notify('相册不存在或已移除')
        return
      }
      // Keep the shelf visible on ordinary taps, but don't flash it on a direct link.
      openingLink.value = initial
      await loadAlbum(album, entry.parents[0]?.y ?? 0)
      if (seq !== traversal || !ready.value) return
      openingLink.value = false
      if (current.value?.id !== page.album) return
    }
    if (page.album && current.value) {
      const at = current.value.photos.findIndex((p) => p.id === selected)
      grid.value = !!page.grid
      index.value = Math.max(0, at)
      viewing.value = !!page.viewer && at >= 0
      editing.value = !!page.crop && viewing.value && photo.value?.width !== photo.value?.height
      if (page.viewer && at < 0) notify('照片已从相册移除')
    }
    panel.value = restoreDialog(page.dialog)
    await nextTick()
    if (seq !== traversal) return
    if (!leavingViewer) window.scrollTo(0, page.y)
    if (grid.value && !viewing.value && !panel.value && leavingViewer)
      document.querySelector('.cell[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  } finally {
    if (seq === traversal) {
      restoring = false
      if (ready.value && !pendingUnlock) sync()
    }
  }
}

export function bindNavigation() {
  history.scrollRestoration = 'manual'
  watch(ready, (live) => {
    if (live) void restore(readEntry(), true)
    else {
      traversal++
      openingLink.value = false
      restoring = returning = false
      pendingUnlock = undefined
    }
  })
  watch([() => current.value?.id, () => photo.value?.id, grid, viewing, editing, panel], sync)
  window.addEventListener('popstate', () => {
    if (!ready.value) return
    const next = readEntry()
    if (returning) {
      returning = false
      active = next
      sync()
      return
    }
    if (panelBusy.value) {
      history.pushState(active, '', url(active.page))
      return
    }
    void restore(next)
  })
  // Remember an independently scrolled grid even when Back is invoked outside the page.
  let scrollTimer: number | undefined
  window.addEventListener(
    'scroll',
    () => {
      if (!ready.value || restoring || returning || !grid.value || viewing.value || panel.value) return
      const entry = active
      clearTimeout(scrollTimer)
      scrollTimer = window.setTimeout(() => {
        if (ready.value && !returning && !restoring && entry === active && entry.page.y !== scrollY)
          write(capture())
      }, 200)
    },
    { passive: true },
  )
  window.addEventListener('pagehide', () => {
    // Another navigation can interrupt history.go() after a modal has already closed.
    // Save the visible page so restoring this tab cannot reopen that stale prompt.
    if (ready.value && !restoring && !pendingUnlock) write(capture())
  })
}
