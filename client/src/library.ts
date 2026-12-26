import { computed, nextTick, ref, shallowRef } from 'vue'
import type { Album, AlbumView, Photo, Session, Profile } from '../../shared/model'
import { RENEW_INTERVAL, SESSION_MS } from '../../shared/model'
import { api, message, revoke, RequestError } from './api'
import { flush, forget } from './originals'
import { useKey } from './cipher'

export type Panel =
  | { type: 'unlock' | 'lock' | 'logout' | 'account' | 'pin' | 'settings' }
  | { type: 'profile'; feedback?: string }
  | { type: 'organize'; album: AlbumView }
  | { type: 'existing'; album: Album }
  | { type: 'trash' }
  | { type: 'read'; subject: { type: 'album'; album: Album } | { type: 'photo'; photo: Photo } }
  | { type: 'create'; files?: File[] }
  | { type: 'album'; album: Album }
  | { type: 'photo'; photo: Photo }
  | { type: 'pick'; files?: File[] }
  | { type: 'upload'; album: Album; files?: File[]; fromCover?: boolean }

export function isProfileChild(type?: string) {
  return type === 'settings' || type === 'trash' || type === 'account' || type === 'logout'
}

export const phase = ref<'connecting' | 'login' | 'library' | 'offline'>('connecting')
const emptyProfile = (): Profile => ({
  username: '',
  hasPin: false,
  protection: true,
  privacyRevision: 0,
})
export const profile = ref<Profile>(emptyProfile())
export const ready = ref(false)
export const editing = ref(false)
export const panelBusy = ref(false)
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
    if (data?.profile && data.profile.privacyRevision === profile.value.privacyRevision)
      profile.value = data.profile
  }

export function libraryChanged(removed: Photo[] = []) {
  for (const p of removed) void forget(p)
  channel?.postMessage('library')
}

export function updateProfile(next: Profile, relock = false) {
  profile.value = next
  channel?.postMessage({ profile: next })
  if (relock && unlocked.value && next.protection) lock()
}

// A visibility change can arrive before the new summary, including while relocking.
const pendingPrivacy = new Set<string>()
function stillPublic(album: Album) {
  return !album.isPrivate && !pendingPrivacy.has(album.id)
}

function invalidateAlbum(id: string) {
  pendingPrivacy.add(id)
  if (opening?.id === id) revision++
  const remaining = albums.value.filter((a) => a.id !== id)
  const affected = current.value?.id === id
  reconcilePanel(remaining, affected ? undefined : current.value)
  if (!unlocked.value) {
    albums.value = remaining
    clearNotice()
    if (affected) {
      panel.value = undefined
      return home()
    }
  }
  return refresh()
}

let events: EventSource | undefined
function observeProtection() {
  events?.close()
  if (phase.value !== 'library' || typeof EventSource === 'undefined') return
  const source = new EventSource('/api/account/events')
  events = source
  let connected = false
  source.onmessage = (e) => {
    if (events !== source) return
    if (Number(e.data) !== profile.value.privacyRevision) void syncProtection(true)
    // Catch up if the first summary arrived before the stream opened, or the stream reconnected.
    else if (connected || (ready.value && !problem.value)) void refresh()
    connected = true
  }
  source.addEventListener('album-privacy', (event) => {
    if (events === source) void invalidateAlbum(event.data)
  })
}

// Keep a normal album and any unfinished public note in place across a policy change.
function discardPrivateAccess(keepSettings = false) {
  const album = current.value
  const dialog = panel.value
  const keepNote =
    (dialog?.type === 'photo' && album && stillPublic(album) && !dialog.photo.isPrivate) ||
    (dialog?.type === 'album' && stillPublic(dialog.album))
  const position = {
    y: scrollY,
    index: index.value,
    grid: grid.value,
    viewing: viewing.value,
    editing: editing.value,
  }
  reset(false, false)
  if (!album || stillPublic(album)) {
    current.value = album
    index.value = position.index
    grid.value = position.grid
    viewing.value = position.viewing
    editing.value = position.editing
    window.scrollTo(0, position.y)
  }
  if (keepNote) panel.value = dialog
  if (dialog?.type === 'settings') panel.value = keepSettings ? dialog : { type: 'profile' }
}

// A resumed page needs both a valid session and an up-to-date list of visible albums.
let revealOnRefresh = false
function refreshAfterSession() {
  revealOnRefresh = !document.hidden && document.documentElement.classList.contains('curtained')
  return refresh()
}
function connectionFailed(error: unknown) {
  if (document.documentElement.classList.contains('curtained')) {
    reset(true, false, true)
    phase.value = 'offline'
  } else problem.value = message(error)
}

// Discard revoked access before waiting for any more network responses.
async function syncProtection(changed = false) {
  if (phase.value !== 'library') return
  if (changed) discardPrivateAccess()
  const scope = generation
  try {
    const session = await api.session()
    if (scope !== generation) return
    if (!session) return reset(true, false)
    if (changed || session.privacyRevision !== profile.value.privacyRevision) {
      if (!changed) discardPrivateAccess()
      await applyProtection(session)
    } else await refreshAfterSession()
  } catch (error) {
    if (generation === scope) connectionFailed(error)
  }
}

function setProfile({ username, hasPin, protection, privacyRevision }: Profile) {
  profile.value = { username, hasPin, protection, privacyRevision }
}

async function applyProtection(session: Session) {
  const scope = generation
  if (session.privateKey) await useKey(true, session.privateKey, () => scope === generation)
  if (scope !== generation) return
  setProfile(session)
  unlocked.value = !session.protection
  await refreshAfterSession()
}

export async function changeProtection(enabled: boolean, password: string, pin?: string) {
  const scope = generation
  events?.close()
  events = undefined
  try {
    const session = await api.protection(enabled, password, pin)
    if (scope !== generation) return
    discardPrivateAccess(!session.protection)
    await applyProtection(session)
  } finally {
    observeProtection()
  }
}

export async function changePin(password: string, pin: string) {
  events?.close()
  events = undefined
  try {
    return await api.pin(password, pin)
  } finally {
    observeProtection()
  }
}

export async function changeAlbumPrivacy(album: AlbumView, allowPublic: boolean) {
  const scope = generation
  const isPrivate = !album.isPrivate
  const { forgetIds } = await api.organize(album.id, {
    action: 'privacy',
    isPrivate,
    allowPublic,
    photoIds: album.photos.map((p) => p.id),
  })
  const removed = new Set(forgetIds)
  libraryChanged(album.photos.filter((p) => removed.has(p.id)))
  if (generation !== scope) return
  await invalidateAlbum(album.id)
  if (generation !== scope) return
  notify(isPrivate ? '已设为私密相册' : '已转为普通相册')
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

function reset(all = false, notify = true, leaving = false) {
  generation++
  revision++
  clearTimeout(refreshTimer)
  revoke(notify)
  editing.value = viewing.value = false
  panel.value = undefined
  current.value = undefined
  index.value = 0
  grid.value = false
  unlocked.value = false
  revealOnRefresh = false
  if (all) document.documentElement.classList.remove('curtained')
  problem.value = ''
  clearNotice()
  savingOrder.value = false
  refreshAfterOrder = false
  privateCount.value = 0
  if (all) normalCount.value = 0
  albums.value = all ? [] : albums.value.filter(stillPublic)
  if (all) pendingPrivacy.clear()
  flush(all)
  if (all) {
    clearTimeout(timer)
    if (!leaving && phase.value === 'library') history.replaceState(null, '', '/')
    ready.value = false
    events?.close()
    events = undefined
    profile.value = emptyProfile()
    phase.value = 'login'
  }
  window.scrollTo(0, 0)
}

async function enter(session: Session, scope: number) {
  if (generation !== scope) return
  await useKey(false, session.key, () => scope === generation)
  if (generation !== scope) return
  if (session.privateKey) await useKey(true, session.privateKey, () => scope === generation)
  if (generation !== scope) return
  phase.value = 'library'
  setProfile(session)
  unlocked.value = !session.protection
  expiry = session.expiresAt
  retryAt = 0
  void activity()
  scheduleExpiry()
  observeProtection()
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
  const previous = panel.value
  await refresh()
  if (generation === scope && panel.value === previous) panel.value = undefined
}
export function lock() {
  if (!profile.value.protection) return
  reset()
  void refresh()
}

function reconcilePanel(next: Album[], details?: AlbumView) {
  const active = panel.value
  if (!active) return
  const subject = active.type === 'read' ? active.subject : active
  if (
    'album' in subject &&
    !next.some((a) => a.id === subject.album.id && a.isPrivate === subject.album.isPrivate)
  )
    panel.value = undefined
  if (
    subject.type === 'photo' &&
    !details?.photos.some((p) => p.id === subject.photo.id && p.isPrivate === subject.photo.isPrivate)
  )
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

let opening: { id: string; rev: number; refresh?: boolean } | undefined
export async function refresh() {
  if (phase.value !== 'library') return
  if (opening?.rev === revision) {
    opening.refresh = true
    return
  }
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
    pendingPrivacy.clear()
    albums.value = all.albums
    normalCount.value = all.normalCount
    privateCount.value = all.privateCount
    if (details && current.value?.id === details.id) {
      if (!details.count) return home()
      const selected = details.photos.findIndex((p) => p.id === photo.value?.id)
      if (selected < 0) editing.value = viewing.value = false
      index.value = selected < 0 ? Math.min(index.value, details.count - 1) : selected
      current.value = details
    }
    problem.value = ''
    if (revealOnRefresh) {
      revealOnRefresh = false
      document.documentElement.classList.remove('curtained')
    }
  } catch (error) {
    if (rev === revision && error instanceof RequestError && error.status === 404 && albumId) {
      albums.value = albums.value.filter((a) => a.id !== albumId)
      panel.value = undefined
      return home()
    }
    if (rev === revision) connectionFailed(error)
  } finally {
    // A newer refresh may have superseded the first request during startup.
    if (rev === revision) ready.value = true
  }
}
export async function loadAlbum(album: Album, homeY: number) {
  const rev = ++revision
  if (!album.count) {
    panel.value = { type: 'upload', album, fromCover: true }
    return
  }
  opening = { id: album.id, rev }
  try {
    const result = await api.album(album.id)
    if (rev !== revision || panel.value) return
    if (!result.count) {
      panel.value = { type: 'upload', album: result, fromCover: true }
      return
    }
    beforeHome = homeY
    current.value = result
    index.value = 0
    grid.value = false
    problem.value = ''
  } catch (error) {
    if (rev === revision) problem.value = message(error)
  } finally {
    if (opening?.rev === rev) {
      const deferred = opening.refresh
      opening = undefined
      if (deferred && rev === revision) void refresh()
    }
  }
}
export function home(atTop = false) {
  revision++
  current.value = undefined
  editing.value = viewing.value = grid.value = false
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
  if (revealOnRefresh) void refresh()
}

export function replaceAlbum(album: Album) {
  revision++
  const at = albums.value.findIndex((item) => item.id === album.id)
  if (at >= 0) albums.value[at] = album
  else albums.value.unshift(album)
  if (current.value?.id === album.id) Object.assign(current.value, album)
  if (revealOnRefresh) void refresh()
}

export function requestUpload(files?: File[]) {
  const album = current.value
  panel.value = album ? { type: 'upload', album, files } : { type: 'pick', files }
}

export function bindLifecycle() {
  for (const name of ['pointerdown', 'keydown', 'wheel'])
    window.addEventListener(name, activity, { passive: true, capture: true })
  window.addEventListener('stack:expired', () => reset(true, false))
  window.addEventListener('stack:locked', () => void syncProtection(true))
  window.addEventListener('pagehide', () => {
    document.documentElement.classList.add('suspended')
    reset(true, true, true)
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      reset(true, true, true)
      void boot()
    }
    document.documentElement.classList.remove('suspended')
    if (!document.hidden) document.documentElement.classList.remove('curtained')
  })
  function resume() {
    if (!ready.value || phase.value !== 'library' || document.hidden) return
    if (expiry <= Date.now()) return reset(true)
    void activity()
    clearTimeout(refreshTimer)
    if (document.documentElement.classList.contains('curtained')) void syncProtection()
    else refreshTimer = window.setTimeout(() => void syncProtection(), 120)
  }
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', () => {
    // A suspended tab may have missed a remote lock. Check access before revealing it.
    if (document.hidden && ready.value) {
      revealOnRefresh = false
      document.documentElement.classList.add('curtained')
    }
    resume()
  })
  window.addEventListener('online', () => (phase.value === 'offline' ? void boot() : resume()))
}
