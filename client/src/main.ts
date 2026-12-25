import { createApp } from 'vue'
import App from './App.vue'
import './base.css'
import './desktop.css'
import './mobile.css'

createApp(App).mount('#app')
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
}
