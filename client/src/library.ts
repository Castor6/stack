import { computed, nextTick, ref, shallowRef } from 'vue'
import type { Album, AlbumView, Photo, Session, Profile } from '../../shared/model'
import { RENEW_INTERVAL, SESSION_MS } from '../../shared/model'
import { api, message, revoke, RequestError } from './api'
import { flush, forget } from './originals'
import { useKey } from './cipher'

export type Panel =
  | { type: 'unlock' | 'lock' | 'logout' | 'profile' | 'username' | 'password' | 'pin' }
  | { type: 'organize'; album: AlbumView }
  | { type: 'existing'; album: Album }
  | { type: 'trash' }
  | { type: 'read'; subject: { type: 'album'; album: Album } | { type: 'photo'; photo: Photo } }
  | { type: 'create'; files?: File[] }
  | { type: 'album'; album: Album }
  | { type: 'photo'; photo: Photo }
  | { type: 'pick'; files?: File[] }
  | { type: 'upload'; album: Album; files?: File[] }

export const phase = ref<'connecting' | 'login' | 'library' | 'offline'>('connecting')
export const profile = ref<Profile>({ username: '', hasPin: false })
export const unlocked = ref(false)
export const albums = ref<Album[]>([])
const normalCount = ref(0)
const privateCount = ref(0)
export const photoCount = computed(() => normalCount.value + (unlocked.value ? privateCount.value : 0))
export const current = ref<AlbumView>()
export const index = ref(0)
export const photo = computed(() => current.value?.photos[index.value])
export const grid = ref(false)
export const viewing = ref(false)
export const panel = shallowRef<Panel>()
export const problem = ref('')
export const notice = ref('')
export const undoOrder = shallowRef<() => void>()
let noticeTimer: number | undefined
export function clearNotice() {
  clearTimeout(noticeTimer)
  notice.value = ''
  undoOrder.value = undefined
}
export function notify(text: string, undo?: () => void) {
  clearNotice()
  notice.value = text
  undoOrder.value = undo
  noticeTimer = window.setTimeout(clearNotice, undo ? 5000 : 2600)
}
let generation = 0
let revision = 0
let beforeHome = 0
let expiry = 0
let timer: number | undefined
let refreshTimer: number | undefined
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('stack-session') : null
if (channel)
  channel.onmessage = ({ data }) => {
    if (data === 'logout') reset(true)
    if (phase.value !== 'library') return
    if (data === 'library') {
      void refresh()
      return
    }
    if (data?.expiresAt > expiry) {
      expiry = data.expiresAt
      scheduleExpiry()
    }
    if (data?.profile) {
      profile.value = data.profile
      if (data.lock && unlocked.value) lock()
    }
  }

export function libraryChanged(removed: Photo[] = []) {
  for (const p of removed) void forget(p)
  channel?.postMessage('library')
}

export function updateProfile(next: Profile, relock = false) {
  profile.value = next
  channel?.postMessage({ profile: next, lock: relock })
  if (relock && unlocked.value) lock()
}

let renewing = false
let retryAt = 0
async function activity(event?: Event) {
  if (event && !event.isTrusted) return
  const now = Date.now()
  if (
    document.hidden ||
    phase.value !== 'library' ||
    renewing ||
    now < retryAt ||
    now < expiry - SESSION_MS + RENEW_INTERVAL ||
    now >= expiry
  )
    return
  renewing = true
  const scope = generation
  try {
    const next = await api.renew()
    if (scope !== generation) return
    expiry = next.expiresAt
    channel?.postMessage({ expiresAt: expiry })
    scheduleExpiry()
  } catch {
    // Expired sessions are handled by the API. Retry transient failures on the next interaction.
    retryAt = Date.now() + 30_000
  } finally {
    renewing = false
  }
}
function scheduleExpiry() {
  clearTimeout(timer)
  const remaining = expiry - Date.now()
  if (remaining <= 0) reset(true)
  else timer = window.setTimeout(scheduleExpiry, Math.min(remaining, 2_000_000_000))
}

function reset(all = false, notify = true) {
  generation++
  revision++
  clearTimeout(refreshTimer)
  revoke(notify)
  viewing.value = false
  panel.value = undefined
  current.value = undefined
  index.value = 0
  grid.value = false
  unlocked.value = false
  problem.value = ''
  clearNotice()
  savingOrder.value = false
  refreshAfterOrder = false
  privateCount.value = 0
  if (all) normalCount.value = 0
  albums.value = all ? [] : albums.value.filter((a) => !a.isPrivate)
  flush(all)
  if (all) {
    clearTimeout(timer)
    profile.value = { username: '', hasPin: false }
    phase.value = 'login'
  }
  window.scrollTo(0, 0)
}

async function enter(session: Session, scope: number) {
  if (generation !== scope) return
  await useKey(false, session.key, () => scope === generation)
  if (generation !== scope) return
  phase.value = 'library'
  profile.value = { username: session.username, hasPin: session.hasPin }
  expiry = session.expiresAt
  retryAt = 0
  void activity()
  scheduleExpiry()
  await refresh()
}

export async function boot() {
  const scope = generation
  phase.value = 'connecting'
  try {
    const session = await api.session()
    if (scope !== generation) return
    if (session) await enter(session, scope)
    else phase.value = 'login'
  } catch {
    if (scope === generation) phase.value = 'offline'
  }
}

export async function signIn(username: string, password: string, newPassword?: string) {
  const scope = generation
  const session = await api.login(username, password, newPassword)
  if ('requiresPasswordChange' in session) return false
  await enter(session, scope)
  return true
}
export async function signOut() {
  await api.logout()
  channel?.postMessage('logout')
  reset(true, false)
}
export async function unlock(pin: string) {
  const scope = generation
  const key = await api.unlock(pin)
  await useKey(true, key, () => scope === generation)
  if (scope !== generation) return
  unlocked.value = true
  panel.value = undefined
  await refresh()
}
export function lock() {
  reset()
  void refresh()
}

function reconcilePanel(next: Album[], details?: AlbumView) {
  const active = panel.value
  if (!active) return
  const subject = active.type === 'read' ? active.subject : active
  if ('album' in subject && !next.some((a) => a.id === subject.album.id)) panel.value = undefined
  if (subject.type === 'photo' && !details?.photos.some((p) => p.id === subject.photo.id))
    panel.value = undefined
  if (
    active.type === 'organize' &&
    details &&
    active.album.id === details.id &&
    (active.album.count !== details.count ||
      active.album.photos.some((p, i) => p.id !== details.photos[i]?.id))
  )
    panel.value = undefined
}

export async function refresh() {
  if (phase.value !== 'library') return
  if (savingOrder.value) {
    refreshAfterOrder = true
    return
  }
  const rev = ++revision
  const albumId = current.value?.id
  try {
    const [all, details] = await Promise.all([api.albums(), albumId ? api.album(albumId) : undefined])
    if (rev !== revision) return
    if (undoOrder.value) {
      const next = details?.photos ?? all.albums
      const shown = current.value?.photos ?? albums.value
      if (next.length !== shown.length || next.some((item, i) => item.id !== shown[i].id)) clearNotice()
    }
    reconcilePanel(all.albums, details)
    albums.value = all.albums
    normalCount.value = all.normalCount
    privateCount.value = all.privateCount
    if (details && current.value?.id === details.id) {
      if (!details.count) return home()
      const selected = details.photos.findIndex((p) => p.id === photo.value?.id)
      if (selected < 0) viewing.value = false
      index.value = selected < 0 ? Math.min(index.value, details.count - 1) : selected
      current.value = details
    }
    problem.value = ''
  } catch (error) {
    if (rev === revision && error instanceof RequestError && error.status === 404 && albumId) {
      panel.value = undefined
      return home()
    }
    if (rev === revision) problem.value = message(error)
  }
}
export async function open(album: Album) {
  if (!album.count) {
    panel.value = { type: 'upload', album }
    return
  }
  const rev = ++revision
  try {
    const result = await api.album(album.id)
    if (rev !== revision || panel.value) return
    if (!result.count) {
      panel.value = { type: 'upload', album: result }
      return
    }
    beforeHome = window.scrollY
    current.value = result
    index.value = 0
    grid.value = false
    problem.value = ''
    await nextTick()
    window.scrollTo(0, 0)
  } catch (error) {
    if (rev === revision) problem.value = message(error)
  }
}
export function home(atTop = false) {
  revision++
  current.value = undefined
  viewing.value = grid.value = false
  index.value = 0
  problem.value = ''
  void nextTick(() => window.scrollTo(0, atTop ? 0 : beforeHome))
  void refresh()
}

export const savingOrder = ref(false)
let refreshAfterOrder = false

function moveItem<T>(list: T[], from: number, to: number) {
  const next = list.slice()
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

function applyOrder(albumId: string | undefined, from: number, to: number) {
  if (!albumId) {
    albums.value = moveItem(albums.value, from, to)
    return
  }
  const album = current.value
  if (album?.id !== albumId) return
  const selected = photo.value?.id
  album.photos = moveItem(album.photos, from, to)
  index.value = Math.max(
    0,
    album.photos.findIndex((p) => p.id === selected),
  )
  if (!album.customCover) {
    album.cover = album.photos[0]
    const summary = albums.value.find((a) => a.id === albumId)
    if (summary) summary.cover = album.cover
  }
}

// The visible IDs are the snapshot the user dragged. Never apply a stale move to refreshed data.
export async function saveOrder(ids: string[], from: number, to: number, undo = false) {
  const albumId = current.value?.id
  const list = current.value?.photos ?? albums.value
  if (savingOrder.value || panel.value || viewing.value || from === to || (albumId && !grid.value))
    return
  if (ids.length !== list.length || ids.some((id, i) => id !== list[i].id)) {
    notify('内容已更新，请重新排序')
    return
  }
  const scope = generation
  const next = moveItem(ids, from, to)
  revision++
  savingOrder.value = true
  clearNotice()
  applyOrder(albumId, from, to)
  try {
    if (albumId) await api.orderPhotos(albumId, next)
    else await api.orderAlbums(next)
    if (scope !== generation) return
    libraryChanged()
    if (current.value?.id !== albumId || (albumId && !grid.value) || panel.value || viewing.value) return
    if (undo) notify('已撤销排序')
    else
      notify(albumId ? '照片顺序已更新' : '相册顺序已更新', () => void saveOrder(next, to, from, true))
  } catch (error) {
    if (scope !== generation) return
    const visible = albumId ? current.value?.photos : albums.value
    if (visible?.length === next.length && next.every((id, i) => id === visible[i].id))
      applyOrder(albumId, to, from)
    const stale = error instanceof RequestError && error.status === 409
    notify(
      stale ? '内容已更新，请重新排序' : undo ? '撤销失败，已保留上次排序' : '保存失败，已恢复原顺序',
    )
    refreshAfterOrder = true
  } finally {
    if (scope === generation) {
      savingOrder.value = false
      if (refreshAfterOrder) {
        refreshAfterOrder = false
        void refresh()
      }
    }
  }
}

export function replacePhoto(updated: Photo) {
  revision++
  const list = current.value?.photos
  const at = list?.findIndex((item) => item.id === updated.id)
  if (list && at !== undefined && at >= 0) list[at] = updated
  const parent = albums.value.find((a) => a.id === updated.albumId)
  if (parent?.cover?.id === updated.id) parent.cover = updated
  if (current.value?.cover?.id === updated.id) current.value.cover = updated
}

export function replaceAlbum(album: Album) {
  revision++
  const at = albums.value.findIndex((item) => item.id === album.id)
  if (at >= 0) albums.value[at] = album
  else albums.value.unshift(album)
  if (current.value?.id === album.id) Object.assign(current.value, album)
}

export function requestUpload(files?: File[]) {
  const album = current.value
  panel.value = album ? { type: 'upload', album, files } : { type: 'pick', files }
}

export function bindLifecycle() {
  for (const name of ['pointerdown', 'keydown', 'wheel'])
    window.addEventListener(name, activity, { passive: true, capture: true })
  window.addEventListener('stack:expired', () => reset(true, false))
  window.addEventListener('stack:locked', () => reset(false, false))
  window.addEventListener('pagehide', () => {
    document.documentElement.classList.add('suspended')
    reset(true)
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      reset(true)
      void boot()
    }
    document.documentElement.classList.remove('suspended')
    if (!document.hidden) document.documentElement.classList.remove('curtained')
  })
  function resume() {
    if (phase.value !== 'library' || document.hidden) return
    if (expiry <= Date.now()) return reset(true)
    void activity()
    clearTimeout(refreshTimer)
    refreshTimer = window.setTimeout(() => void refresh(), 120)
  }
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', () => {
    document.documentElement.classList.toggle('curtained', document.hidden && unlocked.value)
    resume()
  })
  window.addEventListener('online', () => (phase.value === 'offline' ? void boot() : resume()))
}
