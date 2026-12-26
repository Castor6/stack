<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, computed, nextTick } from 'vue'
import { NAME_LIMIT } from '../../../shared/model'
import {
  albums,
  profile,
  home,
  panel as active,
  panelBusy as busy,
  isProfileChild,
  lock,
  unlock,
  unlocked,
  replaceAlbum,
  libraryChanged,
  replacePhoto,
  signOut,
  type Panel,
} from '../library'
import { api, message } from '../api'
import { trapTab } from '../focus'
import { mobile } from '../ui'
import { usePanelViewport } from '../panelViewport'
import Icon from './Icon.vue'
import Original from './Original.vue'
import PrivacySettings from './PrivacySettings.vue'
import AccountSettings from './AccountSettings.vue'
import Organize from './Organize.vue'
import Upload from './Upload.vue'
import Existing from './Existing.vue'
import Recent from './Recent.vue'

const { panel } = defineProps<{ panel: Panel }>()
const title = computed(
  () =>
    ({
      profile: '个人中心',
      settings: '私密设置',
      account: '修改账密',
      pin: profile.value.hasPin ? '修改四位码' : '设置四位码',
      read: panel.type === 'read' && panel.subject.type === 'album' ? '相册备注' : '照片备注',
      organize: '整理相册',
      trash: '最近删除',
      existing: '选择已有照片',
      unlock: '输入四位码',
      create: '新建相册',
      pick: '上传到相册',
      upload: '上传照片',
      album: '编辑相册备注',
      photo: '编辑照片备注',
      logout: '退出登录',
      lock: '隐藏私密相册',
    })[panel.type],
)
const box = ref<HTMLElement>()
const layer = ref<HTMLElement>()
usePanelViewport(layer, panel.type === 'profile')
const pageHeading = computed(() => {
  if (panel.type === 'organize') return '整理「' + panel.album.name + '」'
  if (panel.type === 'existing') return '添加到「' + panel.album.name + '」'
  if (panel.type === 'trash') return title.value
})
const field = ref<HTMLInputElement | HTMLTextAreaElement>()
const name = ref('')
const note = ref(
  panel.type === 'album' ? panel.album.note : panel.type === 'photo' ? panel.photo.note : '',
)
const pin = ref('')
const isPrivate = ref(unlocked.value && profile.value.protection)
const error = ref('')
const prior = document.activeElement as HTMLElement
const privatePrompt = computed(() => ['pin', 'unlock', 'lock'].includes(panel.type))
const parentDialog = computed(() => {
  if (isProfileChild(panel.type)) return { type: 'profile', label: '返回个人中心' } as const
  if (panel.type === 'pin' && unlocked.value) return { type: 'settings', label: '返回私密设置' } as const
})
function keepPromptFocus(event: PointerEvent) {
  // Extra clicks on the logo hit the backdrop once the prompt opens.
  if (!privatePrompt.value) return
  if (event.target === event.currentTarget || event.target instanceof HTMLHeadingElement)
    event.preventDefault()
}
function close() {
  if (!busy.value) active.value = undefined
}
function keydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
  }
  if (e.key === 'Tab') trapTab(e, box.value!)
}
onMounted(() => {
  window.addEventListener('keydown', keydown, true)
  const dialog = box.value!
  // Keep focus inside the dialog without opening the mobile keyboard.
  const initial = mobile.value
    ? dialog
    : field.value ||
      dialog.querySelector<HTMLElement>('[data-initial-focus]') ||
      dialog.querySelector('button')
  initial?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  busy.value = false
  window.removeEventListener('keydown', keydown, true)
  if (!active.value) {
    const fromProfile = panel.type === 'profile' || parentDialog.value
    void nextTick(() => {
      const trigger = fromProfile ? document.getElementById('profileTrigger') : prior
      trigger?.focus({ preventScroll: true })
    })
  }
})
async function run() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    switch (panel.type) {
      case 'unlock':
        await unlock(pin.value)
        return
      case 'lock':
        lock()
        return
      case 'logout':
        await signOut()
        return
      case 'create': {
        const album = await api.create({
          name: name.value.trim(),
          note: note.value.trim(),
          isPrivate: isPrivate.value,
        })
        if (active.value !== panel) return
        replaceAlbum(album)
        libraryChanged()
        home(true)
        active.value = { type: 'upload', album, files: panel.files }
        return
      }
      case 'album': {
        const updated = await api.update(panel.album, { note: note.value.trim() })
        if (active.value !== panel) return
        replaceAlbum(updated)
        libraryChanged()
        break
      }
      case 'photo': {
        const updated = await api.edit(panel.photo, { note: note.value.trim() })
        if (active.value !== panel) return
        replacePhoto(updated)
        libraryChanged()
        break
      }
    }
    if (active.value === panel) active.value = undefined
  } catch (err) {
    error.value = message(err)
    pin.value = ''
    if (!mobile.value) field.value?.focus()
  } finally {
    busy.value = false
  }
}
function digits(e: Event) {
  const input = e.target as HTMLInputElement
  pin.value = input.value.replace(/\D/g, '').slice(0, 4)
  input.value = pin.value
  if (pin.value.length === 4) void run()
}
</script>
<template>
  <div
    ref="layer"
    class="modal"
    :class="{ profileMode: panel.type === 'profile', pageMode: pageHeading }"
    @pointerdown="keepPromptFocus"
    @click.self="!privatePrompt && close()"
  >
    <section
      class="pop"
      :id="panel.type === 'profile' ? 'profileMenu' : undefined"
      :class="['pop-' + panel.type, { withBack: parentDialog }]"
      ref="box"
      role="dialog"
      tabindex="-1"
      :aria-modal="panel.type !== 'profile'"
      :aria-label="title"
    >
      <button
        v-if="parentDialog"
        class="panelBack"
        :aria-label="parentDialog.label"
        :title="parentDialog.label"
        :disabled="busy"
        @click="active = { type: parentDialog.type }"
      >
        <Icon name="back" />
      </button>
      <button
        v-if="panel.type !== 'profile'"
        aria-label="关闭"
        class="dismiss"
        :disabled="busy"
        @click="close"
      >
        <Icon name="close" />
      </button>
      <h3 v-if="pageHeading" class="pageHeading">{{ pageHeading }}</h3>
      <div v-if="panel.type === 'profile'" class="identity">
        <Icon name="person" /><strong>{{ profile.username }}</strong>
      </div>
      <div class="details">
        <Upload
          v-if="panel.type === 'upload'"
          :album="panel.album"
          :initial="panel.files"
          @close="close"
        />
        <Organize v-else-if="panel.type === 'organize'" :album="panel.album" v-model:busy="busy" />
        <Existing v-else-if="panel.type === 'existing'" :album="panel.album" v-model:busy="busy" />
        <Recent v-else-if="panel.type === 'trash'" v-model:busy="busy" />
        <PrivacySettings v-else-if="panel.type === 'settings'" :title="title" v-model:busy="busy" />
        <AccountSettings
          v-else-if="panel.type === 'account' || panel.type === 'pin'"
          :kind="panel.type"
          :title="title"
          v-model:busy="busy"
        />
        <template v-else-if="panel.type === 'profile'">
          <p v-if="panel.feedback" role="status" class="profileFeedback">{{ panel.feedback }}</p>
          <div class="accountMenu">
            <button v-if="unlocked" @click="active = { type: 'settings' }">私密设置</button>
            <button @click="active = { type: 'trash' }">最近删除</button>
            <button @click="active = { type: 'account' }">修改账密</button>
            <button class="leave" @click="active = { type: 'logout' }">退出登录</button>
          </div>
        </template>
        <template v-else-if="panel.type === 'read'">
          <h3>{{ title }}</h3>
          <p class="fullNote" tabindex="0">
            {{ panel.subject.type === 'album' ? panel.subject.album.note : panel.subject.photo.note }}
          </p>
          <button class="primary" @click="active = panel.subject">编辑{{ title }}</button>
        </template>
        <template v-else-if="panel.type === 'pick'">
          <h3>{{ title }}</h3>
          <div v-if="albums.length" class="choices">
            <button
              v-for="a in albums"
              :key="a.id"
              class="pick"
              @click="active = { type: 'upload', album: a, files: panel.files }"
            >
              <Original v-if="a.cover" :photo="a.cover" lazy /><span v-else class="blankPrint">＋</span>
              {{ a.name }}<span class="kindMark" v-if="a.isPrivate">私密</span>
            </button>
          </div>
          <button v-else class="primary" @click="active = { type: 'create', files: panel.files }">
            新建相册
          </button>
        </template>
        <form v-else @submit.prevent="run" autocomplete="off">
          <h3>{{ title }}</h3>
          <template v-if="panel.type === 'create'">
            <div class="typeSwitch" v-if="unlocked" role="group" aria-label="相册类型">
              <button
                type="button"
                aria-label="私密"
                :aria-pressed="isPrivate"
                @click="isPrivate = true"
              >
                私密
              </button>
              <button
                type="button"
                aria-label="普通"
                :aria-pressed="!isPrivate"
                @click="isPrivate = false"
              >
                普通
              </button>
            </div>
            <label class="fieldName"
              >相册名称<input
                ref="field"
                class="noteField"
                required
                v-model="name"
                :maxlength="NAME_LIMIT"
                placeholder="例如，秋天的公园"
                aria-label="相册名称"
            /></label>
            <label class="fieldName"
              >相册备注（选填）<textarea
                :readonly="busy"
                class="noteField"
                :rows="mobile ? 7 : 2"
                v-model="note"
                placeholder="写下这段回忆…"
                aria-label="相册备注"
              />
            </label>
          </template>
          <template v-else-if="panel.type === 'album' || panel.type === 'photo'">
            <textarea
              :readonly="busy"
              ref="field"
              class="noteField"
              rows="7"
              :aria-label="panel.type === 'album' ? '相册备注' : '照片备注'"
              v-model="note"
              placeholder="写下这段回忆…"
            />
          </template>
          <template v-else-if="panel.type === 'unlock'">
            <label class="digits">
              <input
                ref="field"
                type="password"
                aria-label="四位码"
                inputmode="numeric"
                pattern="[0-9]{4}"
                autocomplete="off"
                :value="pin"
                :readonly="busy"
                @input="digits"
              />
              <span v-for="i in 4" :key="i" :class="{ target: pin.length === i - 1 }">{{
                i <= pin.length ? '•' : ''
              }}</span>
            </label>
          </template>
          <p class="error" role="alert" v-if="error">{{ error }}</p>
          <div class="editFoot" v-if="panel.type !== 'unlock'">
            <button class="save" :disabled="busy || (panel.type === 'create' && !name.trim())">
              {{
                panel.type === 'create'
                  ? '创建相册'
                  : panel.type === 'logout'
                    ? '退出登录'
                    : panel.type === 'lock'
                      ? '立即隐藏'
                      : '保存'
              }}
            </button>
          </div>
        </form>
      </div>
    </section>
  </div>
</template>
