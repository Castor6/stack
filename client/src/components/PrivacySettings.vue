<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import { changeProtection, panel, profile, unlocked } from '../library'
import { message } from '../api'
import Icon from './Icon.vue'

const busy = defineModel<boolean>('busy', { required: true })
const pending = ref(false)
const password = ref('')
const first = ref('')
const second = ref('')
const passwordField = ref<HTMLInputElement>()
const toggle = ref<HTMLButtonElement>()
const error = ref('')
const result = ref('')
const needsPin = computed(() => !profile.value.protection && !profile.value.hasPin)

function clear() {
  password.value = first.value = second.value = error.value = ''
}
function toggleChange() {
  if (busy.value) return
  clear()
  result.value = ''
  pending.value = !pending.value
  void nextTick(() => (pending.value ? passwordField.value : toggle.value)?.focus())
}
async function apply() {
  if (busy.value || !pending.value) return
  if (needsPin.value && first.value !== second.value) {
    error.value = '两次四位码输入不一致'
    return
  }
  const enabled = !profile.value.protection
  busy.value = true
  error.value = ''
  try {
    await changeProtection(enabled, password.value, needsPin.value ? first.value : undefined)
    clear()
    pending.value = false
    result.value = enabled ? '已开启保护，所有设备都需重新解锁。' : '已关闭保护，私密标记仍会保留。'
    void nextTick(() => toggle.value?.focus())
  } catch (err) {
    error.value = message(err)
    password.value = ''
    passwordField.value?.focus()
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="privacySettings">
    <h3>设置</h3>
    <button
      class="protectionSwitch"
      role="switch"
      aria-label="私密保护"
      :aria-describedby="pending ? 'protectionChange' : 'protectionHint'"
      :aria-checked="profile.protection"
      type="button"
      :disabled="busy"
      ref="toggle"
      @click="toggleChange"
    >
      <span>私密保护</span>
      <span aria-hidden="true" class="switchTrack"></span>
    </button>
    <p v-if="!pending" id="protectionHint">
      {{
        !profile.protection
          ? '登录后可直接查看所有相册。开启保护后，标有「私密」的相册会隐藏。'
          : !profile.hasPin
            ? '首次使用私密相册前，请设置四位码。'
            : unlocked
              ? '当前页面已解锁。连点首页标题三次可再次隐藏私密相册。'
              : '连点首页标题三次，输入四位码即可查看私密相册。'
      }}
    </p>
    <form v-if="pending" @submit.prevent="apply" class="protectionForm">
      <strong>{{ profile.protection ? '关闭私密保护？' : '开启私密保护？' }}</strong>
      <p id="protectionChange">
        {{
          profile.protection
            ? '所有已登录设备都能直接查看私密相册及其最近删除的照片。原有四位码会保留。'
            : '所有设备将立即锁定私密相册。下次查看时需输入四位码。'
        }}
      </p>
      <label class="fieldName"
        >当前登录密码<input
          type="password"
          ref="passwordField"
          class="noteField credential"
          required
          autocomplete="current-password"
          v-model="password"
          maxlength="256"
          :readonly="busy"
      /></label>
      <template v-if="needsPin">
        <label class="fieldName"
          >新四位码<input
            class="noteField credential"
            v-model="first"
            required
            type="password"
            inputmode="numeric"
            autocomplete="off"
            maxlength="4"
            pattern="[0-9]{4}"
            :readonly="busy"
        /></label>
        <label class="fieldName"
          >确认四位码<input
            class="noteField credential"
            v-model="second"
            required
            type="password"
            inputmode="numeric"
            autocomplete="off"
            maxlength="4"
            pattern="[0-9]{4}"
            :readonly="busy"
        /></label>
      </template>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <div class="editFoot">
        <button class="secondary" type="button" :disabled="busy" @click="toggleChange">取消</button>
        <button class="save" :disabled="busy">
          {{ busy ? '保存中…' : profile.protection ? '关闭保护' : '开启保护' }}
        </button>
      </div>
    </form>
    <template v-else>
      <p v-if="result" role="status" class="protectionResult">{{ result }}</p>
      <div class="accountMenu" v-if="unlocked || !profile.hasPin">
        <button @click="panel = { type: 'pin' }">
          {{ profile.hasPin ? '修改四位码' : '设置四位码' }}<Icon name="back" />
        </button>
      </div>
    </template>
  </div>
</template>
