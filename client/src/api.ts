import type {
  Album,
  AlbumView,
  NewAlbum,
  Photo,
  PhotoEdit,
  Session,
  Grant,
  Profile,
  Organize,
  AlbumEdit,
  ExistingSelection,
  RemovalPlan,
  TrashItem,
  LibrarySummary,
} from '../../shared/model'
let grant = ''
let lifecycle = new AbortController()

export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
export function revoke(notify = true) {
  const token = grant
  grant = ''
  lifecycle.abort()
  lifecycle = new AbortController()
  if (notify && token)
    void fetch('/api/lock', {
      method: 'POST',
      keepalive: true,
      cache: 'no-store',
      headers: { 'X-Stack': '1', 'X-Stack-Grant': token },
    }).catch(() => {})
}

async function request<T>(path: string, init: RequestInit = {}, binary = false): Promise<T> {
  const scope = lifecycle
  const headers = new Headers(init.headers)
  headers.set('X-Stack', '1')
  if (grant) headers.set('X-Stack-Grant', grant)
  const res = await fetch('/api' + path, {
    ...init,
    headers,
    cache: 'no-store',
    credentials: 'same-origin',
    signal: init.signal ?? scope.signal,
  })
  scope.signal.throwIfAborted()
  if (!res.ok) {
    const error = await res.json().catch(() => null)
    scope.signal.throwIfAborted()
    if (res.status === 401 || (res.status === 403 && grant))
      window.dispatchEvent(new Event(res.status === 401 ? 'stack:expired' : 'stack:locked'))
    throw new RequestError(error?.error || '请求失败，请重试', res.status)
  }
  const value = binary ? await res.arrayBuffer() : await res.json()
  scope.signal.throwIfAborted()
  return value
}

// Bind writes to the visibility the user saw when opening the editor.
function albumScope(isPrivate: boolean) {
  return { 'X-Stack-Album-Private': isPrivate ? '1' : '0' }
}

function send<T>(path: string, body: unknown, method = 'POST', headers?: Record<string, string>) {
  return request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

export const api = {
  session: () => request<Session | null>('/session'),
  login: (username: string, password: string, newPassword?: string) =>
    send<Session | { requiresPasswordChange: true }>('/login', { username, password, newPassword }),
  renew: () => request<{ expiresAt: number }>('/session/renew', { method: 'POST' }),
  account: (body: { password: string; username?: string; newPassword?: string }) =>
    send<Profile>('/account', body, 'PATCH'),
  pin: (password: string, pin: string) => send<Profile>('/account/pin', { password, pin }, 'PUT'),
  logout: () => request('/logout', { method: 'POST' }),
  protection: (enabled: boolean, password: string, pin?: string) =>
    send<Session>('/account/protection', { enabled, password, pin }, 'PUT'),
  async unlock(pin: string) {
    const { token, key } = await send<Grant>('/unlock', { pin })
    grant = token
    return key
  },
  albums: () => request<LibrarySummary>('/albums?summary=1'),
  album: (id: string) => request<AlbumView>('/albums/' + id),
  create: (body: NewAlbum) => send<Album>('/albums', body),
  update: (album: Album, body: AlbumEdit) =>
    send<Album>('/albums/' + album.id, body, 'PATCH', albumScope(album.isPrivate)),
  orderAlbums: (albumIds: string[]) => send('/albums/order', { albumIds }, 'PUT'),
  orderPhotos: (id: string, photoIds: string[]) => send('/albums/' + id + '/order', { photoIds }, 'PUT'),
  existing: (id: string, groups: ExistingSelection[], allowPublic: boolean) =>
    send<{ added: number }>('/albums/' + id + '/existing', { groups, allowPublic }),
  removal: (id: string, photoIds: string[], whole: boolean) =>
    send<RemovalPlan>('/albums/' + id + '/removal', { photoIds, whole }),
  trash: () => request<TrashItem[]>('/trash'),
  restore: (entryIds: string[], targetId?: string) => send('/trash/restore', { entryIds, targetId }),
  purge: (entryIds: string[]) => send('/trash/purge', { entryIds, permanent: true }),
  edit: (photo: Photo, body: PhotoEdit) =>
    send<Photo>(
      '/photos/' + photo.id + '?albumId=' + photo.albumId,
      body,
      'PATCH',
      albumScope(photo.isPrivate),
    ),
  organize: (albumId: string, body: Organize) =>
    send<{ targetId?: string; added: number; forgetIds: string[] }>(
      '/albums/' + albumId + '/organize',
      body,
    ),
  upload: (album: Album, file: File, uploadId: string, signal: AbortSignal) => {
    const data = new FormData()
    data.append('photo', file, file.name)
    return request<Photo>(`/albums/${album.id}/photos`, {
      method: 'POST',
      headers: { 'X-Upload-Id': uploadId, ...albumScope(album.isPrivate) },
      body: data,
      signal,
    })
  },
  original: (photo: Photo, signal: AbortSignal) =>
    request<ArrayBuffer>(
      `/${photo.entryId ? 'trash/' + photo.entryId : 'photos/' + photo.id}/original?v=${photo.version}`,
      { signal },
      true,
    ),
}
export function message(error: unknown) {
  return error instanceof RequestError ? error.message : '连接失败，请检查网络后重试'
}
