<script setup lang="ts">
import { ref } from 'vue'
import { MIN_PASSWORD } from '../../../shared/model'
import { profile, updateProfile, panel, notify, unlock, changePin } from '../library'
import { api, message, RequestError } from '../api'

const { kind, title } = defineProps<{ kind: 'username' | 'password' | 'pin'; title: string }>()
const busy = defineModel<boolean>('busy', { required: true })
const username = ref(profile.value.username)
const passwordField = ref<HTMLInputElement>()
const password = ref('')
const replacement = ref('')
const repeat = ref('')
const error = ref('')

async function save() {
  if (busy.value) return
  if (kind !== 'username' && repeat.value !== replacement.value) {
    error.value = kind === 'pin' ? '两次四位码输入不一致' : '两次密码输入不一致'
    return
  }
  busy.value = true
  error.value = ''
  const scope = panel.value
  const firstPin = kind === 'pin' && !profile.value.hasPin
  try {
    const next =
      kind === 'pin'
        ? await changePin(password.value, replacement.value)
        : await api.account(
            kind === 'username'
              ? { password: password.value, username: username.value }
              : { password: password.value, newPassword: replacement.value },
          )
    if (panel.value !== scope) return
    updateProfile(next, kind === 'pin')
    if (kind === 'pin' && !next.protection) {
      panel.value = { type: 'settings' }
    } else if (firstPin) {
      try {
        await unlock(replacement.value)
      } catch {
        if (panel.value === scope) panel.value = { type: 'unlock' }
      }
    } else {
      if (kind !== 'pin') panel.value = { type: 'profile' }
      notify(kind === 'username' ? '账号已更新' : kind === 'password' ? '登录密码已更新' : '已保存')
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
    passwordField.value?.focus()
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
    <p v-else>保存后，其他设备需要重新登录。</p>
    <label class="fieldName"
      >当前登录密码<input
        :readonly="busy"
        ref="passwordField"
        data-initial-focus
        class="noteField credential"
        v-model="password"
        type="password"
        autocomplete="current-password"
        maxlength="256"
        required
    /></label>
    <label v-if="kind === 'username'" class="fieldName"
      >新账号<input
        :readonly="busy"
        class="noteField credential"
        v-model.trim="username"
        autocomplete="username"
        autocapitalize="none"
        maxlength="64"
        required
    /></label>
    <template v-else-if="kind === 'pin'">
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
        >新登录密码<input
          :readonly="busy"
          class="noteField credential"
          type="password"
          :minlength="MIN_PASSWORD"
          maxlength="256"
          placeholder="8 至 256 个字符"
          autocomplete="new-password"
          required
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
          required
          v-model="repeat"
      /></label>
    </template>

    <p class="error" role="alert" v-if="error">{{ error }}</p>
    <div class="editFoot">
      <button
        class="save"
        :disabled="busy || (kind === 'username' && (!username || username === profile.username))"
      >
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </div>
  </form>
</template>
