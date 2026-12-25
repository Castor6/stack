<script setup lang="ts">
import { ref } from 'vue'
import { MIN_PASSWORD } from '../../../shared/model'
import { phase, boot, signIn } from '../library'
import { message } from '../api'
const secure = window.isSecureContext
const username = ref('')
const password = ref('')
const activate = ref(false)
const nextPassword = ref('')
const repeat = ref('')
const error = ref('')
const busy = ref(false)
function back() {
  activate.value = false
  password.value = repeat.value = nextPassword.value = error.value = ''
}
async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (activate.value && nextPassword.value !== repeat.value) {
      error.value = '两次密码输入不一致'
      return
    }
    const ready = await signIn(
      username.value,
      password.value,
      activate.value ? nextPassword.value : undefined,
    )
    if (!ready) activate.value = true
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="welcome">
    <form class="login" @submit.prevent="submit">
      <h1 class="word"><img src="/stack.svg" alt="" />stack</h1>
      <template v-if="!secure">
        <p role="alert">请通过 HTTPS 安全连接打开相册。</p>
      </template>
      <template v-else-if="phase === 'login'">
        <template v-if="activate">
          <h3>设置登录密码</h3>
          <p>首次登录，请为 {{ username }} 设置新密码。</p>
          <label class="fieldName"
            >新密码<input
              :readonly="busy"
              type="password"
              required
              :minlength="MIN_PASSWORD"
              maxlength="256"
              class="noteField"
              autocomplete="new-password"
              v-model="nextPassword"
              placeholder="8 至 256 个字符"
          /></label>
          <label class="fieldName"
            >确认新密码<input
              :readonly="busy"
              type="password"
              required
              :minlength="MIN_PASSWORD"
              maxlength="256"
              class="noteField"
              autocomplete="new-password"
              v-model="repeat"
          /></label>
        </template>
        <template v-else>
          <label class="fieldName"
            >账号<input
              :readonly="busy"
              autocomplete="username"
              class="noteField"
              autocapitalize="none"
              v-model.trim="username"
              required
              maxlength="64"
          /></label>
          <label class="fieldName"
            >密码<input
              :readonly="busy"
              autocomplete="current-password"
              class="noteField"
              type="password"
              v-model="password"
              required
              maxlength="256"
          /></label>
        </template>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <button class="primary" :disabled="busy || !username || !password">
          {{ busy ? '登录中…' : activate ? '保存并登录' : '登录' }}
        </button>
        <button v-if="activate" type="button" class="backLogin" :disabled="busy" @click="back">
          返回登录
        </button>
      </template>
      <template v-else-if="phase === 'offline'">
        <p role="alert">无法连接相册，请检查网络。</p>
        <button type="button" class="primary" @click="boot">重新连接</button>
      </template>
    </form>
  </main>
</template>
