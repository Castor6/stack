<script setup lang="ts">
import { current, panel, requestUpload } from '../library'
import { mobile } from '../ui'
import Icon from './Icon.vue'
</script>
<template>
  <div class="tools">
    <button
      aria-label="新建相册"
      :title="mobile ? undefined : '新建相册'"
      @click="panel = { type: 'create' }"
    >
      <Icon name="plus" />
    </button>
    <button
      :aria-label="current ? '上传到当前相册' : '上传照片'"
      :title="mobile ? undefined : current ? '上传到当前相册' : '上传照片'"
      @click="requestUpload()"
    >
      <Icon name="upload" />
    </button>
    <button
      id="profileTrigger"
      aria-label="个人中心"
      :title="mobile ? undefined : '个人中心'"
      aria-haspopup="dialog"
      :aria-expanded="panel?.type === 'profile'"
      :aria-controls="panel?.type === 'profile' ? 'profileMenu' : undefined"
      @click="panel = panel?.type === 'profile' ? undefined : { type: 'profile' }"
    >
      <Icon name="person" />
    </button>
  </div>
</template>
