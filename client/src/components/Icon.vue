<script setup lang="ts">
defineProps<{
  name:
    | 'person'
    | 'plus'
    | 'upload'
    | 'back'
    | 'postmark'
    | 'notebook'
    | 'pen'
    | 'film'
    | 'crop'
    | 'info'
    | 'fold'
    | 'reset'
    | 'close'
    | 'adjust'
    | 'grid'
    | 'stack'
}>()
</script>
<template>
  <svg
    v-if="name === 'person'"
    viewBox="0 0 26 26"
    aria-hidden="true"
    stroke="currentColor"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.8"
  >
    <circle cx="13" cy="8" r="4.6" />
    <path d="M4 22v-1.1c0-3.4 3.8-5.6 9-5.6s9 2.2 9 5.6V22" />
  </svg>
  <svg
    v-else-if="name === 'plus'"
    viewBox="0 0 26 26"
    aria-hidden="true"
    stroke="currentColor"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.8"
  >
    <path
      d="M15 4H8a2 2 0 0 0-2 2v12.4A1.6 1.6 0 0 0 7.6 20H20a2 2 0 0 0 2-2v-7M2.5 8.5v12.1a2.9 2.9 0 0 0 2.9 2.9h12.1"
    />
    <path d="m6.3 17.1 4.3-4.3a1.7 1.7 0 0 1 2.4 0l3.3 3.3 1.5-1.5a1.7 1.7 0 0 1 2.4 0l1.8 1.8" />
    <circle cx="11" cy="8.5" r="1.25" fill="currentColor" stroke="none" />
    <path d="M20.75 1.9v6.6m-3.3-3.3h6.6" stroke-width="2" />
  </svg>
  <svg
    v-else-if="name === 'upload'"
    viewBox="0 0 26 26"
    aria-hidden="true"
    stroke="currentColor"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.9"
  >
    <path
      d="M7.8 8.4 13 3.2l5.2 5.2M13 3.6v12.1M3.7 14.5v4.9A2.6 2.6 0 0 0 6.3 22h13.4a2.6 2.6 0 0 0 2.6-2.6v-4.9"
    />
  </svg>
  <svg
    v-else-if="name === 'back'"
    viewBox="0 0 20 20"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="m12.5 4-6 6 6 6" />
  </svg>
  <svg
    v-else-if="name === 'postmark'"
    class="postmark"
    viewBox="0 0 155 81"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    stroke-width="1.35"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <g transform="rotate(-10,109,41)">
      <circle cx="109" cy="40" r="34.6" stroke-width="1.7" />
      <circle cx="109" cy="40" r="30.8" stroke-dasharray="2.5 2" />
      <circle cx="118.5" cy="25.5" r="4.4" />
      <path
        d="m82 44 15-17 6.7 7 4.8-4.5 13 13.5m-5-6 6-5 13.3 12M87 47.5h44M92 62h34M94 30.6l2.6 2.7 3-3.2 2.2.9M103 35l3 2.5 4.5-5.4"
      />
      <text
        x="109"
        y="59"
        text-anchor="middle"
        font-family="Georgia,serif"
        font-size="12.5"
        letter-spacing="1.8"
        font-weight="600"
        stroke="none"
        fill="currentColor"
      >
        {{ new Date().getFullYear() }}
      </text>
    </g>
    <path
      d="M5 40c16-13 32 9 52-1s23-10 33-10M3 47c16-13 32 9 52-1s23-10 33-10M1 54c16-13 32 9 52-1s23-10 33-10M2 61c16-13 32 9 52-1s23-10 33-10"
    />
  </svg>
  <svg
    v-else-if="name === 'notebook'"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M20 13.5V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7M2 8h4m-4 4h4m-4 4h4" />
    <path d="m10.5 12.6 8.7-9a1.85 1.85 0 0 1 2.6 2.6L13 15l-3.5.9z" />
  </svg>
  <svg
    v-else-if="name === 'pen'"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M13 20h8M4 15.4 16.6 2.8a2.12 2.12 0 0 1 3 0l1.6 1.6a2.12 2.12 0 0 1 0 3L8.6 20 3 21Z" />
    <path d="m14.5 5 4.5 4.5" />
  </svg>
  <svg
    v-else-if="name === 'film'"
    width="16"
    height="16"
    viewBox="0 0 20 20"
    aria-hidden="true"
    stroke="currentColor"
    stroke-width="1.35"
    stroke-linecap="round"
    fill="none"
  >
    <rect x="2" y="3.5" width="16" height="13" rx="1.8" />
    <path d="M6 3.5v13m8-13v13M2 7.5h4m8 0h4m-16 5h4m8 0h4" />
  </svg>
  <svg
    v-else-if="name === 'crop'"
    viewBox="0 0 24 24"
    stroke="currentColor"
    stroke-width="1.8"
    fill="none"
    aria-hidden="true"
  >
    <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h2m5 0h7a2 2 0 0 1 2 2v7m0 5v2" />
  </svg>
  <svg
    v-else-if="name === 'info'"
    viewBox="0 0 24 24"
    stroke="currentColor"
    stroke-width="1.8"
    fill="none"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 7.5v.3" />
  </svg>
  <svg
    v-else-if="name === 'fold'"
    aria-hidden="true"
    viewBox="0 0 24 24"
    stroke="currentColor"
    stroke-width="2.2"
    fill="none"
    stroke-linecap="round"
  >
    <path d="m5 9 7 7 7-7" />
  </svg>
  <svg
    v-else-if="name === 'reset'"
    aria-hidden="true"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.85"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d="M4 5v6h6M4 11a8.2 8.2 0 1 1 1.6 6" />
  </svg>
  <svg
    v-else-if="name === 'close'"
    viewBox="0 0 20 20"
    aria-hidden="true"
    stroke="currentColor"
    fill="none"
    stroke-linecap="round"
    stroke-width="1.6"
  >
    <path d="M4 4l12 12M16 4 4 16" />
  </svg>
  <svg
    v-else-if="name === 'adjust' || name === 'grid' || name === 'stack'"
    viewBox="0 0 26 26"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <g v-if="name === 'adjust'">
      <path d="M3 5.5h3.5m5 0H23M3 13h11.5m5 0H23M3 20.5h5.5m5 0H23" />
      <circle cx="9" cy="5.5" r="2.5" />
      <circle cx="17" cy="13" r="2.5" />
      <circle cx="11" cy="20.5" r="2.5" />
    </g>
    <g v-else-if="name === 'grid'" class="gridIcon">
      <rect x="3.5" y="3.5" width="7.75" height="7.75" rx="1.1" />
      <rect x="14.75" y="3.5" width="7.75" height="7.75" rx="1.1" />
      <rect x="3.5" y="14.75" width="7.75" height="7.75" rx="1.1" />
      <rect x="14.75" y="14.75" width="7.75" height="7.75" rx="1.1" />
    </g>
    <g v-else class="stackIcon">
      <path d="M7 3.5h12M5 7h16" />
      <rect x="3" y="10.5" width="20" height="12" rx="1.8" />
    </g>
  </svg>
</template>
