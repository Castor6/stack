import { createApp } from 'vue'
import App from './App.vue'
import './base.css'
import './desktop.css'
import './mobile.css'

function applyStyle(link: HTMLLinkElement) {
  return new Promise<void>((resolve, reject) => {
    link.onload = () => resolve()
    link.onerror = reject
    link.rel = 'stylesheet'
  })
}

const styles = document.querySelectorAll<HTMLLinkElement>('link[data-app-style]')
void Promise.all(Array.from(styles, applyStyle)).then(
  () => createApp(App).mount('#app'),
  () => {
    document.querySelector('#startup [role=status]')!.textContent = '加载失败，请重新加载'
    document.querySelector<HTMLElement>('#startup a')!.style.animation = 'none'
  },
)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {})
}
