<script setup lang="ts">
import { computed, ref } from 'vue'
import { MIN_PASSWORD } from '../../../shared/model'
import { profile, updateProfile, panel, notify, unlock, changePin } from '../library'
import { api, message, RequestError } from '../api'
import { mobile } from '../ui'

const { kind, title } = defineProps<{ kind: 'account' | 'pin'; title: string }>()
const busy = defineModel<boolean>('busy', { required: true })
const username = ref('')
const newUsername = computed(() =>
  username.value && username.value !== profile.value.username ? username.value : undefined,
)
const passwordField = ref<HTMLInputElement>()
const password = ref('')
const replacement = ref('')
const repeat = ref('')
const error = ref('')
const unchanged = computed(() => kind === 'account' && !newUsername.value && !replacement.value)

async function save() {
  if (busy.value || unchanged.value) return
  if (repeat.value !== replacement.value) {
    error.value = kind === 'pin' ? '两次四位码输入不一致' : '两次密码输入不一致'
    return
  }
  busy.value = true
  error.value = ''
  const scope = panel.value
  const firstPin = kind === 'pin' && !profile.value.hasPin
  try {
    if (kind === 'account') {
      const changes = { username: newUsername.value, newPassword: replacement.value || undefined }
      const next = await api.account({ password: password.value, ...changes })
      if (panel.value !== scope) return
      updateProfile(next)
      const feedback = changes.username
        ? changes.newPassword
          ? '账号和登录密码已更新'
          : '账号已更新'
        : '登录密码已更新'
      panel.value = { type: 'profile', feedback }
      return
    }
    const next = await changePin(password.value, replacement.value)
    if (panel.value !== scope) return
    updateProfile(next, true)
    if (!next.protection) {
      panel.value = { type: 'settings' }
    } else if (firstPin) {
      try {
        await unlock(replacement.value)
      } catch {
        if (panel.value === scope) panel.value = { type: 'unlock' }
      }
    } else {
      notify('已保存')
    }
  } catch (e) {
    if (panel.value !== scope) return
    // Another device may have set the first PIN while this page was open.
    if (firstPin && e instanceof RequestError && (e.status === 403 || e.status === 409)) {
      updateProfile({ ...profile.value, hasPin: true })
      panel.value = { type: 'unlock' }
      return
    }
    error.value = message(e)
    password.value = ''
    if (!mobile.value) passwordField.value?.focus()
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <form @submit.prevent="save">
    <h3>{{ title }}</h3>

    <p v-if="kind === 'pin'">
      {{
        !profile.protection
          ? '重新开启私密保护后，使用新四位码解锁。'
          : profile.hasPin
            ? '保存后，所有设备都需要重新解锁私密相册。'
            : '四位码只用于解锁私密相册，可以用 0 开头。'
      }}
    </p>
    <p v-else>不改的项留空。保存后，其他设备需重新登录。</p>
    <label class="fieldName"
      >当前登录密码<input
        :readonly="busy"
        ref="passwordField"
        data-initial-focus
        class="noteField credential"
        v-model="password"
        type="password"
        autocomplete="current-password"
        :placeholder="kind === 'account' ? '必填' : undefined"
        maxlength="256"
        required
    /></label>
    <template v-if="kind === 'pin'">
      <label class="fieldName"
        >新四位码<input
          :readonly="busy"
          class="noteField credential"
          type="password"
          inputmode="numeric"
          pattern="[0-9]{4}"
          maxlength="4"
          autocomplete="off"
          required
          v-model="replacement"
      /></label>
      <label class="fieldName"
        >确认四位码<input
          :readonly="busy"
          class="noteField credential"
          type="password"
          inputmode="numeric"
          pattern="[0-9]{4}"
          maxlength="4"
          autocomplete="off"
          required
          v-model="repeat"
      /></label>
    </template>
    <template v-else>
      <label class="fieldName"
        >新账号<input
          :readonly="busy"
          class="noteField credential"
          v-model.trim="username"
          :placeholder="'当前为 ' + profile.username"
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
          maxlength="64"
      /></label>
      <label class="fieldName"
        >新登录密码<input
          :readonly="busy"
          class="noteField credential"
          type="password"
          :minlength="MIN_PASSWORD"
          maxlength="256"
          placeholder="8 至 256 个字符"
          autocomplete="new-password"
          :required="!!repeat"
          v-model="replacement"
      /></label>
      <label class="fieldName"
        >确认新密码<input
          :readonly="busy"
          class="noteField credential"
          type="password"
          :minlength="MIN_PASSWORD"
          maxlength="256"
          autocomplete="new-password"
          :required="!!replacement"
          placeholder="再输入一次新密码"
          v-model="repeat"
      /></label>
    </template>

    <p class="error" role="alert" v-if="error">{{ error }}</p>
    <div class="editFoot">
      <button class="save" :disabled="busy || unchanged || !password">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </div>
  </form>
</template>
