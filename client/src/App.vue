<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  albums,
  bindLifecycle,
  boot,
  current,
  grid,
  home,
  panel,
  phase,
  ready,
  photoCount,
  problem,
  notice,
  undoOrder,
  clearNotice,
  refresh,
  requestUpload,
  unlocked,
  profile,
  viewing,
} from './library'
import { mobile, date } from './ui'
import { bindNavigation, openAlbum, openingLink } from './navigation'
import Login from './components/Login.vue'
import Tools from './components/Tools.vue'
import Icon from './components/Icon.vue'
import Original from './components/Original.vue'
import NotePreview from './components/NotePreview.vue'
import OrderGrid from './components/OrderGrid.vue'
import Reader from './components/Reader.vue'
import Panel from './components/Panel.vue'
import Viewer from './components/Viewer.vue'

const showLibrary = computed(() => phase.value === 'library' && ready.value && !openingLink.value)
const dragging = ref(false)
let last = 0,
  hits = 0
function press(event: MouseEvent) {
  if (panel.value || viewing.value || !profile.value.protection) return
  const now = event.timeStamp
  hits = now - last < 500 ? hits + 1 : 1
  last = now
  if (hits === 3) {
    hits = 0
    panel.value = { type: unlocked.value ? 'lock' : profile.value.hasPin ? 'unlock' : 'pin' }
  }
}
function drop(event: DragEvent) {
  dragging.value = false
  if (!showLibrary.value || viewing.value || panel.value || !event.dataTransfer?.files.length) return
  requestUpload(Array.from(event.dataTransfer.files))
}
onMounted(() => {
  bindNavigation()
  bindLifecycle()
  void boot()
  document.addEventListener('pointerdown', (event) => {
    if (!(event.target as HTMLElement).closest('.word')) hits = 0
  })
  window.addEventListener('keydown', (event) => {
    if (
      !event.defaultPrevented &&
      event.key === 'Escape' &&
      !panel.value &&
      !viewing.value &&
      current.value
    )
      home()
  })
  window.addEventListener('dragover', (event) => {
    event.preventDefault()
    dragging.value =
      !!event.dataTransfer?.types.includes('Files') &&
      showLibrary.value &&
      !viewing.value &&
      !panel.value
  })
  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) dragging.value = false
  })
  window.addEventListener('drop', (event) => {
    event.preventDefault()
    drop(event)
  })
})
watch([() => current.value?.id, grid], () => {
  if (undoOrder.value) clearNotice()
})
watch([viewing, panel], () => {
  if (panel.value || viewing.value) clearNotice()
  document.documentElement.classList.toggle('overlay-open', !!(viewing.value || panel.value))
})
</script>
<template>
  <div v-if="phase === 'login' || phase === 'offline' || showLibrary" class="journal">
    <Login v-if="phase !== 'library'" />
    <template v-else>
      <div class="main" :inert="viewing || (!!panel && panel.type !== 'profile')">
        <header v-if="!mobile || !current" :class="mobile ? 'mast' : 'appBar'">
          <button class="word" aria-label="stack" @click="press">
            <img src="/stack.svg" draggable="false" alt="" />stack
          </button>
          <Tools />
        </header>
        <button v-if="problem" class="error retry" @click="refresh">{{ problem }} · 重试</button>
        <main v-if="!current" class="page home">
          <div class="mast" v-if="!mobile">
            <h2>
              我的相册<svg viewBox="0 0 112 9" aria-hidden="true">
                <path d="M3 6 Q49 -1 108 4 Q94 4 64 6 Q82 3 3 8Z" fill="currentColor" />
              </svg>
            </h2>
            <p v-if="!problem || albums.length" class="overview">
              {{ albums.length }} 本相册<span>·</span>{{ photoCount }} 张照片
            </p>
            <Icon name="postmark" />
          </div>
          <OrderGrid v-if="albums.length" class="shelf" :items="albums" aria-label="我的相册">
            <article v-for="album in albums" :key="album.id" class="cover">
              <button
                class="openAlbum"
                :aria-keyshortcuts="albums.length > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined"
                :aria-label="
                  (album.isPrivate ? '私密相册，' : '') + album.name + '，' + album.count + ' 张'
                "
                @click="openAlbum(album)"
              />
              <span class="sleeve">
                <Original v-if="album.cover" :photo="album.cover" lazy />
                <span class="blankPrint" v-else>＋</span>
              </span>
              <span class="summary">
                <span class="stamp">{{ date(album.createdAt) }}</span>
                <span class="label">{{ album.name }}</span>
                <NotePreview v-if="album.note" :subject="{ type: 'album', album }" variant="lineNote" />
                <span class="count"
                  ><Icon v-if="!mobile" name="film" />{{ album.isPrivate ? '私密 · ' : ''
                  }}{{ album.count }} 张</span
                >
              </span>
            </article>
          </OrderGrid>
          <div v-else-if="!problem" class="empty">
            <button class="first" @click="panel = { type: 'create' }">
              <span class="blankPrint"><Icon name="plus" /></span>新建第一本相册
            </button>
          </div>
        </main>
        <Reader v-else :key="current.id" :album="current" v-model:grid="grid" />
      </div>
      <Viewer v-if="viewing && current" :album="current" :inert="!!panel" />
      <Panel v-if="panel" :key="panel.type" :panel="panel" />
      <div v-if="notice && !panel && !viewing" role="status" class="toast">
        {{ notice }}
        <button v-if="undoOrder" @click="undoOrder()">撤销</button>
      </div>
      <div v-if="dragging" class="dropHint">松开上传照片</div>
    </template>
  </div>
</template>
