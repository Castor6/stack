<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import { index, photo, home, viewing, panel } from '../library'
import { date, mobile, reduced } from '../ui'
import type { AlbumView } from '../../../shared/model'
import OrderGrid from './OrderGrid.vue'
import NotePreview from './NotePreview.vue'
import Tools from './Tools.vue'
import Icon from './Icon.vue'
import Deck from './Deck.vue'
import Original from './Original.vue'
import Film from './Film.vue'

const { album } = defineProps<{ album: AlbumView }>()
const grid = defineModel<boolean>('grid', { required: true })
const reader = ref<HTMLElement>()
const returned = ref<string>()
function expand(i: number) {
  index.value = i
  viewing.value = true
}
function toggle() {
  grid.value = !grid.value
  returned.value = undefined
  window.scrollTo(0, 0)
}
watch(viewing, async (visible) => {
  if (visible) return
  await nextTick()
  const el = reader.value?.querySelector<HTMLElement>(grid.value ? '.cell[aria-current=true]' : '.deck')
  if (!el) return
  el.focus({ preventScroll: true })
  if (grid.value) {
    el.scrollIntoView({ block: 'nearest' })
    returned.value = photo.value?.id
    if (!reduced.matches)
      el.animate(
        [
          { outline: '2px solid #a34021', outlineOffset: '4px' },
          { outline: '2px solid #a3402166', outlineOffset: '3px' },
        ],
        { duration: 1400, easing: 'ease-in' },
      )
  }
})
</script>
<template>
  <main class="page reader" :class="{ isGrid: grid, showGrid: grid }" ref="reader">
    <div :class="mobile ? 'readerTop' : 'readerTools'">
      <div :class="mobile ? 'mast' : 'plain'">
        <button class="return" aria-label="返回全部相册" @click="home()">
          <Icon name="back" /><span v-if="!mobile">全部相册</span>
        </button>
        <h2 v-if="mobile">{{ album.name }}</h2>
        <Tools v-if="mobile" />
        <div v-else-if="grid" class="gridHeading">
          <strong>{{ album.name }}</strong><span>{{ album.count }} 张照片</span>
        </div>
      </div>
      <div :class="mobile ? 'viewTools' : 'plain'">
        <div class="readerActions">
          <button
            v-if="mobile"
            class="albumNoteEdit"
            aria-label="编辑相册备注"
            aria-haspopup="dialog"
            @click="panel = { type: 'album', album }"
          >
            <Icon name="notebook" />
          </button>
          <button
            class="organize"
            aria-label="整理相册"
            :title="mobile ? undefined : '整理相册'"
            aria-haspopup="dialog"
            @click="panel = { type: 'organize', album }"
          >
            <Icon name="adjust" />
          </button>
          <button
            class="swap"
            :aria-label="grid ? '切换至叠放' : '切换至网格'"
            :title="mobile ? undefined : grid ? '切换至叠放' : '切换至网格'"
            @click="toggle"
          >
            <Icon :name="grid ? 'stack' : 'grid'" />
          </button>
        </div>
        <NotePreview v-if="mobile" variant="album-note" :subject="{ type: 'album', album }" editable />
      </div>
    </div>
    <div class="spread">
      <div class="gallery">
        <Deck v-if="!grid" :album="album" @open="expand(index)" />
        <OrderGrid v-else class="tiles" :items="album.photos" role="group" aria-label="相册中的照片">
          <button
            class="cell"
            v-for="(item, i) in album.photos"
            :key="item.id"
            :class="{ highlighted: item.id === returned }"
            :aria-keyshortcuts="album.count > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined"
            :aria-current="i === index"
            :aria-label="'第' + (i + 1) + '张，' + item.note.slice(0, 80)"
            @click="expand(i)"
          >
            <Original lazy :photo="item" />
          </button>
        </OrderGrid>
      </div>
      <aside class="entry" v-if="!grid && !mobile && photo">
        <div class="entryHead">
          <time class="opened-date">{{ date(album.createdAt) }}</time><span>·</span
          ><span>{{ album.count }} 张照片</span>
        </div>
        <h2>{{ album.name }}</h2>
        <div class="lines">
          <div class="kicker">
            相册备注<button
              aria-label="编辑相册备注"
              :title="album.note ? '编辑相册备注' : '添加相册备注'"
              @click="panel = { type: 'album', album }"
            >
              <Icon name="pen" />
            </button>
          </div>
          <NotePreview variant="album-note" :subject="{ type: 'album', album }" />
        </div>
        <div class="lines" aria-live="polite">
          <div class="kicker">
            照片备注<span class="number">{{ index + 1 }} / {{ album.count }}</span
            ><button
              aria-label="编辑照片备注"
              :title="photo.note ? '编辑照片备注' : '添加照片备注'"
              @click="panel = { type: 'photo', photo }"
            >
              <Icon name="pen" />
            </button>
          </div>
          <NotePreview variant="photo-note" :subject="{ type: 'photo', photo }" />
        </div>
        <Film :photos="album.photos" />
      </aside>
    </div>
    <div class="caption" aria-live="polite" v-if="mobile && photo">
      <span v-if="grid" class="photo-note">{{ date(album.createdAt) }}</span>
      <NotePreview v-else variant="photo-note" :subject="{ type: 'photo', photo }" editable />
      <span class="number">{{
        grid ? '共 ' + album.count + ' 张' : index + 1 + ' / ' + album.count
      }}</span>
      <button
        v-if="!grid"
        class="noteEdit"
        aria-label="编辑照片备注"
        aria-haspopup="dialog"
        @click="panel = { type: 'photo', photo }"
      >
        <Icon name="pen" />
      </button>
    </div>
  </main>
</template>
