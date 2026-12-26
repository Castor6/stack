<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import type { AlbumView, Organize, RemovalPlan } from '../../../shared/model'
import { NAME_LIMIT, TRASH_DAYS } from '../../../shared/model'
import {
  albums,
  changeAlbumPrivacy,
  panel,
  profile,
  home,
  refresh,
  notify,
  unlocked,
  replaceAlbum,
  libraryChanged,
} from '../library'
import { api, message } from '../api'
import PhotoChoices from './PhotoChoices.vue'

const { album } = defineProps<{ album: AlbumView }>()
const busy = defineModel<boolean>('busy', { required: true })
const actions = {
  link: '添加到相册',
  move: '移动到相册',
  split: '拆分为新相册',
  merge: '合并相册',
  remove: '从相册移除',
  cover: '设置封面',
  rename: '重命名相册',
  privacy: album.isPrivate ? '转为普通' : '设为私密',
  delete: '删除相册',
}
type Action = keyof typeof actions
const action = ref<Action | ''>('')
const selected = ref(new Set<string>())
const targets = computed(() => albums.value.filter((a) => a.id !== album.id))
const targetId = ref('')
const target = computed(() => targets.value.find((a) => a.id === targetId.value))
const name = ref('')
const rename = ref(album.name)
const coverId = ref<string | null>(album.customCover ? (album.cover?.id ?? null) : null)
const splitPrivate = ref(album.isPrivate)
const error = ref('')
const confirm = ref(false)
const plan = ref<RemovalPlan>()
const whole = computed(() => action.value === 'merge' || action.value === 'delete')
const removing = computed(() => action.value === 'remove' || action.value === 'delete')
const chosen = computed(() => album.photos.filter((p) => whole.value || selected.value.has(p.id)))
const ids = computed(() => chosen.value.map((p) => p.id))
const needsTarget = computed(() => ['link', 'move', 'merge'].includes(action.value))
const destination = computed(() => (action.value === 'split' ? name.value.trim() : target.value?.name))
const targetPrivate = computed(() =>
  action.value === 'split'
    ? splitPrivate.value
    : needsTarget.value
      ? target.value?.isPrivate
      : undefined,
)
const exposing = computed(() => album.isPrivate && targetPrivate.value === false)
const submitButton = ref<HTMLButtonElement>()
const cancelButton = ref<HTMLButtonElement>()
const disabled = computed(() => {
  if (!action.value || busy.value) return true
  if (action.value === 'privacy') return !unlocked.value
  if (action.value === 'rename') return !rename.value.trim() || rename.value.trim() === album.name
  if (action.value === 'cover') return coverId.value === (album.customCover ? album.cover?.id : null)
  return (
    (!ids.value.length && action.value !== 'delete') ||
    (needsTarget.value && !target.value) ||
    (action.value === 'split' && !name.value.trim())
  )
})
watch(
  [action, targetId, targetPrivate, name, selected, splitPrivate, coverId, rename],
  () => {
    confirm.value = false
    error.value = ''
    plan.value = undefined
  },
  { deep: true },
)

function select(items: string[], add: boolean) {
  for (const id of items) {
    if (add) selected.value.add(id)
    else selected.value.delete(id)
  }
}

function command(): Organize {
  const photoIds = ids.value
  const allowPublic = exposing.value && confirm.value
  switch (action.value) {
    case 'remove':
    case 'delete':
      return { action: action.value, photoIds, lastIds: plan.value!.lastIds }
    case 'split':
      return {
        action: 'split',
        photoIds,
        name: name.value.trim(),
        isPrivate: splitPrivate.value,
        allowPublic,
      }
    case 'link':
    case 'merge':
    case 'move':
      return { action: action.value, photoIds, targetId: targetId.value, allowPublic }
    default:
      throw new Error('Invalid operation')
  }
}

async function submit() {
  if (disabled.value) return
  const scope = panel.value
  busy.value = true
  error.value = ''
  try {
    if (action.value === 'rename' || action.value === 'cover') {
      const updated = await api.update(
        album,
        action.value === 'rename' ? { name: rename.value.trim() } : { coverId: coverId.value },
      )
      if (scope !== panel.value) return
      replaceAlbum(updated)
      libraryChanged()
      panel.value = undefined
      notify(action.value === 'rename' ? '已重命名相册' : '已更新相册封面')
      return
    }
    const needsConfirmation =
      action.value === 'privacy' ? album.isPrivate : action.value !== 'link' || exposing.value
    if (needsConfirmation && !confirm.value) {
      if (removing.value) plan.value = await api.removal(album.id, ids.value, action.value === 'delete')
      if (scope !== panel.value) return
      confirm.value = true
      void nextTick(() => {
        if (cancelButton.value) cancelButton.value.focus()
        else submitButton.value?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    if (action.value === 'privacy') {
      await changeAlbumPrivacy(album, confirm.value)
      return
    }
    const { added, forgetIds } = await api.organize(album.id, command())
    if (scope !== panel.value) return
    const destinationName = destination.value
    const removed = new Set(forgetIds)
    libraryChanged(chosen.value.filter((p) => removed.has(p.id)))
    panel.value = undefined
    if (whole.value || (ids.value.length === album.count && action.value !== 'link')) home(true)
    else void refresh()
    notify(
      action.value === 'delete'
        ? '已删除相册「' + album.name + '」'
        : action.value === 'remove'
          ? '已从本相册移除 ' + ids.value.length + ' 张照片'
          : action.value === 'merge'
            ? '已合并至「' + destinationName + '」'
            : action.value === 'link'
              ? added
                ? '已添加 ' + added + ' 张照片到「' + destinationName + '」'
                : '所选照片已在目标相册中'
              : ids.value.length + ' 张照片已移至「' + destinationName + '」',
    )
  } catch (e) {
    error.value = message(e)
    confirm.value = false
    plan.value = undefined
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="organizer" :class="{ deletePrompt: confirm && action === 'delete' }">
    <label class="fieldName"
      >操作
      <select class="noteField credential" v-model="action" :disabled="busy" data-initial-focus>
        <option disabled value="">请选择操作</option>
        <optgroup v-if="album.count" label="照片">
          <option
            v-for="value in ['link', 'move', 'split', 'remove'] as const"
            :key="value"
            :value="value"
          >
            {{ actions[value] }}
          </option>
        </optgroup>
        <optgroup label="相册">
          <option value="rename">{{ actions.rename }}</option>
          <option v-if="unlocked" value="privacy">{{ actions.privacy }}</option>
          <option v-if="album.count" value="cover">{{ actions.cover }}</option>
          <option v-if="album.count" value="merge">{{ actions.merge }}</option>
          <option value="delete">{{ actions.delete }}</option>
        </optgroup>
      </select>
    </label>
    <form v-if="action" @submit.prevent="submit">
      <fieldset :disabled="busy">
        <label v-if="action === 'rename'" class="fieldName"
          >相册名称<input class="noteField" v-model="rename" :maxlength="NAME_LIMIT" required
        /></label>
        <template v-else-if="action === 'privacy'">
          <p v-if="!profile.protection">私密保护已关闭，所有已登录的设备都能查看私密相册。</p>
          <p v-if="album.isPrivate" class="warning">
            转为普通后，所有已登录的设备无需四位码即可查看这本相册的原图、照片备注和相册备注。
          </p>
          <template v-else>
            <p v-if="profile.protection">设为私密后，解锁才能查看这本相册及其备注。</p>
            <p v-if="album.count" class="warning">
              如果照片也在其他普通相册中，仍可从那些相册查看原图。
            </p>
          </template>
          <div v-if="confirm" class="confirmText" role="status">
            确认将「{{ album.name }}」转为普通相册？
          </div>
        </template>
        <template v-else-if="action === 'cover'">
          <div class="selection">
            <span>{{ coverId ? '已选自定义封面' : '默认使用第一张' }}</span>
            <button type="button" :disabled="!coverId" @click="coverId = null">恢复默认</button>
          </div>
          <PhotoChoices
            :photos="album.photos"
            :selected="new Set([coverId ?? album.photos[0].id])"
            single
            @select="(items) => (coverId = items[0])"
          />
          <p>点选照片固定封面。移除封面照片后会自动使用第一张。</p>
        </template>
        <template v-else>
          <template v-if="needsTarget">
            <label v-if="targets.length" class="fieldName"
              >目标相册
              <select class="noteField credential" v-model="targetId" required>
                <option disabled value="">选择相册</option>
                <option v-for="a in targets" :key="a.id" :value="a.id">
                  {{ a.name }} · {{ a.count }} 张{{ a.isPrivate ? ' · 私密' : '' }}
                </option>
              </select>
            </label>
            <p v-else>还没有其他可选相册。可以先新建相册，或选择「拆分为新相册」。</p>
          </template>
          <template v-else-if="action === 'split'">
            <label class="fieldName"
              >新相册名称<input
                v-model="name"
                class="noteField"
                :maxlength="NAME_LIMIT"
                required
                placeholder="输入新相册名称"
            /></label>
            <label class="fieldName" v-if="unlocked"
              >新相册类型
              <select class="noteField credential" v-model="splitPrivate">
                <option :value="false">普通</option>
                <option :value="true">私密</option>
              </select>
            </label>
          </template>
          <PhotoChoices v-if="!whole" :photos="album.photos" :selected="selected" @select="select" />
          <p v-if="action === 'link' && !exposing">
            原图只保存一份。备注和取景带入后可单独编辑，已有照片会跳过。
          </p>
          <p v-else-if="removing">
            <template v-if="action === 'delete'">将删除这本相册和相册备注。</template>
            <template v-if="album.count"
              >其他相册中的照片不受影响。没有其他相册引用的照片将移入「最近删除」，保留
              {{ TRASH_DAYS }} 天。</template
            >
          </p>
          <p v-else-if="action === 'merge'">
            全部
            {{ album.count }}
            张照片和相册备注将并入目标相册，原相册将移除。重复照片保留目标取景并合并备注。
          </p>
          <p v-else-if="action === 'move' || action === 'split'">
            选中的照片将从本相册移出，备注和取景随照片保留。{{
              action === 'move' ? '重复照片保留目标取景并合并备注。' : ''
            }}
          </p>
          <p v-if="exposing" class="warning">
            进入普通相册后，无需四位码即可查看原图。{{
              action === 'link'
                ? '不会复制私密相册中的照片备注。'
                : action === 'merge'
                  ? '照片备注和相册备注也将一并可见。'
                  : '照片备注也将一并可见。'
            }}
          </p>
          <p v-else-if="targetPrivate && !album.isPrivate" class="warning">
            仍在普通相册中的照片，隐藏私密相册后依然可见。
          </p>
          <div class="confirmText" role="status" v-if="confirm">
            <template v-if="plan">
              <div v-if="ids.length > plan.lastIds.length">
                {{ ids.length - plan.lastIds.length }} 张只从本相册移除，其他相册仍保留。
              </div>
              <div v-if="plan.lastIds.length">
                {{ plan.lastIds.length }} 张{{
                  unlocked
                    ? '将移入「最近删除」。'
                    : '仅在本相册可见，若没有其他相册引用，将移入「最近删除」。'
                }}
              </div>
              {{
                action === 'delete'
                  ? '确认删除「' + album.name + '」？'
                  : '确认从本相册移除 ' + ids.length + ' 张照片？'
              }}
            </template>
            <template v-else
              >确认{{
                action === 'merge'
                  ? '合并到'
                  : (action === 'link' ? '添加 ' : '移动 ') + ids.length + ' 张照片到'
              }}「{{ destination }}」？</template
            >
          </div>
        </template>
        <p class="error" role="alert" v-if="error">{{ error }}</p>
        <button type="submit" ref="submitButton" class="primary" :disabled="disabled">
          {{ busy ? '处理中…' : (confirm ? '确认' : '') + actions[action] }}
        </button>
        <button
          v-if="confirm && (action === 'delete' || action === 'privacy')"
          ref="cancelButton"
          type="button"
          class="textAction"
          @click="confirm = false"
        >
          取消
        </button>
      </fieldset>
    </form>
  </div>
</template>
